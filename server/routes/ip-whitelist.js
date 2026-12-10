const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const { invalidateIpCache } = require("../utils/security");
const router = express.Router();

router.use(authenticate);

router.get("/", requireRole("super_admin"), async (req, res) => {
  try {
    const { rows } = await query("SELECT * FROM ip_whitelist ORDER BY created_at DESC");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/", requireRole("super_admin"), async (req, res) => {
  const { ip_address, description } = req.body;
  if (!ip_address) return res.status(400).json({ error: "IP address required" });
  try {
    const { rows } = await query(
      "INSERT INTO ip_whitelist (ip_address, description) VALUES ($1, $2) RETURNING *",
      [ip_address, description || ""]
    );
    invalidateIpCache();
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", requireRole("super_admin"), async (req, res) => {
  const { active } = req.body;
  try {
    const { rowCount } = await query("UPDATE ip_whitelist SET active = $1 WHERE id = $2", [active, req.params.id]);
    invalidateIpCache();
    res.json({ updated: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", requireRole("super_admin"), async (req, res) => {
  try {
    const { rowCount } = await query("DELETE FROM ip_whitelist WHERE id = $1", [req.params.id]);
    invalidateIpCache();
    res.json({ deleted: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
