const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/", async (req, res) => {
  try {
    const { rows } = await query("SELECT * FROM campaigns ORDER BY created_at DESC");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: "Campaign name required" });
  try {
    const { rows } = await query(
      "INSERT INTO campaigns (name) VALUES ($1) RETURNING *",
      [name]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  const { name, status } = req.body;
  const updates = [];
  const params = [];
  let idx = 1;

  if (name) { updates.push(`name = $${idx++}`); params.push(name); }
  if (status) { updates.push(`status = $${idx++}`); params.push(status); }
  if (updates.length === 0) return res.status(400).json({ error: "Nothing to update" });
  params.push(req.params.id);

  try {
    const { rowCount } = await query(`UPDATE campaigns SET ${updates.join(", ")} WHERE id = $${idx}`, params);
    res.json({ updated: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", requireRole("super_admin", "manager"), async (req, res) => {
  try {
    const { rowCount } = await query("DELETE FROM campaigns WHERE id = $1", [req.params.id]);
    res.json({ deleted: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
