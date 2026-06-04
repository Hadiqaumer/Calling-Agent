const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/", async (req, res) => {
  try {
    const { rows } = await query("SELECT key, value FROM settings");
    const settings = {};
    rows.forEach(r => { settings[r.key] = r.value; });
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/", requireRole("super_admin", "manager"), async (req, res) => {
  const { maxRevealsPerHour, watermark, allowCopyButton } = req.body;
  try {
    if (maxRevealsPerHour !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["maxRevealsPerHour", String(maxRevealsPerHour)]);
    }
    if (watermark !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["watermark", String(watermark)]);
    }
    if (allowCopyButton !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["allowCopyButton", String(allowCopyButton)]);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
