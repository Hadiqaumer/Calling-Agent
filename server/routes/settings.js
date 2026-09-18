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

router.put("/", async (req, res) => {
  const { maxRevealsPerHour, watermark, allowCopyButton, customStatuses, customPackages } = req.body;
  const isManagerOrAdmin = ["super_admin", "manager"].includes(req.user.role);
  
  try {
    if (isManagerOrAdmin && maxRevealsPerHour !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["maxRevealsPerHour", String(maxRevealsPerHour)]);
    }
    if (isManagerOrAdmin && watermark !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["watermark", String(watermark)]);
    }
    if (isManagerOrAdmin && allowCopyButton !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["allowCopyButton", String(allowCopyButton)]);
    }
    
    // Agents and others can update custom statuses/packages
    if (customStatuses !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["customStatuses", JSON.stringify(customStatuses)]);
    }
    if (customPackages !== undefined) {
      await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", ["customPackages", JSON.stringify(customPackages)]);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
