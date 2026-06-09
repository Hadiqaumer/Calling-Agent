const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

// Agent detailed performance report
router.get("/agent-detail", requireRole("super_admin", "manager", "team_leader", "auditor"), async (req, res) => {
  const { date, user_id, branch_id } = req.query;
  const targetDate = date || new Date().toISOString().split("T")[0];
  try {
    let sql = `
      SELECT 
        u.id,
        u.name,
        COUNT(a.id) as total_calls,
        COUNT(CASE WHEN a.status IN ('interested','converted','callback') THEN 1 END) as connected,
        COUNT(CASE WHEN a.status = 'converted' THEN 1 END) as converted,
        COUNT(CASE WHEN a.status = 'not_answered' THEN 1 END) as not_answered,
        COUNT(CASE WHEN a.status = 'busy' THEN 1 END) as busy,
        COUNT(CASE WHEN a.status = 'wrong_number' THEN 1 END) as wrong_number,
        COUNT(CASE WHEN a.status = 'do_not_call' THEN 1 END) as dnc_count,
        COUNT(CASE WHEN a.status = 'not_interested' THEN 1 END) as not_interested,
        COUNT(CASE WHEN a.call_duration_seconds > 180 THEN 1 END) as late_responses,
        COALESCE(AVG(a.call_duration_seconds), 0) as avg_duration_seconds,
        COALESCE(SUM(a.call_duration_seconds), 0) as total_duration_seconds
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id AND DATE(a.created_at) = $1
      WHERE u.role = 'agent' AND u.active = true`;
    const params = [targetDate];
    let idx = 2;
    if (branch_id) {
      sql += ` AND u.branch_id = $${idx++}`;
      params.push(branch_id);
    }
    if (user_id) {
      sql += ` AND u.id = $${idx++}`;
      params.push(user_id);
    }
    sql += ` GROUP BY u.id, u.name ORDER BY u.name`;
    const { rows } = await query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DNCR Report
router.get("/dncr", requireRole("super_admin", "manager", "team_leader", "auditor"), async (req, res) => {
  const { date_from, date_to, agent_id, page = 1, limit = 50 } = req.query;
  try {
    let sql = `
      SELECT 
        a.id,
        l.phone,
        u.name as agent_name,
        a.created_at,
        a.note as reason,
        c.name as campaign_name
      FROM attempts a
      JOIN leads l ON a.lead_id = l.id
      JOIN users u ON a.user_id = u.id
      LEFT JOIN campaigns c ON l.campaign_id = c.id
      WHERE a.status = 'do_not_call'`;
    const params = [];
    let idx = 1;

    if (date_from) { sql += ` AND DATE(a.created_at) >= $${idx++}`; params.push(date_from); }
    if (date_to) { sql += ` AND DATE(a.created_at) <= $${idx++}`; params.push(date_to); }
    if (agent_id) { sql += ` AND a.user_id = $${idx++}`; params.push(agent_id); }

    sql += ` ORDER BY a.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(parseInt(limit), (parseInt(page) - 1) * parseInt(limit));

    const { rows } = await query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Response report: Response / Not Response / Late breakdown
router.get("/response", requireRole("super_admin", "manager", "team_leader", "auditor"), async (req, res) => {
  const { date, agent_id } = req.query;
  const targetDate = date || new Date().toISOString().split("T")[0];
  try {
    let sql = `
      SELECT 
        u.name as agent_name,
        COUNT(a.id) as total,
        COUNT(CASE WHEN a.status IN ('interested','converted','callback') THEN 1 END) as response,
        COUNT(CASE WHEN a.status IN ('not_answered','busy','wrong_number','not_interested') THEN 1 END) as not_response,
        COUNT(CASE WHEN a.call_duration_seconds > 180 THEN 1 END) as late
      FROM attempts a
      JOIN users u ON a.user_id = u.id
      WHERE DATE(a.created_at) = $1`;
    const params = [targetDate];
    if (agent_id) {
      sql += ` AND a.user_id = $2`;
      params.push(agent_id);
    }
    sql += ` GROUP BY u.id, u.name ORDER BY u.name`;
    const { rows } = await query(sql, params);

    const summary = {
      total: rows.reduce((s, r) => s + parseInt(r.total), 0),
      response: rows.reduce((s, r) => s + parseInt(r.response), 0),
      not_response: rows.reduce((s, r) => s + parseInt(r.not_response), 0),
      late: rows.reduce((s, r) => s + parseInt(r.late), 0)
    };

    res.json({ agents: rows, summary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Daily Sheet: agent-wise summary for owner email
router.get("/daily-sheet", requireRole("super_admin", "manager", "team_leader", "auditor"), async (req, res) => {
  const { date, branch_id } = req.query;
  const targetDate = date || new Date().toISOString().split("T")[0];
  try {
    let sql = `
      SELECT 
        u.name as agent_name,
        COUNT(a.id) as total_dialed,
        COUNT(CASE WHEN a.status IN ('interested','converted','callback') THEN 1 END) as connected,
        COUNT(CASE WHEN a.status IN ('not_answered','busy','wrong_number','not_interested') THEN 1 END) as not_responded,
        COUNT(CASE WHEN a.status = 'do_not_call' THEN 1 END) as dnc_count,
        COUNT(CASE WHEN a.status IN ('callback','interested') THEN 1 END) as enquiry
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id AND DATE(a.created_at) = $1
      WHERE u.role = 'agent' AND u.active = true`;
    const params = [targetDate];
    if (branch_id) {
      sql += ` AND u.branch_id = $2`;
      params.push(branch_id);
    }
    sql += ` GROUP BY u.id, u.name ORDER BY u.name`;
    const { rows } = await query(sql, params);

    const summary = {
      total_dialed: rows.reduce((s, r) => s + parseInt(r.total_dialed), 0),
      connected: rows.reduce((s, r) => s + parseInt(r.connected), 0),
      not_responded: rows.reduce((s, r) => s + parseInt(r.not_responded), 0),
      dnc_count: rows.reduce((s, r) => s + parseInt(r.dnc_count), 0),
      enquiry: rows.reduce((s, r) => s + parseInt(r.enquiry), 0)
    };

    res.json({ agents: rows, summary, date: targetDate });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// My Report: individual agent report (agents see only own, managers see any)
router.get("/my-report", async (req, res) => {
  const user = req.user;
  const { date, user_id, branch_id } = req.query;
  const targetDate = date || new Date().toISOString().split("T")[0];

  let targetUserId = user_id;
  if (user.role === 'agent') {
    targetUserId = user.id;
  }

  try {
    let sql = `
      SELECT 
        u.id,
        u.name as agent_name,
        COUNT(a.id) as total_dialed,
        COUNT(CASE WHEN a.status IN ('interested','converted','callback') THEN 1 END) as connected,
        COUNT(CASE WHEN a.status = 'converted' THEN 1 END) as converted,
        COUNT(CASE WHEN a.status = 'not_answered' THEN 1 END) as not_answered,
        COUNT(CASE WHEN a.status = 'busy' THEN 1 END) as busy,
        COUNT(CASE WHEN a.status = 'wrong_number' THEN 1 END) as wrong_number,
        COUNT(CASE WHEN a.status = 'do_not_call' THEN 1 END) as dnc_count,
        COUNT(CASE WHEN a.status = 'not_interested' THEN 1 END) as not_interested,
        COUNT(CASE WHEN a.status IN ('callback','interested') THEN 1 END) as enquiry,
        COUNT(CASE WHEN a.call_duration_seconds > 180 THEN 1 END) as late_responses,
        COALESCE(AVG(a.call_duration_seconds), 0) as avg_duration_seconds
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id AND DATE(a.created_at) = $1
      WHERE u.role = 'agent' AND u.active = true`;
    const params = [targetDate];
    let idx = 2;

    if (branch_id) {
      sql += ` AND u.branch_id = $${idx++}`;
      params.push(branch_id);
    }
    if (targetUserId) {
      sql += ` AND u.id = $${idx++}`;
      params.push(targetUserId);
    }

    sql += ` GROUP BY u.id, u.name ORDER BY u.name`;
    const { rows } = await query(sql, params);
    res.json({ agents: rows, date: targetDate });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
