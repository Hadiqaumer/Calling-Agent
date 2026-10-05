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
    document.querySelector("#sessionRole").textContent = currentUser.role.replace(/_/g, " ");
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
    document.addEventListener(evt, resetIdleTimer, true);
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

function canAccess(view) {
  const access = {
    agentView: ["super_admin", "manager", "team_leader", "agent"],
    leadsView: ["super_admin", "manager", "team_leader", "agent"],
    submittedEnquiriesView: ["super_admin", "manager", "team_leader"],
    dataView: ["super_admin", "manager", "team_leader", "agent", "auditor"],
    managerView: ["super_admin", "manager", "team_leader"],
    reportsView: ["super_admin", "manager", "team_leader", "agent", "auditor"],
    securityView: ["super_admin", "manager", "auditor"],
    adminView: ["super_admin"]
  };
  return access[view]?.includes(currentUser?.role);
}

document.querySelector("#logoutBtn")?.addEventListener("click", logout);
