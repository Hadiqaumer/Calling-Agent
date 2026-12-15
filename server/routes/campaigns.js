const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const { query } = require("../db/postgres");
const { authenticate, requirePermission } = require("../middleware/auth");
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
      `SELECT c.*, b.name as branch_name FROM campaigns c LEFT JOIN branches b ON c.branch_id = b.id ${where} ORDER BY c.created_at DESC`,
      params
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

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
