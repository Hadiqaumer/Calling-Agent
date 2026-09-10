const STORAGE_KEY = "leadguard_mvp_state_v1";

const roles = {
  super_admin: "Super Admin",
  manager: "Manager",
  team_leader: "Team Leader",
  agent: "Agent",
  auditor: "Auditor"
};

const defaultState = {
  users: [
    { id: "u-admin", name: "Sohail Admin", role: "super_admin", active: true },
    { id: "u-manager", name: "Sales Manager", role: "manager", active: true },
    { id: "u-leader", name: "Team Leader", role: "team_leader", active: true },
    { id: "u-a1", name: "Ali", role: "agent", active: true },
    { id: "u-a2", name: "Agent 2", role: "agent", active: true },
    { id: "u-a3", name: "Agent 3", role: "agent", active: true },
    { id: "u-a4", name: "Agent 4", role: "agent", active: true },
    { id: "u-a5", name: "Agent 5", role: "agent", active: true },
    { id: "u-a6", name: "Agent 6", role: "agent", active: true },
    { id: "u-audit", name: "Compliance Auditor", role: "auditor", active: true }
  ],
  currentUserId: "u-admin",
  campaigns: [
    { id: "c-demo", name: "Demo Campaign", createdAt: new Date().toISOString(), status: "active" }
  ],
  leads: [
    makeLead("+971501001001", "Demo Client 1", "Dubai", "Demo Campaign", "c-demo"),
    makeLead("+971501001002", "Demo Client 2", "Sharjah", "Demo Campaign", "c-demo"),
    makeLead("+971501001003", "Demo Client 3", "Abu Dhabi", "Demo Campaign", "c-demo"),
    makeLead("+971501001004", "Demo Client 4", "Dubai", "Demo Campaign", "c-demo"),
    makeLead("+971501001005", "Demo Client 5", "Ajman", "Demo Campaign", "c-demo")
  ],
  attempts: [],
  auditLogs: [],
  securityAlerts: [],
  policy: {
    maxRevealsPerHour: 80,
    watermark: true,
    allowCopyButton: true
  },
  activeLeadByUser: {}
};

let state = loadState();
let activeView = "agentView";

function makeLead(phone, name, city, campaignName, campaignId, source = "manual") {
  return {
    id: crypto.randomUUID(),
    phone: normalizePhone(phone),
    name: name || "Client",
    city: city || "",
    source,
    campaignName,
    campaignId,
    status: "new",
    assignedTo: null,
    lockedBy: null,
    lockedUntil: null,
    visibleAt: new Date().toISOString(),
    attempts: 0,
    revealed: false,
    lastNote: "",
    area: "",
    alreadyPackage: ""
  };
}

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) {
    const seeded = structuredClone(defaultState);
    seeded.auditLogs.push(logObject("system", "seed", null, "Demo data created"));
    return seeded;
  }
  try {
    return JSON.parse(saved);
  } catch {
    return structuredClone(defaultState);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function currentUser() {
  return state.users.find((user) => user.id === state.currentUserId) || state.users[0];
}

function isAgent(user = currentUser()) {
  return user.role === "agent";
}

function nowMs() {
  return Date.now();
}

function addAudit(action, leadId, detail) {
  state.auditLogs.unshift(logObject(currentUser().id, action, leadId, detail));
  state.auditLogs = state.auditLogs.slice(0, 300);
}

function logObject(userId, action, leadId, detail) {
  return {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    userId,
    action,
    leadId,
    detail
  };
}

function addAlert(severity, userId, message) {
  state.securityAlerts.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    severity,
    userId,
    message,
    status: "open"
  });
  state.securityAlerts = state.securityAlerts.slice(0, 100);
}

function normalizePhone(value) {
  return String(value || "").replace(/[^\d+]/g, "").trim();
}

function maskPhone(phone) {
  const clean = normalizePhone(phone);
  if (clean.length <= 5) return "***";
  const tail = clean.slice(-4);
  const prefix = clean.startsWith("+") ? "+" : "";
  return `${prefix}*** *** ${tail}`;
}

function canUserAccessView(viewId) {
  const role = currentUser().role;
  const access = {
    agentView: ["super_admin", "manager", "team_leader", "agent"],
    managerView: ["super_admin", "manager", "team_leader"],
    securityView: ["super_admin", "manager", "auditor"],
    adminView: ["super_admin"]
  };
  return access[viewId].includes(role);
}

