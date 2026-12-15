const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const { query } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const { getClientIp } = require("../utils/security");
const config = require("../config");
const { getTransporter } = require("../utils/email");
const router = express.Router();
const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 5,
    fields: 0,
    parts: 5,
    fieldNameSize: 100
  }
}).array("documents", 5);

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 1
  }
}).single("file");
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxDocumentBatchSize = 25 * 1024 * 1024;
const leadInterestTags = new Set(["interested", "need_to_think", "price_concern"]);
const leadDeskRoles = ["super_admin", "manager", "team_leader", "agent"];
const duplicateApproverRoles = ["super_admin", "manager", "team_leader", "hr"];

function emit(io, event, data) {
  if (io) io.emit(event, data);
}

function normalizePhone(value) {
  const raw = String(value || "").trim();
  const hasLeadingPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  return hasLeadingPlus ? `+${digits}` : digits;
}

function makeOfferLocationKey(building, zoneName, category) {
  return JSON.stringify([building, zoneName, category].map(value =>
    String(value || "").trim().toLowerCase()
  ));
}

function escapeHtmlValue(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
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

async function hasLeadAccess(leadId, user, requireActiveLock = false) {
  const params = [leadId];
  let scope = "";

  if (requireActiveLock) {
    params.push(user.id);
    scope = "AND l.status = 'locked' AND l.locked_by = $2 AND l.locked_until > NOW()";
  } else if (user.role === "agent") {
    params.push(user.id);
    scope = `AND (
        l.assigned_to = $2 OR l.locked_by = $2 OR
        EXISTS (SELECT 1 FROM attempts a WHERE a.lead_id = l.id AND a.user_id = $2)
      )`;
  } else if (["manager", "team_leader", "auditor"].includes(user.role) && user.branch_id) {
    params.push(user.branch_id);
    scope = "AND l.branch_id = $2";
  }

  const { rows } = await query(`SELECT l.id FROM leads l WHERE l.id = $1 ${scope}`, params);
  return rows.length > 0;
}

async function findDuplicateLead(lead, userId) {
  const phoneDigits = normalizePhone(lead.phone).replace(/\D/g, "");
  const email = String(lead.email || "").trim().toLowerCase();
  if (!phoneDigits && !email) return null;

  const { rows } = await query(
    `SELECT duplicate.id, duplicate.name, duplicate.status, duplicate.email,
            duplicate.area, duplicate.zone_name, duplicate.last_note, duplicate.attempts,
            duplicate.interest_tag, duplicate.package_name, duplicate.updated_at,
            campaign.name AS campaign_name,
            COALESCE(duplicate.locked_by, duplicate.assigned_to, previous_attempt.user_id) AS owner_id,
            owner.name AS owner_name,
            CASE
              WHEN $2 <> '' AND regexp_replace(COALESCE(duplicate.phone, ''), '[^0-9]', '', 'g') = $2
                AND $3 <> '' AND LOWER(BTRIM(COALESCE(duplicate.email, ''))) = $3 THEN 'phone and email'
              WHEN $2 <> '' AND regexp_replace(COALESCE(duplicate.phone, ''), '[^0-9]', '', 'g') = $2 THEN 'phone'
              ELSE 'email'
            END AS matched_on
     FROM leads duplicate
     LEFT JOIN campaigns campaign ON campaign.id = duplicate.campaign_id
     LEFT JOIN LATERAL (
       SELECT user_id FROM attempts WHERE lead_id = duplicate.id ORDER BY created_at DESC LIMIT 1
     ) previous_attempt ON true
     LEFT JOIN users owner
       ON owner.id = COALESCE(duplicate.locked_by, duplicate.assigned_to, previous_attempt.user_id)
     WHERE duplicate.id <> $1
       AND (
         ($2 <> '' AND regexp_replace(COALESCE(duplicate.phone, ''), '[^0-9]', '', 'g') = $2)
         OR ($3 <> '' AND LOWER(BTRIM(COALESCE(duplicate.email, ''))) = $3)
       )
     ORDER BY CASE
       WHEN COALESCE(duplicate.locked_by, duplicate.assigned_to, previous_attempt.user_id) = $4 THEN 0
       ELSE 1
     END, duplicate.updated_at DESC
     LIMIT 1`,
    [lead.id, phoneDigits, email, userId]
  );
  return rows[0] || null;
}

async function findDuplicateAccessRequest(candidateLeadId, duplicateLeadId, userId) {
  const { rows } = await query(
    `SELECT id, status, permission_used_at
     FROM lead_access_requests
     WHERE lead_id = $1 AND duplicate_lead_id = $2 AND requester_id = $3
       AND status IN ('pending', 'approved')
     ORDER BY CASE status WHEN 'approved' THEN 0 ELSE 1 END, created_at DESC
     LIMIT 1`,
    [candidateLeadId, duplicateLeadId, userId]
  );
  return rows[0] || null;
}

function duplicateCheckPayload(candidate, duplicate, accessRequest) {
  const isSameAgent = duplicate.owner_id === candidate._requestingUserId;
  return {
    duplicateCheck: true,
    duplicateType: isSameAgent ? "same_agent" : "other_agent",
    candidateLeadId: candidate.id,
    duplicateLeadId: duplicate.id,
    matchedOn: duplicate.matched_on,
    requestId: accessRequest?.id || null,
    requestStatus: accessRequest?.status || null,
    ...(isSameAgent ? {
      duplicateDetails: {
        name: duplicate.name,
        status: duplicate.status,
        email: duplicate.email,
        area: duplicate.area,
        zone_name: duplicate.zone_name,
        last_note: duplicate.last_note,
        attempts: duplicate.attempts,
        interest_tag: duplicate.interest_tag,
        package_name: duplicate.package_name,
        campaign_name: duplicate.campaign_name,
        updated_at: duplicate.updated_at
      }
    } : {
      ownerName: duplicate.owner_name || "No assigned agent"
    })
  };
}

function leadAccess(requireActiveLock = false) {
  return async (req, res, next) => {
    if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid lead ID" });
    try {
      if (!await hasLeadAccess(req.params.id, req.user, requireActiveLock)) {
        return res.status(404).json({ error: "Lead not found" });
      }
      next();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  };
}

function receiveLeadDocuments(req, res, next) {
  documentUpload(req, res, error => {
    if (!error) return next();
    const status = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ||
      error instanceof multer.MulterError && error.code === "LIMIT_FILE_COUNT"
      ? 413
      : 400;
    res.status(status).json({
      error: status === 413
        ? "Upload up to 5 files, with a maximum of 10 MB per file"
        : error.message
    });
  });
}

function sanitizeDocumentName(name) {
  return String(name || "")
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .trim()
    .slice(0, 255) || "client-document";
}

router.get("/:id/documents", leadAccess(), async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, original_name, content_type, file_size, created_at
       FROM lead_documents WHERE lead_id = $1 ORDER BY created_at DESC`,
      [req.params.id]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post(
  "/:id/documents",
  requireRole(...leadDeskRoles),
  leadAccess(true),
  receiveLeadDocuments,
  async (req, res) => {
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: "Choose at least one client document" });
    const totalSize = files.reduce((total, file) => total + file.size, 0);
    if (totalSize > maxDocumentBatchSize) {
      return res.status(413).json({ error: "The total upload size must be 25 MB or less" });
    }

    try {
      const values = [];
      const placeholders = files.map(file => {
        const index = values.length;
        values.push(
          req.params.id,
          req.user.id,
          sanitizeDocumentName(file.originalname),
          file.mimetype || "application/octet-stream",
          file.size,
          file.buffer
        );
        return `($${index + 1}, $${index + 2}, $${index + 3}, $${index + 4}, $${index + 5}, $${index + 6})`;
      });
      const { rows } = await query(
        `INSERT INTO lead_documents
          (lead_id, uploaded_by, original_name, content_type, file_size, file_data)
         VALUES ${placeholders.join(", ")}
         RETURNING id, original_name, content_type, file_size, created_at`,
        values
      );
      res.status(201).json(rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

router.get("/:id/documents/:documentId", leadAccess(), async (req, res) => {
  if (!uuidPattern.test(req.params.documentId)) return res.status(400).json({ error: "Invalid document ID" });
  try {
    const { rows } = await query(
      `SELECT original_name, file_data
       FROM lead_documents WHERE id = $1 AND lead_id = $2`,
      [req.params.documentId, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Client document not found" });
    res.attachment(rows[0].original_name);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(rows[0].file_data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/:id/history", leadAccess(), async (req, res) => {
  try {
    const [leadResult, historyResult] = await Promise.all([
      query(
        `SELECT id, name, status, area, zone_name, interest_tag, package_name, updated_at
         FROM leads WHERE id = $1`,
        [req.params.id]
      ),
      query(
        `SELECT a.id, a.status, a.note, a.callback_at, a.call_duration_seconds,
                a.interest_tag, a.offer_name, a.offer_price, a.offer_discount,
                a.created_at, u.name AS user_name
         FROM attempts a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE a.lead_id = $1
         ORDER BY a.created_at DESC
         LIMIT 100`,
        [req.params.id]
      )
    ]);
    res.json({ lead: leadResult.rows[0], events: historyResult.rows });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/:id/quote-email", requireRole(...leadDeskRoles), leadAccess(true), async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const offerId = req.body?.offer_id;
  const area = typeof req.body?.area === "string" ? req.body.area.trim() : "";
  const zoneName = typeof req.body?.zone_name === "string" ? req.body.zone_name.trim() : "";
  const locationCategory = typeof req.body?.location_category === "string" ? req.body.location_category.trim() : "";
  const customerName = typeof req.body?.customer_name === "string" ? req.body.customer_name.trim().slice(0, 200) : "";

  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid customer email before sending the quote" });
  }
  if (!uuidPattern.test(String(offerId || ""))) return res.status(400).json({ error: "Choose a valid offer" });
  if (!area || area.length > 255 || zoneName.length > 255 || locationCategory.length > 100) {
    return res.status(400).json({ error: "Choose a valid lead location before sending the quote" });
  }

  const transport = getTransporter();
  if (!transport) {
    return res.status(503).json({ error: "Customer quote email is unavailable until SMTP is configured" });
  }

  try {
    const locationKey = makeOfferLocationKey(area, zoneName, locationCategory);
    const { rows } = await query(
      `SELECT offer_name, description, price, discount_details, valid_from, valid_to
       FROM location_offers
       WHERE id = $1 AND location_key = $2 AND active = true
         AND (valid_from IS NULL OR valid_from <= CURRENT_DATE)
         AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)`,
      [offerId, locationKey]
    );
    if (!rows.length) return res.status(400).json({ error: "The selected offer is no longer available for this location" });

    const offer = rows[0];
    const price = offer.price === null ? "Contact us for pricing" : String(offer.price);
    const discount = offer.discount_details || "No discount listed";
    const validity = [offer.valid_from, offer.valid_to].filter(Boolean).join(" to ") || "As available";
    const text = [
      `Hello${customerName ? ` ${customerName}` : ""},`,
      "",
      `Here is the quote for ${offer.offer_name}.`,
      `Location: ${[area, zoneName].filter(Boolean).join(" — ")}`,
      `Price: ${price}`,
      `Discount: ${discount}`,
      `Valid: ${validity}`,
      offer.description ? `Details: ${offer.description}` : "",
      "",
      "Please contact our team if you have any questions."
    ].filter(Boolean).join("\n");
    const html = `
      <h2>Your plan quote</h2>
      <p>Hello${customerName ? ` ${escapeHtmlValue(customerName)}` : ""},</p>
      <p>Here is the quote for <strong>${escapeHtmlValue(offer.offer_name)}</strong>.</p>
      <p><strong>Location:</strong> ${escapeHtmlValue([area, zoneName].filter(Boolean).join(" — "))}</p>
      <p><strong>Price:</strong> ${escapeHtmlValue(price)}</p>
      <p><strong>Discount:</strong> ${escapeHtmlValue(discount)}</p>
      <p><strong>Valid:</strong> ${escapeHtmlValue(validity)}</p>
      ${offer.description ? `<p>${escapeHtmlValue(offer.description)}</p>` : ""}
      <p>Please contact our team if you have any questions.</p>`;
    await transport.sendMail({
      from: { name: config.email.fromName, address: config.email.fromAddress },
      to: email,
      subject: "Your requested plan quote",
      text,
      html
    });
    res.json({ sent: true });
  } catch (error) {
    res.status(502).json({ error: `Quote email could not be sent: ${error.message}` });
  }
});

router.get("/", async (req, res) => {
  const { search, status, campaign_id, assigned_to, branch_id, date_from, date_to, source, interest_tag, page = 1, limit = 20 } = req.query;
  const user = req.user;

  if (interest_tag && !leadInterestTags.has(interest_tag)) {
    return res.status(400).json({ error: "Choose a valid customer interest tag" });
  }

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
    where += ` AND (l.phone ILIKE $${idx} OR l.name ILIKE $${idx} OR l.email ILIKE $${idx} OR l.city ILIKE $${idx})`;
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
  if (interest_tag) { where += ` AND l.interest_tag = $${idx++}`; params.push(interest_tag); }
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

router.get(
  "/duplicate-access-requests",
  requireRole("super_admin", "manager", "team_leader", "hr"),
  async (req, res) => {
    try {
      const { rows } = await query(
        `SELECT request.id, request.lead_id, request.duplicate_lead_id,
                request.status, request.created_at, requester.name AS requester_name,
               owner.name AS owner_name, candidate.name AS candidate_name,
               RIGHT(regexp_replace(COALESCE(candidate.phone, ''), '[^0-9]', '', 'g'), 4) AS candidate_phone_last4,
               candidate.status AS candidate_status, candidate.branch_id,
                duplicate.status AS duplicate_status
        FROM lead_access_requests request
        JOIN leads candidate ON candidate.id = request.lead_id
         JOIN leads duplicate ON duplicate.id = request.duplicate_lead_id
        LEFT JOIN users requester ON requester.id = request.requester_id
        LEFT JOIN users owner ON owner.id = request.current_owner_id
        WHERE request.status = 'pending' AND request.duplicate_lead_id IS NOT NULL
           AND ($1 = 'super_admin' OR $1 = 'hr' OR candidate.branch_id IS NOT DISTINCT FROM $2)
        ORDER BY request.created_at ASC`,
        [req.user.role, req.user.branch_id]
      );
      res.json(rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

router.get("/duplicate-access-requests/:requestId", async (req, res) => {
  if (!uuidPattern.test(req.params.requestId)) return res.status(400).json({ error: "Invalid request ID" });
  try {
    const { rows } = await query(
      `SELECT id, lead_id, status, reviewed_at
       FROM lead_access_requests
       WHERE id = $1 AND requester_id = $2 AND duplicate_lead_id IS NOT NULL`,
      [req.params.requestId, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Approval request not found" });
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/:id/duplicate-check", requireRole("agent"), leadAccess(true), async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return res.status(400).json({ error: "Enter a valid customer email address" });
  }
  try {
    const { rows } = await query(
      "SELECT * FROM leads WHERE id = $1 AND locked_by = $2 AND status = 'locked'",
      [req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Lead not found" });
    const duplicate = await findDuplicateLead({ ...rows[0], email }, req.user.id);
    if (!duplicate) return res.json({ duplicateCheck: false });
    const accessRequest = await findDuplicateAccessRequest(rows[0].id, duplicate.id, req.user.id);
    res.json({
      ...duplicateCheckPayload(
        { ...rows[0], _requestingUserId: req.user.id },
        duplicate,
        accessRequest
      ),
      emailCheck: true
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post(
  "/:id/duplicate-access-requests",
  requireRole("agent"),
  async (req, res) => {
    const duplicateLeadId = req.body?.duplicate_lead_id;
    if (!uuidPattern.test(String(duplicateLeadId || ""))) {
      return res.status(400).json({ error: "Choose the duplicate lead that needs approval" });
    }
    if (duplicateLeadId === req.params.id) {
      return res.status(400).json({ error: "A lead cannot be a duplicate of itself" });
    }
    const requestedEmail = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (requestedEmail.length > 254 ||
        (requestedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedEmail))) {
      return res.status(400).json({ error: "Enter a valid customer email address" });
    }

    try {
      const { rows: candidateRows } = await query(
        `SELECT * FROM leads
         WHERE id = $1 AND ($3::uuid IS NULL OR branch_id IS NOT DISTINCT FROM $3)
           AND (
             (status IN ('new', 'retry_scheduled', 'callback_scheduled', 'in_progress')
               AND (assigned_to = $2 OR assigned_to IS NULL)
               AND (locked_by IS NULL OR locked_by = $2 OR locked_until <= NOW()))
             OR (status = 'locked' AND locked_by = $2 AND locked_until > NOW())
           )`,
        [req.params.id, req.user.id, req.user.branch_id]
      );
      if (!candidateRows.length) return res.status(409).json({ error: "This lead is no longer available to request" });

      const duplicate = await findDuplicateLead(
        { ...candidateRows[0], email: requestedEmail || candidateRows[0].email },
        req.user.id
      );
      if (!duplicate || duplicate.id !== duplicateLeadId) {
        return res.status(409).json({ error: "The duplicate match changed; check the lead again" });
      }
      if (duplicate.owner_id === req.user.id) {
        return res.status(409).json({ error: "This matching lead belongs to you; review its details and continue from the duplicate prompt" });
      }

      const { rows } = await query(
        `INSERT INTO lead_access_requests
          (lead_id, duplicate_lead_id, requester_id, current_owner_id, decision_note)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (lead_id) WHERE status = 'pending' DO NOTHING
         RETURNING id, status, created_at`,
        [
          req.params.id,
          duplicate.id,
          req.user.id,
          duplicate.owner_id,
          `Duplicate ${duplicate.matched_on} match requires approval`
        ]
      );
      let request = rows[0];
      if (!request) {
        const existing = await query(
          `SELECT id, status, created_at, duplicate_lead_id, requester_id
           FROM lead_access_requests
           WHERE lead_id = $1 AND status = 'pending'
           ORDER BY created_at DESC LIMIT 1`,
          [req.params.id]
        );
        request = existing.rows[0];
        if (!request || request.duplicate_lead_id !== duplicate.id || request.requester_id !== req.user.id) {
          return res.status(409).json({ error: "Another approval request is already pending for this lead" });
        }
      }
      emit(req.app.get("io"), "duplicate_access_requested", {
        requestId: request.id,
        requesterName: req.user.name,
        branchId: candidateRows[0].branch_id
      });
      res.status(201).json(request);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

router.put(
  "/duplicate-access-requests/:requestId/decision",
  requireRole("super_admin", "manager", "team_leader", "hr"),
  async (req, res) => {
    if (!uuidPattern.test(req.params.requestId)) return res.status(400).json({ error: "Invalid request ID" });
    const decision = req.body?.decision;
    if (!["approved", "denied"].includes(decision)) {
      return res.status(400).json({ error: "Choose approve or reject" });
    }

    try {
      const { rows } = await query(
        `UPDATE lead_access_requests request
         SET status = $1, reviewed_by = $2, reviewed_at = CURRENT_TIMESTAMP,
             decision_note = $6
         FROM leads candidate
         WHERE request.id = $3 AND request.lead_id = candidate.id
           AND request.duplicate_lead_id IS NOT NULL AND request.status = 'pending'
           AND ($4 = 'super_admin' OR $4 = 'hr' OR candidate.branch_id IS NOT DISTINCT FROM $5)
         RETURNING request.id, request.requester_id, request.status, request.lead_id`,
        [
          decision,
          req.user.id,
          req.params.requestId,
          req.user.role,
          req.user.branch_id,
          `Duplicate lead call permission ${decision} by ${req.user.name}`
        ]
      );
      if (!rows.length) return res.status(404).json({ error: "Pending request not found in your branch" });
      const request = rows[0];
      emit(req.app.get("io"), "duplicate_access_decision", {
        requestId: request.id,
        userId: request.requester_id,
        candidateLeadId: request.lead_id,
        status: request.status,
        reviewerName: req.user.name
      });
      res.json({ id: request.id, status: request.status });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

router.post("/next", requireRole("super_admin", "manager", "team_leader", "agent"), async (req, res) => {
  const user = req.user;
  const acknowledgeDuplicateLeadId = req.body?.acknowledge_duplicate_lead_id;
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
      const activeDuplicate = await findDuplicateLead(activeLead, user.id);
      if (activeDuplicate) {
        const accessRequest = await findDuplicateAccessRequest(activeLead.id, activeDuplicate.id, user.id);
        const acknowledged = acknowledgeDuplicateLeadId === activeDuplicate.id &&
          activeDuplicate.owner_id === user.id;
        const approved = accessRequest?.status === "approved";
        const supervisorOverride = duplicateApproverRoles.includes(user.role);
        if (!acknowledged && !approved && !supervisorOverride) {
          return res.json(duplicateCheckPayload(
            { ...activeLead, _requestingUserId: user.id },
            activeDuplicate,
            accessRequest
          ));
        }
        if (accessRequest?.status === "approved" && !accessRequest.permission_used_at) {
          await query(
            `UPDATE lead_access_requests
             SET permission_used_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND status = 'approved' AND permission_used_at IS NULL`,
            [accessRequest.id]
          );
        }
      }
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

    const { rows: activePauses } = await query(
      `SELECT reason, reason_detail
       FROM agent_pauses
       WHERE user_id = $1 AND resumed_at IS NULL
       LIMIT 1`,
      [user.id]
    );
    if (activePauses.length > 0) {
      const activePause = activePauses[0];
      return res.status(423).json({
        error: `Lead assignment is paused (${activePause.reason}${activePause.reason_detail ? `: ${activePause.reason_detail}` : ""})`,
        paused: true
      });
    }

    // Find eligible lead - include campaign_name
    // If leads are distributed (assigned_to = user), show those first
    // Also allow unassigned leads (assigned_to IS NULL) for agents without assigned leads
    const branchFilter = user.branch_id ? "AND l.branch_id = $2" : "";
    const leadParams = user.branch_id ? [user.id, user.branch_id] : [user.id];
    const { rows: approvedRequests } = await query(
      `SELECT id, lead_id, duplicate_lead_id
       FROM lead_access_requests
       WHERE requester_id = $1 AND status = 'approved' AND permission_used_at IS NULL
       ORDER BY created_at ASC LIMIT 1`,
      [user.id]
    );
    const approvedAccessRequest = approvedRequests[0] || null;
    const approvedLeadOrderParameter = leadParams.length + 1;
    leadParams.push(approvedAccessRequest?.lead_id || null);
    const { rows: leads } = await query(
      `SELECT l.*, b.name as branch_name, c.name as campaign_name
       FROM leads l
       LEFT JOIN branches b ON l.branch_id = b.id
       LEFT JOIN campaigns c ON l.campaign_id = c.id
       LEFT JOIN LATERAL (
         SELECT status, callback_at
         FROM attempts
         WHERE lead_id = l.id
         ORDER BY created_at DESC
         LIMIT 1
       ) last_attempt ON true
       WHERE l.status IN ('new','retry_scheduled','callback_scheduled','in_progress')
       AND (
         (l.status = 'callback_scheduled'
           AND last_attempt.status = 'callback'
           AND last_attempt.callback_at <= (NOW() AT TIME ZONE 'Asia/Karachi'))
         OR (l.status != 'callback_scheduled' AND l.visible_at <= NOW())
       )
       AND (l.locked_by IS NULL OR l.locked_by = $1 OR l.locked_until <= NOW())
       AND (l.assigned_to = $1 OR l.assigned_to IS NULL)
       ${branchFilter}
       ORDER BY
         CASE WHEN l.id = $${approvedLeadOrderParameter}::uuid THEN 0 ELSE 1 END ASC,
         CASE WHEN l.assigned_to = $1 THEN 0 ELSE 1 END ASC,
         CASE WHEN l.status = 'new' THEN 0 ELSE 1 END ASC,
         l.created_at ASC
       LIMIT 1`,
      leadParams
    );

    if (leads.length === 0) return res.status(404).json({ error: "No eligible leads" });
    const lead = leads[0];
    const duplicate = await findDuplicateLead(lead, user.id);
    let approvedRequestToConsume = null;
    if (duplicate) {
      const accessRequest = await findDuplicateAccessRequest(lead.id, duplicate.id, user.id);
      const acknowledged = acknowledgeDuplicateLeadId === duplicate.id && duplicate.owner_id === user.id;
      const approved = accessRequest?.status === "approved" && !accessRequest.permission_used_at &&
        approvedAccessRequest?.id === accessRequest.id &&
        approvedAccessRequest?.duplicate_lead_id === duplicate.id;
      const supervisorOverride = duplicateApproverRoles.includes(user.role);
      if (!acknowledged && !approved && !supervisorOverride) {
        return res.json(duplicateCheckPayload(
          { ...lead, _requestingUserId: user.id },
          duplicate,
          accessRequest
        ));
      }
      if (approved) approvedRequestToConsume = accessRequest;
    }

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
    const { rows: lockedLeadRows } = await query(
      `UPDATE leads
       SET status = 'locked', locked_by = $1, locked_until = $2, assigned_to = $1,
           revealed = true, call_start_at = NOW(), branch_id = COALESCE($4, branch_id)
       WHERE id = $3 AND status IN ('new', 'retry_scheduled', 'callback_scheduled', 'in_progress')
         AND (locked_by IS NULL OR locked_by = $1 OR locked_until <= NOW())
       RETURNING id`,
      [user.id, lockUntil, lead.id, user.branch_id || null]
    );
    if (!lockedLeadRows.length) return res.status(409).json({ error: "This lead was just assigned to someone else. Try the next lead again." });
    if (approvedRequestToConsume) {
      await query(
        `UPDATE lead_access_requests
         SET permission_used_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND requester_id = $2 AND status = 'approved'
           AND permission_used_at IS NULL`,
        [approvedRequestToConsume.id, user.id]
      );
    }
    if (duplicate && duplicate.owner_id !== user.id && duplicateApproverRoles.includes(user.role)) {
      await logAudit(
        user.id,
        "duplicate_lead_override",
        lead.id,
        `Supervisor ${user.role} authorized a duplicate lead call matching lead ${duplicate.id}`,
        getClientIp(req),
        req.headers["user-agent"]
      );
    }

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

    // POST /leads/import-file - Import leads from CSV/Excel file upload
    router.post("/import-file", requireRole("super_admin", "manager", "team_leader"), importUpload, async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }
  
      const { campaignName, branch_id, distributeToAgents } = req.body;
  
      try {
        // Parse the uploaded file (CSV or Excel)
        const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const csvRows = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: "" });
    
        if (!csvRows || !Array.isArray(csvRows) || csvRows.length < 2) {
          return res.status(400).json({ error: "File needs header and data rows" });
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
        if (distributeToAgents === "true") {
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
        const toInsert = [];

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

          const name = nameIdx >= 0 ? String(row[nameIdx] || "").trim() : null;
          const city = cityIdx >= 0 ? String(row[cityIdx] || "").trim() : null;
          const source = sourceIdx >= 0 ? String(row[sourceIdx] || "").trim() : "import";
          const notes = notesIdx >= 0 ? String(row[notesIdx] || "").trim() : null;

          toInsert.push({ phone, name, city, source, notes });
          existing.add(phone);
        }

        const IMPORT_BATCH = 500;
        for (let start = 0; start < toInsert.length; start += IMPORT_BATCH) {
          const batch = toInsert.slice(start, start + IMPORT_BATCH);
          const values = [];
          const params = [];
          batch.forEach((lead, rowIdx) => {
            const base = rowIdx * 7;
            values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, 'new')`);
            params.push(lead.phone, lead.name, lead.city, lead.source, lead.notes, campaignId, targetBranchId);
          });
          const { rows: insertedRows } = await query(
            `INSERT INTO leads (phone, name, city, source, last_note, campaign_id, branch_id, status)
             VALUES ${values.join(", ")}
             RETURNING id, phone`,
            params
          );
          const idByPhone = new Map(insertedRows.map(r => [r.phone, r.id]));
          for (const lead of batch) {
            const leadId = idByPhone.get(lead.phone);
            if (leadId) importedLeadIds.push(leadId);
          }
          imported += insertedRows.length;
        }

        // Distribute imported leads to agents (chunked)
        let distributed = 0;
        if (agents.length > 0 && importedLeadIds.length > 0) {
          for (let start = 0; start < importedLeadIds.length; start += IMPORT_BATCH) {
            const batch = importedLeadIds.slice(start, start + IMPORT_BATCH);
            const values = [];
            const params = [];
            batch.forEach((leadId, rowIdx) => {
              const base = rowIdx * 3;
              values.push(`($${base + 1}, $${base + 2}, $${base + 3}, 'assigned')`);
              params.push(leadId, agents[(start + rowIdx) % agents.length], req.user.id);
            });
            await query(
              `INSERT INTO lead_assignments (lead_id, agent_id, assigned_by, status)
               VALUES ${values.join(", ")}
               ON CONFLICT (lead_id, agent_id) DO UPDATE SET status = 'assigned', assigned_at = CURRENT_TIMESTAMP`,
              params
            );
            distributed += batch.length;
          }
        }

        let detail = `duplicates: ${duplicate}, invalid: ${invalid}, dnc: ${dncSkipped}`;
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
