const express = require("express");
const { query } = require("../db/postgres");
const { authenticate, requireRole, requirePermission } = require("../middleware/auth");
const { normalizePermissions } = require("../utils/permissions");
const router = express.Router();

router.use(authenticate);

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function escapeCsv(val) {
  if (val == null) return "";
  let s = String(val);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function csvCell(val) {
  if (val == null) return "";
  if (val instanceof Date) return val.toISOString();
  return escapeCsv(val);
}

function makeCtx() {
  return { conditions: ["1=1"], params: [] };
}

function addEq(ctx, expr, value) {
  ctx.params.push(value);
  ctx.conditions.push(`${expr} = $${ctx.params.length}`);
}

function addSearch(ctx, fields, term) {
  const text = String(term || "").trim();
  if (!text) return;
  ctx.params.push(`%${text}%`);
  const ph = `$${ctx.params.length}`;
  ctx.conditions.push(`(${fields.map(f => `${f} ILIKE ${ph}`).join(" OR ")})`);
}

function addDateRange(ctx, column, from, to) {
  if (from) {
    if (!datePattern.test(from) || Number.isNaN(Date.parse(from))) throw new HttpError(400, "Invalid date_from");
    ctx.params.push(from);
    ctx.conditions.push(`${column} >= $${ctx.params.length}::date`);
  }
  if (to) {
    if (!datePattern.test(to) || Number.isNaN(Date.parse(to))) throw new HttpError(400, "Invalid date_to");
    ctx.params.push(to);
    ctx.conditions.push(`${column} < ($${ctx.params.length}::date + INTERVAL '1 day')`);
  }
}

function uuidValue(value, name) {
  if (!value) return null;
  if (!uuidPattern.test(value)) throw new HttpError(400, `Invalid ${name}`);
  return value;
}

function enumValue(value, allowed, name) {
  if (!value) return null;
  if (!allowed.includes(value)) throw new HttpError(400, `Invalid ${name}`);
  return value;
}

function boolValue(value, name) {
  if (value == null || value === "") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new HttpError(400, `Invalid ${name}`);
}

async function tableColumns(table) {
  const { rows } = await query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table]
  );
  return rows.map(r => r.column_name);
}