function eligibleLeadFor(user) {
  const activeLeadId = state.activeLeadByUser[user.id];
  const activeLead = state.leads.find((lead) => lead.id === activeLeadId);
  if (activeLead && activeLead.status === "locked" && activeLead.lockedBy === user.id) {
    return activeLead;
  }

  const now = nowMs();
  return state.leads
    .filter((lead) => {
      if (["closed", "converted", "do_not_call", "invalid"].includes(lead.status)) return false;
      if (new Date(lead.visibleAt).getTime() > now) return false;
      if (lead.lockedBy && lead.lockedBy !== user.id && new Date(lead.lockedUntil).getTime() > now) return false;
      if (lead.assignedTo && lead.assignedTo !== user.id) return false;
      return true;
    })
    .sort((a, b) => new Date(a.visibleAt) - new Date(b.visibleAt))[0];
}

function lockLeadForUser(lead, user) {
  lead.status = "locked";
  lead.lockedBy = user.id;
  lead.lockedUntil = new Date(nowMs() + 15 * 60 * 1000).toISOString();
  state.activeLeadByUser[user.id] = lead.id;
  addAudit("lead_locked", lead.id, "Lead opened for one-number calling");
}

function getNextLeadForUser(user) {
  const lead = eligibleLeadFor(user);
  if (!lead) return null;
  lockLeadForUser(lead, user);
  return lead;
}

function submitLeadStatus(lead, status, note, callbackAt, area, alreadyPackage) {
  if (area !== undefined) lead.area = area;
  if (alreadyPackage !== undefined) lead.alreadyPackage = alreadyPackage;
  const user = currentUser();
  const attempt = {
    id: crypto.randomUUID(),
    leadId: lead.id,
    userId: user.id,
    status,
    note,
    at: new Date().toISOString()
  };
  state.attempts.unshift(attempt);
  lead.attempts += 1;
  lead.lastNote = note;
  lead.revealed = false;
  lead.lockedBy = null;
  lead.lockedUntil = null;

  if (status === "not_answered") {
    lead.status = "retry_scheduled";
    lead.assignedTo = null;
    lead.visibleAt = new Date(nowMs() + 60 * 60 * 1000).toISOString();
  } else if (status === "busy") {
    lead.status = "retry_scheduled";
    lead.assignedTo = user.id;
    lead.visibleAt = new Date(nowMs() + 60 * 60 * 1000).toISOString();
  } else if (status === "callback") {
    lead.status = "callback_scheduled";
    lead.assignedTo = user.id;
    lead.visibleAt = callbackAt ? new Date(callbackAt).toISOString() : new Date(nowMs() + 60 * 60 * 1000).toISOString();
  } else if (status === "interested") {
    lead.status = "in_progress";
    lead.assignedTo = user.id;
    lead.visibleAt = new Date(nowMs() + 5 * 60 * 1000).toISOString();
  } else if (status === "converted") {
    lead.status = "converted";
    lead.assignedTo = user.id;
  } else if (status === "do_not_call") {
    lead.status = "do_not_call";
    lead.assignedTo = null;
  } else {
    lead.status = "closed";
    lead.assignedTo = null;
  }

  delete state.activeLeadByUser[user.id];
  addAudit("status_submitted", lead.id, `Status: ${status}`);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"' && inQuotes && next === '"') {
      cell += '"';
      i += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows.filter((line) => line.some((value) => value.trim()));
}

function importCsv(text, campaignName) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { imported: 0, skipped: 0, message: "CSV needs a header row and at least one lead." };

  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const phoneIndex = headers.indexOf("phone");
  if (phoneIndex < 0) return { imported: 0, skipped: 0, message: "Missing required phone column." };

  const nameIndex = headers.indexOf("name");
  const cityIndex = headers.indexOf("city");
  const sourceIndex = headers.indexOf("source");
  const notesIndex = headers.indexOf("notes");
  const campaign = {
    id: crypto.randomUUID(),
    name: campaignName || `Campaign ${state.campaigns.length + 1}`,
    createdAt: new Date().toISOString(),
    status: "active"
  };

  const existing = new Set(state.leads.map((lead) => lead.phone));
  let imported = 0;
  let skipped = 0;
  const newLeads = [];

  rows.slice(1).forEach((row) => {
    const phone = normalizePhone(row[phoneIndex]);
    if (!phone || phone.length < 7 || existing.has(phone)) {
      skipped += 1;
      return;
    }
    existing.add(phone);
    const lead = makeLead(
      phone,
      nameIndex >= 0 ? row[nameIndex] : "",
      cityIndex >= 0 ? row[cityIndex] : "",
      campaign.name,
      campaign.id,
      sourceIndex >= 0 ? row[sourceIndex] : "csv"
    );
    lead.lastNote = notesIndex >= 0 ? row[notesIndex] : "";
    newLeads.push(lead);
    imported += 1;
  });

  state.campaigns.unshift(campaign);
  state.leads.push(...newLeads);
  addAudit("csv_import", null, `${imported} imported, ${skipped} skipped`);
  return { imported, skipped, message: `${imported} leads imported. ${skipped} duplicates or invalid numbers skipped.` };
}

