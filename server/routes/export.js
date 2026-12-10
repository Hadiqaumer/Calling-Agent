const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/leads", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  const { campaign_id, status } = req.query;
  let sql = `SELECT l.phone, l.name, l.email, l.city, l.source, l.status, l.attempts, l.last_note, c.name as campaign_name, l.created_at
             FROM leads l
             LEFT JOIN campaigns c ON l.campaign_id = c.id
             WHERE 1=1`;
  const params = [];
  let idx = 1;

  if (campaign_id) { sql += ` AND l.campaign_id = $${idx++}`; params.push(campaign_id); }
  if (status) { sql += ` AND l.status = $${idx++}`; params.push(status); }

  sql += ` ORDER BY l.created_at DESC`;

  try {
    const { rows } = await query(sql, params);

    let csv = "phone,name,email,city,source,status,attempts,last_note,campaign_name,created_at\n";
    for (const r of rows) {
      csv += `${escapeCsv(r.phone)},${escapeCsv(r.name)},${escapeCsv(r.email, true)},${escapeCsv(r.city)},${escapeCsv(r.source)},${escapeCsv(r.status)},${r.attempts},${escapeCsv(r.last_note)},${escapeCsv(r.campaign_name)},${r.created_at}\n`;
    }

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="leads-export-${Date.now()}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function escapeCsv(val, preventFormula = false) {
  if (val == null) return "";
  let s = String(val);
  if (preventFormula && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

module.exports = router;
