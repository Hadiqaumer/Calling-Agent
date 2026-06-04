const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/", requireRole("super_admin", "manager", "auditor"), async (req, res) => {
  const { user_id, action, page = 1, limit = 100 } = req.query;
  let sql = `SELECT a.*, u.name as user_name, l.phone as lead_phone
             FROM audit_logs a
             LEFT JOIN users u ON a.user_id = u.id
             LEFT JOIN leads l ON a.lead_id = l.id
             WHERE 1=1`;
  const params = [];
  let idx = 1;

  if (user_id) { sql += ` AND a.user_id = $${idx++}`; params.push(user_id); }
  if (action) { sql += ` AND a.action = $${idx++}`; params.push(action); }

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
