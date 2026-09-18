const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const { getClientIp } = require("../utils/security");
const router = express.Router();

function emit(io, event, data) {
  if (io) io.emit(event, data);
}

function normalizePhone(value) {
  const raw = String(value || "").trim();
  const hasLeadingPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  return hasLeadingPlus ? `+${digits}` : digits;
}

async function logAudit(userId, action, leadId, detail, ip, userAgent) {
  await query(
    "INSERT INTO audit_logs (user_id, action, lead_id, detail, ip_address, user_agent) VALUES ($1, $2, $3, $4, $5, $6)",
    [userId, action, leadId, detail, ip, userAgent]
  );
}

async function addAlert(severity, userId, message) {
  await query(
    "INSERT INTO security_alerts (severity, user_id, message) VALUES ($1, $2, $3)",
    [severity, userId, message]
  );
}

router.use(authenticate);

router.get("/", async (req, res) => {
  const { search, status, campaign_id, assigned_to, branch_id, date_from, date_to, source, page = 1, limit = 20 } = req.query;
  const user = req.user;

  // Build WHERE clause separately so we can reuse for count query
  let where = `WHERE 1=1`;
  const params = [];
  let idx = 1;

  // Role-based row filtering
  if (user.role === 'agent') {
    where += ` AND (l.assigned_to = $${idx++} OR l.locked_by = $${idx++})`;
    params.push(user.id, user.id);
  } else if (['manager', 'team_leader', 'auditor'].includes(user.role) && user.branch_id) {
    where += ` AND l.branch_id = $${idx++}`;
    params.push(user.branch_id);
  }

  if (search) {
    where += ` AND (l.phone ILIKE $${idx} OR l.name ILIKE $${idx} OR l.city ILIKE $${idx})`;
    params.push(`%${search}%`);
    idx++;
  }
  // statuses = comma-separated multiple statuses (e.g. "interested,in_progress")
  if (status && status.includes(',')) {
    const statusList = status.split(',').map(s => s.trim()).filter(Boolean);
    where += ` AND l.status = ANY($${idx++}::text[])`;
    params.push(statusList);
  } else if (status) {
    where += ` AND l.status = $${idx++}`;
    params.push(status);
  }
  if (campaign_id) { where += ` AND l.campaign_id = $${idx++}`; params.push(campaign_id); }
  if (assigned_to) { where += ` AND l.assigned_to = $${idx++}`; params.push(assigned_to); }
  if (branch_id) { where += ` AND l.branch_id = $${idx++}`; params.push(branch_id); }
  if (source) { where += ` AND l.source = $${idx++}`; params.push(source); }
  if (date_from) { where += ` AND l.created_at >= $${idx++}`; params.push(`${date_from}T00:00:00`); }
  if (date_to) { where += ` AND l.created_at <= $${idx++}`; params.push(`${date_to}T23:59:59`); }

  const joins = `FROM leads l
    LEFT JOIN campaigns c ON l.campaign_id = c.id
    LEFT JOIN users u ON l.assigned_to = u.id
    LEFT JOIN branches b ON l.branch_id = b.id`;

  const countSql = `SELECT COUNT(*) as total ${joins} ${where}`;

  const dataSql = `SELECT l.*, c.name as campaign_name, u.name as assigned_name, b.name as branch_name,
    (SELECT u3.name FROM attempts a2 LEFT JOIN users u3 ON a2.user_id = u3.id WHERE a2.lead_id = l.id ORDER BY a2.created_at DESC LIMIT 1) as last_agent_name,
    (SELECT u4.name FROM users u4 WHERE u4.id = l.locked_by) as locked_by_name
    ${joins} ${where}
    ORDER BY l.updated_at DESC LIMIT $${idx++} OFFSET $${idx++}`;

  const dataParams = [...params, parseInt(limit), (parseInt(page) - 1) * parseInt(limit)];

  try {
    const [dataResult, countResult] = await Promise.all([
      query(dataSql, dataParams),
      query(countSql, params)
    ]);
    res.json({
      rows: dataResult.rows,
      total: parseInt(countResult.rows[0].total),
      page: parseInt(page),
      limit: parseInt(limit)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/next", requireRole("super_admin", "manager", "team_leader", "agent"), async (req, res) => {
  const user = req.user;
  try {
    // Check existing lock - include campaign_name
    const { rows: active } = await query(
      `SELECT l.*, b.name as branch_name, c.name as campaign_name
       FROM leads l
       LEFT JOIN branches b ON l.branch_id = b.id
       LEFT JOIN campaigns c ON l.campaign_id = c.id
       WHERE l.locked_by = $1 AND l.status = 'locked' AND l.locked_until > NOW()`,
      [user.id]
    );
    if (active.length > 0) {
      const activeLead = active[0];
      if (!activeLead.revealed) {
        await query("UPDATE leads SET revealed = true WHERE id = $1", [activeLead.id]);
        activeLead.revealed = true;
      }
      const { rows: dncCheckActive } = await query(
        `SELECT a.id, a.created_at, a.note, u.name as agent_name
         FROM attempts a
         JOIN leads l2 ON a.lead_id = l2.id
         LEFT JOIN users u ON a.user_id = u.id
         WHERE l2.phone = $1 AND a.status = 'do_not_call'
         ORDER BY a.created_at DESC LIMIT 1`,
        [activeLead.phone]
      );
      activeLead.dncWarning = dncCheckActive.length > 0 ? dncCheckActive[0] : null;
      return res.json(activeLead);
    }

    // Find eligible lead - include campaign_name
    // If leads are distributed (assigned_to = user), show those first
    // Also allow unassigned leads (assigned_to IS NULL) for agents without assigned leads
    const branchFilter = user.branch_id ? "AND l.branch_id = $2" : "";
    const leadParams = user.branch_id ? [user.id, user.branch_id] : [user.id];
    const { rows: leads } = await query(
      `SELECT l.*, b.name as branch_name, c.name as campaign_name
       FROM leads l
       LEFT JOIN branches b ON l.branch_id = b.id
       LEFT JOIN campaigns c ON l.campaign_id = c.id
       WHERE l.status IN ('new','retry_scheduled','callback_scheduled','in_progress')
       AND l.visible_at <= NOW()
       AND (l.locked_by IS NULL OR l.locked_by = $1 OR l.locked_until <= NOW())
       AND (l.assigned_to = $1 OR l.assigned_to IS NULL)
       ${branchFilter}
       ORDER BY
         CASE WHEN l.assigned_to = $1 THEN 0 ELSE 1 END ASC,
         CASE WHEN l.status = 'new' THEN 0 ELSE 1 END ASC,
         l.created_at ASC
       LIMIT 1`,
      leadParams
    );

    if (leads.length === 0) return res.status(404).json({ error: "No eligible leads" });
    const lead = leads[0];

    // Check if this phone was previously marked do_not_call by any agent
    const { rows: dncCheck } = await query(
      `SELECT a.id, a.created_at, a.note, u.name as agent_name
       FROM attempts a
       JOIN leads l2 ON a.lead_id = l2.id
       LEFT JOIN users u ON a.user_id = u.id
       WHERE l2.phone = $1 AND a.status = 'do_not_call'
       ORDER BY a.created_at DESC LIMIT 1`,
      [lead.phone]
    );
    const dncWarning = dncCheck.length > 0 ? dncCheck[0] : null;

    const lockUntil = new Date(Date.now() + 15 * 60 * 1000);
    await query(
      `UPDATE leads SET status = 'locked', locked_by = $1, locked_until = $2, assigned_to = $1, revealed = true, call_start_at = NOW(), branch_id = COALESCE($4, branch_id) WHERE id = $3`,
      [user.id, lockUntil, lead.id, user.branch_id || null]
    );

    await logAudit(user.id, "lead_locked", lead.id, "Lead opened for one-number calling", getClientIp(req), req.headers["user-agent"]);
    await logAudit(user.id, "number_revealed", lead.id, "Full number revealed on screen (auto)", getClientIp(req), req.headers["user-agent"]);

    // Check reveal limit
    const { rows: settings } = await query("SELECT value FROM settings WHERE key = 'maxRevealsPerHour'");
    const maxReveals = settings.length > 0 ? parseInt(settings[0].value) : 80;
    const { rows: reveals } = await query(
      `SELECT COUNT(*) as count FROM audit_logs
       WHERE user_id = $1 AND action = 'number_revealed' AND created_at > NOW() - INTERVAL '1 hour'`,
      [user.id]
    );
    if (parseInt(reveals[0].count) > maxReveals) {
      await addAlert("danger", user.id, `${user.name} exceeded reveal limit: ${reveals[0].count} in one hour`);
    }

    emit(req.app.get("io"), "lead_locked", { leadId: lead.id, userId: user.id });
    emit(req.app.get("io"), "number_revealed", { leadId: lead.id, userId: user.id });
    res.json({ ...lead, status: "locked", locked_by: user.id, locked_until: lockUntil, assigned_to: user.id, revealed: true, call_start_at: new Date(), dncWarning });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/reveal", requireRole("super_admin", "manager", "team_leader", "agent"), async (req, res) => {
  const user = req.user;
  try {
    const { rows } = await query(
      "SELECT * FROM leads WHERE id = $1 AND locked_by = $2 AND status = 'locked'",
      [req.params.id, user.id]
    );
    if (rows.length === 0) return res.status(403).json({ error: "Lead not locked by you" });

    await query("UPDATE leads SET revealed = true WHERE id = $1", [req.params.id]);
    await logAudit(user.id, "number_revealed", req.params.id, "Full number revealed on screen", getClientIp(req), req.headers["user-agent"]);

    // Check reveal limit
    const { rows: settings } = await query("SELECT value FROM settings WHERE key = 'maxRevealsPerHour'");
    const maxReveals = settings.length > 0 ? parseInt(settings[0].value) : 80;

    const { rows: reveals } = await query(
      `SELECT COUNT(*) as count FROM audit_logs
       WHERE user_id = $1 AND action = 'number_revealed' AND created_at > NOW() - INTERVAL '1 hour'`,
      [user.id]
    );
    if (parseInt(reveals[0].count) > maxReveals) {
      await addAlert("danger", user.id, `${user.name} exceeded reveal limit: ${reveals[0].count} in one hour`);
    }

    emit(req.app.get("io"), "number_revealed", { leadId: req.params.id, userId: user.id });
    res.json({ revealed: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  const { name, city, status, campaign_id } = req.body;
  const updates = [];
  const params = [];
  let idx = 1;

  if (name !== undefined) { updates.push(`name = $${idx++}`); params.push(name); }
  if (city !== undefined) { updates.push(`city = $${idx++}`); params.push(city); }
  if (status) { updates.push(`status = $${idx++}`); params.push(status); }
  if (campaign_id) { updates.push(`campaign_id = $${idx++}`); params.push(campaign_id); }

  if (updates.length === 0) return res.status(400).json({ error: "Nothing to update" });
  params.push(req.params.id);

  try {
    const { rowCount } = await query(`UPDATE leads SET ${updates.join(", ")} WHERE id = $${idx}`, params);
    res.json({ updated: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/import", requireRole("super_admin", "manager", "team_leader"), async (req, res) => {
  const { rows: csvRows, campaignName, branch_id, distributeToAgents } = req.body;
  if (!csvRows || !Array.isArray(csvRows) || csvRows.length < 2) {
    return res.status(400).json({ error: "CSV needs header and data" });
  }

  const headers = csvRows[0].map(h => String(h).replace(/^\uFEFF/, "").trim().toLowerCase());
  let phoneIdx = headers.indexOf("phone");
  let startIdx = 1;

  if (phoneIdx < 0) {
    // If no phone header, assume column 0 is phone
    phoneIdx = 0;
    // If the first row's first column looks like a number, process it as data instead of header
    if (/^\+?\d{6,}$/.test(headers[0])) {
      startIdx = 0;
    }
  }

  const nameIdx = headers.indexOf("name");
  const cityIdx = headers.indexOf("city");
  const sourceIdx = headers.indexOf("source");
  const notesIdx = headers.indexOf("notes");

  try {
    const targetBranchId = req.user.branch_id || branch_id || null;
    const campaignRes = await query(
      "INSERT INTO campaigns (name, status, branch_id) VALUES ($1, 'active', $2) RETURNING id",
      [campaignName || `Campaign ${Date.now()}`, targetBranchId]
    );
    const campaignId = campaignRes.rows[0].id;

    const { rows: existingRows } = await query("SELECT phone FROM leads");
    const existing = new Set(existingRows.map(r => normalizePhone(r.phone)));

    // Also block re-importing numbers that were ever marked do_not_call
    const { rows: dncRows } = await query(
      `SELECT DISTINCT l.phone FROM attempts a JOIN leads l ON a.lead_id = l.id WHERE a.status = 'do_not_call'`
    );
    const dncPhones = new Set(dncRows.map(r => normalizePhone(r.phone)));

    // Get active agents for distribution
    let agents = [];
    if (distributeToAgents) {
      const agentWhere = targetBranchId ? "AND branch_id = $1" : "";
      const agentParams = targetBranchId ? [targetBranchId] : [];
      const { rows: agentRows } = await query(
        `SELECT id FROM users WHERE role = 'agent' AND active = true ${agentWhere} ORDER BY name ASC`,
        agentParams
      );
      agents = agentRows.map(a => a.id);
    }

    let imported = 0, skipped = 0, duplicate = 0, invalid = 0, dncSkipped = 0;
    const importedLeadIds = [];

    for (let i = startIdx; i < csvRows.length; i++) {
      const row = csvRows[i];
      const phone = normalizePhone(row[phoneIdx]);
      if (!phone || phone.length < 7) {
        invalid++;
        skipped++;
        continue;
      }
      if (dncPhones.has(phone)) {
        dncSkipped++;
        skipped++;
        continue;
      }
      if (existing.has(phone)) {
        duplicate++;
        skipped++;
        continue;
      }
      existing.add(phone);

      const { rows: inserted } = await query(
        `INSERT INTO leads (phone, name, city, source, campaign_id, branch_id, last_note, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'new') RETURNING id`,
        [
          phone,
          nameIdx >= 0 ? row[nameIdx] : "",
          cityIdx >= 0 ? row[cityIdx] : "",
          sourceIdx >= 0 ? row[sourceIdx] : "csv",
          campaignId,
          targetBranchId,
          notesIdx >= 0 ? row[notesIdx] : ""
        ]
      );
      importedLeadIds.push(inserted[0].id);
      imported++;
    }

    // Auto-distribute leads equally among agents
    let distributed = 0;
    if (agents.length > 0 && importedLeadIds.length > 0) {
      for (let i = 0; i < importedLeadIds.length; i++) {
        const agentId = agents[i % agents.length];
        await query(
          "UPDATE leads SET assigned_to = $1 WHERE id = $2",
          [agentId, importedLeadIds[i]]
        );
        distributed++;
      }
    }

    const detail = `${duplicate} duplicate, ${invalid} invalid, ${dncSkipped} DNC skipped${distributed > 0 ? `, ${distributed} distributed to ${agents.length} agents` : ""}`;
    await logAudit(req.user.id, "csv_import", null, `${imported} imported, ${skipped} skipped (${detail})`, getClientIp(req), req.headers["user-agent"]);
    emit(req.app.get("io"), "leads_imported", { imported, skipped, duplicate, invalid, dncSkipped, campaignId, distributed });
    res.json({
      imported,
      skipped,
      duplicate,
      invalid,
      dncSkipped,
      distributed,
      agentsCount: agents.length,
      message: `${imported} leads imported. ${skipped} skipped (${detail}).`,
      campaignId
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", requireRole("super_admin", "manager"), async (req, res) => {
  try {
    const { rowCount } = await query("DELETE FROM leads WHERE id = $1", [req.params.id]);
    res.json({ deleted: rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
