let activeView = "agentView";
let currentLead = null;
let socket = null;
let leadsPage = 1;
let leadsTotal = 0;
let policy = { maxRevealsPerHour: 80, allowCopyButton: true };
let callTimerInterval = null;
let callTimerSeconds = 0;
let latePopupShown = false;
let cooldownInterval = null;
let cooldownSeconds = 0;
let lastResponseData = null;
let lastAgentDetailData = null;
let lastDncrData = null;
let lastDailySheetData = null;
let dncPopupShownForLeadId = null;
let branchesCache = [];

function toast(message, type = "info") {
  const container = document.querySelector("#toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function maskPhone(phone) {
  const clean = normalizePhoneDisplay(phone);
  if (clean.length <= 5) return "***";
  const tail = clean.slice(-4);
  const prefix = clean.startsWith("+") ? "+" : "";
  return `${prefix}*** *** ${tail}`;
}

function normalizePhoneDisplay(phone) {
  const raw = String(phone || "").trim();
  const hasLeadingPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  return hasLeadingPlus ? `+${digits}` : digits;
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

function renderBranchOptions(selectedId = "", emptyLabel = "No Branch") {
  return `<option value="">${escapeHtml(emptyLabel)}</option>` + branchesCache
    .filter(b => b.active || b.id === selectedId)
    .map(b => `<option value="${b.id}" ${b.id === selectedId ? "selected" : ""}>${escapeHtml(b.name)}</option>`)
    .join("");
}

async function ensureBranchesLoaded() {
  if (branchesCache.length) return;
  try {
    branchesCache = await API.branches.list();
    populateBranchSelectors();
  } catch (e) {
    console.error("Load branches cache error:", e);
  }
}

const EYE_OPEN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#555" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_CLOSED = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#555" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

function togglePasswordVisibility(inputId, btnId) {
  const input = document.querySelector(inputId);
  const btn = document.querySelector(btnId);
  if (!input || !btn) return;
  btn.addEventListener("click", () => {
    if (input.type === "password") { input.type = "text"; btn.innerHTML = EYE_CLOSED; }
    else { input.type = "password"; btn.innerHTML = EYE_OPEN; }
  });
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
        role: document.querySelector("#newRole").value,
        branch_id: document.querySelector("#newUserBranch")?.value || null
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
      const payload = {
        name: document.querySelector("#editName").value,
        email: document.querySelector("#editEmail").value,
        role: document.querySelector("#editRole").value,
        active: document.querySelector("#editActive").checked,
        branch_id: document.querySelector("#editUserBranch")?.value || null
      };
      const newPass = document.querySelector("#editPassword")?.value.trim();
      if (newPass && newPass !== "••••••••") payload.password = newPass;
      await API.users.update(id, payload);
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
      await API.campaigns.create({
        name: document.querySelector("#newCName").value,
        branch_id: document.querySelector("#newCampaignBranch")?.value || null
      });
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
        status: document.querySelector("#editCStatus").value,
        branch_id: document.querySelector("#editCampaignBranch")?.value || null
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

  if (action === "createBranch") {
    try {
      await API.branches.create({
        name: document.querySelector("#newBranchName").value,
        location: document.querySelector("#newBranchLocation").value
      });
      closeModal();
      loadBranches();
      toast("Branch created", "success");
    } catch (err) {
      console.error("Create branch error:", err);
      toast(err.message, "error");
    }
  }

  if (action === "saveBranch") {
    try {
      await API.branches.update(id, {
        name: document.querySelector("#editBranchName").value,
        location: document.querySelector("#editBranchLocation").value,
        active: document.querySelector("#editBranchActive").checked
      });
      closeModal();
      loadBranches();
      toast("Branch updated", "success");
    } catch (err) {
      console.error("Update branch error:", err);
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

  if (action === "createLocation") {
    try {
      const building = document.querySelector("#newLocBuilding").value.trim();
      if (!building) {
        toast("Building Name is required", "error");
        return;
      }
      
      const payload = {
        building,
        zone_name: document.querySelector("#newLocZone").value.trim(),
        ga_id: document.querySelector("#newLocGid").value.trim(),
        package: null
      };
      
      const res = await API.areas.create(payload);
      
      // Auto-populate the search field
      const zoneSelect = document.getElementById('zoneSelect');
      if (zoneSelect) {
        zoneSelect.value = res.building;
        zoneSelect.dataset.zoneName = res.zone_name || res.building;
        
        const badge = document.getElementById('selectedAreaBadge');
        if (badge) {
          if (res.package) {
            badge.textContent = res.package;
            badge.style.display = 'inline-block';
          } else {
            badge.style.display = 'none';
            badge.textContent = '';
          }
        }
        
        // Auto-select package removed upon user request
      }
      
      closeModal();
      toast("Location added and selected!", "success");
    } catch (err) {
      console.error("Create location error:", err);
      toast(err.message, "error");
    }
  }
});

// Table event delegation for edit/delete
document.querySelector("#userTable")?.addEventListener("click", async e => {
  const btn = e.target.closest("button");
  if (!btn) return;

  if (btn.dataset.userEdit) {
    await ensureBranchesLoaded();
    const data = JSON.parse(btn.dataset.userEdit);
    openModal("Edit User", `
      <label class="field"><span>Name</span><input id="editName" value="${escapeHtml(data.name)}"></label>
      <label class="field"><span>Email</span><input id="editEmail" value="${escapeHtml(data.email)}"></label>
      <label class="field"><span>Password</span><div style="position:relative;"><input id="editPassword" type="password" value="••••••••" autocomplete="new-password" style="padding-right:42px;" onfocus="if(this.value==='••••••••')this.value=''" onblur="if(this.value==='')this.value='••••••••'"><button type="button" id="toggleEditPass" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);background:#f0f0f0;border:1px solid #ccc;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;min-height:auto;z-index:2;">${EYE_OPEN}</button></div></label>
      <label class="field"><span>Role</span>
        <select id="editRole">
          <option value="super_admin" ${data.role === 'super_admin' ? 'selected' : ''}>Super Admin</option>
          <option value="manager" ${data.role === 'manager' ? 'selected' : ''}>Manager</option>
          <option value="team_leader" ${data.role === 'team_leader' ? 'selected' : ''}>Team Leader</option>
          <option value="agent" ${data.role === 'agent' ? 'selected' : ''}>Agent</option>
          <option value="auditor" ${data.role === 'auditor' ? 'selected' : ''}>Auditor</option>
        </select>
      </label>
      <label class="field"><span>Branch</span>
        <select id="editUserBranch">${renderBranchOptions(data.branch_id || "", "No Branch")}</select>
      </label>
      <label class="toggle"><input id="editActive" type="checkbox" ${data.active ? 'checked' : ''}><span>Active</span></label>
    `, `<button class="primary" data-action="saveUser" data-id="${data.id}">Save</button>`);
    togglePasswordVisibility("#editPassword", "#toggleEditPass");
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
    await ensureBranchesLoaded();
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
      <label class="field"><span>Branch</span>
        <select id="editCampaignBranch">${renderBranchOptions(data.branch_id || "", "Global / No Branch")}</select>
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
function showDncrPopup(dw) {
  if (!dw) return;
  document.querySelector("#dncrPopupDetail").textContent =
    `Previously marked on ${formatDate(dw.created_at)} by ${escapeHtml(dw.agent_name || "unknown agent")}` +
    (dw.note ? ` — Note: ${escapeHtml(dw.note)}` : "");
  document.querySelector("#dncrPopup").style.display = "grid";
}

async function loadNextLead() {
  try {
    stopCooldownTimer();

    // First call of session - show yesterday's DNC reminder
    await checkDncReminder();

    const lead = await API.leads.next();
    currentLead = lead;
    currentLead.revealed = true;
    dncPopupShownForLeadId = null; // always reset so new lead always checked
    startCallTimer();

    // Show DNCR warning BEFORE renderAgentDesk so it shows on top
    if (lead.dncWarning) {
      dncPopupShownForLeadId = lead.id;
      showDncrPopup(lead.dncWarning);
    }

    renderAgentDesk();
    toast("Lead locked to you - Number revealed", "success");
  } catch (e) {
    toast(e.message, "error");
  }
}

function startCallTimer() {
  stopCallTimer();
  callTimerSeconds = 0;
  latePopupShown = false;
  const timerEl = document.querySelector("#callTimer");
  timerEl.style.display = "block";
  updateTimerDisplay();
  callTimerInterval = setInterval(() => {
    callTimerSeconds++;
    updateTimerDisplay();
    checkLateResponse();
  }, 1000);
}

function stopCallTimer() {
  if (callTimerInterval) {
    clearInterval(callTimerInterval);
    callTimerInterval = null;
  }
  callTimerSeconds = 0;
  latePopupShown = false;
  const timerEl = document.querySelector("#callTimer");
  timerEl.style.display = "none";
  timerEl.textContent = "00:00";
  document.querySelector("#latePopup").style.display = "none";
}

function updateTimerDisplay() {
  const m = Math.floor(callTimerSeconds / 60).toString().padStart(2, "0");
  const s = (callTimerSeconds % 60).toString().padStart(2, "0");
  document.querySelector("#callTimer").textContent = `${m}:${s}`;
}

function checkLateResponse() {
  if (callTimerSeconds >= 180 && !latePopupShown) {
    latePopupShown = true;
    const m = Math.floor(callTimerSeconds / 60).toString().padStart(2, "0");
    const s = (callTimerSeconds % 60).toString().padStart(2, "0");
    document.querySelector("#latePopupTimer").textContent = `${m}:${s}`;
    document.querySelector("#latePopup").style.display = "grid";
  } else if (latePopupShown) {
    const m = Math.floor(callTimerSeconds / 60).toString().padStart(2, "0");
    const s = (callTimerSeconds % 60).toString().padStart(2, "0");
    document.querySelector("#latePopupTimer").textContent = `${m}:${s}`;
  }
}

async function copyNumber() {
  if (!currentLead || !currentLead.revealed || !policy.allowCopyButton) return;
  try {
    await navigator.clipboard.writeText(normalizePhoneDisplay(currentLead.phone));
    toast("Number copied", "success");
  } catch {
    toast("Copy failed", "error");
  }
}

function startCooldownTimer() {
  stopCooldownTimer();
  cooldownSeconds = 30;
  const box = document.querySelector("#cooldownBox");
  const timerEl = document.querySelector("#cooldownTimer");
  const bar = document.querySelector("#cooldownBar");
  box.style.display = "block";
  timerEl.textContent = cooldownSeconds;
  bar.style.width = "100%";
  document.querySelector("#nextLeadBtn").disabled = true;

  cooldownInterval = setInterval(() => {
    cooldownSeconds--;
    timerEl.textContent = cooldownSeconds;
    bar.style.width = `${(cooldownSeconds / 30) * 100}%`;
    if (cooldownSeconds <= 0) {
      stopCooldownTimer();
      loadNextLead();
    }
  }, 1000);
}

function stopCooldownTimer() {
  if (cooldownInterval) {
    clearInterval(cooldownInterval);
    cooldownInterval = null;
  }
  const box = document.querySelector("#cooldownBox");
  if (box) box.style.display = "none";
  const nextBtn = document.querySelector("#nextLeadBtn");
  if (nextBtn) nextBtn.disabled = false;
}

async function submitStatus() {
  if (!currentLead) return;
  const status = document.querySelector("#statusSelect").value;
  const name = document.querySelector("#leadNameInput")?.value.trim() || "";
  const note = document.querySelector("#noteInput").value.trim();
  const callbackAt = document.querySelector("#callbackAt").value;
  const area = document.querySelector("#zoneSelect").value;
  const zoneName = document.querySelector("#zoneSelect").dataset.zoneName || area; // Extract actual zoneName from dataset
  const alreadyPackage = document.querySelector("#alreadyPackageSelect").value;
  const packageName = document.querySelector("#packageNameSelect")?.value || "";

  try {
    await API.attempts.create({ lead_id: currentLead.id, status, name, note, callback_at: callbackAt, area, zone_name: zoneName, already_package: alreadyPackage, package_name: packageName });
    stopCallTimer();
    currentLead = null;
    dncPopupShownForLeadId = null;
    if (document.querySelector("#leadNameInput")) document.querySelector("#leadNameInput").value = "";
    document.querySelector("#noteInput").value = "";
    document.querySelector("#callbackAt").value = "";
    document.querySelector("#zoneSelect").value = "";
    document.querySelector("#alreadyPackageSelect").value = "";
    if (document.querySelector("#packageNameSelect")) document.querySelector("#packageNameSelect").value = "";
    renderAgentDesk();
    toast("Status submitted", "success");
    // 30-second pause before next lead
    startCooldownTimer();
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
    document.querySelector("#numberDisplay").textContent = currentLead.revealed ? normalizePhoneDisplay(currentLead.phone) : maskPhone(currentLead.phone);
    document.querySelector("#leadMeta").textContent = `${currentLead.campaign_name || ""} ${currentLead.city ? "| " + currentLead.city : ""} | Attempts: ${currentLead.attempts}`;
    if (document.querySelector("#leadNameInput")) document.querySelector("#leadNameInput").value = currentLead.name || "";
    let targetArea = currentLead.zone_name || currentLead.area || currentLead.city || "";
    let selectObj = document.querySelector("#zoneSelect");
    selectObj.value = targetArea;

    let badge = document.getElementById("selectedAreaBadge");
    if (badge) {
      badge.style.display = 'none';
      badge.textContent = '';
    }

    document.querySelector("#alreadyPackageSelect").value = currentLead.already_package || "";
    document.querySelector("#copyNumberBtn").disabled = !currentLead.revealed || !policy.allowCopyButton;
    document.querySelector("#submitStatusBtn").disabled = false;
    document.querySelector("#nextLeadBtn").disabled = true;
    stopCooldownTimer();
  } else {
    document.querySelector("#currentLeadTitle").textContent = "No lead selected";
    document.querySelector("#leadLockStatus").textContent = "Unlocked";
    document.querySelector("#leadLockStatus").className = "status-pill neutral";
    document.querySelector("#numberDisplay").textContent = "Click Get Next Call";
    document.querySelector("#leadMeta").textContent = "";
    if (document.querySelector("#leadNameInput")) document.querySelector("#leadNameInput").value = "";
    document.querySelector("#zoneSelect").value = "";
    document.querySelector("#alreadyPackageSelect").value = "";
    
    let badge = document.getElementById("selectedAreaBadge");
    if (badge) {
      badge.style.display = 'none';
      badge.textContent = '';
    }
    
    document.querySelector("#copyNumberBtn").disabled = true;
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
document.querySelector("#copyNumberBtn").addEventListener("click", copyNumber);
document.querySelector("#submitStatusBtn").addEventListener("click", submitStatus);
document.querySelector("#skipCooldownBtn")?.addEventListener("click", () => {
  stopCooldownTimer();
  loadNextLead();
});
document.querySelector("#latePopupCloseBtn").addEventListener("click", () => {
  document.querySelector("#latePopup").style.display = "none";
});

document.querySelector("#dncrPopupCloseBtn").addEventListener("click", () => {
  document.querySelector("#dncrPopup").style.display = "none";
});

// Daily DNC reminder - shown once per session when agent starts calling
let dncReminderShown = false;

async function checkDncReminder() {
  if (dncReminderShown) return;
  dncReminderShown = true;
  try {
    const data = await API.dashboard.dncReminder();
    if (!data.dncNumbers || data.dncNumbers.length === 0) return;

    const list = document.querySelector("#dncReminderList");
    list.innerHTML = data.dncNumbers.map(n => `
      <div style="background:#fff5f5;border:1px solid #fecaca;border-radius:8px;padding:10px 14px;">
        <strong style="font-size:15px;">${escapeHtml(String(n.phone))}</strong>
        ${n.name ? `<span style="color:var(--muted);margin-left:8px;">${escapeHtml(n.name)}</span>` : ""}
        ${n.note ? `<div style="font-size:12px;color:#b91c1c;margin-top:4px;">Note: ${escapeHtml(n.note)}</div>` : ""}
      </div>
    `).join("");
    document.querySelector("#dncReminderPopup").style.display = "grid";
  } catch (e) {
    console.error("DNC reminder check failed:", e);
  }
}

document.querySelector("#dncReminderCloseBtn").addEventListener("click", () => {
  document.querySelector("#dncReminderPopup").style.display = "none";
});

// ---- Enquiry Reminder (next day follow-up) ----
let enquiryReminderShown = false;

async function checkEnquiryReminder() {
  if (enquiryReminderShown) return;
  enquiryReminderShown = true;
  try {
    const data = await API.dashboard.enquiryReminder();
    if (!data.enquiryNumbers || data.enquiryNumbers.length === 0) return;
    const list = document.querySelector("#enquiryReminderList");
    list.innerHTML = data.enquiryNumbers.map(n => `
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 14px;display:flex;justify-content:space-between;align-items:flex-start;">
        <div>
          <strong style="font-size:16px;color:#0f766e;">${escapeHtml(normalizePhoneDisplay(n.phone))}</strong>
          ${n.name ? `<span style="color:#374151;margin-left:8px;font-weight:600;">${escapeHtml(n.name)}</span>` : ""}
          ${n.city ? `<span style="color:var(--muted);margin-left:6px;">| ${escapeHtml(n.city)}</span>` : ""}
          <div style="font-size:12px;color:#0f766e;margin-top:4px;">
            ✅ Kal <strong>Interested</strong> tha
            ${n.campaign_name ? ` &nbsp;|&nbsp; ${escapeHtml(n.campaign_name)}` : ""}
            &nbsp;|&nbsp; Attempts: ${n.attempts}
          </div>
        </div>
        <span style="font-size:11px;color:var(--muted);white-space:nowrap;margin-left:10px;">${formatDate(n.last_attempt_at)}</span>
      </div>
    `).join("");
    document.querySelector("#enquiryReminderPopup").style.display = "grid";
  } catch (e) {
    console.error("Enquiry reminder check failed:", e);
  }
}

document.querySelector("#enquiryReminderCloseBtn").addEventListener("click", () => {
  document.querySelector("#enquiryReminderPopup").style.display = "none";
});

// ---- Retry Due popup (no-response leads due after 2 hours) ----
let retryCheckInterval = null;

async function checkRetryDue() {
  try {
    const data = await API.dashboard.retryDue();
    if (!data.retryLeads || data.retryLeads.length === 0) return;
    const list = document.querySelector("#retryDueList");
    list.innerHTML = data.retryLeads.map(n => `
      <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 14px;">
        <strong style="font-size:15px;color:#d97706;">${escapeHtml(normalizePhoneDisplay(n.phone))}</strong>
        ${n.name ? `<span style="color:var(--muted);margin-left:8px;">${escapeHtml(n.name)}</span>` : ""}
        ${n.city ? `<span style="color:var(--muted);margin-left:6px;">| ${escapeHtml(n.city)}</span>` : ""}
        <div style="font-size:12px;color:#d97706;margin-top:4px;">
          Attempts: <strong>${n.attempts}/4</strong>
          ${n.campaign_name ? ` | ${escapeHtml(n.campaign_name)}` : ""}
          | Due: ${formatDate(n.visible_at)}
        </div>
      </div>
    `).join("");
    document.querySelector("#retryDuePopup").style.display = "grid";
    // Refresh enquiry list if open
    if (activeView === "leadsView") loadLeads(leadsPage);
  } catch (e) {
    console.error("Retry due check failed:", e);
  }
}

document.querySelector("#retryDueCloseBtn").addEventListener("click", () => {
  document.querySelector("#retryDuePopup").style.display = "none";
});

function startRetryChecker() {
  if (retryCheckInterval) clearInterval(retryCheckInterval);
  // Check immediately, then every 5 minutes
  checkRetryDue();
  retryCheckInterval = setInterval(checkRetryDue, 5 * 60 * 1000);
}

// Leads view
let leadsTotalPages = 1;
let leadsPageSize = 10;

async function loadLeads(page = 1) {
  leadsPage = page;
  const search = document.querySelector("#leadSearch").value.trim();
  const status = document.querySelector("#leadStatusFilter").value;
  const dateFrom = document.querySelector("#leadDateFrom").value;
  const dateTo = document.querySelector("#leadDateTo").value;
  const assignedTo = document.querySelector("#leadAgentFilter").value;
  const pageSizeEl = document.querySelector("#leadsPageSize");
  if (pageSizeEl) leadsPageSize = parseInt(pageSizeEl.value) || 10;

  // Default: interested + in_progress dono ek server call mein
  const effectiveStatus = status || "interested,in_progress";
  const params = { search, status: effectiveStatus, page, limit: leadsPageSize };
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;

  // Agent: sirf apne, Manager/Admin: sab ya selected
  if (currentUser?.role === 'agent') {
    params.assigned_to = currentUser.id;
  } else if (assignedTo) {
    params.assigned_to = assignedTo;
  }

  try {
    const result = await API.leads.list(params);
    const leads = Array.isArray(result) ? result : (result.rows || []);
    const total = Array.isArray(result) ? leads.length : (result.total || leads.length);
    leadsTotal = total;
    leadsTotalPages = Math.max(1, Math.ceil(total / leadsPageSize));

    const tbody = document.querySelector("#leadsTable");
    if (leads.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted)">Koi enquiry lead nahi mila</td></tr>`;
    } else {
      tbody.innerHTML = leads.map(l => `
        <tr>
          <td>${escapeHtml(normalizePhoneDisplay(l.phone))}</td>
          <td>${escapeHtml(l.name || "—")}</td>
          <td>${escapeHtml(l.city || "—")}</td>
          <td>${escapeHtml(l.zone_name || l.area || "—")}</td>
          <td>${escapeHtml(l.campaign_name || l.campaign_id || "—")}</td>
          <td><span class="status-pill converted">${escapeHtml(l.status)}</span></td>
          <td>${l.attempts}</td>
          <td>${escapeHtml(l.last_agent_name || l.assigned_name || l.locked_by_name || "—")}</td>
          <td>${formatDate(l.updated_at || l.created_at)}</td>
        </tr>`
      ).join("");
    }
    // Count show karo
    const countEl = document.querySelector("#leadsCount");
    if (countEl) countEl.textContent = `Total: ${total}`;
    renderPagination("#leadsPagination", leadsPage, leadsTotalPages, loadLeads);
  } catch (e) {
    toast(e.message, "error");
  }
}

function renderPagination(selector, page, totalPages, callback) {
  const el = document.querySelector(selector);
  if (!el) return;

  let pages = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    const left = Math.max(2, page - 2);
    const right = Math.min(totalPages - 1, page + 2);
    pages.push(1);
    if (left > 2) pages.push("...");
    for (let i = left; i <= right; i++) pages.push(i);
    if (right < totalPages - 1) pages.push("...");
    pages.push(totalPages);
  }

  el.innerHTML = `
    <button ${page <= 1 ? 'disabled' : ''} data-pg="${page - 1}">Prev</button>
    ${pages.map(p => {
      if (p === "...") return `<button disabled style="border:none;background:none;color:var(--muted);min-width:36px">…</button>`;
      return `<button class="${p === page ? 'active' : ''}" data-pg="${p}">${p}</button>`;
    }).join("")}
    <button ${page >= totalPages ? 'disabled' : ''} data-pg="${page + 1}">Next</button>
  `;

  // Attach click handlers directly - no inline onclick needed
  el.querySelectorAll("button[data-pg]").forEach(btn => {
    btn.addEventListener("click", () => callback(parseInt(btn.dataset.pg)));
  });
}

document.querySelector("#searchLeadsBtn").addEventListener("click", () => loadLeads(1));
document.querySelector("#leadSearch").addEventListener("keypress", e => { if (e.key === "Enter") loadLeads(1); });
document.querySelector("#leadsPageSize")?.addEventListener("change", () => loadLeads(1));

// ---- Data View (all leads) ----
let dataPage = 1, dataTotalPages = 1;

async function loadData(page = 1) {
  dataPage = page;
  const search = document.querySelector("#dataSearch").value.trim();
  const status = document.querySelector("#dataStatusFilter").value;
  const dateFrom = document.querySelector("#dataDateFrom").value;
  const dateTo = document.querySelector("#dataDateTo").value;
  const assignedTo = document.querySelector("#dataAgentFilter").value;
  // Data page = sirf CSV uploaded leads (manager ne upload kiye)
  const params = { search, status, source: "csv", date_from: dateFrom, date_to: dateTo, page, limit: 20 };
  if (assignedTo) params.assigned_to = assignedTo;
  try {
    const result = await API.leads.list(params);
    const leads = Array.isArray(result) ? result : (result.rows || []);
    const total = Array.isArray(result) ? leads.length : (result.total || leads.length);
    dataTotalPages = Math.max(1, Math.ceil(total / 20));

    const tbody = document.querySelector("#dataTable");
    if (leads.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted)">No records found</td></tr>`;
    } else {
      tbody.innerHTML = leads.map(l => `
        <tr>
          <td>${escapeHtml(normalizePhoneDisplay(l.phone))}</td>
          <td>${escapeHtml(l.name || "—")}</td>
          <td>${escapeHtml(l.city || "—")}</td>
          <td>${escapeHtml(l.zone_name ? `${l.area || ''} (${l.zone_name})` : (l.area || '—'))}</td>
          <td>${escapeHtml(l.campaign_name || "—")}</td>
          <td><span class="status-pill ${l.status === 'locked' ? 'locked' : l.status === 'converted' || l.status === 'interested' ? 'converted' : 'neutral'}">${escapeHtml(l.status)}</span></td>
          <td>${l.attempts}</td>
          <td>${escapeHtml(l.last_agent_name || l.assigned_name || "—")}</td>
          <td>${formatDate(l.created_at)}</td>
        </tr>
      `).join("");
    }
    renderPagination("#dataPagination", dataPage, dataTotalPages, loadData);
  } catch (e) {
    toast(e.message, "error");
  }
}

async function populateDataAgentFilter() {
  const select = document.querySelector("#dataAgentFilter");
  if (!select || currentUser.role === 'agent') return;
  try {
    const users = await API.users.list();
    const agents = users.filter(u => u.role === 'agent' && u.active);
    const currentVal = select.value;
    select.innerHTML = '<option value="">All Agents</option>' + agents.map(a =>
      `<option value="${a.id}">${escapeHtml(a.name)}</option>`
    ).join("");
    select.value = currentVal;
  } catch (e) { console.error("Load agents for data filter error:", e); }
}

document.querySelector("#searchDataBtn")?.addEventListener("click", () => loadData(1));
document.querySelector("#dataSearch")?.addEventListener("keypress", e => { if (e.key === "Enter") loadData(1); });

document.querySelector("#btnDataToday")?.addEventListener("click", () => {
  const today = getLocalDateStr();
  document.querySelector("#dataDateFrom").value = today;
  document.querySelector("#dataDateTo").value = today;
  loadData(1);
});

document.querySelector("#btnDataYesterday")?.addEventListener("click", () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const yesterday = getLocalDateStr(d);
  document.querySelector("#dataDateFrom").value = yesterday;
  document.querySelector("#dataDateTo").value = yesterday;
  loadData(1);
});

function getLocalDateStr(d = new Date()) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
}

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

async function loadDailySheet() {
  const date = document.querySelector("#dailySheetDate").value || new Date().toISOString().split("T")[0];
  const branchId = document.querySelector("#reportBranchSelect")?.value || "";
  try {
    const data = await API.reports.dailySheet({ date, branch_id: branchId });
    lastDailySheetData = data;
    const summary = data.summary;
    document.querySelector("#dailySheetSummary").innerHTML = `
      <div class="metric-grid">
        <div class="metric"><strong>${summary.total_dialed}</strong><span>Total Dialed</span></div>
        <div class="metric"><strong>${summary.connected}</strong><span>Connected</span></div>
        <div class="metric"><strong>${summary.not_responded}</strong><span>Not Responded</span></div>
        <div class="metric"><strong>${summary.dnc_count}</strong><span>DNC</span></div>
        <div class="metric"><strong>${summary.enquiry}</strong><span>Enquiry</span></div>
      </div>
    `;
    document.querySelector("#dailySheetTable").innerHTML = data.agents.map(a => `
      <tr>
        <td><strong>${escapeHtml(a.agent_name)}</strong></td>
        <td>${a.total_dialed}</td>
        <td style="color:var(--success)">${a.connected}</td>
        <td style="color:var(--warning)">${a.not_responded}</td>
        <td style="color:var(--danger)">${a.dnc_count}</td>
        <td style="color:#2563eb">${a.enquiry}</td>
        <td>${a.etisalat_count || 0}</td>
        <td>${a.du_count || 0}</td>
        <td>${a.inzone_count || 0}</td>
        <td>${a.tawn_count || 0}</td>
        <td>${a.fne_count || 0}</td>
      </tr>
    `).join("") + `
      <tr style="background:#f4f6f5;font-weight:700">
        <td>TOTAL</td>
        <td>${summary.total_dialed}</td>
        <td>${summary.connected}</td>
        <td>${summary.not_responded}</td>
        <td>${summary.dnc_count}</td>
        <td>${summary.enquiry}</td>
        <td>${summary.etisalat_count || 0}</td>
        <td>${summary.du_count || 0}</td>
        <td>${summary.inzone_count || 0}</td>
        <td>${summary.tawn_count || 0}</td>
        <td>${summary.fne_count || 0}</td>
      </tr>
    `;
  } catch (e) {
    toast(e.message, "error");
  }
}

function downloadDailySheet() {
  if (!lastDailySheetData || !lastDailySheetData.agents) { toast("Load sheet first", "warning"); return; }
  const date = document.querySelector("#dailySheetDate").value;
  const rows = lastDailySheetData.agents.map(a => ({
    "Agent Name": a.agent_name,
    "Total Dialed": a.total_dialed,
    "Connected": a.connected,
    "Not Responded": a.not_responded,
    "DNC": a.dnc_count,
    "Enquiry": a.enquiry,
    "Etisalat": a.etisalat_count || 0,
    "Du": a.du_count || 0,
    "Inzone": a.inzone_count || 0,
    "Tawn": a.tawn_count || 0,
    "FNE": a.fne_count || 0
  }));
  rows.push({
    "Agent Name": "TOTAL",
    "Total Dialed": lastDailySheetData.summary.total_dialed,
    "Connected": lastDailySheetData.summary.connected,
    "Not Responded": lastDailySheetData.summary.not_responded,
    "DNC": lastDailySheetData.summary.dnc_count,
    "Enquiry": lastDailySheetData.summary.enquiry,
    "Etisalat": lastDailySheetData.summary.etisalat_count || 0,
    "Du": lastDailySheetData.summary.du_count || 0,
    "Inzone": lastDailySheetData.summary.inzone_count || 0,
    "Tawn": lastDailySheetData.summary.tawn_count || 0,
    "FNE": lastDailySheetData.summary.fne_count || 0
  });
  downloadCsv(`daily-sheet-${date}.csv`, rows);
}

// My Report (Individual Agent Report)
async function loadMyReport() {
  const date = document.querySelector("#myReportDate").value || new Date().toISOString().split("T")[0];
  const agentSelect = document.querySelector("#myReportAgentSelect");
  const branchSelect = document.querySelector("#reportBranchSelect");
  const userId = agentSelect.value || "";
  const branchId = branchSelect?.value || "";
  try {
    const data = await API.reports.myReport({ date, user_id: userId, branch_id: branchId });
    lastMyReportData = data;
    if (data.agents.length === 1) {
      const a = data.agents[0];
      document.querySelector("#myReportTitle").textContent = `${escapeHtml(a.agent_name)} - Report`;
      document.querySelector("#myReportSummary").innerHTML = `
        <div class="metric-grid">
          <div class="metric"><strong>${a.total_dialed}</strong><span>Total Dialed</span></div>
          <div class="metric"><strong>${a.connected}</strong><span>Connected</span></div>
          <div class="metric"><strong>${a.converted}</strong><span>Converted</span></div>
          <div class="metric"><strong>${a.not_answered}</strong><span>Not Answered</span></div>
          <div class="metric"><strong>${a.busy}</strong><span>Busy</span></div>
          <div class="metric"><strong>${a.dnc_count}</strong><span>DNC</span></div>
          <div class="metric"><strong>${a.enquiry}</strong><span>Enquiry</span></div>
          <div class="metric"><strong>${a.late_responses}</strong><span>Late</span></div>
        </div>
      `;
    } else {
      document.querySelector("#myReportTitle").textContent = "Individual Agent Report";
      document.querySelector("#myReportSummary").innerHTML = "";
    }
    document.querySelector("#myReportTable").innerHTML = data.agents.map(a => {
      const avgSec = Math.round(a.avg_duration_seconds || 0);
      const avgMin = Math.floor(avgSec / 60);
      const avgRem = avgSec % 60;
      return `
        <tr>
          <td><strong>${escapeHtml(a.agent_name)}</strong></td>
          <td>${a.total_dialed}</td>
          <td>${a.connected}</td>
          <td>${a.converted}</td>
          <td>${a.not_answered}</td>
          <td>${a.busy}</td>
          <td>${a.wrong_number}</td>
          <td>${a.dnc_count}</td>
          <td>${a.enquiry}</td>
          <td>${a.late_responses}</td>
          <td>${avgMin}m ${avgRem}s</td>
          <td>${a.etisalat_count || 0}</td>
          <td>${a.du_count || 0}</td>
          <td>${a.inzone_count || 0}</td>
          <td>${a.tawn_count || 0}</td>
          <td>${a.fne_count || 0}</td>
        </tr>
      `;
    }).join("");
  } catch (e) {
    toast(e.message, "error");
  }
}

function downloadMyReport() {
  if (!lastMyReportData || !lastMyReportData.agents) { toast("Load report first", "warning"); return; }
  const date = document.querySelector("#myReportDate").value;
  const rows = lastMyReportData.agents.map(a => {
    const avgSec = Math.round(a.avg_duration_seconds || 0);
    return {
      "Agent Name": a.agent_name,
      "Total Dialed": a.total_dialed,
      "Connected": a.connected,
      "Converted": a.converted,
      "Not Answered": a.not_answered,
      "Busy": a.busy,
      "Wrong Number": a.wrong_number,
      "DNC": a.dnc_count,
      "Enquiry": a.enquiry,
      "Late Responses": a.late_responses,
      "Avg Duration (sec)": avgSec,
      "Etisalat": a.etisalat_count || 0,
      "Du": a.du_count || 0,
      "Inzone": a.inzone_count || 0,
      "Tawn": a.tawn_count || 0,
      "FNE": a.fne_count || 0
    };
  });
  downloadCsv(`my-report-${date}.csv`, rows);
}

async function populateAgentSelector() {
  const select = document.querySelector("#myReportAgentSelect");
  if (!select) return;
  if (currentUser.role === 'agent') {
    select.style.display = "none";
    return;
  }
  try {
    const users = await API.users.list();
    const agents = users.filter(u => u.role === 'agent' && u.active);
    select.innerHTML = '<option value="">All Agents</option>' + agents.map(a =>
      `<option value="${a.id}">${escapeHtml(a.name)}</option>`
    ).join("");
    select.style.display = "";
  } catch (e) {
    console.error("Load agents error:", e);
  }
}

async function loadDncrReport() {
  const date = document.querySelector("#dncrDate").value;
  const branchId = document.querySelector("#reportBranchSelect")?.value || "";
  try {
    const params = { date_from: date, date_to: date };
    if (branchId) params.branch_id = branchId;
    const rows = await API.reports.dncr(params);
    lastDncrData = rows;
    document.querySelector("#dncrTable").innerHTML = rows.length
      ? rows.map(r => `
        <tr>
          <td>${escapeHtml(normalizePhoneDisplay(r.phone))}</td>
          <td>${escapeHtml(r.zone_name ? `${r.area || ''} (${r.zone_name})` : (r.area || '—'))}</td>
          <td>${escapeHtml(r.agent_name)}</td>
          <td>${formatDate(r.created_at)}</td>
          <td>${escapeHtml(r.campaign_name || "—")}</td>
          <td>${escapeHtml(r.reason || "—")}</td>
        </tr>
      `).join("")
      : `<tr><td colspan="6" style="text-align:center;color:var(--muted)">No DNC records found</td></tr>`;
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
  const branchId = document.querySelector("#importBranchSelect")?.value || null;
  const distributeToAgents = document.querySelector("#distributeToggle")?.checked || false;
  try {
    const result = await API.leads.importCsv(rows, campaignName, branchId, distributeToAgents);
    let msg = result.message;
    if (result.distributed > 0) msg += ` Distributed to ${result.agentsCount} agents.`;
    document.querySelector("#uploadResult").textContent = msg;
    toast(msg, "success");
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

// Export leads CSV (super_admin only)
document.querySelector("#exportLeadsBtn")?.addEventListener("click", async () => {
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
    <label class="field" style="position:relative;"><span>Current Password</span><input type="password" id="currPass" placeholder="Current password" style="padding-right:42px;"><button type="button" id="toggleCurrPass" style="position:absolute;right:6px;top:30px;background:none;border:none;cursor:pointer;color:#555;display:flex;align-items:center;justify-content:center;width:32px;height:32px;">${EYE_OPEN}</button></label>
    <label class="field" style="position:relative;"><span>New Password</span><input type="password" id="newPass" placeholder="Min 8 chars, uppercase, number, special" style="padding-right:42px;"><button type="button" id="toggleNewPassChange" style="position:absolute;right:6px;top:30px;background:none;border:none;cursor:pointer;color:#555;display:flex;align-items:center;justify-content:center;width:32px;height:32px;">${EYE_OPEN}</button></label>
    <p style="font-size:12px;color:var(--muted)">Password must be at least 8 characters with uppercase, lowercase, number, and special character.</p>
  `, `<button class="primary" data-action="changePassword">Change</button>`);
  togglePasswordVisibility("#currPass", "#toggleCurrPass");
  togglePasswordVisibility("#newPass", "#toggleNewPassChange");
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
        <td>${escapeHtml(u.branch_name || "—")}</td>
        <td>
          <button data-user-edit='${escapeHtml(JSON.stringify({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active, branch_id: u.branch_id }))}'>Edit</button>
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
        <td>${escapeHtml(c.branch_name || "Global")}</td>
        <td>${formatDate(c.created_at)}</td>
        <td>
          <button data-campaign-edit='${escapeHtml(JSON.stringify({ id: c.id, name: c.name, status: c.status, branch_id: c.branch_id }))}'>Edit</button>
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

async function loadBranches() {
  try {
    const branches = await API.branches.list();
    branchesCache = branches;
    document.querySelector("#branchTable").innerHTML = branches.length
      ? branches.map(b => `
        <tr>
          <td>${escapeHtml(b.name)}</td>
          <td>${escapeHtml(b.location || "—")}</td>
          <td>${b.active ? "Active" : "Inactive"}</td>
          <td>
            <button data-branch-edit='${escapeHtml(JSON.stringify({ id: b.id, name: b.name, location: b.location, active: b.active }))}'>Edit</button>
            <button class="danger" data-branch-delete="${b.id}">Delete</button>
          </td>
        </tr>
      `).join("")
      : `<tr><td colspan="4" style="text-align:center;color:var(--muted)">No branches yet.</td></tr>`;
    populateBranchSelectors();
  } catch (e) {
    console.error("Load branches error:", e);
    toast(e.message, "error");
  }
}

function populateBranchSelectors() {
  const reportBranch = document.querySelector("#reportBranchSelect");
  if (reportBranch && branchesCache.length) {
    reportBranch.innerHTML = '<option value="">All Branches</option>' + branchesCache.map(b =>
      `<option value="${b.id}">${escapeHtml(b.name)}</option>`
    ).join("");
    reportBranch.style.display = "";
  }

  const importBranch = document.querySelector("#importBranchSelect");
  if (importBranch && branchesCache.length) {
    importBranch.innerHTML = '<option value="">No Branch / Global</option>' + branchesCache
      .filter(b => b.active)
      .map(b => `<option value="${b.id}">${escapeHtml(b.name)}</option>`)
      .join("");
    importBranch.style.display = currentUser?.role === "super_admin" ? "" : "none";
  }
}

document.querySelector("#branchTable")?.addEventListener("click", async e => {
  const btn = e.target.closest("button");
  if (!btn) return;

  if (btn.dataset.branchEdit) {
    const data = JSON.parse(btn.dataset.branchEdit);
    openModal("Edit Branch", `
      <label class="field"><span>Name</span><input id="editBranchName" value="${escapeHtml(data.name)}"></label>
      <label class="field"><span>Location</span><input id="editBranchLocation" value="${escapeHtml(data.location || '')}"></label>
      <label class="toggle"><input id="editBranchActive" type="checkbox" ${data.active ? 'checked' : ''}><span>Active</span></label>
    `, `<button class="primary" data-action="saveBranch" data-id="${data.id}">Save</button>`);
  }

  if (btn.dataset.branchDelete) {
    if (!confirm("Delete this branch?")) return;
    try {
      await API.branches.delete(btn.dataset.branchDelete);
      loadBranches();
      toast("Branch deleted", "success");
    } catch (err) {
      console.error("Delete branch error:", err);
      toast(err.message, "error");
    }
  }
});

document.querySelector("#addBranchBtn")?.addEventListener("click", () => {
  openModal("Add Branch", `
    <label class="field"><span>Name</span><input id="newBranchName" placeholder="Branch name"></label>
    <label class="field"><span>Location</span><input id="newBranchLocation" placeholder="City / Address"></label>
  `, `<button class="primary" data-action="createBranch">Create</button>`);
});

document.querySelector("#addUserBtn").addEventListener("click", async () => {
  await ensureBranchesLoaded();
  openModal("Add User", `
    <label class="field"><span>Name</span><input id="newName" placeholder="Enter your name"></label>
    <label class="field"><span>Email</span><input id="newEmail" placeholder="Enter your email" autocomplete="off"></label>
    <label class="field"><span>Password</span><div style="position:relative;"><input id="newPassword" type="password" placeholder="Enter your password" style="padding-right:42px;" autocomplete="new-password"><button type="button" id="toggleNewPass" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);background:#f0f0f0;border:1px solid #ccc;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;min-height:auto;z-index:2;">${EYE_OPEN}</button></div></label>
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
    <label class="field"><span>Branch</span>
      <select id="newUserBranch">${renderBranchOptions("", "No Branch")}</select>
    </label>
    <p style="font-size:12px;color:var(--muted)">Password must be at least 8 characters with uppercase, lowercase, number, and special character.</p>
  `, `<button class="primary" data-action="createUser">Create</button>`);
  togglePasswordVisibility("#newPassword", "#toggleNewPass");
});

document.querySelector("#addCampaignBtn").addEventListener("click", async () => {
  await ensureBranchesLoaded();
  openModal("Add Campaign", `
    <label class="field"><span>Name</span><input id="newCName" placeholder="Campaign name"></label>
    <label class="field"><span>Branch</span>
      <select id="newCampaignBranch">${renderBranchOptions("", "Global / No Branch")}</select>
    </label>
  `, `<button class="primary" data-action="createCampaign">Create</button>`);
});

document.querySelector("#addIPBtn").addEventListener("click", () => {
  openModal("Add IP Address", `
    <label class="field"><span>IP Address</span><input id="newIP" placeholder="192.168.1.100"></label>
    <label class="field"><span>Description</span><input id="newIPDesc" placeholder="Office Network"></label>
  `, `<button class="primary" data-action="createIP">Add</button>`);
});

// Reports buttons
document.querySelector("#loadMyReportBtn").addEventListener("click", loadMyReport);
document.querySelector("#myReportAgentSelect").addEventListener("change", loadMyReport);
document.querySelector("#reportBranchSelect").addEventListener("change", () => { loadMyReport(); loadDailySheet(); loadDncrReport(); });
document.querySelector("#loadDailySheetBtn").addEventListener("click", loadDailySheet);
document.querySelector("#loadDncrBtn").addEventListener("click", loadDncrReport);

// Download buttons (super_admin only)
document.querySelector("#downloadMyReportBtn")?.addEventListener("click", downloadMyReport);
document.querySelector("#downloadDailySheetBtn")?.addEventListener("click", downloadDailySheet);
document.querySelector("#downloadDncrBtn")?.addEventListener("click", downloadDncrReport);



function downloadCsv(filename, rows) {
  if (!rows || rows.length === 0) { toast("No data to download", "warning"); return; }
  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(","),
    ...rows.map(row => headers.map(h => {
      const val = row[h] ?? "";
      const str = String(val).replace(/"/g, '""');
      return str.includes(",") || str.includes("\n") || str.includes('"') ? `"${str}"` : str;
    }).join(","))
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  toast(`Downloaded ${filename}`, "success");
}

function downloadResponseReport() {
  if (!lastResponseData || !lastResponseData.agents) { toast("Load report first", "warning"); return; }
  const date = document.querySelector("#responseReportDate").value;
  const rows = lastResponseData.agents.map(a => ({
    "Agent Name": a.agent_name,
    "Total Calls": a.total,
    "Response": a.response,
    "Not Response": a.not_response,
    "Late (>3min)": a.late
  }));
  rows.push({
    "Agent Name": "TOTAL",
    "Total Calls": lastResponseData.summary.total,
    "Response": lastResponseData.summary.response,
    "Not Response": lastResponseData.summary.not_response,
    "Late (>3min)": lastResponseData.summary.late
  });
  downloadCsv(`response-report-${date}.csv`, rows);
}

function downloadAgentDetailReport() {
  if (!lastAgentDetailData) { toast("Load report first", "warning"); return; }
  const date = document.querySelector("#agentDetailDate").value;
  const rows = lastAgentDetailData.map(a => ({
    "Agent Name": a.name,
    "Total Calls": a.total_calls,
    "Connected": a.connected,
    "Converted": a.converted,
    "Not Answered": a.not_answered,
    "Busy": a.busy,
    "Wrong Number": a.wrong_number,
    "DNC": a.dnc_count,
    "Late Responses": a.late_responses,
    "Avg Duration (sec)": Math.round(a.avg_duration_seconds || 0)
  }));
  downloadCsv(`agent-detail-report-${date}.csv`, rows);
}

function downloadDncrReport() {
  if (!lastDncrData) { toast("Load report first", "warning"); return; }
  const date = document.querySelector("#dncrDate").value;
  const rows = lastDncrData.map(r => ({
    "Phone Number": normalizePhoneDisplay(r.phone),
    "Agent Name": r.agent_name,
    "Date": new Date(r.created_at).toLocaleString(),
    "Campaign": r.campaign_name || "",
    "Reason/Note": r.reason || ""
  }));
  downloadCsv(`dncr-report-${date || 'all'}.csv`, rows);
}

// Render view
async function populateLeadsAgentFilter() {
  const select = document.querySelector("#leadAgentFilter");
  if (!select) return;

  // Agents cannot filter by other agents
  if (currentUser?.role === 'agent') {
    select.style.display = 'none';
    return;
  }
  select.style.display = '';

  try {
    const users = await API.users.list();
    const agents = users.filter(u => u.role === 'agent' && u.active);
    const currentVal = select.value;
    select.innerHTML = '<option value="">All Agents</option>' + agents.map(a =>
      `<option value="${a.id}">${escapeHtml(a.name)}</option>`
    ).join("");
    select.value = currentVal;
  } catch (e) {
    console.error("Load agents for leads filter error:", e);
  }
}

function renderView() {
  const isSuperAdmin = currentUser?.role === "super_admin";
  if (activeView === "agentView") renderAgentDesk();
  if (activeView === "submittedEnquiriesView") renderSubmittedEnquiries();
  if (activeView === "leadsView") {
    populateLeadsAgentFilter();
    const titleEl = document.querySelector("#leadsView .panel-header h3");
    if (titleEl) titleEl.textContent = "Enquiry";
    // Agent ko apna filter hide karo
    const agentFilterEl = document.querySelector("#leadAgentFilter");
    if (agentFilterEl) {
      agentFilterEl.style.display = currentUser?.role === 'agent' ? "none" : "";
    }
    // Default: interested auto-select, date clear
    document.querySelector("#leadStatusFilter").value = "interested";
    document.querySelector("#leadDateFrom").value = "";
    document.querySelector("#leadDateTo").value = "";
    document.querySelector("#leadSearch").value = "";
    loadLeads(1);
  }
  if (activeView === "dataView") {
    populateDataAgentFilter();
    // Default: aaj ka date
    const today = getLocalDateStr();
    document.querySelector("#dataDateFrom").value = today;
    document.querySelector("#dataDateTo").value = today;
    loadData(1);
  }
  if (activeView === "managerView") {
    ensureBranchesLoaded();
    loadManagerStats();
    document.querySelector("#exportLeadsBtn").style.display = isSuperAdmin ? "" : "none";
  }
  if (activeView === "reportsView") {
    ensureBranchesLoaded();
    const today = new Date().toISOString().split("T")[0];
    const isManager = ["super_admin", "manager", "team_leader", "auditor"].includes(currentUser?.role);

    // Show/hide manager-only panels
    document.querySelector("#dailySheetPanel").style.display = isManager ? "" : "none";
    document.querySelector("#dncrPanel").style.display = isManager ? "" : "none";
    // followupPanel, convertedPanel, overallPanel removed

    // Show/hide download CSV buttons (super_admin only)
    document.querySelector("#downloadMyReportBtn").style.display = isSuperAdmin ? "" : "none";
    document.querySelector("#downloadDailySheetBtn").style.display = isSuperAdmin ? "" : "none";
    document.querySelector("#downloadDncrBtn").style.display = isSuperAdmin ? "" : "none";

    document.querySelector("#myReportDate").value = today;
    document.querySelector("#dailySheetDate").value = today;
    document.querySelector("#dncrDate").value = today;

    populateAgentSelector();
    loadMyReport();
    if (isManager) {
      loadDailySheet();
      loadDncrReport();
    }
  }
  if (activeView === "securityView") loadSecurity();
  if (activeView === "adminView") { loadBranches(); loadUsers(); loadCampaigns(); loadIPWhitelist(); }
}

// Socket.io
function initSocket() {
  if (typeof io === "undefined") {
    console.warn("Socket.io not loaded");
    return;
  }
  socket = io();
  socket.on("connect", () => {
    document.querySelector("#connectionStatus").className = "status-dot online";
    document.querySelector("#connectionStatus").title = "Connected";
  });
  socket.on("disconnect", () => {
    document.querySelector("#connectionStatus").className = "status-dot offline";
    document.querySelector("#connectionStatus").title = "Disconnected";
  });
  socket.on("status_updated", (data) => {
    // Jab koi interested submit kare — Enquiry page foran refresh
    if (data.status === "interested") {
      if (activeView === "leadsView") loadLeads(1);
      
      const isManager = ["super_admin", "manager", "team_leader"].includes(currentUser?.role);
      if (isManager) {
        showEnquiryPopup(data);
      }
    }
  });
  socket.on("leads_imported", () => {
    if (activeView === "dataView") loadData(dataPage);
  });
}

function showEnquiryPopup(data) {
  const popupId = `enq-popup-${data.leadId}`;
  if (document.getElementById(popupId)) return;

  let container = document.getElementById("enquiryNotificationContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "enquiryNotificationContainer";
    container.style.position = "fixed";
    container.style.bottom = "20px";
    container.style.right = "20px";
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "15px";
    container.style.zIndex = "9999";
    container.style.maxHeight = "90vh";
    container.style.overflowY = "auto";
    container.style.padding = "10px";
    document.body.appendChild(container);
  }

  const box = document.createElement("div");
  box.id = popupId;
  box.style.backgroundColor = "white";
  box.style.padding = "20px";
  box.style.borderRadius = "8px";
  box.style.boxShadow = "0 4px 12px rgba(0,0,0,0.25)";
  box.style.borderLeft = "5px solid #0f766e";
  box.style.width = "320px";
  box.style.textAlign = "left";
  box.style.transition = "background-color 0.3s";
  
  box.innerHTML = `
    <h3 style="margin:0 0 10px 0;color:#0f766e;font-size:18px;">New Enquiry!</h3>
    <div style="font-size:14px; margin-bottom: 10px;">
      <p style="margin:4px 0;"><strong>Agent:</strong> ${escapeHtml(data.agentName || "Unknown")}</p>
      <p style="margin:4px 0;"><strong>Customer Name:</strong> ${escapeHtml(data.leadName || "-")}</p>
      <p style="margin:4px 0;"><strong>Phone:</strong> ${escapeHtml(data.leadPhone || "-")}</p>
      <p style="margin:4px 0;"><strong>Area:</strong> ${escapeHtml(data.area || "-")}</p>
      <p style="margin:4px 0;"><strong>Package:</strong> ${escapeHtml(data.packageName || "-")}</p>
    </div>
    <p id="timer-${data.leadId}" style="color:#666; font-size:13px; margin-bottom: 10px; font-weight: 500;">Please acknowledge this enquiry.</p>
    <div style="display: flex; flex-direction: column; gap: 8px;">
      <button id="btn-submit-${data.leadId}" class="btn-primary" style="width:100%; padding:8px; font-size: 14px; cursor:pointer;">Submit</button>
      <button id="btn-pending-${data.leadId}" style="width:100%; padding:8px; font-size: 14px; cursor:pointer; background-color: #f59e0b; color: white; border: none; border-radius: 4px;">Pending</button>
      <button id="btn-alreadysubmit-${data.leadId}" style="width:100%; padding:8px; font-size: 14px; cursor:pointer; background-color: #3b82f6; color: white; border: none; border-radius: 4px;">Already Submit</button>
    </div>
  `;

  container.appendChild(box);

  let seconds = 0;
  const interval = setInterval(() => {
    seconds++;
    if (seconds >= 180) { // 3 minutes
      box.style.backgroundColor = "#fee2e2";
      box.style.borderLeftColor = "#dc2626";
      box.querySelector("h3").style.color = "#dc2626";
      const timerEl = box.querySelector(`#timer-${data.leadId}`);
      if (timerEl) {
        timerEl.textContent = "YOU ARE LATE!";
        timerEl.style.color = "#dc2626";
        timerEl.style.fontWeight = "bold";
      }
    }
  }, 1000);

  const handleAction = (action) => {
    clearInterval(interval);
    box.remove();
    
    // Save to local storage
    const savedEnquiries = JSON.parse(localStorage.getItem('submittedEnquiries') || '[]');
    savedEnquiries.unshift({
      ...data,
      actionTaken: action,
      timestamp: new Date().toISOString()
    });
    localStorage.setItem('submittedEnquiries', JSON.stringify(savedEnquiries));
    
    if (activeView === 'submittedEnquiriesView') {
      renderSubmittedEnquiries();
    }
  };

  document.getElementById(`btn-submit-${data.leadId}`).addEventListener("click", () => {
    handleAction("Submit");
  });
  
  document.getElementById(`btn-pending-${data.leadId}`).addEventListener("click", () => {
    handleAction("Pending");
  });
  
  document.getElementById(`btn-alreadysubmit-${data.leadId}`).addEventListener("click", () => {
    handleAction("Already Submit");
  });
}

function renderSubmittedEnquiries() {
  const tbody = document.getElementById("submittedEnquiriesTable");
  if (!tbody) return;
  const savedEnquiries = JSON.parse(localStorage.getItem('submittedEnquiries') || '[]');
  
  if (savedEnquiries.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted)">No submitted enquiries yet</td></tr>`;
    return;
  }
  
  tbody.innerHTML = savedEnquiries.map(enq => {
    const action = enq.actionTaken || "—";
    let actionHtml = `<strong>${escapeHtml(action)}</strong>`;
    if (action === "Submit") {
      actionHtml = `<span style="background-color: #10b981; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; display: inline-block;">${escapeHtml(action)}</span>`;
    } else if (action === "Pending") {
      actionHtml = `<span style="background-color: #f59e0b; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; display: inline-block;">${escapeHtml(action)}</span>`;
    } else if (action === "Already Submit") {
      actionHtml = `<span style="background-color: #3b82f6; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; display: inline-block;">${escapeHtml(action)}</span>`;
    }
    
    return `
    <tr>
      <td>${formatDate(enq.timestamp)}</td>
      <td>${escapeHtml(normalizePhoneDisplay(enq.leadPhone))}</td>
      <td>${escapeHtml(enq.leadName || "—")}</td>
      <td>${escapeHtml(enq.area || "—")}</td>
      <td>${escapeHtml(enq.packageName || "—")}</td>
      <td>${escapeHtml(enq.agentName || "—")}</td>
      <td>${actionHtml}</td>
    </tr>
  `}).join("");
}

document.getElementById('clearSubmittedEnquiriesBtn')?.addEventListener('click', () => {
  if(confirm("Are you sure you want to clear the submitted enquiries list?")) {
    localStorage.removeItem('submittedEnquiries');
    renderSubmittedEnquiries();
  }
});


// Manual copy block
document.addEventListener("copy", (event) => {
  if (!currentLead || !currentLead.revealed) return;
  const selected = String(document.getSelection());
  if (selected && selected.includes(normalizePhoneDisplay(currentLead.phone).slice(-4))) {
    event.preventDefault();
    toast("Manual copy blocked by security policy", "warning");
  }
});

// Areas and Zones logic
// Global Area Search logic
function setupAreaSearch() {
  const zoneSelect = document.getElementById('zoneSelect');
  const searchResults = document.getElementById('areaSearchResults');
  const addLocBtn = document.getElementById('addLocationBtn');
  let debounceTimer;

  if (addLocBtn) {
    addLocBtn.addEventListener('click', () => {
      openModal("Add Manual Area/Building", `
        <label class="field"><span>Building Name (Required)</span><input id="newLocBuilding" placeholder="e.g. 151 RESIDENCE JUMEIRA GARDENS"></label>
        <label class="field"><span>Zone Name (Optional)</span><input id="newLocZone" placeholder="e.g. DUBAI_AL SATWA"></label>
        <label class="field"><span>GID (Optional)</span><input id="newLocGid" placeholder="e.g. 12345"></label>
      `, `<button class="primary" data-action="createLocation">Save Area</button>`);
    });
  }

  if (!zoneSelect || !searchResults) return;

  zoneSelect.addEventListener('input', (e) => {
    clearTimeout(debounceTimer);
    
    const badge = document.getElementById('selectedAreaBadge');
    if (badge) {
      badge.style.display = 'none';
      badge.textContent = '';
    }
    const q = e.target.value.trim();
    
    if (q.length < 2) {
      searchResults.style.display = 'none';
      return;
    }

    debounceTimer = setTimeout(async () => {
      try {
        const results = await API.areas.search(q);
        renderSearchResults(results);
      } catch (err) {
        console.error("Search error:", err);
      }
    }, 300);
  });

  // Hide dropdown when clicking outside
  document.addEventListener('click', (e) => {
    if (!zoneSelect.contains(e.target) && !searchResults.contains(e.target)) {
      searchResults.style.display = 'none';
    }
  });

  zoneSelect.addEventListener('focus', () => {
    if (searchResults.innerHTML.trim() !== '' && zoneSelect.value.trim().length >= 2) {
      searchResults.style.display = 'block';
    }
  });

  function renderSearchResults(results) {
    if (!results || results.length === 0) {
      searchResults.innerHTML = '<div style="padding: 8px; color: var(--text-muted);">No results found</div>';
      searchResults.style.display = 'block';
      return;
    }

    searchResults.innerHTML = results.map(r => `
      <div class="search-result-item" style="padding: 8px; border-bottom: 1px solid var(--border); cursor: pointer;" 
           data-building="${escapeHtml(r.building || r.ga_id || r.zone_name || '')}" 
           data-zone="${escapeHtml(r.zone_name || '')}"
           data-package="${escapeHtml(r.package || '')}">
        <div style="font-weight: 500;">${escapeHtml(r.building || r.ga_id || r.zone_name)}</div>
        <div style="font-size: 0.85em; color: var(--text-muted); display: flex; gap: 4px; align-items: center; flex-wrap: wrap;">
          ${r.zone_name ? `<span>Zone: ${escapeHtml(r.zone_name)}</span>` : ''} 
          ${r.ga_id ? `<span>| GID: ${escapeHtml(r.ga_id)}</span>` : ''}
          ${r.package ? `<span style="background: var(--primary); color: white; padding: 2px 6px; border-radius: 4px; font-size: 0.8em; margin-left: auto;">${escapeHtml(r.package)}</span>` : ''}
        </div>
      </div>
    `).join('');

    searchResults.style.display = 'block';

    const items = searchResults.querySelectorAll('.search-result-item');
    items.forEach(item => {
      item.addEventListener('click', () => {
        zoneSelect.value = item.getAttribute('data-building');
        zoneSelect.dataset.zoneName = item.getAttribute('data-zone') || item.getAttribute('data-building');
        const pkg = item.getAttribute('data-package');
        
        const badge = document.getElementById('selectedAreaBadge');
        if (badge) {
          if (pkg) {
            badge.textContent = pkg;
            badge.style.display = 'inline-block';
          } else {
            badge.style.display = 'none';
            badge.textContent = '';
          }
        }
        
        // Auto-select package removed upon user request
        
        searchResults.style.display = 'none';
      });
    });
  }
}
async function loadCustomStatuses() {
  try {
    const settings = await API.settings.get();
    if (settings.customStatuses) {
      const statuses = JSON.parse(settings.customStatuses);
      const selects = [document.querySelector("#statusSelect"), document.querySelector("#leadStatusFilter"), document.querySelector("#dataStatusFilter")];
      
      selects.forEach(select => {
        if (!select) return;
        Array.from(select.options).forEach(opt => {
          if (opt.dataset.custom) opt.remove();
        });
        statuses.forEach(status => {
          const opt = document.createElement("option");
          opt.value = status;
          opt.textContent = status;
          opt.dataset.custom = "true";
          select.appendChild(opt);
        });
      });
    }
    
    if (settings.customPackages) {
      const packages = JSON.parse(settings.customPackages);
      const pkgSelect = document.querySelector("#packageNameSelect");
      if (pkgSelect) {
        Array.from(pkgSelect.options).forEach(opt => {
          if (opt.dataset.custom) opt.remove();
        });
        packages.forEach(pkg => {
          const opt = document.createElement("option");
          opt.value = pkg;
          opt.textContent = pkg;
          opt.dataset.custom = "true";
          pkgSelect.appendChild(opt);
        });
      }
    }
  } catch (e) {
    console.error("Failed to load custom statuses or packages", e);
  }
}

document.querySelector("#addCustomStatusBtn")?.addEventListener("click", async () => {
  const newStatus = prompt("Enter new custom status:");
  if (!newStatus || !newStatus.trim()) return;
  const statusStr = newStatus.trim();
  
  try {
    const settings = await API.settings.get();
    let statuses = [];
    if (settings.customStatuses) {
      statuses = JSON.parse(settings.customStatuses);
    }
    if (!statuses.includes(statusStr)) {
      statuses.push(statusStr);
      await API.settings.update({ customStatuses: statuses });
      await loadCustomStatuses();
      
      const statusSelect = document.querySelector("#statusSelect");
      if (statusSelect) statusSelect.value = statusStr;
      
      if (typeof toast === "function") toast("Custom status added", "success");
    } else {
      if (typeof toast === "function") toast("Status already exists", "info");
    }
  } catch (e) {
    if (typeof toast === "function") toast(e.message, "error");
  }
});

document.querySelector("#addCustomPackageBtn")?.addEventListener("click", async () => {
  const newPkg = prompt("Enter new custom package:");
  if (!newPkg || !newPkg.trim()) return;
  const pkgStr = newPkg.trim();
  
  try {
    const settings = await API.settings.get();
    let packages = [];
    if (settings.customPackages) {
      packages = JSON.parse(settings.customPackages);
    }
    if (!packages.includes(pkgStr)) {
      packages.push(pkgStr);
      await API.settings.update({ customPackages: packages });
      await loadCustomStatuses();
      
      const pkgSelect = document.querySelector("#packageNameSelect");
      if (pkgSelect) pkgSelect.value = pkgStr;
      
      if (typeof toast === "function") toast("Custom package added", "success");
    } else {
      if (typeof toast === "function") toast("Package already exists", "info");
    }
  } catch (e) {
    if (typeof toast === "function") toast(e.message, "error");
  }
});

// Init
(async function() {
  try {
    const ok = await initAuth();
    if (!ok) return;
    setupAreaSearch();
    await loadCustomStatuses();
    updateNav();
    try { initSocket(); } catch (e) { console.warn("Socket init failed:", e); }
    renderView();
    // Reminders - agent ke liye start karo
    if (currentUser?.role === 'agent' || currentUser?.role === 'team_leader') {
      await checkEnquiryReminder();
      startRetryChecker();
    }

  } catch (e) {
    console.error("App init failed:", e);
    document.body.innerHTML = `<div style="padding:40px;text-align:center;font-family:sans-serif;"><h2>LeadGuard Error</h2><p>${escapeHtml(e.message)}</p><a href="/login.html">Go to Login</a></div>`;
  }
})();
