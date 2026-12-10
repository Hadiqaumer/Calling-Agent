const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");

const router = express.Router();
const notesRoles = ["super_admin", "manager", "team_leader", "hr", "agent"];

router.use(authenticate, requireRole(...notesRoles));

async function listNotes(userId, limit) {
  const { rows } = await query(
    `SELECT id, content, created_at
     FROM personal_notes
     WHERE user_id = $1
     ORDER BY created_at DESC${limit ? " LIMIT $2" : ""}`,
    limit ? [userId, limit] : [userId]
  );
  return rows;
}

router.get("/latest", async (req, res) => {
  try {
    res.json(await listNotes(req.user.id, 3));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/", async (req, res) => {
  try {
    res.json(await listNotes(req.user.id));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/", async (req, res) => {
  const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
  if (!content) return res.status(400).json({ error: "Note cannot be empty" });
  if (content.length > 5000) return res.status(400).json({ error: "Note must be 5000 characters or fewer" });

  try {
    const { rows } = await query(
      `INSERT INTO personal_notes (user_id, content)
       VALUES ($1, $2)
       RETURNING id, content, created_at`,
      [req.user.id, content]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const { rowCount } = await query(
      "DELETE FROM personal_notes WHERE id = $1 AND user_id = $2",
      [req.params.id, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: "Note not found" });
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
