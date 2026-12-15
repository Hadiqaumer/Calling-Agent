const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole, requirePermission } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

// Agent detailed performance report
router.get("/agent-detail", requireRole("super_admin", "manager", "team_leader", "auditor"), requirePermission("view_reports"), async (req, res) => {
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
        COALESCE(SUM(a.call_duration_seconds), 0) as total_duration_seconds,
        COUNT(CASE WHEN l.already_package ILIKE 'etisalat' THEN 1 END) as etisalat_count,
        COUNT(CASE WHEN l.already_package ILIKE 'du' THEN 1 END) as du_count,
        COUNT(CASE WHEN loc.package = 'INZONE' THEN 1 END) as inzone_count,
        COUNT(CASE WHEN loc.package = 'TAWN' THEN 1 END) as tawn_count,
        COUNT(CASE WHEN loc.package = 'FNE' THEN 1 END) as fne_count
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id AND DATE(a.created_at) = $1
      LEFT JOIN leads l ON a.lead_id = l.id
      LEFT JOIN (SELECT zone_name, building, MAX(package) as package FROM locations WHERE package IS NOT NULL GROUP BY zone_name, building) loc ON l.zone_name = loc.zone_name AND l.area = loc.building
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
router.get("/dncr", requireRole("super_admin", "manager", "team_leader", "auditor"), requirePermission("view_reports"), async (req, res) => {
  const { date_from, date_to, agent_id, page = 1, limit = 50 } = req.query;
  try {
    let sql = `
      SELECT 
        a.id,
        l.phone,
        l.area,
        l.zone_name,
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
router.get("/response", requireRole("super_admin", "manager", "team_leader", "auditor"), requirePermission("view_reports"), async (req, res) => {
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
router.get("/daily-sheet", requireRole("super_admin", "manager", "team_leader", "auditor"), requirePermission("view_reports"), async (req, res) => {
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
        COUNT(CASE WHEN a.status IN ('callback','interested') THEN 1 END) as enquiry,
        COUNT(CASE WHEN l.already_package ILIKE 'etisalat' THEN 1 END) as etisalat_count,
        COUNT(CASE WHEN l.already_package ILIKE 'du' THEN 1 END) as du_count,
        COUNT(CASE WHEN loc.package = 'INZONE' THEN 1 END) as inzone_count,
        COUNT(CASE WHEN loc.package = 'TAWN' THEN 1 END) as tawn_count,
        COUNT(CASE WHEN loc.package = 'FNE' THEN 1 END) as fne_count
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id AND DATE(a.created_at) = $1
      LEFT JOIN leads l ON a.lead_id = l.id
      LEFT JOIN (SELECT zone_name, building, MAX(package) as package FROM locations WHERE package IS NOT NULL GROUP BY zone_name, building) loc ON l.zone_name = loc.zone_name AND l.area = loc.building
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
      enquiry: rows.reduce((s, r) => s + parseInt(r.enquiry), 0),
      etisalat_count: rows.reduce((s, r) => s + parseInt(r.etisalat_count), 0),
      du_count: rows.reduce((s, r) => s + parseInt(r.du_count), 0),
      inzone_count: rows.reduce((s, r) => s + parseInt(r.inzone_count), 0),
      tawn_count: rows.reduce((s, r) => s + parseInt(r.tawn_count), 0),
      fne_count: rows.reduce((s, r) => s + parseInt(r.fne_count), 0)
    };

    res.json({ agents: rows, summary, date: targetDate });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// My Report: individual agent report (agents see only own, managers see any)
router.get("/my-report", requirePermission("view_reports"), async (req, res) => {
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
        COALESCE(AVG(a.call_duration_seconds), 0) as avg_duration_seconds,
        COUNT(CASE WHEN l.already_package ILIKE 'etisalat' THEN 1 END) as etisalat_count,
        COUNT(CASE WHEN l.already_package ILIKE 'du' THEN 1 END) as du_count,
        COUNT(CASE WHEN loc.package = 'INZONE' THEN 1 END) as inzone_count,
        COUNT(CASE WHEN loc.package = 'TAWN' THEN 1 END) as tawn_count,
        COUNT(CASE WHEN loc.package = 'FNE' THEN 1 END) as fne_count
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id AND DATE(a.created_at) = $1
      LEFT JOIN leads l ON a.lead_id = l.id
      LEFT JOIN (SELECT zone_name, building, MAX(package) as package FROM locations WHERE package IS NOT NULL GROUP BY zone_name, building) loc ON l.zone_name = loc.zone_name AND l.area = loc.building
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

// Follow-up Sheet: leads marked as interested/callback (in_progress/callback_scheduled)
router.get("/followup", requirePermission("view_reports"), async (req, res) => {
  const user = req.user;
  const { date_from, date_to, agent_id, page = 1, limit = 50 } = req.query;
  try {
    let where = `WHERE l.status IN ('in_progress','callback_scheduled')`;
    const params = [];
    let idx = 1;

    // Agents only see own follow-ups
    if (user.role === 'agent') {
      where += ` AND l.assigned_to = $${idx++}`;
      params.push(user.id);
    } else if (agent_id) {
      where += ` AND l.assigned_to = $${idx++}`;
      params.push(agent_id);
    }

    if (user.branch_id && user.role !== 'agent') {
      where += ` AND l.branch_id = $${idx++}`;
      params.push(user.branch_id);
    }

    if (date_from) { where += ` AND DATE(last_attempt.created_at) >= $${idx++}`; params.push(date_from); }
    if (date_to)   { where += ` AND DATE(last_attempt.created_at) <= $${idx++}`; params.push(date_to); }

    const countSql = `SELECT COUNT(*) as total FROM leads l
      LEFT JOIN (SELECT DISTINCT ON (lead_id) lead_id, created_at, status, note, callback_at, user_id
                 FROM attempts ORDER BY lead_id, created_at DESC) last_attempt ON last_attempt.lead_id = l.id
      ${where}`;

    const dataSql = `SELECT l.phone, l.name, l.city, l.area, l.zone_name, l.status, l.attempts, l.last_note,
      c.name as campaign_name,
      u.name as assigned_name,
      last_attempt.created_at as last_attempt_at,
      last_attempt.status as last_status,
      last_attempt.note as last_note_attempt,
      last_attempt.callback_at,
      caller.name as last_caller
      FROM leads l
      LEFT JOIN campaigns c ON l.campaign_id = c.id
      LEFT JOIN users u ON l.assigned_to = u.id
      LEFT JOIN (SELECT DISTINCT ON (lead_id) lead_id, created_at, status, note, callback_at, user_id
                 FROM attempts ORDER BY lead_id, created_at DESC) last_attempt ON last_attempt.lead_id = l.id
      LEFT JOIN users caller ON last_attempt.user_id = caller.id
      ${where}
      ORDER BY COALESCE(last_attempt.callback_at, last_attempt.created_at) ASC
      LIMIT $${idx++} OFFSET $${idx++}`;

    const dataParams = [...params, parseInt(limit), (parseInt(page) - 1) * parseInt(limit)];

    const [dataResult, countResult] = await Promise.all([
      query(dataSql, dataParams),
      query(countSql, params)
    ]);

    res.json({ rows: dataResult.rows, total: parseInt(countResult.rows[0].total), page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Converted/Lead Sheet: leads that were converted (bought service)
router.get("/converted", requirePermission("view_reports"), async (req, res) => {
  const user = req.user;
  const { date_from, date_to, agent_id, page = 1, limit = 50 } = req.query;
  try {
    let where = `WHERE l.status = 'converted'`;
    const params = [];
    let idx = 1;

    if (user.role === 'agent') {
      where += ` AND l.assigned_to = $${idx++}`;
      params.push(user.id);
    } else if (agent_id) {
      where += ` AND l.assigned_to = $${idx++}`;
      params.push(agent_id);
    }

    if (user.branch_id && user.role !== 'agent') {
      where += ` AND l.branch_id = $${idx++}`;
      params.push(user.branch_id);
    }

    if (date_from) { where += ` AND DATE(conv_attempt.created_at) >= $${idx++}`; params.push(date_from); }
    if (date_to)   { where += ` AND DATE(conv_attempt.created_at) <= $${idx++}`; params.push(date_to); }

    const countSql = `SELECT COUNT(*) as total FROM leads l
      LEFT JOIN (SELECT DISTINCT ON (lead_id) lead_id, created_at, user_id, note
                 FROM attempts WHERE status = 'converted' ORDER BY lead_id, created_at DESC) conv_attempt ON conv_attempt.lead_id = l.id
      ${where}`;

    const dataSql = `SELECT l.phone, l.name, l.city, l.area, l.zone_name, l.status, l.attempts, l.last_note,
      c.name as campaign_name,
      u.name as assigned_name,
      conv_attempt.created_at as converted_at,
      conv_attempt.note as conversion_note,
      conv_caller.name as converted_by
      FROM leads l
      LEFT JOIN campaigns c ON l.campaign_id = c.id
      LEFT JOIN users u ON l.assigned_to = u.id
      LEFT JOIN (SELECT DISTINCT ON (lead_id) lead_id, created_at, user_id, note
                 FROM attempts WHERE status = 'converted' ORDER BY lead_id, created_at DESC) conv_attempt ON conv_attempt.lead_id = l.id
      LEFT JOIN users conv_caller ON conv_attempt.user_id = conv_caller.id
      ${where}
      ORDER BY conv_attempt.created_at DESC
      LIMIT $${idx++} OFFSET $${idx++}`;

    const dataParams = [...params, parseInt(limit), (parseInt(page) - 1) * parseInt(limit)];

    const [dataResult, countResult] = await Promise.all([
      query(dataSql, dataParams),
      query(countSql, params)
    ]);

    res.json({ rows: dataResult.rows, total: parseInt(countResult.rows[0].total), page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Overall report - all agents summary (manager/admin only)
router.get("/overall", requireRole("super_admin", "manager", "team_leader", "auditor"), requirePermission("view_reports"), async (req, res) => {
  const { date_from, date_to, branch_id } = req.query;
  const from = date_from || new Date().toISOString().split("T")[0];
  const to = date_to || from;
  try {
    let sql = `
      SELECT
        u.id, u.name as agent_name,
        COUNT(a.id) as total_calls,
        COUNT(CASE WHEN a.status IN ('interested','converted','callback') THEN 1 END) as connected,
        COUNT(CASE WHEN a.status = 'converted' THEN 1 END) as converted,
        COUNT(CASE WHEN a.status = 'interested' THEN 1 END) as interested,
        COUNT(CASE WHEN a.status = 'callback' THEN 1 END) as callback_count,
        COUNT(CASE WHEN a.status = 'not_answered' THEN 1 END) as not_answered,
        COUNT(CASE WHEN a.status = 'busy' THEN 1 END) as busy,
        COUNT(CASE WHEN a.status = 'do_not_call' THEN 1 END) as dnc_count,
        COUNT(CASE WHEN a.status = 'not_interested' THEN 1 END) as not_interested,
        COUNT(CASE WHEN a.call_duration_seconds > 180 THEN 1 END) as late_responses,
        COALESCE(AVG(a.call_duration_seconds), 0) as avg_duration_seconds,
        COUNT(CASE WHEN l.already_package ILIKE 'etisalat' THEN 1 END) as etisalat_count,
        COUNT(CASE WHEN l.already_package ILIKE 'du' THEN 1 END) as du_count,
        COUNT(CASE WHEN loc.package = 'INZONE' THEN 1 END) as inzone_count,
        COUNT(CASE WHEN loc.package = 'TAWN' THEN 1 END) as tawn_count,
        COUNT(CASE WHEN loc.package = 'FNE' THEN 1 END) as fne_count
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id
        AND DATE(a.created_at) >= $1 AND DATE(a.created_at) <= $2
      LEFT JOIN leads l ON a.lead_id = l.id
      LEFT JOIN (SELECT zone_name, building, MAX(package) as package FROM locations WHERE package IS NOT NULL GROUP BY zone_name, building) loc ON l.zone_name = loc.zone_name AND l.area = loc.building
      WHERE u.role = 'agent' AND u.active = true`;
    const params = [from, to];
    let idx = 3;
    if (branch_id) {
      sql += ` AND u.branch_id = $${idx++}`;
      params.push(branch_id);
    }
    sql += ` GROUP BY u.id, u.name ORDER BY total_calls DESC`;
    const { rows } = await query(sql, params);

    const summary = {
      total_calls: rows.reduce((s, r) => s + parseInt(r.total_calls), 0),
      connected: rows.reduce((s, r) => s + parseInt(r.connected), 0),
      converted: rows.reduce((s, r) => s + parseInt(r.converted), 0),
      interested: rows.reduce((s, r) => s + parseInt(r.interested), 0),
      dnc_count: rows.reduce((s, r) => s + parseInt(r.dnc_count), 0),
      not_answered: rows.reduce((s, r) => s + parseInt(r.not_answered), 0),
      busy: rows.reduce((s, r) => s + parseInt(r.busy), 0),
      etisalat_count: rows.reduce((s, r) => s + parseInt(r.etisalat_count), 0),
      du_count: rows.reduce((s, r) => s + parseInt(r.du_count), 0),
      inzone_count: rows.reduce((s, r) => s + parseInt(r.inzone_count), 0),
      tawn_count: rows.reduce((s, r) => s + parseInt(r.tawn_count), 0),
      fne_count: rows.reduce((s, r) => s + parseInt(r.fne_count), 0)
    };

    res.json({ agents: rows, summary, date_from: from, date_to: to });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
