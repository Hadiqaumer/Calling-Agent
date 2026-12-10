function toast(message, type = "info") {
  const container = document.querySelector("#toastContainer");
  if (!container) return;
  playNotificationSound();
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function playNotificationSound() {
  if (!userPreferences.notificationSound) return;
  const AudioContextConstructor = window.AudioContext;
  if (!AudioContextConstructor) return;

  try {
    const audio = new AudioContextConstructor();
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.frequency.value = 740;
    volume.gain.setValueAtTime(0.06, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.14);
    oscillator.connect(volume);
    volume.connect(audio.destination);
    oscillator.addEventListener("ended", () => audio.close(), { once: true });
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.14);
  } catch (error) {
    console.warn("Notification sound could not be played:", error);
  }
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
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[c]);
}

function escapeJsString(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r");
}

function getLocalDateStr(d = new Date()) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
}

function renderBranchOptions(selectedId = "", emptyLabel = "No Branch") {
  return `<option value="">${escapeHtml(emptyLabel)}</option>` + branchesCache
    .filter(b => b.active || b.id === selectedId)
    .map(b => `<option value="${b.id}" ${b.id === selectedId ? "selected" : ""}>${escapeHtml(b.name)}</option>`)
    .join("");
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

async function ensureBranchesLoaded() {
  if (branchesCache.length) {
    populateBranchSelectors();
    return;
  }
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

function renderMetricGrid(selector, items) {
  const el = document.querySelector(selector);
  if (!el) return;
  el.innerHTML = items.map(([label, value]) =>
    `<div class="metric"><strong>${value}</strong><span>${escapeHtml(label)}</span></div>`
  ).join("");
}

function renderPagination(selector, page, totalPages, callback) {
  const el = document.querySelector(selector);
  if (!el) return;

  const pages = [];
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
    <button ${page <= 1 ? "disabled" : ""} data-pg="${page - 1}">Prev</button>
    ${pages.map(p => {
      if (p === "...") return `<button disabled style="border:none;background:none;color:var(--muted);min-width:36px">…</button>`;
      return `<button class="${p === page ? "active" : ""}" data-pg="${p}">${p}</button>`;
    }).join("")}
    <button ${page >= totalPages ? "disabled" : ""} data-pg="${page + 1}">Next</button>
  `;

  el.querySelectorAll("button[data-pg]").forEach(btn => {
    btn.addEventListener("click", () => callback(parseInt(btn.dataset.pg)));
  });
}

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

async function loadCustomStatuses(forceRefresh = false) {
  try {
    if (!customSettingsCache || forceRefresh) {
      customSettingsCache = await API.settings.get();
    }
    const settings = customSettingsCache;
    if (settings.customStatuses) {
      const statuses = JSON.parse(settings.customStatuses);
      const selects = [
        document.querySelector("#statusSelect"),
        document.querySelector("#leadStatusFilter"),
        document.querySelector("#dataStatusFilter")
      ];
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
  } catch (e) {
    console.error("Failed to load custom statuses", e);
  }
}