function checkRevealRisk(user) {
  const oneHourAgo = nowMs() - 60 * 60 * 1000;
  const reveals = state.auditLogs.filter((log) => (
    log.userId === user.id &&
    log.action === "number_revealed" &&
    new Date(log.at).getTime() >= oneHourAgo
  ));
  if (reveals.length > state.policy.maxRevealsPerHour) {
    addAlert("danger", user.id, `${user.name} exceeded reveal limit: ${reveals.length} in one hour.`);
  }
}

function checkFastStatusRisk(user, leadId) {
  const reveal = state.auditLogs.find((log) => log.userId === user.id && log.leadId === leadId && log.action === "number_revealed");
  if (!reveal) return;
  const seconds = (nowMs() - new Date(reveal.at).getTime()) / 1000;
  if (seconds < 5) {
    addAlert("warning", user.id, `${user.name} submitted a status ${seconds.toFixed(1)} seconds after reveal.`);
  }
}

function render() {
  renderUsers();
  renderNavigation();
  renderAgentDesk();
  renderManager();
  renderSecurity();
  renderAdmin();
  saveState();
}

function renderUsers() {
  const userSelect = document.querySelector("#userSelect");
  userSelect.innerHTML = state.users
    .filter((user) => user.active)
    .map((user) => `<option value="${user.id}">${escapeHtml(user.name)} - ${roles[user.role]}</option>`)
    .join("");
  userSelect.value = currentUser().id;
  document.querySelector("#sessionUser").textContent = currentUser().name;
  document.querySelector("#sessionRole").textContent = roles[currentUser().role];
  document.querySelector("#watermark").textContent = state.policy.watermark ? `${currentUser().name} | ${currentUser().id}` : "";
}

function renderNavigation() {
  if (!canUserAccessView(activeView)) activeView = "agentView";
  document.querySelectorAll(".nav-button").forEach((button) => {
    const allowed = canUserAccessView(button.dataset.view);
    button.disabled = !allowed;
    button.classList.toggle("active", button.dataset.view === activeView);
  });
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === activeView));
  document.querySelector("#pageTitle").textContent = document.querySelector(`[data-view="${activeView}"]`).textContent;
}

function renderAgentDesk() {
  const user = currentUser();
  const lead = state.leads.find((item) => item.id === state.activeLeadByUser[user.id]);
  document.querySelector("#agentName").textContent = user.name;
  document.querySelector("#currentLeadTitle").textContent = lead ? lead.name : "No lead selected";
  document.querySelector("#leadLockStatus").textContent = lead ? "Locked to you" : "Unlocked";
  document.querySelector("#leadLockStatus").className = `status-pill ${lead ? "locked" : "neutral"}`;
  document.querySelector("#numberDisplay").textContent = lead ? (lead.revealed ? lead.phone : maskPhone(lead.phone)) : "Click Get Next Call";
  document.querySelector("#leadMeta").textContent = lead ? `${lead.campaignName} ${lead.city ? "| " + lead.city : ""} | Attempts: ${lead.attempts}` : "";
  document.querySelector("#copyNumberBtn").disabled = !lead || !lead.revealed || !state.policy.allowCopyButton;
  document.querySelector("#revealBtn").disabled = !lead;
  document.querySelector("#submitStatusBtn").disabled = !lead;
  document.querySelector("#nextLeadBtn").disabled = !!lead && lead.status === "locked";

  if (lead) {
    document.querySelector("#areaInput").value = lead.area || "";
    document.querySelector("#alreadyPackageSelect").value = lead.alreadyPackage || "";
  } else {
    document.querySelector("#areaInput").value = "";
    document.querySelector("#alreadyPackageSelect").value = "";
  }

  const attempts = state.attempts.filter((attempt) => attempt.userId === user.id);
  const viewed = state.auditLogs.filter((log) => log.userId === user.id && log.action === "number_revealed").length;
  const converted = attempts.filter((attempt) => attempt.status === "converted").length;
  renderMetricGrid("#agentMetrics", [
    ["Viewed", viewed],
    ["Completed", attempts.length],
    ["Converted", converted],
    ["Open alerts", state.securityAlerts.filter((alert) => alert.userId === user.id).length]
  ]);
}

