const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");

const router = express.Router();
const reminderRoles = ["super_admin", "manager", "team_leader", "hr", "agent", "auditor"];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.use(authenticate, requireRole(...reminderRoles));

router.get("/due", async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE personal_reminders
       SET next_popup_at = CURRENT_TIMESTAMP + INTERVAL '30 minutes'
       WHERE user_id = $1 AND done_at IS NULL AND next_popup_at <= CURRENT_TIMESTAMP
       RETURNING id, title, description, remind_at`,
      [req.user.id]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/", async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, title, description, remind_at, done_at, created_at
       FROM personal_reminders
       WHERE user_id = $1
       ORDER BY (done_at IS NOT NULL), remind_at ASC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/", async (req, res) => {
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const remindAtValue = req.body?.remind_at;
  if (!title) return res.status(400).json({ error: "Reminder title is required" });
  if (title.length > 200) return res.status(400).json({ error: "Reminder title must be 200 characters or fewer" });
  if (description.length > 2000) return res.status(400).json({ error: "Reminder details must be 2000 characters or fewer" });
  if (typeof remindAtValue !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(remindAtValue)) {
    return res.status(400).json({ error: "Choose a valid reminder date and time" });
  }

  const remindAt = new Date(remindAtValue);
  if (Number.isNaN(remindAt.getTime()) || remindAt <= new Date()) {
    return res.status(400).json({ error: "Reminder date and time must be in the future" });
  }

  try {
    const { rows } = await query(
      `INSERT INTO personal_reminders (user_id, title, description, remind_at, next_popup_at)
       VALUES ($1, $2, $3, $4, $4)
       RETURNING id, title, description, remind_at, done_at, created_at`,
      [req.user.id, title, description, remindAt]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/:id/done", async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid reminder ID" });
  try {
    const { rows } = await query(
      `UPDATE personal_reminders
       SET done_at = COALESCE(done_at, CURRENT_TIMESTAMP)
       WHERE id = $1 AND user_id = $2
       RETURNING id, title, description, remind_at, done_at, created_at`,
      [req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Reminder not found" });
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
