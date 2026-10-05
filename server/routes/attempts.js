const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const { getClientIp } = require("../utils/security");
const router = express.Router();

function emit(io, event, data) {
  if (io) io.emit(event, data);
}

async function logAudit(userId, action, leadId, detail, ip, userAgent) {
  await query(
    "INSERT INTO audit_logs (user_id, action, lead_id, detail, ip_address, user_agent) VALUES ($1, $2, $3, $4, $5, $6)",
    [userId, action, leadId, detail, ip, userAgent]
  );
}

async function addAlert(severity, userId, message) {
  await query(
    "INSERT INTO security_alerts (severity, user_id, message) VALUES ($1, $2, $3)",
    [severity, userId, message]
  );
}

router.use(authenticate);

router.post("/", requireRole("super_admin", "manager", "team_leader", "agent"), async (req, res) => {
  const user = req.user;
  const { lead_id, status, name, note, callback_at, area, zone_name, already_package, package_name } = req.body;
  if (!lead_id || !status) return res.status(400).json({ error: "lead_id and status required" });

  try {
    const { rows: leadRows } = await query(
      "SELECT * FROM leads WHERE id = $1 AND locked_by = $2 AND status = 'locked'",
      [lead_id, user.id]
    );
    if (leadRows.length === 0) return res.status(403).json({ error: "Lead not locked by you" });
    const lead = leadRows[0];

    // Calculate call duration from lead call_start_at
    let callDurationSeconds = 0;
    let callStartAt = null;
    if (lead.call_start_at) {
      callStartAt = new Date(lead.call_start_at);
      callDurationSeconds = Math.floor((Date.now() - callStartAt.getTime()) / 1000);
    }

    // Check fast status risk
    const { rows: revealRows } = await query(
      `SELECT created_at FROM audit_logs
       WHERE user_id = $1 AND lead_id = $2 AND action = 'number_revealed'
       ORDER BY created_at DESC LIMIT 1`,
      [user.id, lead_id]
    );
    if (revealRows.length > 0) {
      const seconds = (Date.now() - new Date(revealRows[0].created_at).getTime()) / 1000;
      if (seconds < 5) {
        await addAlert("warning", user.id, `${user.name} submitted status ${seconds.toFixed(1)}s after reveal`);
      }
    }

    // Check late response (> 3 minutes)
    if (callDurationSeconds > 180) {
      await addAlert("warning", user.id, `${user.name} late response: ${Math.floor(callDurationSeconds / 60)}m ${callDurationSeconds % 60}s on lead ${lead_id}`);
    }

    // Status transition logic
    let newStatus = lead.status;
    let visibleAt = new Date();
    let assignedTo = user.id;

    switch (status) {
      case "not_answered":
        newStatus = "retry_scheduled";
        assignedTo = user.id;
        // 4 attempts tak: 2-2 ghante baad retry
        visibleAt = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2 hours
        break;
      case "busy":
        newStatus = "retry_scheduled";
        assignedTo = user.id;
        visibleAt = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2 hours
        break;
      case "callback":
        newStatus = "callback_scheduled";
        assignedTo = user.id;
        visibleAt = callback_at ? new Date(callback_at) : new Date(Date.now() + 60 * 60 * 1000);
        break;
      case "interested":
        newStatus = "interested";   // interested hi rakho taake Enquiry page mein dikhay
        assignedTo = user.id;
        break;
      case "converted":
        newStatus = "converted";
        assignedTo = user.id;
        break;
      case "do_not_call":
        newStatus = "do_not_call";
        assignedTo = null;
        break;
      default:
        newStatus = "closed";
        assignedTo = null;
    }

    // Enforce max 4 attempts per lead - if exceeded, close it
    const newAttemptCount = lead.attempts + 1;
    if (newAttemptCount >= 4 && !["converted", "do_not_call", "interested", "callback"].includes(status)) {
      newStatus = "closed";
      assignedTo = null;
    }

    await query(
      `UPDATE leads SET status = $1, assigned_to = $2, locked_by = NULL, locked_until = NULL,
       revealed = false, last_note = $3, attempts = attempts + 1, visible_at = $4, call_start_at = NULL, area = COALESCE($6, area), zone_name = COALESCE($7, zone_name), already_package = COALESCE($8, already_package), package_name = COALESCE($9, package_name), name = COALESCE($10, name) WHERE id = $5`,
      [newStatus, assignedTo, note || "", visibleAt, lead_id, area || null, zone_name || null, already_package || null, package_name || null, name || null]
    );

    await query(
      "INSERT INTO attempts (lead_id, user_id, status, note, callback_at, call_start_at, call_duration_seconds) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [lead_id, user.id, status, note || "", callback_at || null, callStartAt, callDurationSeconds]
    );

    await logAudit(user.id, "status_submitted", lead_id, `Status: ${status}`, getClientIp(req), req.headers["user-agent"]);
    emit(req.app.get("io"), "status_updated", { 
      leadId: lead_id, 
      userId: user.id, 
      agentName: user.name,
      status, 
      newStatus,
      leadPhone: lead.phone,
      leadName: name || lead.name || "",
      area: area || lead.area || "",
      packageName: package_name || lead.package_name || ""
    });

    res.json({ success: true, newStatus });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/", async (req, res) => {
  const { lead_id, user_id, page = 1, limit = 50 } = req.query;
  let sql = `SELECT a.*, u.name as user_name, l.phone as lead_phone
             FROM attempts a
             LEFT JOIN users u ON a.user_id = u.id
             LEFT JOIN leads l ON a.lead_id = l.id
             WHERE 1=1`;
  const params = [];
  let idx = 1;

  if (lead_id) { sql += ` AND a.lead_id = $${idx++}`; params.push(lead_id); }
  if (user_id) { sql += ` AND a.user_id = $${idx++}`; params.push(user_id); }

  sql += ` ORDER BY a.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
  params.push(parseInt(limit), (parseInt(page) - 1) * parseInt(limit));

  try {
    const { rows } = await query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
