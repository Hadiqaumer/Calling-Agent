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

module.exports = router;
