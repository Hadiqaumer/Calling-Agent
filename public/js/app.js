let activeView = "agentView";
let currentLead = null;
let socket = null;
let leadsPage = 1;
let policy = { maxRevealsPerHour: 80, allowCopyButton: true };

function toast(message, type = "info") {
  const container = document.querySelector("#toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function maskPhone(phone) {
  const clean = String(phone || "").replace(/[^\d+]/g, "").trim();
  if (clean.length <= 5) return "***";
  const tail = clean.slice(-4);
  const prefix = clean.startsWith("+") ? "+" : "";
  return `${prefix}*** *** ${tail}`;
}

function formatDate(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]);
}

function escapeJsString(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r");
}

// Modal system
function openModal(title, bodyHtml, footerHtml = "") {
  document.querySelector("#modalTitle").textContent = title;
  document.querySelector("#modalBody").innerHTML = bodyHtml;
  document.querySelector("#modalFooter").innerHTML = footerHtml;
  document.querySelector("#modalOverlay").style.display = "grid";
}

function closeModal() {
  document.querySelector("#modalOverlay").style.display = "none";
}

document.querySelector("#modalClose").addEventListener("click", closeModal);
document.querySelector("#modalOverlay").addEventListener("click", e => {
  if (e.target === document.querySelector("#modalOverlay")) closeModal();
});

// Modal footer event delegation
document.querySelector("#modalFooter").addEventListener("click", async e => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  const id = btn.dataset.id;

  if (action === "createUser") {
    try {
      await API.users.create({
        name: document.querySelector("#newName").value,
        email: document.querySelector("#newEmail").value,
        password: document.querySelector("#newPassword").value,
        role: document.querySelector("#newRole").value
      });
      closeModal();
      loadUsers();
      toast("User created", "success");
    } catch (err) {
      console.error("Create user error:", err);
      toast(err.message, "error");
    }
  }

  if (action === "saveUser") {
    try {
      await API.users.update(id, {
        name: document.querySelector("#editName").value,
        email: document.querySelector("#editEmail").value,
        role: document.querySelector("#editRole").value,
        active: document.querySelector("#editActive").checked
      });
      closeModal();
      loadUsers();
      toast("User updated", "success");
    } catch (err) {
      console.error("Update user error:", err);
      toast(err.message, "error");
    }
  }

  if (action === "createCampaign") {
    try {
      await API.campaigns.create({ name: document.querySelector("#newCName").value });
      closeModal();
      loadCampaigns();
      toast("Campaign created", "success");
    } catch (err) {
      console.error("Create campaign error:", err);
      toast(err.message, "error");
    }
  }

  if (action === "saveCampaign") {
    try {
      await API.campaigns.update(id, {
        name: document.querySelector("#editCName").value,
        status: document.querySelector("#editCStatus").value
      });
      closeModal();
      loadCampaigns();
      toast("Campaign updated", "success");
    } catch (err) {
      console.error("Update campaign error:", err);
      toast(err.message, "error");
    }
  }

  if (action === "createIP") {
    try {
      await API.ipWhitelist.create({
        ip_address: document.querySelector("#newIP").value,
        description: document.querySelector("#newIPDesc").value
      });
      closeModal();
      loadIPWhitelist();
      toast("IP added", "success");
    } catch (err) {
      console.error("Create IP error:", err);
      toast(err.message, "error");
    }
  }

  if (action === "changePassword") {
    try {
      await API.auth.changePassword(document.querySelector("#currPass").value, document.querySelector("#newPass").value);
      closeModal();
      toast("Password changed. Please login again.", "success");
      setTimeout(logout, 2000);
    } catch (err) {
      console.error("Change password error:", err);
      toast(err.message, "error");
    }
  }
});

