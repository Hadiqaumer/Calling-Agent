let currentUser = null;
let idleTimer = null;
const IDLE_TIMEOUT = 15 * 60 * 1000; // 15 minutes

async function initAuth() {
  const token = getToken();
  if (!token) {
    window.location.href = "/login.html";
    return false;
  }

  try {
    const data = await API.auth.me();
    currentUser = data.user;
    document.querySelector("#sessionUser").textContent = currentUser.name;
    document.querySelector("#sessionRole").textContent = currentUser.role === "hr"
      ? "Human Resources"
      : currentUser.role.replace(/_/g, " ");
    document.querySelector("#appShell").style.display = "";
    startIdleTimer();
    return true;
  } catch (e) {
    window.location.href = "/login.html";
    return false;
  }
}

function startIdleTimer() {
  resetIdleTimer();
  ["mousedown", "keydown", "touchstart", "scroll"].forEach(evt => {
    document.addEventListener(evt, resetIdleTimer, { passive: true, capture: true });
  });
}

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    API.auth.logout().catch(() => {});
    localStorage.removeItem("leadguard_token");
    localStorage.removeItem("leadguard_user");
    alert("Session expired due to inactivity. Please login again.");
    window.location.href = "/login.html";
  }, IDLE_TIMEOUT);
}

async function logout() {
  try { await API.auth.logout(); } catch {}
  localStorage.removeItem("leadguard_token");
  localStorage.removeItem("leadguard_user");
  if (typeof closeSidebar === "function") closeSidebar();
  window.location.href = "/login.html";
}

const PERMISSION_DEFAULT_ROLES = {
  export_leads: ["super_admin", "manager", "team_leader"],
  export_data: ["super_admin", "manager", "team_leader"],
  import_leads: ["super_admin", "manager", "team_leader"],
  delete_leads: ["super_admin", "manager"],
  manage_campaigns: ["super_admin", "manager", "team_leader"],
  delete_campaigns: ["super_admin", "manager"],
  export_campaigns: ["super_admin", "manager", "team_leader"],
  import_campaigns: ["super_admin", "manager", "team_leader"],
  manage_offers: ["super_admin", "manager", "team_leader", "hr"],
  delete_offers: ["super_admin", "manager"],
  make_calls: ["super_admin", "manager", "team_leader", "agent", "hr", "auditor"],
  view_reports: ["super_admin", "manager", "team_leader", "agent", "auditor"],
  view_data: ["super_admin", "manager", "team_leader", "agent", "auditor"],
  manage_users: ["super_admin"],
  manage_announcements: ["super_admin", "manager", "team_leader", "hr"],
  manage_settings: ["super_admin", "manager"]
};

function hasPermission(key) {
  if (!currentUser) return false;
  if (currentUser.role === "super_admin") return true;
  const stored = currentUser.permissions || {};
  if (Object.prototype.hasOwnProperty.call(stored, key)) return stored[key] === true;
  if (currentUser.effectivePermissions && Object.prototype.hasOwnProperty.call(currentUser.effectivePermissions, key)) {
    return currentUser.effectivePermissions[key] === true;
  }
  return (PERMISSION_DEFAULT_ROLES[key] || []).includes(currentUser.role);
}

function canAccess(view) {
  const access = {
    agentDashboardView: ["super_admin", "manager", "team_leader", "agent", "auditor", "hr"],
    agentView: ["super_admin", "manager", "team_leader", "agent"],
    offersView: ["super_admin", "manager", "team_leader", "hr", "agent"],
    followupsView: ["super_admin", "manager", "team_leader", "agent", "auditor", "hr"],
    leadsView: ["super_admin", "manager", "team_leader", "agent"],
    submittedEnquiriesView: ["super_admin", "manager", "team_leader"],
    dataView: ["super_admin", "manager", "team_leader", "agent", "auditor"],
    notesView: ["super_admin", "manager", "team_leader", "hr", "agent"],
    remindersView: ["super_admin", "manager", "team_leader", "hr", "agent", "auditor"],
    scriptsView: ["super_admin", "manager", "team_leader", "hr", "agent"],
    managerView: ["super_admin", "manager", "team_leader"],
    duplicateAccessView: ["super_admin", "manager", "team_leader", "hr"],
    reportsView: ["super_admin", "manager", "team_leader", "agent", "auditor"],
    settingsView: ["agent"],
    securityView: ["super_admin", "manager", "auditor"],
    usersView: ["super_admin"],
    campaignsView: ["super_admin", "manager", "team_leader"],
    adminView: ["super_admin"],
    announcementsView: ["super_admin", "manager", "team_leader", "hr"]
  };
  if (view === "usersView") return currentUser?.role === "super_admin";
  if (view === "announcementsView") return hasPermission("manage_announcements") && access.announcementsView.includes(currentUser?.role);
  if (view === "campaignsView") {
    if (currentUser?.role === "super_admin") return true;
    if (hasPermission("manage_campaigns") || hasPermission("export_campaigns") || hasPermission("import_campaigns") || hasPermission("delete_campaigns")) return true;
    return false;
  }
  if (!access[view]?.includes(currentUser?.role)) return false;
  if (view === "dataView" && !hasPermission("view_data")) return false;
  if (view === "reportsView" && !hasPermission("view_reports")) return false;
  return true;
}

document.querySelector("#logoutBtn")?.addEventListener("click", logout);
