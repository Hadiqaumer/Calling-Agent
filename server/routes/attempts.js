const express = require("express");
const { query, getClient } = require("../db/postgres");
const { authenticate, requireRole } = require("../middleware/auth");
const { getClientIp } = require("../utils/security");
const router = express.Router();
const callbackFollowUpStatuses = new Set([
  "not_answered",
  "busy",
  "callback",
  "interested",
  "not_interested",
  "wrong_number",
  "do_not_call",
  "converted"
]);
const interestTags = new Set(["interested", "need_to_think", "price_concern"]);

function emit(io, event, data) {
  if (io) io.emit(event, data);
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

function parseCallbackDate(value) {
  const match = typeof value === "string"
    ? value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)
    : null;
  if (!match) return null;

  const [, year, month, day, hour, minute] = match;
  const calendarDate = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute));
  const validCalendarDate = calendarDate.getUTCFullYear() === +year
    && calendarDate.getUTCMonth() === +month - 1
    && calendarDate.getUTCDate() === +day
    && calendarDate.getUTCHours() === +hour
    && calendarDate.getUTCMinutes() === +minute;
  const callbackInstant = new Date(`${value}:00+05:00`);
  if (!validCalendarDate || Number.isNaN(callbackInstant.getTime()) || callbackInstant <= new Date()) return null;

  return `${value.replace("T", " ")}:00`;
}

function makeOfferLocationKey(building, zoneName, category) {
  return JSON.stringify([building, zoneName, category].map(value =>
    String(value || "").trim().toLowerCase()
  ));
}

const offerIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.use(authenticate);