// Table event delegation for edit/delete
document.querySelector("#userTable")?.addEventListener("click", async e => {
  const btn = e.target.closest("button");
  if (!btn) return;

  if (btn.dataset.userEdit) {
    const data = JSON.parse(btn.dataset.userEdit);
    openModal("Edit User", `
      <label class="field"><span>Name</span><input id="editName" value="${escapeHtml(data.name)}"></label>
      <label class="field"><span>Email</span><input id="editEmail" value="${escapeHtml(data.email)}"></label>
      <label class="field"><span>Role</span>
        <select id="editRole">
          <option value="super_admin" ${data.role === 'super_admin' ? 'selected' : ''}>Super Admin</option>
          <option value="manager" ${data.role === 'manager' ? 'selected' : ''}>Manager</option>
          <option value="team_leader" ${data.role === 'team_leader' ? 'selected' : ''}>Team Leader</option>
          <option value="agent" ${data.role === 'agent' ? 'selected' : ''}>Agent</option>
          <option value="auditor" ${data.role === 'auditor' ? 'selected' : ''}>Auditor</option>
        </select>
      </label>
      <label class="toggle"><input id="editActive" type="checkbox" ${data.active ? 'checked' : ''}><span>Active</span></label>
    `, `<button class="primary" data-action="saveUser" data-id="${data.id}">Save</button>`);
  }

  if (btn.dataset.userDelete) {
    if (!confirm("Delete this user?")) return;
    try {
      await API.users.delete(btn.dataset.userDelete);
      loadUsers();
      toast("User deleted", "success");
    } catch (err) {
      console.error("Delete user error:", err);
      toast(err.message, "error");
    }
  }
});

document.querySelector("#campaignTable")?.addEventListener("click", async e => {
  const btn = e.target.closest("button");
  if (!btn) return;

  if (btn.dataset.campaignEdit) {
    const data = JSON.parse(btn.dataset.campaignEdit);
    openModal("Edit Campaign", `
      <label class="field"><span>Name</span><input id="editCName" value="${escapeHtml(data.name)}"></label>
      <label class="field"><span>Status</span>
        <select id="editCStatus">
          <option value="active" ${data.status === 'active' ? 'selected' : ''}>Active</option>
          <option value="paused" ${data.status === 'paused' ? 'selected' : ''}>Paused</option>
          <option value="archived" ${data.status === 'archived' ? 'selected' : ''}>Archived</option>
        </select>
      </label>
    `, `<button class="primary" data-action="saveCampaign" data-id="${data.id}">Save</button>`);
  }

  if (btn.dataset.campaignDelete) {
    if (!confirm("Delete this campaign?")) return;
    try {
      await API.campaigns.delete(btn.dataset.campaignDelete);
      loadCampaigns();
      toast("Campaign deleted", "success");
    } catch (err) {
      console.error("Delete campaign error:", err);
      toast(err.message, "error");
    }
  }
});

document.querySelector("#ipTable")?.addEventListener("click", async e => {
  const btn = e.target.closest("button");
  if (!btn) return;

  if (btn.dataset.ipToggle) {
    const { id, active } = JSON.parse(btn.dataset.ipToggle);
    try {
      await API.ipWhitelist.update(id, { active: !active });
      loadIPWhitelist();
      toast("IP updated", "success");
    } catch (err) {
      console.error("Toggle IP error:", err);
      toast(err.message, "error");
    }
  }

  if (btn.dataset.ipDelete) {
    if (!confirm("Delete this IP?")) return;
    try {
      await API.ipWhitelist.delete(btn.dataset.ipDelete);
      loadIPWhitelist();
      toast("IP deleted", "success");
    } catch (err) {
      console.error("Delete IP error:", err);
      toast(err.message, "error");
    }
  }
});

// Mobile sidebar toggle
const hamburgerBtn = document.querySelector("#hamburgerBtn");
const sidebar = document.querySelector("#sidebar");
const sidebarOverlay = document.querySelector("#sidebarOverlay");

function openSidebar() {
  sidebar.classList.add("open");
  sidebarOverlay.classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeSidebar() {
  sidebar.classList.remove("open");
  sidebarOverlay.classList.remove("open");
  document.body.style.overflow = "";
}

hamburgerBtn?.addEventListener("click", openSidebar);
sidebarOverlay?.addEventListener("click", closeSidebar);

// Navigation
document.querySelectorAll(".nav-button").forEach(btn => {
  btn.addEventListener("click", () => {
    const view = btn.dataset.view;
    if (!canAccess(view)) return;
    activeView = view;
    updateNav();
    renderView();
    closeSidebar();
  });
});

function updateNav() {
  document.querySelectorAll(".nav-button").forEach(btn => {
    const allowed = canAccess(btn.dataset.view);
    btn.disabled = !allowed;
    btn.classList.toggle("active", btn.dataset.view === activeView);
    btn.style.display = allowed ? "" : "none";
  });
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === activeView));
  const activeBtn = document.querySelector(`[data-view="${activeView}"]`);
  document.querySelector("#pageTitle").textContent = activeBtn ? activeBtn.textContent : "LeadGuard";
}

