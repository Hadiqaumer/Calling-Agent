const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/stats", async (req, res) => {
  try {
    const totalLeads = await query("SELECT COUNT(*) as count FROM leads");
    const pendingLeads = await query("SELECT COUNT(*) as count FROM leads WHERE status IN ('new','retry_scheduled','callback_scheduled','in_progress')");
    const lockedLeads = await query("SELECT COUNT(*) as count FROM leads WHERE status = 'locked'");
    const convertedLeads = await query("SELECT COUNT(*) as count FROM leads WHERE status = 'converted'");
    const closedLeads = await query("SELECT COUNT(*) as count FROM leads WHERE status IN ('closed','do_not_call','invalid')");
    const activeAgents = await query("SELECT COUNT(*) as count FROM users WHERE role = 'agent' AND active = true");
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

router.get("/agent-performance", requireRole("super_admin", "manager", "team_leader", "auditor"), async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT u.id, u.name,
        (SELECT COUNT(*) FROM audit_logs WHERE user_id = u.id AND action = 'number_revealed') as viewed,
        (SELECT COUNT(*) FROM attempts WHERE user_id = u.id) as completed,
        (SELECT COUNT(*) FROM attempts WHERE user_id = u.id AND status = 'converted') as converted,
        (SELECT COUNT(*) FROM security_alerts WHERE user_id = u.id) as flags
      FROM users u
      WHERE u.role = 'agent' AND u.active = true
      ORDER BY u.name
    `);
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

module.exports = router;
