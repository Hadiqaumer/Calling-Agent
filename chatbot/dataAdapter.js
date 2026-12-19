// LeadGuard chatbot - data layer.
// Har query yahan role ke hisaab se scope hoti hai, bilkul wese hi jaise panel ke routes
// (routes/leads.js) karte hain:
//   agent                         -> sirf apni leads / attempts
//   manager, team_leader, auditor -> apni branch (agar branch_id set hai, warna sab)
//   super_admin                   -> sab kuch
// `user` wahi object hai jo authenticate middleware ne req.user mein rakha hai.

const { query } = require("../server/db/postgres");

const BRANCH_ROLES = new Set(["manager", "team_leader", "auditor"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LEAD_STATUSES = [
  "new", "locked", "retry_scheduled", "callback_scheduled", "in_progress",
  "converted", "closed", "do_not_call", "invalid", "interested",
];

function add(params, value) {
  params.push(value);
  return `$${params.length}`;
}

function likePattern(text) {
  // % aur _ ko escape karo taake search literal rahe
  return `%${String(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function validDate(value) {
  return typeof value === "string" && DATE_RE.test(value) ? value : null;
}

// ---- Role scopes (SQL fragments) ----
function leadScope(user, p, alias = "l") {
  if (user.role === "agent") {
    const id = add(p, user.id);
    return `(${alias}.assigned_to = ${id} OR ${alias}.locked_by = ${id})`;
  }
  if (BRANCH_ROLES.has(user.role)) {
    return user.branch_id ? `${alias}.branch_id = ${add(p, user.branch_id)}` : "TRUE";
  }
  if (user.role === "super_admin") return "TRUE";
  return "FALSE"; // hr wagera ko leads ka access nahi
}

function attemptScope(user, p, attemptAlias = "a", leadAlias = "l") {
  if (user.role === "agent") return `${attemptAlias}.user_id = ${add(p, user.id)}`;
  if (BRANCH_ROLES.has(user.role)) {
    return user.branch_id ? `${leadAlias}.branch_id = ${add(p, user.branch_id)}` : "TRUE";
  }
  if (user.role === "super_admin") return "TRUE";
  return "FALSE";
}

// ---- Summary ----
async function getSummary(user) {
  const out = { role: user.role };

  const lp = [];
  const lScope = leadScope(user, lp);
  const leads = await query(
    `SELECT l.status, COUNT(*)::int AS count FROM leads l WHERE ${lScope} GROUP BY l.status ORDER BY count DESC`,
    lp
  );
  out.leads_by_status = leads.rows;
  out.leads_total = leads.rows.reduce((s, r) => s + r.count, 0);

  const ap = [];
  const aScope = attemptScope(user, ap);
  const today = await query(
    `SELECT COUNT(*)::int AS attempts_today,
            COALESCE(SUM(a.call_duration_seconds), 0)::int AS talk_seconds_today
     FROM attempts a JOIN leads l ON l.id = a.lead_id
     WHERE ${aScope} AND a.created_at >= CURRENT_DATE`,
    ap
  );
  out.today = today.rows[0];

  const rem = await query(
    `SELECT COUNT(*)::int AS pending,
            COUNT(*) FILTER (WHERE remind_at < NOW())::int AS overdue
     FROM personal_reminders WHERE user_id = $1 AND done_at IS NULL`,
    [user.id]
  );
  out.my_reminders = rem.rows[0];

  return out;
}

// ---- Performance (period ke hisaab se) ----
const PERIODS = {
  today: "a.created_at >= CURRENT_DATE",
  yesterday: "a.created_at >= CURRENT_DATE - 1 AND a.created_at < CURRENT_DATE",
  last_7_days: "a.created_at >= CURRENT_DATE - 6",
  this_month: "a.created_at >= date_trunc('month', CURRENT_DATE)",
};

async function getPerformance(user, { period = "today" } = {}) {
  const range = PERIODS[period];
  if (!range) throw new Error(`period ye ho sakta hai: ${Object.keys(PERIODS).join(", ")}`);

  const p = [];
  const scope = attemptScope(user, p);
  const base = `FROM attempts a JOIN leads l ON l.id = a.lead_id JOIN users u ON u.id = a.user_id
                WHERE ${scope} AND ${range}`;

  const byStatus = await query(
    `SELECT a.status, COUNT(*)::int AS attempts,
            COALESCE(SUM(a.call_duration_seconds), 0)::int AS talk_seconds
     ${base} GROUP BY a.status ORDER BY attempts DESC`,
    p
  );
  const out = {
    period,
    total_attempts: byStatus.rows.reduce((s, r) => s + r.attempts, 0),
    by_status: byStatus.rows,
  };

  if (user.role !== "agent") {
    const byAgent = await query(
      `SELECT u.name AS agent, COUNT(*)::int AS attempts,
              COALESCE(SUM(a.call_duration_seconds), 0)::int AS talk_seconds
       ${base} GROUP BY u.id, u.name ORDER BY attempts DESC LIMIT 15`,
      p
    );
    out.by_agent = byAgent.rows;
  }
  return out;
}

// ---- Collections ----
const collections = {
  leads: {
    description: "Leads / customers (naam, phone, city, status, package, interest, last note)",
    allowedRoles: ["super_admin", "manager", "team_leader", "agent", "auditor"],
    async list(user, { status, search, dateFrom, dateTo, limit }) {
      const p = [];
      const where = [leadScope(user, p)];
      if (status) {
        if (!LEAD_STATUSES.includes(status)) {
          throw new Error(`status ye ho sakta hai: ${LEAD_STATUSES.join(", ")}`);
        }
        where.push(`l.status = ${add(p, status)}`);
      }
      if (search) {
        const s = add(p, likePattern(search));
        where.push(`(l.name ILIKE ${s} OR l.phone ILIKE ${s} OR l.city ILIKE ${s} OR l.email ILIKE ${s})`);
      }
      const from = validDate(dateFrom);
      const to = validDate(dateTo);
      if (from) where.push(`l.created_at >= ${add(p, from)}::date`);
      if (to) where.push(`l.created_at < ${add(p, to)}::date + INTERVAL '1 day'`);
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT l.id, l.name, l.phone, l.city, l.area, l.status, l.interest_tag, l.package_name,
                l.attempts, l.last_note, l.created_at, l.updated_at,
                c.name AS campaign, u.name AS assigned_to
         FROM leads l
         LEFT JOIN campaigns c ON c.id = l.campaign_id
         LEFT JOIN users u ON u.id = l.assigned_to
         WHERE ${where.join(" AND ")}
         ORDER BY l.updated_at DESC LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      if (!UUID_RE.test(id)) return null;
      const p = [];
      const scope = leadScope(user, p);
      const idp = add(p, id);
      const { rows } = await query(
        `SELECT l.id, l.name, l.phone, l.email, l.city, l.area, l.zone_name, l.status, l.interest_tag,
                l.package_name, l.packages_detail, l.already_package, l.source, l.attempts, l.last_note,
                l.created_at, l.updated_at, c.name AS campaign, u.name AS assigned_to, b.name AS branch
         FROM leads l
         LEFT JOIN campaigns c ON c.id = l.campaign_id
         LEFT JOIN users u ON u.id = l.assigned_to
         LEFT JOIN branches b ON b.id = l.branch_id
         WHERE ${scope} AND l.id = ${idp}`,
        p
      );
      if (!rows[0]) return null;
      const att = await query(
        `SELECT a.status, a.note, a.callback_at, a.created_at, a.call_duration_seconds, u.name AS agent
         FROM attempts a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.lead_id = $1 ORDER BY a.created_at DESC LIMIT 10`,
        [id]
      );
      return { ...rows[0], recent_attempts: att.rows };
    },
  },

  attempts: {
    description: "Call attempts jo leads par ki gayin (result, note, callback time, kitni der baat hui)",
    allowedRoles: ["super_admin", "manager", "team_leader", "agent", "auditor"],
    async list(user, { status, search, dateFrom, dateTo, limit }) {
      const p = [];
      const where = [attemptScope(user, p)];
      if (status) where.push(`a.status = ${add(p, String(status).slice(0, 50))}`);
      if (search) {
        const s = add(p, likePattern(search));
        where.push(`(l.name ILIKE ${s} OR l.phone ILIKE ${s})`);
      }
      const from = validDate(dateFrom);
      const to = validDate(dateTo);
      if (from) where.push(`a.created_at >= ${add(p, from)}::date`);
      if (to) where.push(`a.created_at < ${add(p, to)}::date + INTERVAL '1 day'`);
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT a.id, l.name AS lead_name, l.phone AS lead_phone, a.status, a.note, a.callback_at,
                a.call_duration_seconds, a.interest_tag, a.offer_name, a.created_at,
                u.name AS agent
         FROM attempts a
         JOIN leads l ON l.id = a.lead_id
         LEFT JOIN users u ON u.id = a.user_id
         WHERE ${where.join(" AND ")}
         ORDER BY a.created_at DESC LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      if (!UUID_RE.test(id)) return null;
      const p = [];
      const scope = attemptScope(user, p);
      const idp = add(p, id);
      const { rows } = await query(
        `SELECT a.id, l.name AS lead_name, l.phone AS lead_phone, a.status, a.note, a.callback_at,
                a.call_duration_seconds, a.interest_tag, a.offer_name, a.offer_price, a.offer_discount,
                a.created_at, u.name AS agent
         FROM attempts a
         JOIN leads l ON l.id = a.lead_id
         LEFT JOIN users u ON u.id = a.user_id
         WHERE ${scope} AND a.id = ${idp}`,
        p
      );
      return rows[0] || null;
    },
  },

  team_calls: {
    description: "Team ke andar internal calls (kis ne kis ko call ki, answered / missed / declined, duration)",
    allowedRoles: null,
    async list(user, { status, search, dateFrom, dateTo, limit }) {
      const p = [];
      const where = [];
      if (user.role !== "super_admin") {
        const id = add(p, user.id);
        where.push(`(c.caller_id = ${id} OR c.callee_id = ${id})`);
      }
      if (status) {
        if (!["answered", "missed", "declined"].includes(status)) {
          throw new Error("status ye ho sakta hai: answered, missed, declined");
        }
        where.push(`c.status = ${add(p, status)}`);
      }
      if (search) {
        const s = add(p, likePattern(search));
        where.push(`(caller.name ILIKE ${s} OR callee.name ILIKE ${s})`);
      }
      const from = validDate(dateFrom);
      const to = validDate(dateTo);
      if (from) where.push(`c.started_at >= ${add(p, from)}::date`);
      if (to) where.push(`c.started_at < ${add(p, to)}::date + INTERVAL '1 day'`);
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT c.id, caller.name AS caller, callee.name AS callee, c.status,
                c.started_at, c.duration_seconds
         FROM call_logs c
         JOIN users caller ON caller.id = c.caller_id
         JOIN users callee ON callee.id = c.callee_id
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY c.started_at DESC LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      if (!UUID_RE.test(id)) return null;
      const p = [id];
      let scope = "";
      if (user.role !== "super_admin") {
        p.push(user.id);
        scope = "AND (c.caller_id = $2 OR c.callee_id = $2)";
      }
      const { rows } = await query(
        `SELECT c.id, caller.name AS caller, callee.name AS callee, c.status,
                c.started_at, c.answered_at, c.ended_at, c.duration_seconds
         FROM call_logs c
         JOIN users caller ON caller.id = c.caller_id
         JOIN users callee ON callee.id = c.callee_id
         WHERE c.id = $1 ${scope}`,
        p
      );
      return rows[0] || null;
    },
  },

  my_reminders: {
    description: "User ki apni personal reminders (pending ya done)",
    allowedRoles: null,
    async list(user, { status, search, dateFrom, dateTo, limit }) {
      const p = [user.id];
      const where = ["r.user_id = $1"];
      if (status === "pending") where.push("r.done_at IS NULL");
      else if (status === "done") where.push("r.done_at IS NOT NULL");
      else if (status) throw new Error("status ye ho sakta hai: pending, done");
      if (search) {
        const s = add(p, likePattern(search));
        where.push(`(r.title ILIKE ${s} OR r.description ILIKE ${s})`);
      }
      const from = validDate(dateFrom);
      const to = validDate(dateTo);
      if (from) where.push(`r.remind_at >= ${add(p, from)}::date`);
      if (to) where.push(`r.remind_at < ${add(p, to)}::date + INTERVAL '1 day'`);
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT r.id, r.title, r.description, r.remind_at, r.done_at
         FROM personal_reminders r WHERE ${where.join(" AND ")}
         ORDER BY r.remind_at DESC LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      if (!UUID_RE.test(id)) return null;
      const { rows } = await query(
        `SELECT id, title, description, remind_at, done_at, created_at
         FROM personal_reminders WHERE id = $1 AND user_id = $2`,
        [id, user.id]
      );
      return rows[0] || null;
    },
  },

  my_notes: {
    description: "User ki apni personal notes",
    allowedRoles: null,
    async list(user, { search, dateFrom, dateTo, limit }) {
      const p = [user.id];
      const where = ["n.user_id = $1"];
      if (search) where.push(`n.content ILIKE ${add(p, likePattern(search))}`);
      const from = validDate(dateFrom);
      const to = validDate(dateTo);
      if (from) where.push(`n.created_at >= ${add(p, from)}::date`);
      if (to) where.push(`n.created_at < ${add(p, to)}::date + INTERVAL '1 day'`);
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT n.id, LEFT(n.content, 500) AS content, n.created_at
         FROM personal_notes n WHERE ${where.join(" AND ")}
         ORDER BY n.created_at DESC LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      if (!UUID_RE.test(id)) return null;
      const { rows } = await query(
        "SELECT id, content, created_at FROM personal_notes WHERE id = $1 AND user_id = $2",
        [id, user.id]
      );
      return rows[0] || null;
    },
  },

  campaigns: {
    description: "Campaigns (naam aur status)",
    allowedRoles: ["super_admin", "manager", "team_leader", "agent", "auditor"],
    async list(user, { status, search, limit }) {
      const p = [];
      const where = [];
      if (user.role !== "super_admin" && user.branch_id) {
        where.push(`(c.branch_id IS NULL OR c.branch_id = ${add(p, user.branch_id)})`);
      }
      if (status) {
        if (!["active", "paused", "archived"].includes(status)) {
          throw new Error("status ye ho sakta hai: active, paused, archived");
        }
        where.push(`c.status = ${add(p, status)}`);
      }
      if (search) where.push(`c.name ILIKE ${add(p, likePattern(search))}`);
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT c.id, c.name, c.status, c.created_at FROM campaigns c
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY c.created_at DESC LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      if (!UUID_RE.test(id)) return null;
      const p = [id];
      let scope = "";
      if (user.role !== "super_admin" && user.branch_id) {
        p.push(user.branch_id);
        scope = "AND (c.branch_id IS NULL OR c.branch_id = $2)";
      }
      const { rows } = await query(
        `SELECT c.id, c.name, c.status, c.created_at FROM campaigns c WHERE c.id = $1 ${scope}`,
        p
      );
      return rows[0] || null;
    },
  },

  announcements: {
    description: "Abhi chal rahe announcements (title, message, priority)",
    allowedRoles: null,
    async list(user, { search, limit }) {
      const p = [];
      const where = ["a.active = true", "NOW() BETWEEN a.starts_at AND a.ends_at"];
      if (user.role !== "super_admin") {
        where.push(
          user.branch_id
            ? `(a.branch_id IS NULL OR a.branch_id = ${add(p, user.branch_id)})`
            : "a.branch_id IS NULL"
        );
      }
      if (search) {
        const s = add(p, likePattern(search));
        where.push(`(a.title ILIKE ${s} OR a.message ILIKE ${s})`);
      }
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT a.id, a.title, a.message, a.priority, a.starts_at, a.ends_at
         FROM announcements a WHERE ${where.join(" AND ")}
         ORDER BY a.starts_at DESC LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      const rows = await this.list(user, { limit: 25 });
      return rows.find((r) => r.id === id) || null;
    },
  },

  team: {
    description: "Team members ki list (naam, role, active hai ya nahi)",
    allowedRoles: ["super_admin", "manager", "team_leader"],
    async list(user, { search, limit }) {
      const p = [];
      const where = [];
      if (user.role !== "super_admin" && user.branch_id) {
        where.push(`u.branch_id = ${add(p, user.branch_id)}`);
      }
      if (search) where.push(`u.name ILIKE ${add(p, likePattern(search))}`);
      const lim = add(p, limit);
      const { rows } = await query(
        `SELECT u.id, u.name, u.role, u.active, b.name AS branch
         FROM users u LEFT JOIN branches b ON b.id = u.branch_id
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY u.name LIMIT ${lim}`,
        p
      );
      return rows;
    },
    async get(user, id) {
      if (!UUID_RE.test(id)) return null;
      const rows = await this.list(user, { limit: 200 });
      return rows.find((r) => r.id === id) || null;
    },
  },
};

module.exports = { getSummary, getPerformance, collections, PERIODS };