// Agent Desk
async function loadNextLead() {
  try {
    const lead = await API.leads.next();
    currentLead = lead;
    renderAgentDesk();
    toast("Lead locked to you", "success");
  } catch (e) {
    toast(e.message, "error");
  }
}

async function revealNumber() {
  if (!currentLead) return;
  try {
    await API.leads.reveal(currentLead.id);
    currentLead.revealed = true;
    renderAgentDesk();
  } catch (e) {
    toast(e.message, "error");
  }
}

async function copyNumber() {
  if (!currentLead || !currentLead.revealed || !policy.allowCopyButton) return;
  try {
    await navigator.clipboard.writeText(currentLead.phone);
    toast("Number copied", "success");
  } catch {
    toast("Copy failed", "error");
  }
}

async function submitStatus() {
  if (!currentLead) return;
  const status = document.querySelector("#statusSelect").value;
  const note = document.querySelector("#noteInput").value.trim();
  const callbackAt = document.querySelector("#callbackAt").value;

  try {
    await API.attempts.create({ lead_id: currentLead.id, status, note, callback_at: callbackAt });
    currentLead = null;
    document.querySelector("#noteInput").value = "";
    document.querySelector("#callbackAt").value = "";
    renderAgentDesk();
    toast("Status submitted", "success");
  } catch (e) {
    toast(e.message, "error");
  }
}

function renderAgentDesk() {
  const user = currentUser;
  document.querySelector("#agentName").textContent = user.name;

  if (currentLead) {
    document.querySelector("#currentLeadTitle").textContent = currentLead.name || "Client";
    document.querySelector("#leadLockStatus").textContent = "Locked to you";
    document.querySelector("#leadLockStatus").className = "status-pill locked";
    document.querySelector("#numberDisplay").textContent = currentLead.revealed ? currentLead.phone : maskPhone(currentLead.phone);
    document.querySelector("#leadMeta").textContent = `${currentLead.campaign_name || currentLead.campaign_id || ""} ${currentLead.city ? "| " + currentLead.city : ""} | Attempts: ${currentLead.attempts}`;
    document.querySelector("#copyNumberBtn").disabled = !currentLead.revealed || !policy.allowCopyButton;
    document.querySelector("#revealBtn").disabled = false;
    document.querySelector("#submitStatusBtn").disabled = false;
    document.querySelector("#nextLeadBtn").disabled = true;
  } else {
    document.querySelector("#currentLeadTitle").textContent = "No lead selected";
    document.querySelector("#leadLockStatus").textContent = "Unlocked";
    document.querySelector("#leadLockStatus").className = "status-pill neutral";
    document.querySelector("#numberDisplay").textContent = "Click Get Next Call";
    document.querySelector("#leadMeta").textContent = "";
    document.querySelector("#copyNumberBtn").disabled = true;
    document.querySelector("#revealBtn").disabled = true;
    document.querySelector("#submitStatusBtn").disabled = true;
    document.querySelector("#nextLeadBtn").disabled = false;
  }

  API.dashboard.stats().then(stats => {
    API.dashboard.agentPerformance().then(agents => {
      const me = agents.find(a => a.id === user.id);
      renderMetricGrid("#agentMetrics", [
        ["Viewed", me?.viewed || 0],
        ["Completed", me?.completed || 0],
        ["Converted", me?.converted || 0],
        ["Open Alerts", stats.openAlerts || 0]
      ]);
    });
  }).catch(() => {});
}

function renderMetricGrid(selector, items) {
  document.querySelector(selector).innerHTML = items.map(([label, value]) =>
    `<div class="metric"><strong>${value}</strong><span>${escapeHtml(label)}</span></div>`
  ).join("");
}

document.querySelector("#nextLeadBtn").addEventListener("click", loadNextLead);
document.querySelector("#revealBtn").addEventListener("click", revealNumber);
document.querySelector("#copyNumberBtn").addEventListener("click", copyNumber);
document.querySelector("#submitStatusBtn").addEventListener("click", submitStatus);