function renderManager() {
  const total = state.leads.length;
  const pending = state.leads.filter((lead) => ["new", "retry_scheduled", "callback_scheduled", "in_progress"].includes(lead.status)).length;
  const locked = state.leads.filter((lead) => lead.status === "locked").length;
  const closed = state.leads.filter((lead) => ["closed", "converted", "do_not_call", "invalid"].includes(lead.status)).length;
  const converted = state.leads.filter((lead) => lead.status === "converted").length;
  const dueNow = state.leads.filter((lead) => new Date(lead.visibleAt).getTime() <= nowMs() && !["closed", "converted", "do_not_call", "invalid"].includes(lead.status)).length;

  renderMetricGrid("#managerMetrics", [
    ["Total leads", total],
    ["Due now", dueNow],
    ["Locked", locked],
    ["Pending", pending],
    ["Closed", closed],
    ["Converted", converted]
  ]);

  const rows = state.users
    .filter((user) => user.role === "agent")
    .map((user) => {
      const viewed = state.auditLogs.filter((log) => log.userId === user.id && log.action === "number_revealed").length;
      const attempts = state.attempts.filter((attempt) => attempt.userId === user.id);
      const convertedCount = attempts.filter((attempt) => attempt.status === "converted").length;
      const flags = state.securityAlerts.filter((alert) => alert.userId === user.id).length;
      return `<tr><td>${escapeHtml(user.name)}</td><td>${viewed}</td><td>${attempts.length}</td><td>${convertedCount}</td><td>${flags}</td></tr>`;
    });
  document.querySelector("#agentTable").innerHTML = rows.join("");
}

function renderSecurity() {
  document.querySelector("#maxRevealLimit").value = state.policy.maxRevealsPerHour;
  document.querySelector("#watermarkToggle").checked = state.policy.watermark;
  document.querySelector("#copyToggle").checked = state.policy.allowCopyButton;

  const alertBox = document.querySelector("#securityAlerts");
  alertBox.innerHTML = state.securityAlerts.length
    ? state.securityAlerts.map((alert) => {
      const user = state.users.find((item) => item.id === alert.userId);
      return `<div class="alert ${alert.severity === "danger" ? "danger" : ""}">
        <strong>${escapeHtml(alert.severity.toUpperCase())}</strong>
        <p>${escapeHtml(alert.message)}</p>
        <small>${formatDate(alert.at)} | ${escapeHtml(user ? user.name : "System")}</small>
      </div>`;
    }).join("")
    : "<p class='result-text'>No security alerts yet.</p>";

  document.querySelector("#auditTable").innerHTML = state.auditLogs.slice(0, 80).map((log) => {
    const user = state.users.find((item) => item.id === log.userId);
    const lead = state.leads.find((item) => item.id === log.leadId);
    return `<tr>
      <td>${formatDate(log.at)}</td>
      <td>${escapeHtml(user ? user.name : "System")}</td>
      <td>${escapeHtml(log.action)}</td>
      <td>${lead ? escapeHtml(maskPhone(lead.phone)) : ""}</td>
      <td>${escapeHtml(log.detail || "")}</td>
    </tr>`;
  }).join("");
}

function renderAdmin() {
  document.querySelector("#userTable").innerHTML = state.users.map((user) => (
    `<tr><td>${escapeHtml(user.name)}</td><td>${roles[user.role]}</td><td>${user.active ? "Active" : "Locked"}</td></tr>`
  )).join("");
}

function renderMetricGrid(selector, items) {
  document.querySelector(selector).innerHTML = items.map(([label, value]) => (
    `<div class="metric"><strong>${value}</strong><span>${escapeHtml(label)}</span></div>`
  )).join("");
}

