const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/", async (req, res) => {
  try {
    const { rows } = await query("SELECT * FROM branches ORDER BY name");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/", requireRole("super_admin", "manager"), async (req, res) => {
  const { name, location } = req.body;
  if (!name) return res.status(400).json({ error: "Branch name is required" });
  try {
    const { rows } = await query(
      "INSERT INTO branches (name, location) VALUES ($1, $2) RETURNING *",
      [name, location || ""]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", requireRole("super_admin", "manager"), async (req, res) => {
  const { name, location, active } = req.body;
  const updates = [];
  const params = [];
  let idx = 1;

  if (name !== undefined) { updates.push(`name = $${idx++}`); params.push(name); }
  if (location !== undefined) { updates.push(`location = $${idx++}`); params.push(location); }
  if (active !== undefined) { updates.push(`active = $${idx++}`); params.push(active); }

  if (updates.length === 0) return res.status(400).json({ error: "Nothing to update" });
  params.push(req.params.id);

  try {
    const { rowCount } = await query(`UPDATE branches SET ${updates.join(", ")} WHERE id = $${idx}`, params);
    res.json({ updated: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", requireRole("super_admin"), async (req, res) => {
  try {
    const { rowCount } = await query("DELETE FROM branches WHERE id = $1", [req.params.id]);
    res.json({ deleted: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