// Leads view
async function loadLeads(page = 1) {
  leadsPage = page;
  const search = document.querySelector("#leadSearch").value.trim();
  const status = document.querySelector("#leadStatusFilter").value;
  try {
    const leads = await API.leads.list({ search, status, page, limit: 20 });
    const tbody = document.querySelector("#leadsTable");
    if (leads.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted)">No leads found</td></tr>`;
    } else {
      tbody.innerHTML = leads.map(l => `
        <tr>
          <td>${escapeHtml(l.phone)}</td>
          <td>${escapeHtml(l.name)}</td>
          <td>${escapeHtml(l.city)}</td>
          <td>${escapeHtml(l.campaign_name || l.campaign_id)}</td>
          <td><span class="status-pill ${l.status === 'locked' ? 'locked' : l.status === 'converted' ? 'converted' : 'neutral'}">${escapeHtml(l.status)}</span></td>
          <td>${l.attempts}</td>
          <td>${escapeHtml(l.assigned_name || "—")}</td>
        </tr>
      `).join("");
    }
    renderPagination("#leadsPagination", leadsPage, 20, loadLeads);
  } catch (e) {
    toast(e.message, "error");
  }
}

function renderPagination(selector, page, limit, callback) {
  const el = document.querySelector(selector);
  el.innerHTML = `
    <button ${page <= 1 ? 'disabled' : ''} onclick="(${callback.name})(${page - 1})">Prev</button>
    <button class="active">${page}</button>
    <button onclick="(${callback.name})(${page + 1})">Next</button>
  `;
}

document.querySelector("#searchLeadsBtn").addEventListener("click", () => loadLeads(1));
document.querySelector("#leadSearch").addEventListener("keypress", e => { if (e.key === "Enter") loadLeads(1); });

// Manager view
async function loadManagerStats() {
  try {
    const stats = await API.dashboard.stats();
    renderMetricGrid("#managerMetrics", [
      ["Total Leads", stats.totalLeads],
      ["Pending", stats.pendingLeads],
      ["Locked", stats.lockedLeads],
      ["Converted", stats.convertedLeads],
      ["Closed", stats.closedLeads],
      ["Agents", stats.activeAgents]
    ]);

    const agents = await API.dashboard.agentPerformance();
    document.querySelector("#agentTable").innerHTML = agents.map(a => `
      <tr>
        <td>${escapeHtml(a.name)}</td>
        <td>${a.viewed}</td>
        <td>${a.completed}</td>
        <td>${a.converted}</td>
        <td>${a.flags}</td>
      </tr>
    `).join("");

    renderActivityChart();
  } catch (e) {
    toast(e.message, "error");
  }
}

// CSV Import
document.querySelector("#uploadBtn").addEventListener("click", async () => {
  const file = document.querySelector("#csvFile").files[0];
  if (!file) { toast("Choose a CSV file first", "warning"); return; }
  const text = await file.text();
  const rows = parseCsv(text);
  const campaignName = document.querySelector("#campaignName").value.trim();
  try {
    const result = await API.leads.importCsv(rows, campaignName);
    document.querySelector("#uploadResult").textContent = result.message;
    toast(result.message, "success");
    loadManagerStats();
  } catch (e) {
    toast(e.message, "error");
  }
});

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i], next = text[i + 1];
    if (char === '"' && inQuotes && next === '"') { cell += '"'; i++; }
    else if (char === '"') inQuotes = !inQuotes;
    else if (char === "," && !inQuotes) { row.push(cell); cell = ""; }
    else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  row.push(cell); rows.push(row);
  return rows.filter(line => line.some(v => v.trim()));
}

