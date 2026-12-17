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
    const totalLeads = await query(`SELECT COUNT(*) as count FROM leads ${leadWhere}`, params);
    const pendingLeads = await query(`SELECT COUNT(*) as count FROM leads ${leadWhere} ${branch_id ? "AND" : "WHERE"} status IN ('new','retry_scheduled','callback_scheduled','in_progress')`, params);
    const lockedLeads = await query(`SELECT COUNT(*) as count FROM leads ${leadWhere} ${branch_id ? "AND" : "WHERE"} status = 'locked'`, params);
    const convertedLeads = await query(`SELECT COUNT(*) as count FROM leads ${leadWhere} ${branch_id ? "AND" : "WHERE"} status = 'converted'`, params);
    const closedLeads = await query(`SELECT COUNT(*) as count FROM leads ${leadWhere} ${branch_id ? "AND" : "WHERE"} status IN ('closed','do_not_call','invalid')`, params);
    const activeAgents = await query(`SELECT COUNT(*) as count FROM users WHERE role = 'agent' AND active = true ${userWhere}`, branch_id ? params : []);
    const openAlerts = await query("SELECT COUNT(*) as count FROM security_alerts WHERE status = 'open'");

    res.json({
      totalLeads: parseInt(totalLeads.rows[0].count),
      pendingLeads: parseInt(pendingLeads.rows[0].count),
      lockedLeads: parseInt(lockedLeads.rows[0].count),
      convertedLeads: parseInt(convertedLeads.rows[0].count),
      closedLeads: parseInt(closedLeads.rows[0].count),
      activeAgents: parseInt(activeAgents.rows[0].count),
      openAlerts: parseInt(openAlerts.rows[0].count)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/agent-performance", requireRole("super_admin", "manager", "team_leader", "auditor", "agent"), async (req, res) => {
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

router.get("/daily-activity", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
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

router.get("/callback-reminders", requireRole("super_admin", "manager", "team_leader", "agent"), async (req, res) => {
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


// ---------------------------------------------------------------------------
// Overview widgets (goal ring, live board, pipeline, needs-attention,
// campaign performance, best-time-to-call heatmap, follow-ups due).
// Role scoped: an agent only sees their own numbers, branch users see their
// branch, super_admin sees everything (optionally ?branch_id=).
// ---------------------------------------------------------------------------
const OVERVIEW_ROLES = ["super_admin", "manager", "team_leader", "auditor", "agent", "hr"];
const IDLE_AFTER_MIN = 10;
const IDLE_ALERT_MIN = 30;

router.get("/overview", requireRole(...OVERVIEW_ROLES), async (req, res) => {
  try {
    const user = req.user;
    const isAgent = user.role === "agent";
    const branchId = isAgent ? null : (user.branch_id || req.query.branch_id || null);
    const todayStart = `(((NOW() AT TIME ZONE 'Asia/Karachi')::date) AT TIME ZONE 'Asia/Karachi')`;

    // scope fragments (each call builds its own params array)
    const leadScope = (alias, params) => {
      if (isAgent) { params.push(user.id); return ` AND ${alias}.assigned_to = $${params.length}`; }
      if (branchId) { params.push(branchId); return ` AND ${alias}.branch_id = $${params.length}`; }
      return "";
    };
    const userScope = (alias, params) => {
      if (isAgent) { params.push(user.id); return ` AND ${alias}.id = $${params.length}`; }
      if (branchId) { params.push(branchId); return ` AND ${alias}.branch_id = $${params.length}`; }
      return "";
    };

    const pLead = [], pPipe = [], pCamp = [], pAgents = [], pToday = [], pHeat = [], pFu = [];
    const sLead = leadScope("l", pLead);
    const sPipe = leadScope("l", pPipe);
    const sCamp = leadScope("l", pCamp);
    const sAgents = userScope("u", pAgents);
    const sToday = userScope("u", pToday);
    const sHeat = userScope("u", pHeat);
    const sFu = leadScope("l", pFu);

    const [pipeRes, campRes, agentsRes, todayRes, heatRes, fuRes, goalsRes, alertRes, dupRes] = await Promise.all([
      query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE l.status IN ('new','retry_scheduled','callback_scheduled','in_progress'))::int AS pending,
                COUNT(*) FILTER (WHERE l.status = 'locked')::int AS locked,
                COUNT(*) FILTER (WHERE l.status = 'converted')::int AS converted,
                COUNT(*) FILTER (WHERE l.status IN ('closed','do_not_call','invalid'))::int AS closed
           FROM leads l WHERE 1=1 ${sPipe}`, pPipe),
      query(
        `SELECT c.id, c.name, c.status,
                COUNT(l.id)::int AS leads,
                COUNT(l.id) FILTER (WHERE l.attempts > 0)::int AS worked,
                COUNT(l.id) FILTER (WHERE l.status = 'converted')::int AS converted
           FROM campaigns c JOIN leads l ON l.campaign_id = c.id
          WHERE 1=1 ${sCamp}
          GROUP BY c.id, c.name, c.status
          ORDER BY COUNT(l.id) DESC, c.name ASC LIMIT 8`, pCamp),
      isAgent ? Promise.resolve({ rows: [] }) : query(
        `SELECT u.id, u.name,
                (SELECT MAX(a.created_at) FROM attempts a WHERE a.user_id = u.id) AS last_attempt_at,
                (SELECT COUNT(*)::int FROM attempts a WHERE a.user_id = u.id AND a.created_at >= ${todayStart}) AS today_calls,
                (SELECT COUNT(*)::int FROM leads l WHERE l.assigned_to = u.id
                    AND l.status IN ('new','retry_scheduled','callback_scheduled','in_progress','locked')) AS active_leads,
                (SELECT ROUND(EXTRACT(EPOCH FROM (NOW() - MAX(s.last_active_at))) / 60)::int
                   FROM sessions s WHERE s.user_id = u.id AND s.revoked = false AND s.expires_at > NOW()) AS session_idle_min,
                (SELECT p.reason FROM agent_pauses p WHERE p.user_id = u.id AND p.resumed_at IS NULL LIMIT 1) AS pause_reason,
                (SELECT ROUND(EXTRACT(EPOCH FROM (NOW() - p.paused_at)) / 60)::int
                   FROM agent_pauses p WHERE p.user_id = u.id AND p.resumed_at IS NULL LIMIT 1) AS pause_min,
                (SELECT COUNT(*)::int FROM security_alerts sa WHERE sa.user_id = u.id) AS flags
           FROM users u WHERE u.role = 'agent' AND u.active = true ${sAgents}
          ORDER BY u.name`, pAgents),
      query(
        `SELECT COUNT(a.id)::int AS calls,
                COUNT(a.id) FILTER (WHERE a.status = 'converted')::int AS converted,
                COUNT(a.id) FILTER (WHERE a.status IN ('not_answered','busy'))::int AS not_reached,
                COALESCE(AVG(a.call_duration_seconds) FILTER (WHERE a.call_duration_seconds > 0), 0)::int AS avg_seconds
           FROM attempts a JOIN users u ON u.id = a.user_id
          WHERE a.created_at >= ${todayStart} ${sToday}`, pToday),
      query(
        `SELECT EXTRACT(DOW FROM ((a.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Karachi'))::int AS dow,
                EXTRACT(HOUR FROM ((a.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Karachi'))::int AS hour,
                COUNT(*)::int AS calls,
                COUNT(*) FILTER (WHERE a.status NOT IN ('not_answered','busy'))::int AS contacted
           FROM attempts a JOIN users u ON u.id = a.user_id
          WHERE a.created_at >= NOW() - INTERVAL '30 days' ${sHeat}
          GROUP BY 1, 2`, pHeat),
      query(
        `SELECT l.id, l.name, l.phone, a.note AS reason, a.callback_at, u.name AS agent_name,
                (a.callback_at < (NOW() AT TIME ZONE 'Asia/Karachi')) AS is_overdue,
                (DATE(a.callback_at) = (NOW() AT TIME ZONE 'Asia/Karachi')::date) AS is_today
           FROM leads l
           JOIN LATERAL (SELECT status, callback_at, note FROM attempts WHERE lead_id = l.id ORDER BY created_at DESC LIMIT 1) a ON true
           LEFT JOIN users u ON u.id = l.assigned_to
          WHERE l.status = 'callback_scheduled' AND a.status = 'callback' AND a.callback_at IS NOT NULL ${sFu}
          ORDER BY a.callback_at ASC LIMIT 200`, pFu),
      query("SELECT key, value FROM settings WHERE key LIKE 'agent_daily_call_goal:%'"),
      isAgent ? Promise.resolve({ rows: [{ count: 0, latest: null }] }) : query(
        `SELECT COUNT(*)::int AS count,
                (ARRAY_AGG(message ORDER BY created_at DESC))[1] AS latest
           FROM security_alerts WHERE status = 'open'`),
      isAgent ? Promise.resolve({ rows: [{ count: 0 }] }) : query(
        `SELECT COUNT(*)::int AS count
           FROM lead_access_requests r JOIN leads l ON l.id = r.lead_id
          WHERE r.status = 'pending' ${branchId ? "AND l.branch_id = $1" : ""}`, branchId ? [branchId] : [])
    ]);

    const num = v => Number(v) || 0;
    const pct = (n, d) => d ? Math.round(n / d * 1000) / 10 : 0;

    // ---- pipeline
    const pr = pipeRes.rows[0] || {};
    const pipeline = { total: num(pr.total), pending: num(pr.pending), locked: num(pr.locked), converted: num(pr.converted), closed: num(pr.closed) };

    // ---- campaigns
    const campaigns = campRes.rows.map(c => {
      const leads = num(c.leads), worked = num(c.worked), converted = num(c.converted);
      const workedPct = Math.round(pct(worked, leads));
      const convRate = pct(converted, leads);
      let tag = c.status === "active" ? "Active" : (c.status === "paused" ? "Paused" : "Archived");
      let tone = c.status === "active" ? "ok" : "warn";
      if (c.status === "active" && workedPct >= 90) { tag = "Winding down"; tone = "warn"; }
      else if (c.status === "active" && leads >= 50 && convRate >= 10) { tag = "Hot"; tone = "info"; }
      return { id: c.id, name: c.name, leads, workedPct, convRate, status: tag, tone };
    });

    // ---- goal (today)
    const goalByUser = new Map();
    goalsRes.rows.forEach(r => {
      const g = Number(r.value);
      if (Number.isSafeInteger(g) && g > 0) goalByUser.set(String(r.key).slice("agent_daily_call_goal:".length), g);
    });
    const td = todayRes.rows[0] || {};
    let target = null;
    if (isAgent) target = goalByUser.get(user.id) || null;
    else {
      const ids = agentsRes.rows.map(r => r.id);
      const sum = ids.reduce((acc, id) => acc + (goalByUser.get(id) || 0), 0);
      target = sum > 0 ? sum : null;
    }
    const goal = {
      calls: num(td.calls), target, converted: num(td.converted),
      avgCallSeconds: num(td.avg_seconds),
      contactRate: pct(num(td.calls) - num(td.not_reached), num(td.calls))
    };

    // ---- live board
    const board = agentsRes.rows.map(r => {
      const lastAttemptMin = r.last_attempt_at ? Math.max(0, Math.round((Date.now() - new Date(r.last_attempt_at).getTime()) / 60000)) : null;
      const sessionMin = r.session_idle_min === null || r.session_idle_min === undefined ? null : num(r.session_idle_min);
      const loggedIn = sessionMin !== null && sessionMin <= 30;
      let state = "offline", idleMinutes = null, detail = "Not logged in";
      if (r.pause_reason) {
        state = "break"; idleMinutes = num(r.pause_min);
        detail = `${String(r.pause_reason).replace(/_/g, " ")} · ${idleMinutes} min`;
      } else if (loggedIn) {
        const sinceWork = num(r.today_calls) > 0 && lastAttemptMin !== null ? lastAttemptMin : null;
        if (sinceWork !== null && sinceWork <= IDLE_AFTER_MIN) { state = "working"; detail = `${num(r.today_calls)} calls today`; }
        else { state = "idle"; idleMinutes = sinceWork !== null ? sinceWork : sessionMin; detail = `${num(r.active_leads)} active leads`; }
      } else if (num(r.today_calls) > 0) {
        detail = `${num(r.today_calls)} calls today · signed out`;
      }
      return { id: r.id, name: r.name, state, idleMinutes, detail, todayCalls: num(r.today_calls), activeLeads: num(r.active_leads), flags: num(r.flags) };
    });
    const order = { working: 0, idle: 1, break: 2, offline: 3 };
    board.sort((a, b) => (order[a.state] - order[b.state]) || a.name.localeCompare(b.name));

    // ---- follow-ups
    const fu = fuRes.rows;
    const overdue = fu.filter(r => r.is_overdue);
    const dueToday = fu.filter(r => !r.is_overdue && r.is_today);
    const oldest = overdue.length ? overdue[0] : null;
    const oldestDays = oldest ? Math.max(0, Math.floor((Date.now() - new Date(oldest.callback_at).getTime()) / 86400000)) : 0;
    const followUps = {
      overdue: overdue.length, dueToday: dueToday.length,
      items: [...overdue.slice(0, 4), ...dueToday.slice(0, 4)].slice(0, 6).map(r => ({
        id: r.id, name: r.name || r.phone || "Lead", agent: r.agent_name || null, reason: r.reason || "",
        callbackAt: r.callback_at, overdue: !!r.is_overdue
      }))
    };

    // ---- heatmap
    const cells = heatRes.rows.map(r => ({ dow: num(r.dow), hour: num(r.hour), calls: num(r.calls), rate: Math.round(pct(num(r.contacted), num(r.calls))) }));
    const pool = cells.filter(c => c.calls >= 5);
    const best = (pool.length ? pool : cells).reduce((b, c) => (!b || c.rate > b.rate || (c.rate === b.rate && c.calls > b.calls)) ? c : b, null);

    // ---- needs attention
    const attention = [];
    const idleAgents = board.filter(b => b.state === "idle" && b.idleMinutes !== null && b.idleMinutes >= IDLE_ALERT_MIN);
    if (isAgent) {
      if (followUps.overdue) attention.push({ tone: "bad", title: `${followUps.overdue} overdue follow-up${followUps.overdue > 1 ? "s" : ""}`, detail: oldestDays ? `Oldest is ${oldestDays} day${oldestDays > 1 ? "s" : ""} late` : "Call them back today", view: "followupsView" });
      if (followUps.dueToday) attention.push({ tone: "warn", title: `${followUps.dueToday} follow-up${followUps.dueToday > 1 ? "s" : ""} due today`, detail: "Scheduled callbacks for today", view: "followupsView" });
      if (goal.target && goal.calls < goal.target) attention.push({ tone: "info", title: `${goal.target - goal.calls} calls to reach today's target`, detail: `${goal.calls} of ${goal.target} done`, view: "agentView" });
    } else {
      const openAlerts = num(alertRes.rows[0] && alertRes.rows[0].count);
      if (openAlerts) attention.push({ tone: "bad", title: `${openAlerts} open security alert${openAlerts > 1 ? "s" : ""}`, detail: alertRes.rows[0].latest ? `Latest: ${String(alertRes.rows[0].latest).slice(0, 90)}` : "Needs review", view: "securityView" });
      if (followUps.overdue) attention.push({ tone: "warn", title: `${followUps.overdue} overdue follow-up${followUps.overdue > 1 ? "s" : ""}`, detail: oldestDays ? `Oldest is ${oldestDays} day${oldestDays > 1 ? "s" : ""} late` : "Callbacks past due", view: "followupsView" });
      if (idleAgents.length) attention.push({ tone: "warn", title: `${idleAgents.length} agent${idleAgents.length > 1 ? "s" : ""} idle for ${IDLE_ALERT_MIN}+ minutes`, detail: idleAgents.slice(0, 3).map(a => a.name).join(", "), view: "managerView" });
      const dups = num(dupRes.rows[0] && dupRes.rows[0].count);
      if (dups) attention.push({ tone: "info", title: `${dups} duplicate access request${dups > 1 ? "s" : ""}`, detail: "Waiting for approval", view: "duplicateAccessView" });
    }

    res.json({
      scope: isAgent ? "self" : (branchId ? "branch" : "all"),
      generatedAt: new Date().toISOString(),
      pipeline, campaigns, goal, board, followUps, attention,
      heatmap: { cells, best },
      flagsByAgent: Object.fromEntries(board.map(b => [b.id, b.flags])),
      idleByAgent: Object.fromEntries(board.map(b => [b.id, { state: b.state, idleMinutes: b.idleMinutes }]))
    });
  } catch (err) {
    console.error("overview error:", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