function formatDate(value) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

document.querySelector("#userSelect").addEventListener("change", (event) => {
  state.currentUserId = event.target.value;
  addAudit("login_context_changed", null, `Switched to ${currentUser().name}`);
  render();
});

document.querySelectorAll(".nav-button").forEach((button) => {
  button.addEventListener("click", () => {
    if (!canUserAccessView(button.dataset.view)) return;
    activeView = button.dataset.view;
    render();
  });
});

document.querySelector("#nextLeadBtn").addEventListener("click", () => {
  const user = currentUser();
  if (!["super_admin", "manager", "team_leader", "agent"].includes(user.role)) return;
  const lead = eligibleLeadFor(user);
  if (!lead) {
    addAudit("no_lead_available", null, "No eligible lead in queue");
    render();
    return;
  }
  lockLeadForUser(lead, user);
  render();
});

document.querySelector("#revealBtn").addEventListener("click", () => {
  const user = currentUser();
  const lead = state.leads.find((item) => item.id === state.activeLeadByUser[user.id]);
  if (!lead) return;
  lead.revealed = true;
  addAudit("number_revealed", lead.id, "Full number revealed on screen");
  checkRevealRisk(user);
  render();
});

document.querySelector("#copyNumberBtn").addEventListener("click", async () => {
  const user = currentUser();
  const lead = state.leads.find((item) => item.id === state.activeLeadByUser[user.id]);
  if (!lead || !lead.revealed || !state.policy.allowCopyButton) return;
  await navigator.clipboard.writeText(lead.phone);
  addAudit("number_copied", lead.id, "One phone number copied");
  render();
});

document.querySelector("#submitStatusBtn").addEventListener("click", () => {
  const user = currentUser();
  const lead = state.leads.find((item) => item.id === state.activeLeadByUser[user.id]);
  if (!lead) return;
  checkFastStatusRisk(user, lead.id);
  submitLeadStatus(
    lead,
    document.querySelector("#statusSelect").value,
    document.querySelector("#noteInput").value.trim(),
    document.querySelector("#callbackAt").value,
    document.querySelector("#areaInput").value.trim(),
    document.querySelector("#alreadyPackageSelect").value
  );
  document.querySelector("#noteInput").value = "";
  document.querySelector("#callbackAt").value = "";
  document.querySelector("#areaInput").value = "";
  document.querySelector("#alreadyPackageSelect").value = "";

  const nextLead = getNextLeadForUser(user);
  if (!nextLead) {
    addAudit("no_lead_available", null, "No eligible lead available after submit");
  }
  render();
});

document.querySelector("#uploadBtn").addEventListener("click", async () => {
  const file = document.querySelector("#csvFile").files[0];
  if (!file) {
    document.querySelector("#uploadResult").textContent = "Choose a CSV file first.";
    return;
  }
  const result = importCsv(await file.text(), document.querySelector("#campaignName").value.trim());
  document.querySelector("#uploadResult").textContent = result.message;
  render();
});

document.querySelector("#agentUploadBtn").addEventListener("click", async () => {
  const file = document.querySelector("#agentCsvFile").files[0];
  if (!file) {
    document.querySelector("#agentUploadResult").textContent = "Choose a CSV file first.";
    return;
  }
  const result = importCsv(await file.text(), document.querySelector("#agentCampaignName").value.trim());
  document.querySelector("#agentUploadResult").textContent = result.message;
  render();
});

document.querySelector("#savePolicyBtn").addEventListener("click", () => {
  state.policy.maxRevealsPerHour = Number(document.querySelector("#maxRevealLimit").value || 80);
  state.policy.watermark = document.querySelector("#watermarkToggle").checked;
  state.policy.allowCopyButton = document.querySelector("#copyToggle").checked;
  addAudit("policy_updated", null, "Security policy changed");
  render();
});

document.addEventListener("copy", (event) => {
  const user = currentUser();
  const lead = state.leads.find((item) => item.id === state.activeLeadByUser[user.id]);
  if (!lead) return;
  const selected = String(document.getSelection());
  if (selected && selected.includes(lead.phone.slice(-4))) {
    event.preventDefault();
    addAudit("manual_copy_blocked", lead.id, "Manual copy attempt blocked");
    addAlert("warning", user.id, `${user.name} attempted manual copy from the call screen.`);
    render();
  }
});

render();
