const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

router.get("/", requireRole("super_admin", "manager", "auditor"), async (req, res) => {
  const { status, page = 1, limit = 50 } = req.query;
  let sql = `SELECT a.*, u.name as user_name
             FROM security_alerts a
             LEFT JOIN users u ON a.user_id = u.id
             WHERE 1=1`;
  const params = [];
  let idx = 1;

  if (status) { sql += ` AND a.status = $${idx++}`; params.push(status); }

  sql += ` ORDER BY a.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
  params.push(parseInt(limit), (parseInt(page) - 1) * parseInt(limit));

  try {
    const { rows } = await query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", requireRole("super_admin", "manager", "auditor"), async (req, res) => {
  const { status } = req.body;
  if (!status) return res.status(400).json({ error: "Status required" });
  try {
    const { rowCount } = await query(
      "UPDATE security_alerts SET status = $1, resolved_at = CASE WHEN $1 != 'open' THEN NOW() ELSE NULL END WHERE id = $2",
      [status, req.params.id]
    );
    res.json({ updated: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
