const PERMISSION_CATALOG = {
  export_leads: { label: "Export Leads", description: "Data tab se leads export kar sakta hai", defaultRoles: ["super_admin", "manager", "team_leader"] },
  export_data: { label: "Export Other Data", description: "Users, attempts, calls, locations, packages, discounts, offers export", defaultRoles: ["super_admin", "manager", "team_leader"] },
  import_leads: { label: "Import Leads", description: "CSV/Excel se leads import kar sakta hai", defaultRoles: ["super_admin", "manager", "team_leader"] },
  delete_leads: { label: "Delete Leads", description: "Single lead delete kar sakta hai", defaultRoles: ["super_admin", "manager"] },
  manage_campaigns: { label: "Manage Campaigns", description: "Campaign add / edit kar sakta hai", defaultRoles: ["super_admin", "manager", "team_leader"] },
  delete_campaigns: { label: "Delete Campaigns", description: "Campaign delete kar sakta hai", defaultRoles: ["super_admin", "manager"] },
  export_campaigns: { label: "Export Campaigns", description: "Campaigns tab se filtered CSV export", defaultRoles: ["super_admin", "manager", "team_leader"] },
  import_campaigns: { label: "Import Campaigns", description: "CSV/Excel se campaigns bulk import", defaultRoles: ["super_admin", "manager", "team_leader"] },
  manage_offers: { label: "Manage Offers", description: "Locations, packages, discounts, feeds add/edit/link", defaultRoles: ["super_admin", "manager", "team_leader", "hr"] },
  delete_offers: { label: "Delete Offers Data", description: "Location/package/discount delete aur bulk delete", defaultRoles: ["super_admin", "manager"] },
  make_calls: { label: "Make Calls", description: "Team calls (simulated) kar sakta hai", defaultRoles: ["super_admin", "manager", "team_leader", "agent", "hr", "auditor"] },
  view_reports: { label: "View Reports", description: "Reports dekh sakta hai", defaultRoles: ["super_admin", "manager", "team_leader", "agent", "auditor"] },
  view_data: { label: "View Data Tab", description: "Data (import/export) tab dekh sakta hai", defaultRoles: ["super_admin", "manager", "team_leader", "agent", "auditor"] },
  manage_users: { label: "Manage Users", description: "Sirf Super Admin — user add/edit/delete aur permissions", defaultRoles: ["super_admin"] },
  manage_announcements: { label: "Manage Announcements", description: "Agents ke liye announcements schedule / edit / delete kar sakta hai", defaultRoles: ["super_admin", "manager", "team_leader", "hr"] },
  manage_settings: { label: "Manage Settings", description: "Branches aur admin settings", defaultRoles: ["super_admin", "manager"] }
};

const PERMISSION_KEYS = Object.keys(PERMISSION_CATALOG);

function normalizePermissions(value) {
  if (!value) return {};
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  if (typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const key of PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = value[key] === true;
  }
  return out;
}

function sanitizePermissions(value) {
  if (value === undefined) return undefined;
  if (value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return null;
  return normalizePermissions(value);
}

function hasPermission(user, key) {
  if (!user) return false;
  if (user.role === "super_admin") return true;
  const cfg = PERMISSION_CATALOG[key];
  if (!cfg) return false;
  const stored = normalizePermissions(user.permissions);
  if (Object.prototype.hasOwnProperty.call(stored, key)) return stored[key] === true;
  if (user.effectivePermissions && Object.prototype.hasOwnProperty.call(user.effectivePermissions, key) && !Object.prototype.hasOwnProperty.call(user.permissions || {}, key)) {
    return user.effectivePermissions[key] === true;
  }
  return cfg.defaultRoles.includes(user.role);
}

function effectivePermissions(user) {
  const out = {};
  for (const key of PERMISSION_KEYS) out[key] = hasPermission(user, key);
  return out;
}

module.exports = { PERMISSION_CATALOG, PERMISSION_KEYS, normalizePermissions, sanitizePermissions, hasPermission, effectivePermissions };
