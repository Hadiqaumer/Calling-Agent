const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");

const router = express.Router();

router.use(authenticate);

router.post("/", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  const { leadId, agentName, leadName, leadPhone, area, packageName, actionTaken } = req.body;
  try {
    const { rows } = await query(
      `INSERT INTO submitted_enquiries (lead_id, agent_name, lead_name, lead_phone, area, package_name, action_taken)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [leadId || null, agentName, leadName, leadPhone, area, packageName, actionTaken]
    );
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT * FROM submitted_enquiries ORDER BY created_at DESC LIMIT 500`
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  try {
    await query(`DELETE FROM submitted_enquiries`);
    res.json({ message: "Cleared all submitted enquiries" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