async function streamExport(res, buildSql, filename) {
  const { sql, params, headers, orderBy } = await buildSql();
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.write(headers.join(",") + "\n");

  const PAGE = 5000;
  let offset = 0;
  try {
    for (;;) {
      const pageParams = [...params, PAGE, offset];
      const { rows } = await query(
        `${sql} ORDER BY ${orderBy} LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
        pageParams
      );
      if (!rows.length) break;
      let chunk = "";
      for (const row of rows) {
        chunk += headers.map(h => csvCell(row[h])).join(",") + "\n";
      }
      res.write(chunk);
      if (rows.length < PAGE) break;
      offset += PAGE;
    }
  } catch (err) {
    console.error("Export streaming failed:", err);
  }
  res.end();
}

const LEAD_STATUSES = ["new", "locked", "retry_scheduled", "callback_scheduled", "in_progress", "converted", "closed", "do_not_call", "invalid", "interested"];
const USER_ROLES = ["super_admin", "manager", "team_leader", "agent", "auditor", "hr"];

function buildLeadsExport(q) {
  const ctx = makeCtx();
  const campaignId = uuidValue(q.campaign_id, "campaign_id");
  if (campaignId) addEq(ctx, "l.campaign_id", campaignId);
  const status = enumValue(q.status, LEAD_STATUSES, "status");
  if (status) addEq(ctx, "l.status", status);
  const assignedTo = uuidValue(q.assigned_to || q.agent_id, "assigned_to");
  if (assignedTo) addEq(ctx, "l.assigned_to", assignedTo);
  if (q.source) addEq(ctx, "l.source", String(q.source));
  addDateRange(ctx, "l.created_at", q.date_from, q.date_to);
  addSearch(ctx, ["l.phone", "l.name", "l.email", "l.city"], q.search);
  if (q.phone) addSearch(ctx, ["l.phone"], String(q.phone));
  if (q.name) addSearch(ctx, ["l.name"], String(q.name));
  if (q.city) addSearch(ctx, ["l.city"], String(q.city));
  const minAttempts = parseInt(q.min_attempts || "", 10);
  if (Number.isFinite(minAttempts) && minAttempts >= 0) {
    ctx.params.push(minAttempts);
    ctx.conditions.push(`l.attempts >= $${ctx.params.length}`);
  }
  const maxAttempts = parseInt(q.max_attempts || "", 10);
  if (Number.isFinite(maxAttempts) && maxAttempts >= 0) {
    ctx.params.push(maxAttempts);
    ctx.conditions.push(`l.attempts <= $${ctx.params.length}`);
  }

  const headers = ["phone", "name", "email", "city", "source", "status", "attempts", "last_note", "campaign_name", "assigned_agent", "area", "zone_name", "already_package", "created_at"];
  return {
    headers,
    orderBy: "l.created_at DESC, l.id",
    sql: `SELECT l.phone, l.name, l.email, l.city, l.source, l.status, l.attempts, l.last_note,
                 c.name AS campaign_name, u.name AS assigned_agent, l.area, l.zone_name, l.already_package, l.created_at
          FROM leads l
          LEFT JOIN campaigns c ON c.id = l.campaign_id
          LEFT JOIN users u ON u.id = l.assigned_to
          WHERE ${ctx.conditions.join(" AND ")}`,
    params: ctx.params
  };
}

function buildUsersExport(q) {
  const ctx = makeCtx();
  const role = enumValue(q.role, USER_ROLES, "role");
  if (role) addEq(ctx, "u.role", role);
  const active = boolValue(q.active, "active");
  if (active !== null) addEq(ctx, "u.active", active);
  addDateRange(ctx, "u.created_at", q.date_from, q.date_to);
  addSearch(ctx, ["u.name", "u.email"], q.search);

  const headers = ["name", "email", "role", "active", "branch_name", "totp_enabled", "last_login_at", "created_at"];
  return {
    headers,
    orderBy: "u.created_at ASC, u.id",
    sql: `SELECT u.name, u.email, u.role, u.active, b.name AS branch_name, u.totp_enabled, u.last_login_at, u.created_at
          FROM users u
          LEFT JOIN branches b ON b.id = u.branch_id
          WHERE ${ctx.conditions.join(" AND ")}`,
    params: ctx.params
  };
}

function buildCampaignsExport(q) {
  const ctx = makeCtx();
  const status = enumValue(q.status, ["active", "paused", "archived"], "status");
  if (status) addEq(ctx, "c.status", status);
  const branchId = q.branch_id ? uuidValue(q.branch_id, "branch_id") : null;
  if (branchId) addEq(ctx, "c.branch_id", branchId);
  addDateRange(ctx, "c.created_at", q.date_from, q.date_to);
  addSearch(ctx, ["c.name"], q.search);

  const headers = ["id", "name", "status", "branch_id", "branch_name", "created_at", "updated_at"];
  return {
    headers,
    orderBy: "c.created_at DESC, c.id",
    sql: `SELECT c.id, c.name, c.status, c.branch_id, b.name AS branch_name, c.created_at, c.updated_at
          FROM campaigns c LEFT JOIN branches b ON b.id = c.branch_id WHERE ${ctx.conditions.join(" AND ")}`,
    params: ctx.params
  };
}

function buildAttemptsExport(q) {
  const ctx = makeCtx();
  if (q.status) addEq(ctx, "a.status", String(q.status).slice(0, 50));
  const agentId = uuidValue(q.agent_id || q.user_id, "agent_id");
  if (agentId) addEq(ctx, "a.user_id", agentId);
  addDateRange(ctx, "a.created_at", q.date_from, q.date_to);
  addSearch(ctx, ["l.phone", "l.name"], q.search);

  const headers = ["lead_phone", "lead_name", "agent_name", "status", "note", "callback_at", "created_at"];
  return {
    headers,
    orderBy: "a.created_at DESC, a.id",
    sql: `SELECT l.phone AS lead_phone, l.name AS lead_name, u.name AS agent_name, a.status, a.note, a.callback_at, a.created_at
          FROM attempts a
          JOIN leads l ON l.id = a.lead_id
          JOIN users u ON u.id = a.user_id
          WHERE ${ctx.conditions.join(" AND ")}`,
    params: ctx.params
  };
}

function buildCallsExport(q, user) {
  const ctx = makeCtx();
  if (user.role === "agent") {
    ctx.params.push(user.id);
    ctx.conditions.push(`(cl.caller_id = $${ctx.params.length} OR cl.callee_id = $${ctx.params.length})`);
  } else {
    const userId = uuidValue(q.user_id, "user_id");
    if (userId) {
      ctx.params.push(userId);
      ctx.conditions.push(`(cl.caller_id = $${ctx.params.length} OR cl.callee_id = $${ctx.params.length})`);
    }
  }
  const status = enumValue(q.status, ["answered", "missed", "declined"], "status");
  if (status) addEq(ctx, "cl.status", status);
  addDateRange(ctx, "cl.started_at", q.date_from, q.date_to);

  const headers = ["caller_name", "caller_email", "callee_name", "callee_email", "status", "duration_seconds", "started_at", "answered_at", "ended_at"];
  return {
    headers,
    orderBy: "cl.started_at DESC, cl.id",
    sql: `SELECT cu.name AS caller_name, cu.email AS caller_email, ce.name AS callee_name, ce.email AS callee_email,
                 cl.status, cl.duration_seconds, cl.started_at, cl.answered_at, cl.ended_at
          FROM call_logs cl
          JOIN users cu ON cu.id = cl.caller_id
          JOIN users ce ON ce.id = cl.callee_id
          WHERE ${ctx.conditions.join(" AND ")}`,
    params: ctx.params
  };
}

async function buildStarExport(q, table, alias, searchFields, orderBy, extraFilters) {
  const ctx = makeCtx();
  if (extraFilters) extraFilters(ctx, q);
  addSearch(ctx, searchFields.map(f => `${alias}.${f}`), q.search);
  const headers = await tableColumns(table);
  return {
    headers,
    orderBy,
    sql: `SELECT ${alias}.* FROM ${table} ${alias} WHERE ${ctx.conditions.join(" AND ")}`,
    params: ctx.params
  };
}

function activeFilter(ctx, q, expr) {
  const active = boolValue(q.active, "active");
  if (active !== null) addEq(ctx, expr, active);
}

const ENTITIES = {
  leads: {
    roles: ["super_admin", "manager", "team_leader"],
    filename: () => `leads-export-${Date.now()}.csv`,
    build: (q) => buildLeadsExport(q)
  },
  users: {
    roles: ["super_admin"],
    filename: () => `users-export-${Date.now()}.csv`,
    build: (q) => buildUsersExport(q)
  },
  campaigns: {
    roles: ["super_admin", "manager", "team_leader"],
    filename: () => `campaigns-export-${Date.now()}.csv`,
    build: (q) => buildCampaignsExport(q)
  },
  attempts: {
    roles: ["super_admin", "manager", "team_leader"],
    filename: () => `attempts-export-${Date.now()}.csv`,
    build: (q) => buildAttemptsExport(q)
  },
  calls: {
    roles: ["super_admin", "manager", "hr", "team_leader", "agent", "auditor"],
    filename: () => `calls-export-${Date.now()}.csv`,
    build: (q, user) => buildCallsExport(q, user)
  },
  locations: {
    roles: ["super_admin", "manager", "team_leader"],
    filename: () => `locations-export-${Date.now()}.csv`,
    build: (q) => buildStarExport(q, "locations", "loc", ["building", "zone_name", "emirate", "ga_id"], "loc.building ASC NULLS LAST, loc.id", (ctx) => {
      if (q.emirate) addEq(ctx, "loc.emirate", String(q.emirate));
      if (q.zone_name) addEq(ctx, "loc.zone_name", String(q.zone_name));
    })
  },
  packages: {
    roles: ["super_admin", "manager", "team_leader"],
    filename: () => `packages-export-${Date.now()}.csv`,
    build: (q) => buildStarExport(q, "catalog_packages", "cp", ["package_name", "package_code"], "cp.package_name ASC, cp.id", (ctx) => activeFilter(ctx, q, "cp.active"))
  },
  discounts: {
    roles: ["super_admin", "manager", "team_leader"],
    filename: () => `discounts-export-${Date.now()}.csv`,
    build: (q) => buildStarExport(q, "catalog_discounts", "cd", ["discount_name", "discount_code"], "cd.discount_name ASC, cd.id", (ctx) => activeFilter(ctx, q, "cd.active"))
  },
  offers: {
    roles: ["super_admin", "manager", "team_leader"],
    filename: () => `offers-export-${Date.now()}.csv`,
    build: (q) => {
      const ctx = makeCtx();
      activeFilter(ctx, q, "lo.active");
      if (q.zone_name) addEq(ctx, "lo.zone_name", String(q.zone_name));
      addSearch(ctx, ["lo.building", "lo.offer_name", "lo.zone_name"], q.search);
      return {
        headers: ["id", "building", "zone_name", "location_category", "offer_name", "description", "price", "discount_details", "valid_from", "valid_to", "active", "package_name", "created_by_name", "created_at", "updated_at"],
        orderBy: "lo.building ASC, lo.offer_name ASC, lo.id",
        sql: `SELECT lo.id, lo.building, lo.zone_name, lo.location_category, lo.offer_name, lo.description, lo.price,
                     lo.discount_details, lo.valid_from, lo.valid_to, lo.active, cp.package_name, u.name AS created_by_name,
                     lo.created_at, lo.updated_at
              FROM location_offers lo
              LEFT JOIN catalog_packages cp ON cp.id = lo.package_id
              LEFT JOIN users u ON u.id = lo.created_by
              WHERE ${ctx.conditions.join(" AND ")}`,
        params: ctx.params
      };
    }
  }
};

function entityHandler(entity) {
  return async (req, res) => {
    const cfg = ENTITIES[entity];
    try {
      const built = await cfg.build(req.query, req.user);
      await streamExport(res, async () => built, cfg.filename());
    } catch (err) {
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
      console.error(`Export ${entity} failed:`, err);
      return res.status(500).json({ error: "Export failed" });
    }
  };
}

router.get("/leads", requirePermission("export_leads"), entityHandler("leads"));

router.get("/:entity", (req, res, next) => {
  const cfg = ENTITIES[req.params.entity];
  if (!cfg || req.params.entity === "leads") return res.status(404).json({ error: "Unknown export table" });
  if (req.params.entity === "campaigns") return requirePermission("export_campaigns")(req, res, next);
  if (req.params.entity === "users") return requireRole("super_admin")(req, res, next);
  if (req.params.entity === "calls") {
    const stored = normalizePermissions(req.user.permissions);
    if (Object.prototype.hasOwnProperty.call(stored, "export_data")) {
      return requirePermission("export_data")(req, res, next);
    }
    return requireRole(...cfg.roles)(req, res, next);
  }
  return requirePermission("export_data")(req, res, next);
}, (req, res) => entityHandler(req.params.entity)(req, res));

module.exports = router;
