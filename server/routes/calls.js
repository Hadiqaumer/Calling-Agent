const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requirePermission } = require("../middleware/auth");
const { getOnlineUserIds } = require("../utils/calls");

const router = express.Router();
router.use(authenticate);

// Everyone (admin, manager, HR, team leader, agent) can call anyone from
// the directory. Online status comes from live socket presence.
router.get("/directory", requirePermission("make_calls"), async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, name, email, role, branch_id
         FROM users
        WHERE active = true AND id <> $1
        ORDER BY role, name`,
      [req.user.id]
    );
    const online = new Set(getOnlineUserIds());
    res.json(rows.map(user => ({ ...user, online: online.has(user.id) })));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/history", async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT cl.id, cl.status, cl.started_at, cl.answered_at, cl.ended_at, cl.duration_seconds,
              cl.caller_id, cl.callee_id,
              u1.name AS caller_name, u1.role AS caller_role,
              u2.name AS callee_name, u2.role AS callee_role
         FROM call_logs cl
         JOIN users u1 ON u1.id = cl.caller_id
         JOIN users u2 ON u2.id = cl.callee_id
        WHERE cl.caller_id = $1 OR cl.callee_id = $1
        ORDER BY cl.started_at DESC
        LIMIT 50`,
      [req.user.id]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
