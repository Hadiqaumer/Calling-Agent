const VIEW_REGISTRY = {
  agentDashboardView: { html: "/views/agent-dashboard.html?v=7", script: "/js/modules/agent-dashboard.js?v=9" },
  agentView: { html: "/views/agent-desk.html?v=28", script: "/js/modules/agent-desk.js?v=" + Date.now() },
  offersView: { html: "/views/offers.html?v=27", script: "/js/modules/offers.js?v=37" },
  followupsView: { html: "/views/follow-ups.html?v=1", script: "/js/modules/follow-ups.js?v=1" },
  leadsView: { html: "/views/enquiry.html?v=6", script: "/js/modules/enquiry.js?v=6" },
  submittedEnquiriesView: { html: "/views/submitted-enquiries.html?v=6", script: "/js/modules/submitted-enquiries.js?v=6" },
  dataView: { html: "/views/data.html?v=10", script: "/js/modules/data.js?v=10" },
  notesView: { html: "/views/notes.html?v=1", script: "/js/modules/notes.js?v=1" },
  remindersView: { html: "/views/reminders.html?v=1", script: "/js/modules/personal-reminders.js?v=1" },
  scriptsView: { html: "/views/scripts.html?v=1", script: "/js/modules/scripts.js?v=1" },
  managerView: { html: "/views/manager.html?v=7", script: "/js/modules/manager.js?v=8" },
  duplicateAccessView: { html: "/views/duplicate-access.html?v=1", script: "/js/modules/duplicate-access.js?v=1" },
  reportsView: { html: "/views/reports.html?v=6", script: "/js/modules/reports.js?v=6" },
  settingsView: { html: "/views/agent-settings.html?v=1", script: "/js/modules/agent-settings.js?v=1" },
  securityView: { html: "/views/security.html?v=6", script: "/js/modules/security.js?v=6" },
  usersView: { html: "/views/users.html?v=1", script: "/js/modules/users.js?v=1" },
  announcementsView: { html: "/views/announcements.html?v=1", script: "/js/modules/announcements.js?v=1" },
  campaignsView: { html: "/views/campaigns.html?v=5", script: "/js/modules/campaigns.js?v=5" },
  adminView: { html: "/views/admin.html?v=7", script: "/js/modules/admin.js?v=9" }
};

const loadedScripts = new Map();
const loadedViews = new Map();
let popupsReadyPromise = null;

function loadScriptOnce(src) {
  if (loadedScripts.has(src)) return loadedScripts.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = false;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.body.appendChild(s);
  });
  loadedScripts.set(src, p);
  return p;
}

async function ensurePopupsAndRemindersLoaded() {
  if (popupsReadyPromise) return popupsReadyPromise;
  popupsReadyPromise = (async () => {
    const res = await fetch("/views/popups.html?v=7");
    if (!res.ok) throw new Error("Failed to load popups");
    document.querySelector("#popupContainer").innerHTML = await res.text();
    await loadScriptOnce("/js/modules/reminders.js?v=8");
    if (typeof initReminderListeners === "function") initReminderListeners();
  })();
  return popupsReadyPromise;
}

async function ensureViewLoaded(viewId) {
  if (loadedViews.has(viewId)) return loadedViews.get(viewId);
  const def = VIEW_REGISTRY[viewId];
  if (!def) throw new Error(`Unknown view: ${viewId}`);

  const p = (async () => {
    if (viewId === "agentView") await ensurePopupsAndRemindersLoaded();
    const res = await fetch(def.html);
    if (!res.ok) throw new Error(`Failed to load ${def.html}`);
    const html = await res.text();
    const container = document.querySelector("#viewContainer");
    const wrapper = document.createElement("div");
    wrapper.innerHTML = html.trim();
    const section = wrapper.firstElementChild;
    section.classList.toggle("active", viewId === activeView);
    while (wrapper.firstChild) container.appendChild(wrapper.firstChild);

    await loadScriptOnce(def.script);
    const ctrl = window.ViewControllers[viewId];
    if (ctrl?.init) await ctrl.init();
    await loadCustomStatuses();
  })();

  loadedViews.set(viewId, p);
  return p;
}

