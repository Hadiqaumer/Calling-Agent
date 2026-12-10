const express = require("express");
const { query, getClient } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const { getClientIp } = require("../utils/security");

const router = express.Router();
const callDeskRoles = ["super_admin", "manager", "team_leader", "agent"];
const allowedReasons = new Set(["break", "meal", "prayer", "meeting", "technical_issue", "personal", "other"]);
const pauseReasonLabels = {
  break: "Break",
  meal: "Meal / lunch",
  prayer: "Prayer",
  meeting: "Meeting / training",
  technical_issue: "Technical issue",
  personal: "Personal",
  other: "Other purpose"
};
const pauseNotificationRoles = ["super_admin", "manager", "team_leader", "hr"];
const requireCallDeskRole = requireRole(...callDeskRoles);

router.use(authenticate);

router.get("/current", requireCallDeskRole, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, reason, reason_detail, paused_at
       FROM agent_pauses
       WHERE user_id = $1 AND resumed_at IS NULL
       LIMIT 1`,
      [req.user.id]
    );
    res.json(rows[0] || null);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/pause", requireCallDeskRole, async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  const reasonDetail = typeof req.body?.reason_detail === "string" ? req.body.reason_detail.trim() : "";
  if (!allowedReasons.has(reason)) {
    return res.status(400).json({ error: "Select a valid pause reason" });
  }
  if (reason === "other" && !reasonDetail) {
    return res.status(400).json({ error: "Describe the other pause reason" });
  }
  if (reasonDetail.length > 500) {
    return res.status(400).json({ error: "Pause details must be 500 characters or fewer" });
  }

  let client;
  let transactionOpen = false;
  try {
    client = await getClient();
    await client.query("BEGIN");
    transactionOpen = true;
    const { rows } = await client.query(
      `INSERT INTO agent_pauses (user_id, reason, reason_detail)
       VALUES ($1, $2, $3)
       RETURNING id, reason, reason_detail, paused_at`,
      [req.user.id, reason, reasonDetail || null]
    );
    const pause = rows[0];
    await client.query(
      `INSERT INTO audit_logs (user_id, action, detail, ip_address, user_agent)
       VALUES ($1, 'agent_pause_started', $2, $3, $4)`,
      [
        req.user.id,
        `Reason: ${reason}${reasonDetail ? ` — ${reasonDetail}` : ""}`,
        getClientIp(req),
        req.headers["user-agent"] || null
      ]
    );
    await client.query("COMMIT");
    transactionOpen = false;
    const io = req.app.get("io");
    if (io) {
      io.to(pauseNotificationRoles.map(role => `role:${role}`)).emit("agent_pause_alert", {
        message: `${req.user.name} paused call timers. Reason: ${pauseReasonLabels[reason]}${reasonDetail ? ` — ${reasonDetail}` : ""}`
      });
    }
    res.status(201).json(pause);
  } catch (error) {
    if (client && transactionOpen) await client.query("ROLLBACK");
    if (error.code === "23505") {
      return res.status(409).json({ error: "You already have an active pause" });
    }
    res.status(500).json({ error: error.message });
  } finally {
    if (client) client.release();
  }
});

router.post("/resume", requireCallDeskRole, async (req, res) => {
  let client;
  let transactionOpen = false;
  try {
    client = await getClient();
    await client.query("BEGIN");
    transactionOpen = true;
    const { rows: activeRows } = await client.query(
      `SELECT id, reason, reason_detail, paused_at
       FROM agent_pauses
       WHERE user_id = $1 AND resumed_at IS NULL
       FOR UPDATE`,
      [req.user.id]
    );
    if (!activeRows.length) {
      await client.query("ROLLBACK");
      transactionOpen = false;
      return res.status(409).json({ error: "There is no active pause to resume" });
    }

    const activePause = activeRows[0];
    const { rows } = await client.query(
      `UPDATE agent_pauses
       SET resumed_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING id, reason, reason_detail, paused_at, resumed_at,
         GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - paused_at))))::int AS duration_seconds`,
      [activePause.id]
    );
    const pause = rows[0];
    await client.query(
      `INSERT INTO audit_logs (user_id, action, detail, ip_address, user_agent)
       VALUES ($1, 'agent_pause_ended', $2, $3, $4)`,
      [
        req.user.id,
        `Reason: ${pause.reason}${pause.reason_detail ? ` — ${pause.reason_detail}` : ""}; duration: ${pause.duration_seconds} seconds`,
        getClientIp(req),
        req.headers["user-agent"] || null
      ]
    );
    await client.query("COMMIT");
    transactionOpen = false;
    res.json(pause);
  } catch (error) {
    if (client && transactionOpen) await client.query("ROLLBACK");
    res.status(500).json({ error: error.message });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
