const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/stats", async (req, res) => {
  try {
    const branch_id = req.user.branch_id || req.query.branch_id;
    let leadWhere = "";
    let userWhere = "";
    const params = [];
    if (branch_id) {
      leadWhere = "WHERE branch_id = $1";
      userWhere = "AND branch_id = $1";
      params.push(branch_id);
    }
    const [leadCounts, activeAgents, openAlerts] = await Promise.all([
      query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status IN ('new','retry_scheduled','callback_scheduled','in_progress'))::int AS pending,
                COUNT(*) FILTER (WHERE status = 'locked')::int AS locked,
                COUNT(*) FILTER (WHERE status = 'converted')::int AS converted,
                COUNT(*) FILTER (WHERE status IN ('closed','do_not_call','invalid'))::int AS closed
           FROM leads ${leadWhere}`,
        params
      ),
      query(`SELECT COUNT(*)::int AS count FROM users WHERE role = 'agent' AND active = true ${userWhere}`, branch_id ? params : []),
      query("SELECT COUNT(*)::int AS count FROM security_alerts WHERE status = 'open'")
    ]);
    const counts = leadCounts.rows[0];

    res.json({
      totalLeads: counts.total,
      pendingLeads: counts.pending,
      lockedLeads: counts.locked,
      convertedLeads: counts.converted,
      closedLeads: counts.closed,
      activeAgents: activeAgents.rows[0].count,
      openAlerts: openAlerts.rows[0].count
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/agent-performance", requireRole("super_admin", "manager", "team_leader", "auditor", "agent", "hr"), async (req, res) => {
  try {
    const user = req.user;
    const branch_id = user.branch_id || req.query.branch_id;
    let sql = `
      SELECT u.id, u.name,
        (SELECT COUNT(*) FROM audit_logs WHERE user_id = u.id AND action = 'number_revealed') as viewed,
        (SELECT COUNT(*) FROM attempts WHERE user_id = u.id) as completed,
        (SELECT COUNT(*) FROM attempts WHERE user_id = u.id AND status = 'converted') as converted,
        (SELECT COUNT(*) FROM attempts WHERE user_id = u.id AND status = 'not_answered') as not_answered,
        (SELECT COUNT(*) FROM attempts WHERE user_id = u.id AND status = 'busy') as busy,
        (SELECT COUNT(*) FROM attempts WHERE user_id = u.id AND status = 'callback') as callbacks,
        (SELECT COUNT(*) FROM security_alerts WHERE user_id = u.id) as flags
      FROM users u
      WHERE u.role = 'agent' AND u.active = true`;
    const params = [];
    let idx = 1;

    if (user.role === 'agent') {
      sql += ` AND u.id = $${idx++}`;
      params.push(user.id);
    }

    if (branch_id) {
      sql += ` AND u.branch_id = $${idx++}`;
      params.push(branch_id);
    }
    sql += ` ORDER BY u.name`;
    const { rows } = await query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// User progress: per-agent calls/conversions/rates for a period (today /
// last 7 days / last 30 days / all), with previous-period delta, today's
// goal progress, active leads and a 7-day sparkline series per agent.
// Managers/admins see the whole team; an agent only sees their own row.
router.get("/user-progress", requireRole("super_admin", "manager", "team_leader", "auditor", "agent", "hr"), async (req, res) => {
  try {
    const user = req.user;
    const period = ["today", "week", "month", "all"].includes(String(req.query.period || "")) ? String(req.query.period) : "week";
    const branch_id = user.branch_id || req.query.branch_id;
    const params = [period];
    let userFilter = "";
    if (user.role === "agent") {
      params.push(user.id);
      userFilter = `AND u.id = $${params.length}`;
    }
    if (branch_id) {
      params.push(branch_id);
      userFilter += ` AND u.branch_id = $${params.length}`;
    }
    const since7 = `(((NOW() AT TIME ZONE 'Asia/Karachi')::date - INTERVAL '6 days') AT TIME ZONE 'Asia/Karachi')`;
    const [mainRes, dailyRes, leadsRes, goalsRes] = await Promise.all([
      query(`
        WITH bounds AS (
          SELECT
            CASE $1
              WHEN 'today' THEN (((NOW() AT TIME ZONE 'Asia/Karachi')::date)) AT TIME ZONE 'Asia/Karachi'
              WHEN 'all' THEN '-infinity'::timestamptz
              WHEN 'month' THEN (((NOW() AT TIME ZONE 'Asia/Karachi')::date - INTERVAL '29 days')) AT TIME ZONE 'Asia/Karachi'
              ELSE (((NOW() AT TIME ZONE 'Asia/Karachi')::date - INTERVAL '6 days')) AT TIME ZONE 'Asia/Karachi'
            END AS pstart,
            CASE $1 WHEN 'today' THEN 1 WHEN 'month' THEN 30 ELSE 7 END AS pdays,
            (((NOW() AT TIME ZONE 'Asia/Karachi')::date)) AT TIME ZONE 'Asia/Karachi' AS today_start
        )
        SELECT u.id, u.name, u.branch_id, b.name AS branch_name,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.pstart)::int AS calls,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.pstart AND a.status = 'converted')::int AS converted,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.pstart AND a.status = 'not_answered')::int AS not_answered,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.pstart AND a.status = 'busy')::int AS busy,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.pstart AND a.status = 'callback')::int AS callbacks,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.pstart - (bounds.pdays * INTERVAL '1 day') AND a.created_at < bounds.pstart)::int AS prev_calls,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.pstart - (bounds.pdays * INTERVAL '1 day') AND a.created_at < bounds.pstart AND a.status = 'converted')::int AS prev_converted,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.today_start)::int AS today_calls,
          COUNT(a.id) FILTER (WHERE a.created_at >= bounds.today_start AND a.status = 'converted')::int AS today_converted,
          COALESCE(AVG(a.call_duration_seconds) FILTER (WHERE a.created_at >= bounds.pstart AND a.call_duration_seconds > 0), 0)::int AS avg_call_seconds,
          MAX(a.created_at) AS last_active_at
        FROM users u
        LEFT JOIN branches b ON b.id = u.branch_id
        CROSS JOIN bounds
        LEFT JOIN attempts a ON a.user_id = u.id
        WHERE u.role = 'agent' AND u.active = true ${userFilter}
        GROUP BY u.id, u.name, u.branch_id, b.name
        ORDER BY calls DESC, u.name ASC
      `, params),
      query(`
        SELECT a.user_id, DATE(a.created_at AT TIME ZONE 'Asia/Karachi')::text AS day,
               COUNT(*)::int AS calls,
               COUNT(*) FILTER (WHERE a.status = 'converted')::int AS converted
        FROM attempts a
        WHERE a.created_at >= ${since7}
        GROUP BY a.user_id, DATE(a.created_at AT TIME ZONE 'Asia/Karachi')
      `),
      query(`
        SELECT assigned_to, COUNT(*)::int AS active_leads
        FROM leads
        WHERE assigned_to IS NOT NULL
          AND status IN ('new','retry_scheduled','callback_scheduled','in_progress','locked')
        GROUP BY assigned_to
      `),
      query("SELECT key, value FROM settings WHERE key LIKE 'agent_daily_call_goal:%'")
    ]);

    const karachiDayStrings = (count) => {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const base = new Date(`${today}T12:00:00Z`);
      const days = [];
      for (let i = count - 1; i >= 0; i--) {
        days.push(new Date(base.getTime() - i * 86400000).toISOString().slice(0, 10));
      }
      return days;
    };
    const dayStrings = karachiDayStrings(7);
    const dailyByUser = new Map();
    dailyRes.rows.forEach(row => {
      if (!dailyByUser.has(row.user_id)) dailyByUser.set(row.user_id, new Map());
      dailyByUser.get(row.user_id).set(String(row.day).slice(0, 10), row);
    });
    const leadsByUser = new Map(leadsRes.rows.map(row => [row.assigned_to, row.active_leads]));
    const goalByUser = new Map();
    goalsRes.rows.forEach(row => {
      const goal = Number(row.value);
      if (Number.isSafeInteger(goal) && goal > 0) {
        goalByUser.set(String(row.key).slice("agent_daily_call_goal:".length), goal);
      }
    });
    const pct = (num, den) => den ? Math.round(num / den * 1000) / 10 : 0;

    const users = mainRes.rows.map(row => {
      const calls = row.calls || 0;
      const converted = row.converted || 0;
      const prevCalls = row.prev_calls || 0;
      const perDay = dailyByUser.get(row.id);
      return {
        id: row.id,
        name: row.name,
        branchName: row.branch_name,
        calls,
        converted,
        notAnswered: row.not_answered || 0,
        busy: row.busy || 0,
        callbacks: row.callbacks || 0,
        conversionRate: pct(converted, calls),
        contactRate: pct(calls - (row.not_answered || 0), calls),
        prevCalls,
        prevConverted: row.prev_converted || 0,
        callsDeltaPct: period === "all" ? null : (prevCalls ? Math.round((calls - prevCalls) / prevCalls * 1000) / 10 : null),
        todayCalls: row.today_calls || 0,
        todayConverted: row.today_converted || 0,
        dailyGoal: goalByUser.get(row.id) || null,
        activeLeads: leadsByUser.get(row.id) || 0,
        avgCallSeconds: row.avg_call_seconds || 0,
        lastActiveAt: row.last_active_at,
        daily: dayStrings.map(day => {
          const entry = perDay ? perDay.get(day) : null;
          return { day, calls: entry ? entry.calls : 0, converted: entry ? entry.converted : 0 };
        })
      };
    });
    const totalCalls = users.reduce((sum, u) => sum + u.calls, 0);
    const totalConverted = users.reduce((sum, u) => sum + u.converted, 0);

    res.json({
      period,
      summary: {
        agents: users.length,
        calls: totalCalls,
        converted: totalConverted,
        conversionRate: pct(totalConverted, totalCalls),
        workingToday: users.filter(u => u.todayCalls > 0).length
      },
      users
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/my-overview", requireRole("agent"), async (req, res) => {
  try {
    const userId = req.user.id;
    const sinceLocalDay = `((NOW() AT TIME ZONE 'Asia/Karachi')::date - INTERVAL '6 days') AT TIME ZONE 'Asia/Karachi'`;
    const [summary, activity, statusBreakdown, assignedLeads, weeklyComparison, hourlyActivity, pauses, recentActivity] = await Promise.all([
      query(
        `SELECT
           COUNT(*) FILTER (
             WHERE DATE(created_at AT TIME ZONE 'Asia/Karachi') =
               (NOW() AT TIME ZONE 'Asia/Karachi')::date
           )::int AS calls_today,
           COUNT(*) FILTER (
             WHERE status = 'converted'
               AND DATE(created_at AT TIME ZONE 'Asia/Karachi') =
                 (NOW() AT TIME ZONE 'Asia/Karachi')::date
           )::int AS converted_today,
           COUNT(*) FILTER (WHERE status = 'converted')::int AS converted_last_7_days,
           COALESCE(AVG(call_duration_seconds) FILTER (
             WHERE call_duration_seconds > 0
               AND DATE(created_at AT TIME ZONE 'Asia/Karachi') =
                 (NOW() AT TIME ZONE 'Asia/Karachi')::date
           ), 0)::int AS average_call_seconds_today
         FROM attempts
         WHERE user_id = $1 AND created_at >= ${sinceLocalDay}`,
        [userId]
      ),
      query(
        `WITH daily AS (
           SELECT DATE(created_at AT TIME ZONE 'Asia/Karachi') AS day,
                  COUNT(*)::int AS calls,
                  COUNT(*) FILTER (WHERE status = 'converted')::int AS converted
           FROM attempts
           WHERE user_id = $1 AND created_at >= ${sinceLocalDay}
           GROUP BY DATE(created_at AT TIME ZONE 'Asia/Karachi')
         )
         SELECT days.day::date AS day,
                COALESCE(daily.calls, 0)::int AS calls,
                COALESCE(daily.converted, 0)::int AS converted
         FROM generate_series(
           (NOW() AT TIME ZONE 'Asia/Karachi')::date - INTERVAL '6 days',
           (NOW() AT TIME ZONE 'Asia/Karachi')::date,
           INTERVAL '1 day'
         ) AS days(day)
         LEFT JOIN daily ON daily.day = days.day::date
         ORDER BY days.day`,
        [userId]
      ),
      query(
        `SELECT status, COUNT(*)::int AS count
         FROM attempts
         WHERE user_id = $1 AND created_at >= ${sinceLocalDay}
         GROUP BY status
         ORDER BY count DESC`,
        [userId]
      ),
      query(
        `SELECT COUNT(*) FILTER (
                 WHERE status IN ('new', 'retry_scheduled', 'callback_scheduled', 'in_progress', 'locked')
               )::int AS active_leads
         FROM leads
         WHERE assigned_to = $1`,
        [userId]
      ),
      query(
        `SELECT
           CASE WHEN created_at >= DATE_TRUNC('week', CURRENT_DATE::timestamp)
             THEN 'this_week' ELSE 'last_week' END AS period,
           COUNT(*)::int AS calls,
           COUNT(*) FILTER (WHERE status = 'converted')::int AS converted
         FROM attempts
         WHERE user_id = $1
           AND created_at >= DATE_TRUNC('week', CURRENT_DATE::timestamp) - INTERVAL '1 week'
           AND created_at < DATE_TRUNC('week', CURRENT_DATE::timestamp) + INTERVAL '1 week'
         GROUP BY period`,
        [userId]
      ),
      query(
        `WITH hourly AS (
           SELECT EXTRACT(HOUR FROM created_at)::int AS hour,
                  COUNT(*)::int AS calls,
                  COALESCE(AVG(call_duration_seconds) FILTER (WHERE call_duration_seconds > 0), 0)::int AS average_call_seconds
           FROM attempts
           WHERE user_id = $1
             AND DATE(created_at AT TIME ZONE 'Asia/Karachi') =
               (NOW() AT TIME ZONE 'Asia/Karachi')::date
           GROUP BY EXTRACT(HOUR FROM created_at)
         )
         SELECT hours.hour, COALESCE(hourly.calls, 0)::int AS calls,
                COALESCE(hourly.average_call_seconds, 0)::int AS average_call_seconds
         FROM generate_series(0, 23) AS hours(hour)
         LEFT JOIN hourly ON hourly.hour = hours.hour
         ORDER BY hours.hour`,
        [userId]
      ),
      query(
        `SELECT id, reason, reason_detail, paused_at, resumed_at,
           GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (
             COALESCE(resumed_at, CURRENT_TIMESTAMP::timestamp) -
             GREATEST(paused_at, CURRENT_DATE::timestamp)
           ))))::int AS duration_seconds
         FROM agent_pauses
         WHERE user_id = $1
           AND (paused_at >= CURRENT_DATE::timestamp OR resumed_at IS NULL)
         ORDER BY paused_at DESC`,
        [userId]
      ),
      query(
        `SELECT a.id, a.status, LEFT(a.note, 240) AS note, a.call_duration_seconds, a.created_at,
                l.name AS lead_name, l.city
         FROM attempts a
         JOIN leads l ON l.id = a.lead_id
         WHERE a.user_id = $1
         ORDER BY a.created_at DESC
         LIMIT 10`,
        [userId]
      )
    ]);

    res.json({
      summary: summary.rows[0],
      activity: activity.rows,
      statusBreakdown: statusBreakdown.rows,
      activeLeads: assignedLeads.rows[0].active_leads,
      weeklyComparison: weeklyComparison.rows,
      hourlyActivity: hourlyActivity.rows,
      pauses: pauses.rows,
      recentActivity: recentActivity.rows
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/my-goal", requireRole("agent"), async (req, res) => {
  try {
    const key = `agent_daily_call_goal:${req.user.id}`;
    const { rows } = await query("SELECT value FROM settings WHERE key = $1", [key]);
    const dailyCallGoal = rows.length ? Number(rows[0].value) : null;
    if (dailyCallGoal !== null && (!Number.isSafeInteger(dailyCallGoal) || dailyCallGoal < 1 || dailyCallGoal > 100000)) {
      return res.status(500).json({ error: "Your saved daily call goal is invalid. Please contact an administrator." });
    }
    res.json({ dailyCallGoal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/my-goal", requireRole("agent"), async (req, res) => {
  const dailyCallGoal = req.body?.dailyCallGoal;
  if (!Number.isSafeInteger(dailyCallGoal) || dailyCallGoal < 1 || dailyCallGoal > 100000) {
    return res.status(400).json({ error: "Daily call goal must be a whole number from 1 to 100000." });
  }
  try {
    const key = `agent_daily_call_goal:${req.user.id}`;
    await query(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
      [key, String(dailyCallGoal)]
    );
    res.json({ dailyCallGoal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/daily-activity", requireRole("super_admin", "manager", "team_leader", "auditor", "hr"), async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT DATE(created_at) as day, status, COUNT(*) as count
      FROM attempts
      WHERE created_at >= NOW() - INTERVAL '14 days'
      GROUP BY DATE(created_at), status
      ORDER BY day DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DNC reminder - returns yesterday's DNC numbers marked by this agent
router.get("/dnc-reminder", async (req, res) => {
  try {
    const user = req.user;
    const { rows } = await query(
      `SELECT l.phone, l.name, a.created_at, a.note
       FROM attempts a
       JOIN leads l ON a.lead_id = l.id
       WHERE a.user_id = $1
         AND a.status = 'do_not_call'
         AND DATE(a.created_at AT TIME ZONE 'Asia/Karachi') = CURRENT_DATE AT TIME ZONE 'Asia/Karachi' - INTERVAL '1 day'
       ORDER BY a.created_at DESC`,
      [user.id]
    );
    res.json({ dncNumbers: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Enquiry reminder - kal ke interested leads jo aaj call karne hain (agent ke apne)
router.get("/enquiry-reminder", async (req, res) => {
  try {
    const user = req.user;
    const { rows } = await query(
      `SELECT l.id, l.phone, l.name, l.city, l.attempts, l.status, c.name as campaign_name,
              a.status as last_status, a.created_at as last_attempt_at
       FROM leads l
       LEFT JOIN campaigns c ON l.campaign_id = c.id
       LEFT JOIN LATERAL (
         SELECT status, created_at FROM attempts
         WHERE lead_id = l.id AND status = 'interested'
         ORDER BY created_at DESC LIMIT 1
       ) a ON true
       WHERE l.assigned_to = $1
         AND l.status IN ('interested', 'in_progress')
         AND DATE(COALESCE(a.created_at, l.updated_at) AT TIME ZONE 'Asia/Karachi') 
             = (CURRENT_DATE AT TIME ZONE 'Asia/Karachi') - INTERVAL '1 day'
       ORDER BY COALESCE(a.created_at, l.updated_at) DESC
       LIMIT 50`,
      [user.id]
    );
    res.json({ enquiryNumbers: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Retry due - returns leads with no_response that are due for retry (visible_at <= NOW, attempts < 4)
router.get("/retry-due", async (req, res) => {
  try {
    const user = req.user;
    const { rows } = await query(
      `SELECT l.id, l.phone, l.name, l.city, l.attempts, l.visible_at, c.name as campaign_name,
              a.status as last_status, a.created_at as last_attempt_at
       FROM leads l
       LEFT JOIN campaigns c ON l.campaign_id = c.id
       LEFT JOIN LATERAL (
         SELECT status, created_at FROM attempts
         WHERE lead_id = l.id ORDER BY created_at DESC LIMIT 1
       ) a ON true
       WHERE l.assigned_to = $1
         AND l.status = 'retry_scheduled'
         AND l.visible_at <= NOW()
         AND l.attempts < 4
       ORDER BY l.visible_at ASC`,
      [user.id]
    );
    res.json({ retryLeads: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/callback-reminders", requireRole("super_admin", "manager", "team_leader", "agent", "auditor", "hr"), async (req, res) => {
  try {
    const user = req.user;
    const { rows } = await query(
      `SELECT l.id, l.phone, l.name, l.city, l.attempts, c.name as campaign_name,
              a.note as callback_reason, a.callback_at,
              (DATE(a.callback_at) = (NOW() AT TIME ZONE 'Asia/Karachi')::date) AS is_due_today,
              (a.callback_at < (NOW() AT TIME ZONE 'Asia/Karachi')) AS is_overdue
       FROM leads l
       LEFT JOIN campaigns c ON l.campaign_id = c.id
       JOIN LATERAL (
         SELECT status, callback_at, note
         FROM attempts
         WHERE lead_id = l.id
         ORDER BY created_at DESC
         LIMIT 1
       ) a ON true
       WHERE l.assigned_to = $1
         AND l.status = 'callback_scheduled'
         AND a.status = 'callback'
         AND a.callback_at >= (NOW() AT TIME ZONE 'Asia/Karachi') - INTERVAL '2 days'
         AND a.callback_at <= (NOW() AT TIME ZONE 'Asia/Karachi') + INTERVAL '2 days'
       ORDER BY
         CASE
           WHEN DATE(a.callback_at) = (NOW() AT TIME ZONE 'Asia/Karachi')::date THEN 0
           WHEN a.callback_at < (NOW() AT TIME ZONE 'Asia/Karachi') THEN 1
           ELSE 2
         END ASC,
         a.callback_at ASC
       `,
      [user.id]
    );
    res.json({ callbackLeads: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/follow-ups", requireRole("super_admin", "manager", "team_leader", "agent", "auditor", "hr"), async (req, res) => {
  try {
    const user = req.user;
    let sql = `
      SELECT l.id, l.phone, l.name, l.city, l.attempts, l.status,
             a.note AS callback_reason, a.callback_at,
             u.name AS agent_name,
             (a.callback_at < (NOW() AT TIME ZONE 'Asia/Karachi')) AS is_overdue
      FROM leads l
      JOIN LATERAL (
        SELECT status, callback_at, note
        FROM attempts
        WHERE lead_id = l.id
        ORDER BY created_at DESC
        LIMIT 1
      ) a ON true
      LEFT JOIN users u ON u.id = l.assigned_to
      WHERE l.status = 'callback_scheduled'
        AND a.status = 'callback'
    `;
    const params = [];

    if (user.role === "agent") {
      params.push(user.id);
      sql += ` AND l.assigned_to = $${params.length}`;
    } else if (user.role !== "super_admin" && user.branch_id) {
      params.push(user.branch_id);
      sql += ` AND l.branch_id = $${params.length}`;
    }

    sql += " ORDER BY a.callback_at ASC, l.created_at ASC";
    const { rows } = await query(sql, params);
    res.json({ followUps: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Manager overview: live agent board, campaign performance, best-time heatmap, recent wins
router.get("/manager-overview", requireRole("super_admin", "manager", "team_leader", "auditor", "hr"), async (req, res) => {
  try {
    const branch_id = req.user.branch_id || req.query.branch_id;
    const bp = branch_id ? [branch_id] : [];
    const ub = branch_id ? "AND u.branch_id = $1" : "";
    const cb = branch_id ? "AND c.branch_id = $1" : "";
    let online = new Set();
    try { online = new Set(require("../utils/calls").getOnlineUserIds().map(String)); } catch (e) { /* presence optional */ }
    const reasonLabels = { break: "Break", meal: "Meal / lunch", prayer: "Prayer", meeting: "Meeting / training", technical_issue: "Technical issue", personal: "Personal", other: "Other" };

    const [teamRes, pauseRes, heatRes, campRes, recentRes, dupRes] = await Promise.all([
      query(`SELECT u.id, u.name,
                    (EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - MAX(a.created_at))) / 60)::int AS idle_minutes
             FROM users u
             LEFT JOIN attempts a ON a.user_id = u.id AND a.created_at >= CURRENT_TIMESTAMP - INTERVAL '1 day'
             WHERE u.role = 'agent' AND u.active = true ${ub}
             GROUP BY u.id, u.name ORDER BY u.name`, bp),
      query(`SELECT p.user_id, p.reason, (EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - p.paused_at)) / 60)::int AS minutes
             FROM agent_pauses p WHERE p.resumed_at IS NULL`),
      query(`SELECT EXTRACT(DOW FROM a.created_at)::int AS dow, EXTRACT(HOUR FROM a.created_at)::int AS hour,
                    COUNT(*)::int AS calls, COUNT(*) FILTER (WHERE a.status <> 'not_answered')::int AS reached
             FROM attempts a JOIN users u ON u.id = a.user_id
             WHERE a.created_at >= CURRENT_TIMESTAMP - INTERVAL '28 days' ${ub}
             GROUP BY 1, 2`, bp),
      query(`SELECT c.id, c.name, c.status, COUNT(l.id)::int AS leads,
                    COUNT(l.id) FILTER (WHERE l.status <> 'new')::int AS worked,
                    COUNT(l.id) FILTER (WHERE l.status = 'converted')::int AS converted
             FROM campaigns c LEFT JOIN leads l ON l.campaign_id = c.id
             WHERE c.status <> 'archived' ${cb}
             GROUP BY c.id, c.name, c.status
             ORDER BY (c.status = 'active') DESC, leads DESC LIMIT 6`, bp),
      query(`SELECT a.status, u.name AS agent_name, l.name AS lead_name, l.city,
                    (EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - a.created_at)) / 60)::int AS minutes_ago
             FROM attempts a JOIN users u ON u.id = a.user_id JOIN leads l ON l.id = a.lead_id
             WHERE a.status IN ('converted', 'interested', 'callback') ${ub}
             ORDER BY a.created_at DESC LIMIT 8`, bp),
      query("SELECT COUNT(*)::int AS count FROM lead_access_requests WHERE status = 'pending'").catch(() => ({ rows: [{ count: 0 }] }))
    ]);

    const pauseByUser = new Map(pauseRes.rows.map(r => [String(r.user_id), r]));
    const order = { active: 0, idle: 1, break: 2, offline: 3 };
    const team = teamRes.rows.map(r => {
      const pause = pauseByUser.get(String(r.id));
      const isOnline = online.has(String(r.id));
      const idle = r.idle_minutes;
      let status = "offline";
      if (pause) status = "break";
      else if (isOnline) status = idle !== null && idle <= 15 ? "active" : "idle";
      return {
        id: r.id, name: r.name, status,
        idleMinutes: idle,
        reason: pause ? (reasonLabels[pause.reason] || pause.reason) : null,
        pausedMinutes: pause ? pause.minutes : null
      };
    }).sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));

    res.json({
      team,
      heatmap: heatRes.rows,
      campaigns: campRes.rows,
      recent: recentRes.rows,
      pendingDuplicateRequests: dupRes.rows[0].count
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
