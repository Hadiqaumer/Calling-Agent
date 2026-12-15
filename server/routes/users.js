const express = require("express");
const bcrypt = require("bcryptjs");
const { query } = require("../db/postgres");
const config = require("../config");
const { validatePassword } = require("../utils/security");
const { authenticate, requireRole, clearUserSessionCache } = require("../middleware/auth");
const { PERMISSION_CATALOG, sanitizePermissions, normalizePermissions } = require("../utils/permissions");
const router = express.Router();
const validRoles = new Set(["super_admin", "manager", "team_leader", "agent", "auditor", "hr"]);

router.use(authenticate);

router.get("/permission-catalog", requireRole("super_admin"), async (req, res) => {
  res.json(PERMISSION_CATALOG);
});

router.get("/", requireRole("super_admin", "manager", "team_leader", "auditor"), async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT u.id, u.name, u.email, u.role, u.active, u.totp_enabled, u.last_login_at, u.created_at, u.branch_id, u.permissions, b.name as branch_name
       FROM users u
       LEFT JOIN branches b ON u.branch_id = b.id
       ORDER BY u.created_at DESC`
    );
    const isSuper = req.user.role === "super_admin";
    res.json(rows.map(u => ({ ...u, permissions: isSuper ? normalizePermissions(u.permissions) : {} })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/", requireRole("super_admin"), async (req, res) => {
  const { name, email, password, role, branch_id, permissions } = req.body;
  if (!name || !email || !password || !role) return res.status(400).json({ error: "All fields required" });
  if (!validRoles.has(role)) return res.status(400).json({ error: "Invalid user role" });

  const cleanPermissions = sanitizePermissions(permissions);
  if (cleanPermissions === null) return res.status(400).json({ error: "Invalid permissions" });

  const errors = validatePassword(password);
  if (errors.length > 0) return res.status(400).json({ error: errors.join(", ") });

  try {
    const hash = await bcrypt.hash(password, config.bcrypt.rounds);
    const { rows } = await query(
      "INSERT INTO users (name, email, password_hash, role, branch_id, permissions) VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id, name, email, role, active, branch_id, permissions",
      [name, email.toLowerCase().trim(), hash, role, branch_id || null, JSON.stringify(cleanPermissions || {})]
    );
    res.json({ ...rows[0], permissions: normalizePermissions(rows[0].permissions) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Email already exists" });
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", requireRole("super_admin"), async (req, res) => {
  const { name, email, role, active, password, branch_id, permissions } = req.body;
  if (role && !validRoles.has(role)) return res.status(400).json({ error: "Invalid user role" });
  const cleanPermissions = sanitizePermissions(permissions);
  if (cleanPermissions === null) return res.status(400).json({ error: "Invalid permissions" });

  const updates = [];
  const params = [];
  let idx = 1;

  if (name) { updates.push(`name = $${idx++}`); params.push(name); }
  if (email) { updates.push(`email = $${idx++}`); params.push(email.toLowerCase().trim()); }
  if (role) { updates.push(`role = $${idx++}`); params.push(role); }
  if (active !== undefined) { updates.push(`active = $${idx++}`); params.push(active); }
  if (branch_id !== undefined) { updates.push(`branch_id = $${idx++}`); params.push(branch_id || null); }
  if (cleanPermissions !== undefined) { updates.push(`permissions = $${idx++}::jsonb`); params.push(JSON.stringify(cleanPermissions)); }
  if (password) {
    const errors = validatePassword(password);
    if (errors.length > 0) return res.status(400).json({ error: errors.join(", ") });
    const hash = await bcrypt.hash(password, config.bcrypt.rounds);
    updates.push(`password_hash = $${idx++}`); params.push(hash);
  }

  if (updates.length === 0) return res.status(400).json({ error: "Nothing to update" });
  params.push(req.params.id);

  try {
    const { rowCount } = await query(`UPDATE users SET ${updates.join(", ")} WHERE id = $${idx}`, params);
    clearUserSessionCache(req.params.id);
    res.json({ updated: rowCount });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Email already exists" });
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", requireRole("super_admin"), async (req, res) => {
  if (req.params.id === req.user.id) {
    return res.status(400).json({ error: "You cannot delete your own account" });
  }
  try {
    const { rowCount } = await query("DELETE FROM users WHERE id = $1", [req.params.id]);
    clearUserSessionCache(req.params.id);
    res.json({ deleted: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