// Export
document.querySelector("#exportLeadsBtn").addEventListener("click", async () => {
  try {
    const res = await API.export.leads({});
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `leads-export-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast("Export downloaded", "success");
  } catch (e) {
    toast(e.message, "error");
  }
});

// Security view
async function loadSecurity() {
  try {
    const [alerts, logs, settingsData] = await Promise.all([
      API.alerts.list({}),
      API.audit.list({ limit: 80 }),
      API.settings.get().catch(() => ({}))
    ]);

    policy.maxRevealsPerHour = settingsData.maxRevealsPerHour ? parseInt(settingsData.maxRevealsPerHour) : 80;
    policy.allowCopyButton = settingsData.allowCopyButton === "true";

    document.querySelector("#maxRevealLimit").value = policy.maxRevealsPerHour;
    document.querySelector("#copyToggle").checked = policy.allowCopyButton;

    const box = document.querySelector("#securityAlerts");
    if (!alerts.length) {
      box.innerHTML = "<p class='result-text'>No security alerts yet.</p>";
    } else {
      box.innerHTML = alerts.map(a => `
        <div class="alert ${a.severity === 'danger' ? 'danger' : a.severity === 'info' ? 'info' : ''}">
          <strong>${escapeHtml(a.severity.toUpperCase())}</strong>
          <p>${escapeHtml(a.message)}</p>
          <small>${formatDate(a.created_at)} | ${escapeHtml(a.user_name || "System")}</small>
        </div>
      `).join("");
    }

    document.querySelector("#auditTable").innerHTML = logs.map(l => `
      <tr>
        <td>${formatDate(l.created_at)}</td>
        <td>${escapeHtml(l.user_name || "System")}</td>
        <td>${escapeHtml(l.action)}</td>
        <td>${l.lead_phone ? escapeHtml(maskPhone(l.lead_phone)) : ""}</td>
        <td>${escapeHtml(l.detail || "")}</td>
      </tr>
    `).join("");

    render2FAStatus();
  } catch (e) {
    toast(e.message, "error");
  }
}

document.querySelector("#savePolicyBtn").addEventListener("click", async () => {
  policy.maxRevealsPerHour = Number(document.querySelector("#maxRevealLimit").value || 80);
  policy.allowCopyButton = document.querySelector("#copyToggle").checked;

  try {
    await API.settings.update({
      maxRevealsPerHour: policy.maxRevealsPerHour,
      allowCopyButton: policy.allowCopyButton
    });
    toast("Policy saved", "success");
  } catch (e) {
    toast(e.message, "error");
  }
});

// 2FA
function render2FAStatus() {
  const enabled = currentUser?.totpEnabled;
  document.querySelector("#twoFAStatus").textContent = enabled
    ? "2FA is currently ENABLED for your account."
    : "2FA is currently DISABLED. Enable for extra security.";
  document.querySelector("#setup2FABtn").style.display = enabled ? "none" : "";
  document.querySelector("#disable2FABtn").style.display = enabled ? "" : "none";
}

document.querySelector("#setup2FABtn").addEventListener("click", async () => {
  try {
    const data = await API.auth.setup2FA();
    document.querySelector("#twoFAQR").src = data.qrCode;
    document.querySelector("#twoFASecret").textContent = data.secret;
    document.querySelector("#twoFASetupArea").style.display = "block";
  } catch (e) {
    toast(e.message, "error");
  }
});

document.querySelector("#enable2FABtn").addEventListener("click", async () => {
  const code = document.querySelector("#twoFAVerifyCode").value.trim();
  if (!code) return toast("Enter verification code", "warning");
  try {
    await API.auth.enable2FA(code);
    document.querySelector("#twoFASetupArea").style.display = "none";
    currentUser.totpEnabled = true;
    render2FAStatus();
    toast("2FA enabled successfully", "success");
  } catch (e) {
    toast(e.message, "error");
  }
});

document.querySelector("#disable2FABtn").addEventListener("click", async () => {
  if (!confirm("Disable 2FA? Your account will be less secure.")) return;
  try {
    await API.auth.disable2FA();
    currentUser.totpEnabled = false;
    render2FAStatus();
    toast("2FA disabled", "success");
  } catch (e) {
    toast(e.message, "error");
  }
});

// Password Change
document.querySelector("#changePasswordBtn").addEventListener("click", () => {
  openModal("Change Password", `
    <label class="field"><span>Current Password</span><input type="password" id="currPass" placeholder="Current password"></label>
    <label class="field"><span>New Password</span><input type="password" id="newPass" placeholder="Min 8 chars, uppercase, number, special"></label>
    <p style="font-size:12px;color:var(--muted)">Password must be at least 8 characters with uppercase, lowercase, number, and special character.</p>
  `, `<button class="primary" data-action="changePassword">Change</button>`);
});

// Admin view - Users
async function loadUsers() {
  try {
    const users = await API.users.list();
    const roles = { super_admin: "Super Admin", manager: "Manager", team_leader: "Team Leader", agent: "Agent", auditor: "Auditor" };
    document.querySelector("#userTable").innerHTML = users.map(u => `
      <tr>
        <td>${escapeHtml(u.name)}</td>
        <td>${escapeHtml(u.email)}</td>
        <td>${roles[u.role] || u.role}</td>
        <td>${u.totp_enabled ? "ON" : "OFF"}</td>
        <td>${u.active ? "Active" : "Inactive"}</td>
        <td>
          <button data-user-edit='${escapeHtml(JSON.stringify({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active }))}'>Edit</button>
          <button class="danger" data-user-delete="${u.id}">Delete</button>
        </td>
      </tr>
    `).join("");
  } catch (e) {
    console.error("Load users error:", e);
    toast(e.message, "error");
  }
}

// Admin view - Campaigns
async function loadCampaigns() {
  try {
    const campaigns = await API.campaigns.list();
    document.querySelector("#campaignTable").innerHTML = campaigns.map(c => `
      <tr>
        <td>${escapeHtml(c.name)}</td>
        <td><span class="status-pill ${c.status === 'active' ? 'converted' : 'neutral'}">${escapeHtml(c.status)}</span></td>
        <td>${formatDate(c.created_at)}</td>
        <td>
          <button data-campaign-edit='${escapeHtml(JSON.stringify({ id: c.id, name: c.name, status: c.status }))}'>Edit</button>
          <button class="danger" data-campaign-delete="${c.id}">Delete</button>
        </td>
      </tr>
    `).join("");
  } catch (e) {
    console.error("Load campaigns error:", e);
    toast(e.message, "error");
  }
}

// Admin view - IP Whitelist
async function loadIPWhitelist() {
  try {
    const ips = await API.ipWhitelist.list();
    document.querySelector("#ipTable").innerHTML = ips.length
      ? ips.map(ip => `
        <tr>
          <td>${escapeHtml(ip.ip_address)}</td>
          <td>${escapeHtml(ip.description)}</td>
          <td>${ip.active ? "Active" : "Inactive"}</td>
          <td>
            <button data-ip-toggle='${escapeHtml(JSON.stringify({ id: ip.id, active: ip.active }))}'>${ip.active ? 'Disable' : 'Enable'}</button>
            <button class="danger" data-ip-delete="${ip.id}">Delete</button>
          </td>
        </tr>
      `).join("")
      : `<tr><td colspan="4" style="text-align:center;color:var(--muted)">No IP restrictions. All IPs allowed.</td></tr>`;
  } catch (e) {
    console.error("Load IP whitelist error:", e);
    toast(e.message, "error");
  }
}

document.querySelector("#addUserBtn").addEventListener("click", () => {
  openModal("Add User", `
    <label class="field"><span>Name</span><input id="newName" placeholder="Enter your name"></label>
    <label class="field"><span>Email</span><input id="newEmail" placeholder="Enter your email"></label>
    <label class="field"><span>Password</span><input id="newPassword" type="password" placeholder="Enter your password"></label>
    <label class="field"><span>Role</span>
      <select id="newRole">
      <option value="select">Select Role</option>
        <option value="agent">Agent</option>
        <option value="team_leader">Team Leader</option>
        <option value="manager">Manager</option>
        <option value="auditor">Auditor</option>
        <option value="super_admin">Super Admin</option>
      </select>
    </label>
    <p style="font-size:12px;color:var(--muted)">Password must be at least 8 characters with uppercase, lowercase, number, and special character.</p>
  `, `<button class="primary" data-action="createUser">Create</button>`);
});

document.querySelector("#addCampaignBtn").addEventListener("click", () => {
  openModal("Add Campaign", `
    <label class="field"><span>Name</span><input id="newCName" placeholder="Campaign name"></label>
  `, `<button class="primary" data-action="createCampaign">Create</button>`);
});

document.querySelector("#addIPBtn").addEventListener("click", () => {
  openModal("Add IP Address", `
    <label class="field"><span>IP Address</span><input id="newIP" placeholder="192.168.1.100"></label>
    <label class="field"><span>Description</span><input id="newIPDesc" placeholder="Office Network"></label>
  `, `<button class="primary" data-action="createIP">Add</button>`);
});

// Render view
function renderView() {
  if (activeView === "agentView") renderAgentDesk();
  if (activeView === "leadsView") loadLeads(1);
  if (activeView === "managerView") loadManagerStats();
  if (activeView === "securityView") loadSecurity();
  if (activeView === "adminView") { loadUsers(); loadCampaigns(); loadIPWhitelist(); }
}

// Socket.io
function initSocket() {
  socket = io();
  socket.on("connect", () => {
    document.querySelector("#connectionStatus").className = "status-dot online";
    document.querySelector("#connectionStatus").title = "Connected";
  });
  socket.on("disconnect", () => {
    document.querySelector("#connectionStatus").className = "status-dot offline";
    document.querySelector("#connectionStatus").title = "Disconnected";
  });
}

// Manual copy block
document.addEventListener("copy", (event) => {
  if (!currentLead || !currentLead.revealed) return;
  const selected = String(document.getSelection());
  if (selected && selected.includes(currentLead.phone.slice(-4))) {
    event.preventDefault();
    toast("Manual copy blocked by security policy", "warning");
  }
});

// Init
(async function() {
  const ok = await initAuth();
  if (!ok) return;
  updateNav();
  initSocket();
  renderView();
})();