router.post("/", requireRole("super_admin", "manager", "team_leader", "agent"), async (req, res) => {
  const user = req.user;
  const {
    lead_id, status, name, email, note, callback_at, area, zone_name,
    location_category, offer_id, already_package, interest_tag
  } = req.body;
  if (!lead_id || !status) return res.status(400).json({ error: "lead_id and status required" });
  if (interest_tag !== undefined && interest_tag !== null &&
      (typeof interest_tag !== "string" || (interest_tag !== "" && !interestTags.has(interest_tag)))) {
    return res.status(400).json({ error: "Choose a valid customer interest tag" });
  }
  const normalizedInterestTag = typeof interest_tag === "string" && interest_tag ? interest_tag : null;
  const normalizedAlreadyPackage = typeof already_package === "string" && already_package.trim()
    ? already_package.trim().slice(0, 50)
    : null;

  if (email !== undefined && email !== null && typeof email !== "string") {
    return res.status(400).json({ error: "Customer email must be text" });
  }
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (normalizedEmail && (
    normalizedEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  )) {
    return res.status(400).json({ error: "Enter a valid customer email address" });
  }

  const normalizedNote = typeof note === "string" ? note.trim() : "";
  let callbackDate = null;
  if (status === "callback") {
    if (!callback_at || !normalizedNote) {
      return res.status(400).json({ error: "Callback date/time and reason are required" });
    }
    callbackDate = parseCallbackDate(callback_at);
    if (!callbackDate) {
      return res.status(400).json({ error: "Callback date/time must be in the future" });
    }
  }

  try {
    const { rows: leadRows } = await query(
      "SELECT * FROM leads WHERE id = $1 AND locked_by = $2 AND status = 'locked'",
      [lead_id, user.id]
    );
    if (leadRows.length === 0) return res.status(403).json({ error: "Lead not locked by you" });
    const lead = leadRows[0];
    let selectedOffer = null;
    if (offer_id) {
      if (typeof offer_id !== "string" || !offerIdPattern.test(offer_id)) {
        return res.status(400).json({ error: "Invalid offer id" });
      }
      if (!area || typeof area !== "string") {
        return res.status(400).json({ error: "Select a location before choosing an offer" });
      }
      const locationKey = makeOfferLocationKey(area, zone_name, location_category);
      const { rows: offerRows } = await query(
        `SELECT id, offer_name, price, discount_details
         FROM location_offers
         WHERE id = $1 AND active = true
           AND (valid_from IS NULL OR valid_from <= CURRENT_DATE)
           AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
           AND (location_key = $2
             OR (LOWER(BTRIM(building)) = LOWER(BTRIM($3))
                 AND LOWER(BTRIM(COALESCE(zone_name, ''))) = LOWER(BTRIM(COALESCE($4, '')))))`,
        [offer_id, locationKey, area, zone_name || ""]
      );
      if (!offerRows.length) {
        // Selected option may be a catalog package plan (saved on this
        // location / zone) instead of a location offer — accept the package
        // id so the agent form can submit with a popup-selected package.
        const { rows: pkgRows } = await query(
          `SELECT p.id, p.package_name AS offer_name, p.price,
                  COALESCE((
                    SELECT STRING_AGG(DISTINCT cd.discount_details, ' | ' ORDER BY cd.discount_details)
                      FROM catalog_discounts cd
                     WHERE cd.package_id = p.id
                        OR EXISTS (SELECT 1 FROM package_discount_links pdl WHERE pdl.package_id = p.id AND pdl.discount_id = cd.id)
                        OR EXISTS (
                          SELECT 1 FROM location_package_discounts lpd
                          JOIN locations l2 ON l2.id = lpd.location_id
                          WHERE lpd.package_id = p.id AND lpd.discount_id = cd.id
                            AND LOWER(BTRIM(l2.building)) = LOWER(BTRIM($2))
                            AND LOWER(BTRIM(COALESCE(l2.zone_name, ''))) = LOWER(BTRIM(COALESCE($3, '')))
                            AND LOWER(BTRIM(COALESCE(l2.package, ''))) = LOWER(BTRIM(COALESCE($4, '')))
                        )
                  ), '') AS discount_details
             FROM catalog_packages p
            WHERE p.id = $1 AND p.active = TRUE
              AND (
                EXISTS (
                  SELECT 1 FROM location_packages lp
                  JOIN locations l ON l.id = lp.location_id
                  WHERE lp.package_id = p.id
                    AND LOWER(BTRIM(l.building)) = LOWER(BTRIM($2))
                    AND LOWER(BTRIM(COALESCE(l.zone_name, ''))) = LOWER(BTRIM(COALESCE($3, '')))
                    AND LOWER(BTRIM(COALESCE(l.package, ''))) = LOWER(BTRIM(COALESCE($4, '')))
                )
                OR (p.building_mode = 'all' AND $4 <> '' AND $4 = ANY(p.zone_categories))
              )`,
          [offer_id, area, zone_name || "", location_category || ""]
        );
        if (!pkgRows.length) {
          return res.status(400).json({ error: "The selected offer is no longer available for this location" });
        }
        selectedOffer = { ...pkgRows[0], id: null };
      } else {
        selectedOffer = offerRows[0];
      }
    }

    // Calculate call duration from lead call_start_at
    let callDurationSeconds = 0;
    let callStartAt = null;
    if (lead.call_start_at) {
      callStartAt = new Date(lead.call_start_at);
      callDurationSeconds = Math.floor((Date.now() - callStartAt.getTime()) / 1000);
    }

    // Check fast status risk
    const { rows: revealRows } = await query(
      `SELECT created_at FROM audit_logs
       WHERE user_id = $1 AND lead_id = $2 AND action = 'number_revealed'
       ORDER BY created_at DESC LIMIT 1`,
      [user.id, lead_id]
    );
    if (revealRows.length > 0) {
      const seconds = (Date.now() - new Date(revealRows[0].created_at).getTime()) / 1000;
      if (seconds < 5) {
        await addAlert("warning", user.id, `${user.name} submitted status ${seconds.toFixed(1)}s after reveal`);
      }
    }

    // Check late response (> 3 minutes)
    if (callDurationSeconds > 180) {
      await addAlert("warning", user.id, `${user.name} late response: ${Math.floor(callDurationSeconds / 60)}m ${callDurationSeconds % 60}s on lead ${lead_id}`);
    }

    // Status transition logic
    let newStatus = lead.status;
    let visibleAt = new Date();
    let assignedTo = user.id;

    switch (status) {
      case "not_answered":
        newStatus = "retry_scheduled";
        assignedTo = user.id;
        // 4 attempts tak: 2-2 ghante baad retry
        visibleAt = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2 hours
        break;
      case "busy":
        newStatus = "retry_scheduled";
        assignedTo = user.id;
        visibleAt = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2 hours
        break;
      case "callback":
        newStatus = "callback_scheduled";
        assignedTo = user.id;
        visibleAt = callbackDate;
        break;
      case "interested":
        newStatus = "interested";   // interested hi rakho taake Enquiry page mein dikhay
        assignedTo = user.id;
        break;
      case "converted":
        newStatus = "converted";
        assignedTo = user.id;
        break;
      case "do_not_call":
        newStatus = "do_not_call";
        assignedTo = null;
        break;
      default:
        newStatus = "closed";
        assignedTo = null;
    }

    // Enforce max 4 attempts per lead - if exceeded, close it
    const newAttemptCount = lead.attempts + 1;
    if (newAttemptCount >= 4 && !["converted", "do_not_call", "interested", "callback"].includes(status)) {
      newStatus = "closed";
      assignedTo = null;
    }

    await query(
      `UPDATE leads SET status = $1, assigned_to = $2, locked_by = NULL, locked_until = NULL,
       revealed = false, last_note = $3, attempts = attempts + 1, visible_at = $4, call_start_at = NULL,
       area = COALESCE($6, area),
       zone_name = CASE WHEN $6 IS NOT NULL THEN NULLIF($7, '') ELSE zone_name END,
       already_package = COALESCE($8, already_package),
       package_name = $9,
       name = COALESCE($10, name),
       location_category = CASE WHEN $6 IS NOT NULL THEN NULLIF($11, '') ELSE location_category END,
       offer_id = $12,
       packages_detail = $13,
       email = COALESCE($14, email),
       interest_tag = CASE WHEN $15 THEN $16 ELSE interest_tag END
       WHERE id = $5`,
      [
        newStatus, assignedTo, normalizedNote, visibleAt, lead_id,
        area || null, zone_name || "", normalizedAlreadyPackage,
        selectedOffer?.offer_name || null, name || null,
        location_category || "", selectedOffer?.id || null,
        selectedOffer
          ? [selectedOffer.discount_details, selectedOffer.price !== null ? `Price: ${selectedOffer.price}` : ""]
            .filter(Boolean).join(" | ").slice(0, 255) || null
          : null,
        normalizedEmail || null,
        interest_tag !== undefined,
        normalizedInterestTag
      ]
    );

    await query(
      `INSERT INTO attempts (
         lead_id, user_id, status, note, callback_at, call_start_at, call_duration_seconds,
         interest_tag, offer_name, offer_price, offer_discount
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        lead_id, user.id, status, normalizedNote, callbackDate || null, callStartAt, callDurationSeconds,
        interest_tag === undefined ? lead.interest_tag : normalizedInterestTag,
        selectedOffer?.offer_name || null,
        selectedOffer?.price ?? null,
        selectedOffer?.discount_details || null
      ]
    );

    await logAudit(user.id, "status_submitted", lead_id, `Status: ${status}`, getClientIp(req), req.headers["user-agent"]);
    emit(req.app.get("io"), "status_updated", { 
      leadId: lead_id, 
      userId: user.id, 
      agentName: user.name,
      status, 
      newStatus,
      leadPhone: lead.phone,
      leadName: name || lead.name || "",
      area: area || lead.area || "",
      packageName: selectedOffer?.offer_name || ""
    });

    res.json({ success: true, newStatus });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/callback-follow-up", requireRole("agent"), async (req, res) => {
  const user = req.user;
  const { lead_id, status, note, callback_at } = req.body;
  if (!lead_id || !callbackFollowUpStatuses.has(status)) {
    return res.status(400).json({ error: "A valid lead and status are required" });
  }

  const normalizedNote = typeof note === "string" ? note.trim() : "";
  let callbackDate = null;
  if (status === "callback") {
    if (!normalizedNote || !callback_at) {
      return res.status(400).json({ error: "Callback date/time and reason are required" });
    }
    callbackDate = parseCallbackDate(callback_at);
    if (!callbackDate) return res.status(400).json({ error: "Callback date/time must be in the future" });
  }

  let client;
  let transactionOpen = false;
  try {
    client = await getClient();
    await client.query("BEGIN");
    transactionOpen = true;
    const { rows } = await client.query(
      `SELECT * FROM leads
       WHERE id = $1 AND assigned_to = $2 AND status = 'callback_scheduled'
         AND (locked_by IS NULL OR locked_until <= NOW())
       FOR UPDATE`,
      [lead_id, user.id]
    );
    if (rows.length === 0) {
      await client.query("ROLLBACK");
      transactionOpen = false;
      return res.status(409).json({ error: "This callback is no longer available to update" });
    }

    const lead = rows[0];
    let newStatus;
    let assignedTo = user.id;
    let visibleAt = new Date();
    switch (status) {
      case "not_answered":
      case "busy":
        newStatus = "retry_scheduled";
        visibleAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
        break;
      case "callback":
        newStatus = "callback_scheduled";
        visibleAt = callbackDate;
        break;
      case "interested":
        newStatus = "interested";
        break;
      case "converted":
        newStatus = "converted";
        break;
      case "do_not_call":
        newStatus = "do_not_call";
        assignedTo = null;
        break;
      default:
        newStatus = "closed";
        assignedTo = null;
    }

    const newAttemptCount = lead.attempts + 1;
    if (newAttemptCount >= 4 && !["converted", "do_not_call", "interested", "callback"].includes(status)) {
      newStatus = "closed";
      assignedTo = null;
    }

    await client.query(
      `UPDATE leads
       SET status = $1, assigned_to = $2, locked_by = NULL, locked_until = NULL,
           revealed = false, last_note = $3, attempts = attempts + 1,
           visible_at = $4, call_start_at = NULL
       WHERE id = $5`,
      [newStatus, assignedTo, normalizedNote, visibleAt, lead_id]
    );
    await client.query(
      `INSERT INTO attempts (lead_id, user_id, status, note, callback_at, call_start_at, call_duration_seconds)
       VALUES ($1, $2, $3, $4, $5, NULL, 0)`,
      [lead_id, user.id, status, normalizedNote, callbackDate]
    );
    await client.query(
      `INSERT INTO audit_logs (user_id, action, lead_id, detail, ip_address, user_agent)
       VALUES ($1, 'callback_follow_up_updated', $2, $3, $4, $5)`,
      [user.id, lead_id, `Status: ${status}`, getClientIp(req), req.headers["user-agent"]]
    );
    await client.query("COMMIT");
    transactionOpen = false;

    emit(req.app.get("io"), "status_updated", {
      leadId: lead_id,
      userId: user.id,
      agentName: user.name,
      status,
      newStatus,
      leadPhone: lead.phone,
      leadName: lead.name || ""
    });
    res.json({ success: true, newStatus });
  } catch (err) {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Callback follow-up rollback failed:", rollbackError);
      }
    }
    res.status(500).json({ error: err.message });
  } finally {
    if (client) client.release();
  }
});

router.get("/", async (req, res) => {
  const { lead_id, user_id, page = 1, limit = 50 } = req.query;
  let sql = `SELECT a.*, u.name as user_name, l.phone as lead_phone
             FROM attempts a
             LEFT JOIN users u ON a.user_id = u.id
             LEFT JOIN leads l ON a.lead_id = l.id
             WHERE 1=1`;
  const params = [];
  let idx = 1;

  if (lead_id) { sql += ` AND a.lead_id = $${idx++}`; params.push(lead_id); }
  if (user_id) { sql += ` AND a.user_id = $${idx++}`; params.push(user_id); }

  sql += ` ORDER BY a.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
  params.push(parseInt(limit), (parseInt(page) - 1) * parseInt(limit));

  try {
    const { rows } = await query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
