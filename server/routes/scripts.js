const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");

const router = express.Router();

// All authenticated users can view scripts (agents included).
router.use(authenticate);
// Write operations are restricted to admin/manager/team_leader/hr.
const scriptManageRoles = ["super_admin", "manager", "team_leader", "hr"];
const requireScriptManage = requireRole(...scriptManageRoles);

function validateScriptInput(body) {
  const title = String(body.title || "").trim();
  const content = String(body.content || "").trim();
  const category = String(body.category || "general").trim();
  if (!title) throw new Error("Title is required");
  if (!content) throw new Error("Script content is required");
  if (title.length > 255) throw new Error("Title must be 255 characters or fewer");
  if (category.length > 100) throw new Error("Category must be 100 characters or fewer");
  if (content.length > 10000) throw new Error("Script content must be 10000 characters or fewer");
  return { title, content, category };
}

router.get("/", async (req, res) => {
  try {
    const { category, active } = req.query;
    let sql = `SELECT id, title, content, category, active, created_by,
                      created_at, updated_at
               FROM call_scripts`;
    const params = [];
    const conditions = [];
    if (category) {
      conditions.push(`category = $${params.length + 1}`);
      params.push(category);
    }
    if (active !== undefined) {
      conditions.push(`active = $${params.length + 1}`);
      params.push(active === "true");
    }
    if (conditions.length) sql += " WHERE " + conditions.join(" AND ");
    sql += " ORDER BY active DESC, category ASC, title ASC";
    const { rows } = await query(sql, params);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/", requireScriptManage, async (req, res) => {
  try {
    const { title, content, category } = validateScriptInput(req.body);
    const { rows } = await query(
      `INSERT INTO call_scripts (title, content, category, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, title, content, category, active, created_by, created_at, updated_at`,
      [title, content, category, req.user.id]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put("/:id", requireScriptManage, async (req, res) => {
  try {
    const { title, content, category } = validateScriptInput(req.body);
    const { rowCount, rows } = await query(
      `UPDATE call_scripts
       SET title = $1, content = $2, category = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $4
       RETURNING id, title, content, category, active, created_by, created_at, updated_at`,
      [title, content, category, req.params.id]
    );
    if (!rowCount) return res.status(404).json({ error: "Script not found" });
    res.json(rows[0]);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.patch("/:id/toggle", requireScriptManage, async (req, res) => {
  try {
    const { active } = req.body;
    if (typeof active !== "boolean") {
      return res.status(400).json({ error: "active must be a boolean" });
    }
    const { rowCount, rows } = await query(
      `UPDATE call_scripts
       SET active = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING id, title, content, category, active, created_by, created_at, updated_at`,
      [active, req.params.id]
    );
    if (!rowCount) return res.status(404).json({ error: "Script not found" });
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/:id", requireScriptManage, async (req, res) => {
  try {
    const { rowCount } = await query("DELETE FROM call_scripts WHERE id = $1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Script not found" });
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
