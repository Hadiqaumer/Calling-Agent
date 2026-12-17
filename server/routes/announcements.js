const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requirePermission } = require("../middleware/auth");

const router = express.Router();
router.use(authenticate);

const PRIORITIES = ["normal", "important", "urgent"];
const GLOBAL_ROLES = ["super_admin", "hr"]; // may target any branch / all branches
const requireManage = requirePermission("manage_announcements");

const isGlobal = (user) => GLOBAL_ROLES.includes(user.role) || !user.branch_id;

function notifyAgents(req) {
  try { req.app.get("io")?.to("role:agent").emit("announcements_changed"); } catch (_) { /* realtime is best effort */ }
}

async function validate(body, user, { creating }) {
  const title = String(body.title || "").trim();
  const message = String(body.message || "").trim();
  const priority = PRIORITIES.includes(body.priority) ? body.priority : "normal";
  if (!title) throw new Error("Title is required");
  if (title.length > 160) throw new Error("Title must be 160 characters or fewer");
  if (!message) throw new Error("Message is required");
  if (message.length > 2000) throw new Error("Message must be 2000 characters or fewer");

  const startsAt = new Date(body.startsAt);
  const endsAt = new Date(body.endsAt);
  if (Number.isNaN(startsAt.getTime())) throw new Error("Choose a valid start date and time");
  if (Number.isNaN(endsAt.getTime())) throw new Error("Choose a valid end date and time");
  if (endsAt <= startsAt) throw new Error("End time must be after the start time");
  if (creating && endsAt <= new Date()) throw new Error("End time is already in the past");

  // Branch managers / team leaders can only post to their own branch.
  let branchId = null;
  if (!isGlobal(user)) branchId = user.branch_id;
  else if (body.branchId) {
    const { rows } = await query("SELECT id FROM branches WHERE id = $1", [String(body.branchId)]);
    if (!rows.length) throw new Error("Selected branch was not found");
    branchId = rows[0].id;
  }
  const active = body.active === undefined ? true : body.active === true;
  return { title, message, priority, startsAt, endsAt, branchId, active };
}