const hamburgerBtn = document.querySelector("#hamburgerBtn");
const sidebar = document.querySelector("#sidebar");
const sidebarOverlay = document.querySelector("#sidebarOverlay");

function openSidebar() {
  sidebar?.classList.add("open");
  sidebarOverlay?.classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeSidebar() {
  sidebar?.classList.remove("open");
  sidebarOverlay?.classList.remove("open");
  document.body.style.overflow = "";
}

hamburgerBtn?.addEventListener("click", openSidebar);
sidebarOverlay?.addEventListener("click", closeSidebar);

function updateNav() {
  document.querySelectorAll(".nav-button").forEach(btn => {
    const allowed = canAccess(btn.dataset.view);
    btn.disabled = !allowed;
    btn.classList.toggle("active", btn.dataset.view === activeView);
      btn.style.display = allowed ? "" : "none";
  });
  document.querySelectorAll("#mainNav .nav-group").forEach(group => {
    const anyVisible = Array.from(group.querySelectorAll(".nav-button")).some(b => b.style.display !== "none");
    group.style.display = anyVisible ? "" : "none";
  });
  document.querySelectorAll("#viewContainer .view").forEach(v => v.classList.toggle("active", v.id === activeView));
  const activeBtn = document.querySelector(`[data-view="${activeView}"]`);
  document.querySelector("#pageTitle").textContent = activeBtn ? activeBtn.textContent : "LeadGuard";
  const showScriptBtn = document.getElementById("showScriptBtn");
  if (showScriptBtn) showScriptBtn.style.display = activeView === "agentView" ? "" : "none";
  const callsBtn = document.getElementById("callsBtn");
  if (callsBtn) callsBtn.style.display = (typeof hasPermission === "function" && hasPermission("make_calls")) ? "" : "none";
}

async function renderView() {
  window.PagePreloader?.show();
  try {
    await ensureViewLoaded(activeView);
    updateNav();
    const ctrl = window.ViewControllers[activeView];
    if (ctrl?.render) await ctrl.render();
  } catch (e) {
    console.error("Render view error:", e);
    toast(e.message, "error");
  } finally {
    window.PagePreloader?.hide();
  }
}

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

(async function bootstrap() {
  try {
    const ok = await initAuth();
    if (!ok) return;

    if (currentUser?.role === "agent") {
      try {
        const preferences = await API.auth.preferences();
        applyUserPreferences(preferences);
        activeView = preferences.dashboardLanding === "agentDesk" ? "agentView" : "agentDashboardView";
      } catch (error) {
        console.error("Load personal preferences error:", error);
        toast(`Could not load personal preferences: ${error.message}`, "error");
      }
    }

    if (!canAccess(activeView)) {
      const firstAllowed = Array.from(document.querySelectorAll(".nav-button"))
        .find(b => canAccess(b.dataset.view));
      if (firstAllowed) activeView = firstAllowed.dataset.view;
    }

    initPersonalNotesWidget();
    initPersonalReminders();
    window.LGAnnouncements?.init();
    updateNav();
    try { initSocket(); } catch (e) { console.warn("Socket init failed:", e); }
    await renderView();

    if (currentUser?.role === "agent" || currentUser?.role === "team_leader") {
      await ensurePopupsAndRemindersLoaded();
      await checkEnquiryReminder();
      startRetryChecker();
      startCallbackReminderChecker();
    }
  } catch (e) {
    console.error("App init failed:", e);
    document.body.innerHTML = `<div style="padding:40px;text-align:center;font-family:sans-serif;"><img src="/images/Tech1.webp" alt="Tech Twist Lead Guard" style="height:72px;width:auto;object-fit:contain;margin-bottom:12px;"><br><h2>LeadGuard Error</h2><p>${escapeHtml(e.message)}</p><a href="/login.html">Go to Login</a></div>`;
  }
})();
