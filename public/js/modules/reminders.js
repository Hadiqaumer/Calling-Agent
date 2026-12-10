let dncReminderShown = false;
let enquiryReminderShown = false;
let callbackReminderInterval = null;
let retryCheckInterval = null;

function showDncrPopup(dw) {
  if (!dw) return;
  document.querySelector("#dncrPopupDetail").textContent =
    `Previously marked on ${formatDate(dw.created_at)} by ${escapeHtml(dw.agent_name || "unknown agent")}` +
    (dw.note ? ` — Note: ${escapeHtml(dw.note)}` : "");
  document.querySelector("#dncrPopup").style.display = "grid";
}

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

async function checkEnquiryReminder() {
  if (enquiryReminderShown) return;
  enquiryReminderShown = true;
  try {
    const data = await API.dashboard.enquiryReminder();
    if (!data.enquiryNumbers || data.enquiryNumbers.length === 0) return;
    const list = document.querySelector("#enquiryReminderList");
    list.innerHTML = data.enquiryNumbers.map(n => `
      <div style="background:#f3effc;border:1px solid #dccff3;border-radius:8px;padding:10px 14px;display:flex;justify-content:space-between;align-items:flex-start;">
        <div>
          <strong style="font-size:16px;color:#7347b8;">${escapeHtml(normalizePhoneDisplay(n.phone))}</strong>
          ${n.name ? `<span style="color:#161c5b;margin-left:8px;font-weight:600;">${escapeHtml(n.name)}</span>` : ""}
          ${n.city ? `<span style="color:var(--muted);margin-left:6px;">| ${escapeHtml(n.city)}</span>` : ""}
          <div style="font-size:12px;color:#7347b8;margin-top:4px;">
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

async function refreshCallbackReminders() {
  const list = document.querySelector("#callbackReminderList");
  const countBadge = document.querySelector("#callbackCountBadge");
  if (!list) return;
  try {
    const data = await API.dashboard.callbackReminders();
    const rawLeads = data.callbackLeads || [];

    if (!rawLeads.length) {
      if (countBadge) {
        countBadge.textContent = "0";
        countBadge.className = "status-pill neutral";
      }
      list.innerHTML = "<p class='result-text' style='font-size:12.5px;'>No upcoming callbacks.</p>";
      return;
    }

    const today = new Date();
    const classified = rawLeads.map(lead => {
      const callbackDate = new Date(lead.callback_at);
      const isDueToday = typeof lead.is_due_today === "boolean"
        ? lead.is_due_today
        : (callbackDate.getFullYear() === today.getFullYear()
          && callbackDate.getMonth() === today.getMonth()
          && callbackDate.getDate() === today.getDate());
      const isOverdue = typeof lead.is_overdue === "boolean"
        ? (lead.is_overdue && !isDueToday)
        : (callbackDate < today && !isDueToday);
      const priority = isDueToday ? 0 : isOverdue ? 1 : 2;
      return { lead, isDueToday, isOverdue, priority, time: callbackDate.getTime() };
    });

    // Wobble wale (Due today) sab se pehle, phir Overdue, phir Upcoming
    classified.sort((a, b) => (a.priority - b.priority) || (a.time - b.time));

    let dueTodayCount = 0;
    let hasOverdue = false;

    list.innerHTML = classified.map(({ lead, isDueToday, isOverdue }) => {
      if (isDueToday) dueTodayCount++;
      if (isOverdue) hasOverdue = true;
      const label = isDueToday ? "Due today" : isOverdue ? "Overdue" : "Upcoming";
      return `
        <article class="callback-reminder-card${isDueToday ? " due-today" : ""}${isOverdue ? " overdue" : ""}">
          <div class="callback-reminder-heading">
            <strong>${escapeHtml(normalizePhoneDisplay(lead.phone))}</strong>
            <span class="callback-reminder-badge">${label}</span>
          </div>
          <div class="callback-reminder-meta">
            ${lead.name ? `<strong>${escapeHtml(lead.name)}</strong>` : ""}
            ${lead.city ? `<span>• ${escapeHtml(lead.city)}</span>` : ""}
            <span>• ${formatDate(lead.callback_at)}</span>
          </div>
          <p class="callback-reminder-reason" title="${escapeHtml(lead.callback_reason || "No reason recorded")}">
            ${escapeHtml(lead.callback_reason || "No reason recorded")}
          </p>
        </article>
      `;
    }).join("");

    if (countBadge) {
      countBadge.textContent = dueTodayCount > 0
        ? `${dueTodayCount} today • ${classified.length}`
        : String(classified.length);
      countBadge.className = `status-pill ${dueTodayCount > 0 ? "locked" : hasOverdue ? "danger" : "neutral"}`;
    }
  } catch (e) {
    console.error("Callback reminder check failed:", e);
    list.innerHTML = "<p class='result-text' style='font-size:12.5px;'>Could not load callback reminders. Please refresh the page.</p>";
  }
}

function startCallbackReminderChecker() {
  if (callbackReminderInterval) clearInterval(callbackReminderInterval);
  refreshCallbackReminders();
  callbackReminderInterval = setInterval(() => {
    if (!document.hidden && activeView === "agentView") refreshCallbackReminders();
  }, 60 * 1000);
}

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
    if (activeView === "leadsView" && typeof loadLeads === "function") loadLeads(leadsPage);
  } catch (e) {
    console.error("Retry due check failed:", e);
  }
}

function startRetryChecker() {
  if (retryCheckInterval) clearInterval(retryCheckInterval);
  checkRetryDue();
  retryCheckInterval = setInterval(() => {
    if (!document.hidden) checkRetryDue();
  }, 5 * 60 * 1000);
}

function initReminderListeners() {
  document.querySelector("#latePopupCloseBtn")?.addEventListener("click", () => {
    document.querySelector("#latePopup").style.display = "none";
  });
  document.querySelector("#dncrPopupCloseBtn")?.addEventListener("click", () => {
    document.querySelector("#dncrPopup").style.display = "none";
  });
  document.querySelector("#dncReminderCloseBtn")?.addEventListener("click", () => {
    document.querySelector("#dncReminderPopup").style.display = "none";
  });
  document.querySelector("#enquiryReminderCloseBtn")?.addEventListener("click", () => {
    document.querySelector("#enquiryReminderPopup").style.display = "none";
  });
  document.querySelector("#retryDueCloseBtn")?.addEventListener("click", () => {
    document.querySelector("#retryDuePopup").style.display = "none";
  });
}
