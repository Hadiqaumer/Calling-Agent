const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const { query } = require("../db/postgres");
const { authenticate, requirePermission } = require("../middleware/auth");
const { hasPermission } = require("../utils/permissions");
const router = express.Router();

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 }
}).single("file");

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validStatuses = new Set(["active", "paused", "archived"]);

router.use(authenticate);

router.get("/", async (req, res) => {
  try {
    const conditions = [];
    const params = [];
    const { search, status, branch_id, date_from, date_to } = req.query || {};
    if (search && String(search).trim()) {
      params.push(`%${String(search).trim()}%`);
      conditions.push(`c.name ILIKE $${params.length}`);
    }
    if (status && validStatuses.has(status)) {
      params.push(status);
      conditions.push(`c.status = $${params.length}`);
    }
    if (branch_id && uuidPattern.test(branch_id)) {
      params.push(branch_id);
      conditions.push(`c.branch_id = $${params.length}`);
    }
    if (date_from && /^\d{4}-\d{2}-\d{2}$/.test(date_from)) {
      params.push(date_from);
      conditions.push(`c.created_at >= $${params.length}::date`);
    }
    if (date_to && /^\d{4}-\d{2}-\d{2}$/.test(date_to)) {
      params.push(date_to);
      conditions.push(`c.created_at < ($${params.length}::date + INTERVAL '1 day')`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const { rows } = await query(
      `SELECT c.*, b.name as branch_name, COALESCE(lc.cnt, 0)::int as lead_count
       FROM campaigns c
       LEFT JOIN branches b ON c.branch_id = b.id
       LEFT JOIN (SELECT campaign_id, COUNT(*)::int AS cnt FROM leads WHERE campaign_id IS NOT NULL GROUP BY campaign_id) lc ON lc.campaign_id = c.id
       ${where} ORDER BY c.created_at DESC`,
      params
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const leadStatuses = new Set(["new", "locked", "retry_scheduled", "callback_scheduled", "in_progress", "converted", "closed", "do_not_call", "invalid", "interested"]);

function canViewCampaignLeads(req, res, next) {
  if (req.user.role === "super_admin" || hasPermission(req.user, "view_data") || hasPermission(req.user, "manage_campaigns") || hasPermission(req.user, "export_campaigns") || hasPermission(req.user, "import_campaigns")) {
    return next();
  }
  return res.status(403).json({ error: "Permission denied: campaign leads dekhne ki ijazat nahi" });
}

async function listCampaignLeads(req, res) {
  const campaignId = req.params.id || (req.query.campaign_id ? String(req.query.campaign_id) : null);
  if (campaignId && !uuidPattern.test(campaignId)) return res.status(400).json({ error: "Invalid campaign id" });

  const page = Math.max(1, parseInt(req.query.page || "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || "20", 10) || 20));
  const search = String(req.query.search || "").trim();
  const status = String(req.query.status || "").trim();
  const phone = String(req.query.phone || "").trim();
  const name = String(req.query.name || "").trim();
  const city = String(req.query.city || "").trim();
  const assignedTo = req.query.assigned_to && uuidPattern.test(String(req.query.assigned_to)) ? String(req.query.assigned_to) : null;
  const minAttemptsRaw = parseInt(req.query.min_attempts || "", 10);
  const maxAttemptsRaw = parseInt(req.query.max_attempts || "", 10);
  const minAttempts = Number.isFinite(minAttemptsRaw) && minAttemptsRaw >= 0 ? minAttemptsRaw : null;
  const maxAttempts = Number.isFinite(maxAttemptsRaw) && maxAttemptsRaw >= 0 ? maxAttemptsRaw : null;
  const dateFrom = String(req.query.date_from || "").trim();
  const dateTo = String(req.query.date_to || "").trim();
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;

  try {
    let campaign = null;
    if (campaignId) {
      const { rows: campRows } = await query(
        `SELECT c.id, c.name, c.status, c.branch_id, c.created_at, b.name AS branch_name,
                (SELECT COUNT(*)::int FROM leads l0 WHERE l0.campaign_id = c.id) AS lead_count
         FROM campaigns c LEFT JOIN branches b ON b.id = c.branch_id WHERE c.id = $1`,
        [campaignId]
      );
      if (!campRows.length) return res.status(404).json({ error: "Campaign not found" });
      campaign = campRows[0];
    }

    const conditions = [];
    const params = [];
    if (campaignId) {
      params.push(campaignId);
      conditions.push(`l.campaign_id = $${params.length}`);
    }

    if (req.user.role === "agent") {
      params.push(req.user.id, req.user.id);
      conditions.push(`(l.assigned_to = $${params.length - 1} OR l.locked_by = $${params.length})`);
    } else if (["manager", "team_leader", "auditor"].includes(req.user.role) && req.user.branch_id) {
      params.push(req.user.branch_id);
      conditions.push(`l.branch_id = $${params.length}`);
    }

    if (status && leadStatuses.has(status)) {
      params.push(status);
      conditions.push(`l.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(l.phone ILIKE $${params.length} OR l.name ILIKE $${params.length} OR l.email ILIKE $${params.length} OR l.city ILIKE $${params.length})`);
    }
    if (phone) {
      params.push(`%${phone}%`);
      conditions.push(`l.phone ILIKE $${params.length}`);
    }
    if (name) {
      params.push(`%${name}%`);
      conditions.push(`l.name ILIKE $${params.length}`);
    }
    if (city) {
      params.push(`%${city}%`);
      conditions.push(`l.city ILIKE $${params.length}`);
    }
    if (assignedTo) {
      params.push(assignedTo);
      conditions.push(`l.assigned_to = $${params.length}`);
    }
    if (minAttempts !== null) {
      params.push(minAttempts);
      conditions.push(`l.attempts >= $${params.length}`);
    }
    if (maxAttempts !== null) {
      params.push(maxAttempts);
      conditions.push(`l.attempts <= $${params.length}`);
    }
    if (dateFrom && datePattern.test(dateFrom)) {
      params.push(dateFrom);
      conditions.push(`l.created_at >= $${params.length}::date`);
    }
    if (dateTo && datePattern.test(dateTo)) {
      params.push(dateTo);
      conditions.push(`l.created_at < ($${params.length}::date + INTERVAL '1 day')`);
    }

    const where = conditions.length ? conditions.join(" AND ") : "1=1";
    const joins = `FROM leads l
      LEFT JOIN campaigns c ON c.id = l.campaign_id
      LEFT JOIN users u ON u.id = l.assigned_to
      LEFT JOIN branches b2 ON b2.id = l.branch_id`;

    const dataParams = [...params, limit, (page - 1) * limit];
    const [countRes, dataRes, agentsRes] = await Promise.all([
      query(`SELECT COUNT(*)::int AS total ${joins} WHERE ${where}`, params),
      query(
        `SELECT l.id, l.phone, l.name, l.email, l.city, l.source, l.status, l.attempts, l.last_note,
                l.already_package, l.assigned_to, l.created_at, l.updated_at, l.campaign_id, c.name AS campaign_name,
                u.name AS assigned_name, b2.name AS branch_name
         ${joins} WHERE ${where}
         ORDER BY l.created_at DESC, l.id
         LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
        dataParams
      ),
      query("SELECT id, name FROM users WHERE role = 'agent' AND active = true ORDER BY name ASC")
    ]);
    const total = countRes.rows[0].total;
    const rows = dataRes.rows;
    const agents = agentsRes.rows;

    res.json({ campaign, rows, total, page, limit, agents });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.get("/leads", canViewCampaignLeads, listCampaignLeads);
router.get("/:id/leads", canViewCampaignLeads, listCampaignLeads);

router.post("/", requirePermission("manage_campaigns"), async (req, res) => {
  const { name, branch_id, status } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: "Campaign name required" });
  if (status && !validStatuses.has(status)) return res.status(400).json({ error: "Invalid campaign status" });
  if (branch_id && !uuidPattern.test(branch_id)) return res.status(400).json({ error: "Invalid branch_id" });
  try {
    const { rows } = await query(
      "INSERT INTO campaigns (name, branch_id, status) VALUES ($1, $2, $3) RETURNING *",
      [String(name).trim(), branch_id || null, status || "active"]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/import", requirePermission("import_campaigns"), importUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  try {
    const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
    if (!rows || rows.length < 2) return res.status(400).json({ error: "File needs header and data rows" });

    const headers = rows[0].map(h => String(h || "").replace(/^\uFEFF/, "").trim().toLowerCase());
    const nameIdx = headers.indexOf("name");
    const statusIdx = headers.indexOf("status");
    const branchIdIdx = headers.indexOf("branch_id");
    const branchNameIdx = headers.indexOf("branch_name") >= 0 ? headers.indexOf("branch_name") : headers.indexOf("branch");
    if (nameIdx < 0) return res.status(400).json({ error: "CSV/Excel mein 'name' column hona chahiye" });

    const { rows: branchRows } = await query("SELECT id, name FROM branches");
    const branchByName = new Map(branchRows.map(b => [String(b.name).trim().toLowerCase(), b.id]));
    const branchIds = new Set(branchRows.map(b => b.id));

    const { rows: existingRows } = await query("SELECT name, branch_id FROM campaigns");
    const existing = new Set(existingRows.map(r => `${String(r.name).trim().toLowerCase()}|${r.branch_id || ""}`));

    let imported = 0, duplicate = 0, invalid = 0, skipped = 0;
    const errors = [];

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i] || [];
      const name = String(row[nameIdx] || "").trim();
      if (!name) { invalid++; skipped++; continue; }

      let branchId = null;
      const rawBranchId = branchIdIdx >= 0 ? String(row[branchIdIdx] || "").trim() : "";
      const rawBranchName = branchNameIdx >= 0 ? String(row[branchNameIdx] || "").trim() : "";
      if (rawBranchId && uuidPattern.test(rawBranchId) && branchIds.has(rawBranchId)) branchId = rawBranchId;
      else if (rawBranchName) branchId = branchByName.get(rawBranchName.toLowerCase()) || null;

      const statusRaw = statusIdx >= 0 ? String(row[statusIdx] || "").trim().toLowerCase() : "active";
      const status = validStatuses.has(statusRaw) ? statusRaw : "active";

      const key = `${name.toLowerCase()}|${branchId || ""}`;
      if (existing.has(key)) { duplicate++; skipped++; continue; }

      try {
        await query("INSERT INTO campaigns (name, branch_id, status) VALUES ($1, $2, $3)", [name, branchId, status]);
        existing.add(key);
        imported++;
      } catch (e) {
        invalid++; skipped++;
        if (errors.length < 10) errors.push(`Row ${i + 1}: ${e.message}`);
      }
    }

    res.json({
      imported, skipped, duplicate, invalid, errors,
      message: `${imported} campaigns imported. ${skipped} skipped (duplicate: ${duplicate}, invalid: ${invalid}).`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", requirePermission("manage_campaigns"), async (req, res) => {
  const { name, status, branch_id } = req.body || {};
  if (status && !validStatuses.has(status)) return res.status(400).json({ error: "Invalid campaign status" });
  if (branch_id && !uuidPattern.test(branch_id)) return res.status(400).json({ error: "Invalid branch_id" });
  const updates = [];
  const params = [];
  let idx = 1;

  if (name) { updates.push(`name = $${idx++}`); params.push(String(name).trim()); }
  if (status) { updates.push(`status = $${idx++}`); params.push(status); }
  if (branch_id !== undefined) { updates.push(`branch_id = $${idx++}`); params.push(branch_id || null); }
  if (updates.length === 0) return res.status(400).json({ error: "Nothing to update" });
  params.push(req.params.id);

  try {
    const { rowCount } = await query(`UPDATE campaigns SET ${updates.join(", ")} WHERE id = $${idx}`, params);
    res.json({ updated: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", requirePermission("delete_campaigns"), async (req, res) => {
  try {
    const { rowCount } = await query("DELETE FROM campaigns WHERE id = $1", [req.params.id]);
    res.json({ deleted: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