// ---- Agent-facing: what should pop up on my screen right now?
router.get("/active", async (req, res) => {
  try {
    const user = req.user;
    const serverNow = new Date().toISOString();
    if (user.role !== "agent") return res.json({ serverNow, announcements: [] });
    const { rows } = await query(
      `SELECT a.id, a.title, a.message, a.priority, a.starts_at, a.ends_at, u.name AS author
         FROM announcements a
         LEFT JOIN users u ON u.id = a.created_by
        WHERE a.active = true AND NOW() >= a.starts_at AND NOW() < a.ends_at
          AND (a.branch_id IS NULL OR a.branch_id = $1)
          AND NOT EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = a.id AND r.user_id = $2)
        ORDER BY CASE a.priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END, a.starts_at DESC
        LIMIT 10`,
      [user.branch_id || null, user.id]
    );
    // Next moment the list can change on its own (a start or an end), so the
    // browser can refresh exactly then instead of waiting for the next poll.
    const next = await query(
      `SELECT MIN(t) AS next_change FROM (
         SELECT starts_at AS t FROM announcements WHERE active = true AND starts_at > NOW() AND (branch_id IS NULL OR branch_id = $1)
         UNION ALL
         SELECT ends_at AS t FROM announcements WHERE active = true AND ends_at > NOW() AND starts_at <= NOW() AND (branch_id IS NULL OR branch_id = $1)
       ) x`, [user.branch_id || null]);
    res.json({ serverNow, nextChangeAt: next.rows[0].next_change, announcements: rows.map(r => ({
      id: r.id, title: r.title, message: r.message, priority: r.priority,
      startsAt: r.starts_at, endsAt: r.ends_at, author: r.author || null
    })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/read", async (req, res) => {
  try {
    const user = req.user;
    const { rows } = await query(
      `SELECT id FROM announcements WHERE id = $1 AND active = true AND (branch_id IS NULL OR branch_id = $2)`,
      [req.params.id, user.branch_id || null]
    );
    if (!rows.length) return res.status(404).json({ error: "Announcement not found" });
    await query(
      `INSERT INTO announcement_reads (announcement_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [req.params.id, user.id]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Managers: list / create / edit / delete
router.get("/", requireManage, async (req, res) => {
  try {
    const user = req.user;
    const params = [];
    let scope = "";
    if (!isGlobal(user)) {
      params.push(user.branch_id, user.id);
      scope = "WHERE (a.branch_id = $1 OR a.created_by = $2)";
    }
    const { rows } = await query(
      `SELECT a.id, a.title, a.message, a.priority, a.starts_at, a.ends_at, a.active, a.branch_id,
              b.name AS branch_name, u.name AS author, a.created_by, a.created_at,
              CASE WHEN NOT a.active THEN 'disabled'
                   WHEN NOW() < a.starts_at THEN 'scheduled'
                   WHEN NOW() >= a.ends_at THEN 'expired'
                   ELSE 'live' END AS status,
              (SELECT COUNT(*)::int FROM announcement_reads r WHERE r.announcement_id = a.id) AS read_count,
              (SELECT COUNT(*)::int FROM users ag WHERE ag.role = 'agent' AND ag.active = true
                  AND (a.branch_id IS NULL OR ag.branch_id = a.branch_id)) AS audience
         FROM announcements a
         LEFT JOIN branches b ON b.id = a.branch_id
         LEFT JOIN users u ON u.id = a.created_by
         ${scope}
        ORDER BY CASE WHEN a.active AND NOW() >= a.starts_at AND NOW() < a.ends_at THEN 0
                      WHEN a.active AND NOW() < a.starts_at THEN 1 ELSE 2 END,
                 a.starts_at DESC
        LIMIT 200`, params);
    res.json({ announcements: rows.map(r => ({
      id: r.id, title: r.title, message: r.message, priority: r.priority,
      startsAt: r.starts_at, endsAt: r.ends_at, active: r.active, status: r.status,
      branchId: r.branch_id, branchName: r.branch_name, author: r.author,
      readCount: r.read_count, audience: r.audience, createdAt: r.created_at
    })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function loadEditable(id, user) {
  const { rows } = await query("SELECT id, branch_id, created_by FROM announcements WHERE id = $1", [id]);
  if (!rows.length) return { error: [404, "Announcement not found"] };
  const a = rows[0];
  if (!isGlobal(user) && a.branch_id !== user.branch_id && a.created_by !== user.id) {
    return { error: [403, "You can only change announcements for your own branch"] };
  }
  return { row: a };
}

router.post("/", requireManage, async (req, res) => {
  try {
    const v = await validate(req.body || {}, req.user, { creating: true });
    const { rows } = await query(
      `INSERT INTO announcements (title, message, priority, starts_at, ends_at, branch_id, active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [v.title, v.message, v.priority, v.startsAt, v.endsAt, v.branchId, v.active, req.user.id]
    );
    notifyAgents(req);
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put("/:id", requireManage, async (req, res) => {
  try {
    const found = await loadEditable(req.params.id, req.user);
    if (found.error) return res.status(found.error[0]).json({ error: found.error[1] });
    const v = await validate(req.body || {}, req.user, { creating: false });
    await query(
      `UPDATE announcements SET title = $1, message = $2, priority = $3, starts_at = $4, ends_at = $5,
              branch_id = $6, active = $7, updated_at = NOW() WHERE id = $8`,
      [v.title, v.message, v.priority, v.startsAt, v.endsAt, v.branchId, v.active, req.params.id]
    );
    // An edited announcement is new information: agents who already dismissed it should see it again.
    await query("DELETE FROM announcement_reads WHERE announcement_id = $1", [req.params.id]);
    notifyAgents(req);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/:id", requireManage, async (req, res) => {
  try {
    const found = await loadEditable(req.params.id, req.user);
    if (found.error) return res.status(found.error[0]).json({ error: found.error[1] });
    await query("DELETE FROM announcements WHERE id = $1", [req.params.id]);
    notifyAgents(req);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
