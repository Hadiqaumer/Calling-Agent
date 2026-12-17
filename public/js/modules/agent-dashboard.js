function agentDashboardCount(value) {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
}

let dashboardPeriod = "week";

const DASH_STATUS_COLORS = {
  converted: "#6247F5",
  interested: "#2DC4AE",
  callback: "#F59E0B",
  not_answered: "#B9B6D6",
  busy: "#8B8AA8",
  not_interested: "#E0489B",
  wrong_number: "#64748B",
  do_not_call: "#BE123C"
};
const DASH_FALLBACK_COLORS = ["#1D4ED8", "#0F766E", "#C2410C", "#7C3AED", "#BE185D"];

function dashInitials(name) {
  const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function setDashboardInsight(text) {
  const box = document.querySelector("#dashInsight");
  const label = document.querySelector("#dashInsightText");
  if (!box || !label) return;
  box.hidden = !text;
  label.textContent = text || "";
}

function syncPeriodButtons() {
  document.querySelectorAll("#userProgressPeriod [data-period]").forEach(btn => {
    btn.setAttribute("aria-pressed", String(btn.dataset.period === dashboardPeriod));
  });
}

function balanceKpiGrid() {
  const grid = document.querySelector("#agentDashboardMetrics");
  if (!grid || !grid.children.length || !grid.clientWidth) return;
  const gap = 16;
  const minCard = 140;
  const maxCols = Math.max(1, Math.floor((grid.clientWidth + gap) / (minCard + gap)));
  const rows = Math.ceil(grid.children.length / maxCols);
  grid.style.setProperty("--kpi-cols", String(Math.ceil(grid.children.length / rows)));
}

function isAgentDashboardUser() {
  return currentUser?.role === "agent";
}

function applyDashboardRoleVisibility() {
  const isAgent = isAgentDashboardUser();
  const view = document.querySelector("#agentDashboardView");
  if (view) view.dataset.roleKind = isAgent ? "agent" : "team";
  document.querySelectorAll(".agent-only-panel").forEach(el => {
    el.style.display = isAgent ? "" : "none";
  });
  document.querySelectorAll(".manager-only-panel").forEach(el => {
    el.style.display = isAgent ? "none" : "";
  });
  document.querySelectorAll("[data-agent-dashboard-view]").forEach(btn => {
    btn.style.display = canAccess(btn.dataset.agentDashboardView) ? "" : "none";
  });
  const roleEl = document.querySelector("#agentDashboardRole");
  if (roleEl) {
    const labels = {
      super_admin: "Super Admin dashboard — poori team ka overview",
      manager: "Manager dashboard — team overview",
      team_leader: "Team Leader dashboard — team overview",
      agent: "Agent dashboard — aap ki apni performance",
      auditor: "Auditor dashboard — read-only team overview",
      hr: "HR dashboard — team overview"
    };
    roleEl.textContent = labels[currentUser?.role] || "";
  }
}

function renderUserProgress(progressData) {
  const summaryEl = document.querySelector("#userProgressSummary");
  const body = document.querySelector("#userProgressTable");
  if (!body) return;
  const users = Array.isArray(progressData?.users) ? progressData.users : [];
  const summary = progressData && typeof progressData === "object" ? progressData.summary : {};
  if (summaryEl) {
    summaryEl.textContent = users.length
      ? `${agentDashboardCount(summary.agents) || users.length} agents · ${agentDashboardCount(summary.calls)} calls · ${agentDashboardCount(summary.converted)} converted (${agentDashboardCount(summary.conversionRate) || 0}%) · ${agentDashboardCount(summary.workingToday)} active today`
      : "";
  }
  if (!users.length) {
    body.innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--muted)">Is period me koi agent data nahi mila.</td></tr>`;
    return;
  }
  body.innerHTML = users.map((u, index) => {
    if (!u || typeof u !== "object") return `<tr><td colspan="10" style="text-align:center;color:var(--muted)">Invalid data</td></tr>`;
    const calls = agentDashboardCount(u.calls);
    const converted = agentDashboardCount(u.converted);
    const todayCalls = agentDashboardCount(u.todayCalls);
    const delta = u.callsDeltaPct === null || u.callsDeltaPct === undefined
      ? `<span class="user-progress-delta flat">—</span>`
      : `<span class="user-progress-delta ${u.callsDeltaPct > 0 ? "up" : u.callsDeltaPct < 0 ? "down" : "flat"}">${u.callsDeltaPct > 0 ? "+" : ""}${u.callsDeltaPct}% vs prev</span>`;
    const goalMet = u.dailyGoal && todayCalls >= u.dailyGoal;
    const goalCell = u.dailyGoal
      ? `${todayCalls} / ${u.dailyGoal}<div class="user-progress-goal-track"><div class="user-progress-goal-fill" style="width:${Math.min(100, Math.round(todayCalls / u.dailyGoal * 100))}%"></div></div>${goalMet ? `<span class="user-progress-delta up">Goal complete</span>` : ""}`
      : `${todayCalls} <span class="user-progress-delta flat">(goal set nahi)</span>`;
    const daily = Array.isArray(u.daily) ? u.daily : [];
    const maxDayCalls = Math.max(1, ...daily.map(d => agentDashboardCount(d?.calls)));
    const spark = daily.map(d => `<span style="height:${Math.max(8, agentDashboardCount(d?.calls) / maxDayCalls * 100)}%" title="${escapeHtml(String(d?.day || "").slice(5))}: ${agentDashboardCount(d?.calls)} calls, ${agentDashboardCount(d?.converted)} converted"></span>`).join("");
    const lastActive = u.lastActiveAt
      ? agentDashboardDate(u.lastActiveAt, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      : "Never";
    const convRate = Number(u.conversionRate) || 0;
    const contactRate = Number(u.contactRate) || 0;
    const convClass = convRate >= 10 ? "rate-good" : convRate > 0 ? "rate-mid" : "rate-zero";
    const contactClass = contactRate >= 90 ? "rate-good" : contactRate >= 50 ? "rate-mid" : (calls > 0 ? "rate-bad" : "rate-zero");
    return `
      <tr>
        <td><span class="user-progress-rank rank-${index + 1}">${index + 1}</span></td>
        <td><div class="dash-who"><div class="dash-av a${index % 5}">${escapeHtml(dashInitials(u.name))}</div><div><strong>${escapeHtml(u.name || "Agent")}</strong>${u.branchName ? `<small>${escapeHtml(u.branchName)}</small>` : ""}</div></div></td>
        <td>${calls}<br>${delta}</td>
        <td>${converted}<br><small>prev ${agentDashboardCount(u.prevConverted)}</small></td>
        <td><span class="user-progress-rate ${convClass}">${convRate}%</span></td>
        <td><span class="user-progress-rate ${contactClass}">${contactRate}%</span></td>
        <td>${goalCell}</td>
        <td>${agentDashboardCount(u.activeLeads)}</td>
        <td>${escapeHtml(lastActive)}</td>
        <td><div class="user-progress-spark">${spark}</div></td>
      </tr>
    `;
  }).join("");
}

async function loadUserProgress() {
  try {
    const data = await API.dashboard.userProgress({ period: dashboardPeriod });
    renderUserProgress(data);
  } catch (err) {
    toast(`User progress load nahi hua: ${err.message}`, "error");
  }
}

async function loadTeamDashboard() {
  const error = document.querySelector("#agentDashboardError");
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
  try {
    let stats = {}, progressData = { users: [], summary: {} }, daily = [], followUpData = { followUps: [] };
    try { stats = await API.dashboard.stats() || {}; } catch (e) { console.warn("stats failed", e); }
    try { progressData = await API.dashboard.userProgress({ period: dashboardPeriod }) || { users: [], summary: {} }; } catch (e) { console.warn("user-progress failed", e); }
    try { daily = await API.dashboard.dailyActivity() || []; } catch (e) { console.warn("daily-activity failed", e); }
    try { followUpData = await API.dashboard.followUps() || { followUps: [] }; } catch (e) { console.warn("follow-ups failed", e); }

    if (!Array.isArray(daily)) daily = [];
    if (!progressData || typeof progressData !== "object") progressData = { users: [], summary: {} };
    if (!Array.isArray(progressData.users)) progressData.users = [];
    if (!followUpData || typeof followUpData !== "object") followUpData = { followUps: [] };
    if (!Array.isArray(followUpData.followUps)) followUpData.followUps = [];

    renderMetricGrid("#agentDashboardMetrics", [
      { label: "Total Leads", value: agentDashboardCount(stats.totalLeads), tone: "blue", icon: "list" },
      { label: "Pending", value: agentDashboardCount(stats.pendingLeads), tone: "amber", icon: "clock" },
      { label: "Locked", value: agentDashboardCount(stats.lockedLeads), tone: "violet", icon: "lock" },
      { label: "Converted", value: agentDashboardCount(stats.convertedLeads), tone: "green", icon: "check" },
      { label: "Closed", value: agentDashboardCount(stats.closedLeads), tone: "slate", icon: "archive" },
      { label: "Active Agents", value: agentDashboardCount(stats.activeAgents), tone: "teal", icon: "users" },
      { label: "Open Alerts", value: agentDashboardCount(stats.openAlerts), tone: "red", icon: "alert" }
    ]);
    balanceKpiGrid();

    const byDay = new Map();
    const byStatus = new Map();
    daily.forEach(row => {
      if (!row || typeof row !== "object") return;
      const day = String(row.day).slice(0, 10);
      const count = agentDashboardCount(row.count);
      if (!byDay.has(day)) byDay.set(day, { day, calls: 0, converted: 0 });
      const entry = byDay.get(day);
      entry.calls += count;
      if (row.status === "converted") entry.converted += count;
      byStatus.set(row.status, (byStatus.get(row.status) || 0) + count);
    });
    const activity = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
    renderAgentActivity(activity);
    renderAgentStatusBreakdown([...byStatus.entries()].map(([status, count]) => ({ status, count })));

    const todayStr = new Date().toDateString();
    const callbacks = followUpData.followUps.map(lead => ({
      ...lead,
      is_due_today: lead.callback_at ? new Date(lead.callback_at).toDateString() === todayStr : false,
      callback_reason: [lead.agent_name ? `Agent: ${lead.agent_name}` : "", lead.callback_reason || ""].filter(Boolean).join(" · ")
    }));
    renderAgentCallbacks(callbacks);

    renderUserProgress(progressData);

    const openAlerts = agentDashboardCount(stats.openAlerts);
    const users = Array.isArray(progressData.users) ? progressData.users : [];
    const top = [...users].sort((a, b) => agentDashboardCount(b?.converted) - agentDashboardCount(a?.converted))[0];
    const parts = [];
    if (top && agentDashboardCount(top.converted) > 0) {
      parts.push(`${top.name} leads this period with ${agentDashboardCount(top.converted)} conversions (${Number(top.conversionRate) || 0}%).`);
    }
    if (openAlerts > 0) parts.push(`${openAlerts} open security alert${openAlerts === 1 ? "" : "s"} need review.`);
    setDashboardInsight(parts.join(" "));
  } catch (err) {
    if (error) {
      error.textContent = `Could not load your dashboard: ${err.message}`;
      error.hidden = false;
    }
    toast(`Could not load your dashboard: ${err.message}`, "error");
  }
}

async function loadDashboard() {
  window.LGOverview?.mount(document.querySelector("#lgOverviewDash"), { layout: "dashboard" });
  if (isAgentDashboardUser()) return loadAgentDashboard();
  return loadTeamDashboard();
}

function agentDashboardDate(value, options = {}) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString(undefined, options);
}

function agentDashboardDuration(seconds) {
  const totalSeconds = Math.max(0, agentDashboardCount(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m${remainingSeconds ? ` ${remainingSeconds}s` : ""}`;
  return `${totalSeconds}s`;
}

function renderAgentActivity(activity) {
  const chart = document.querySelector("#agentActivityChart");
  if (!chart) return;
  if (!Array.isArray(activity) || !activity.length) {
    chart.innerHTML = '<p class="result-text" style="align-self:center;width:100%;text-align:center">No call activity recorded yet.</p>';
    return;
  }
  const maxCalls = Math.max(1, ...activity.map(day => agentDashboardCount(day.calls)));
  const maxPx = 196;
  chart.innerHTML = activity.map(day => {
    const dayValue = String(day.day).slice(0, 10);
    const date = new Date(`${dayValue}T12:00:00`);
    const label = Number.isNaN(date.getTime()) ? dayValue.slice(8) : String(date.getDate());
    const title = agentDashboardDate(`${dayValue}T12:00:00`, { weekday: "short", month: "short", day: "numeric" });
    const calls = agentDashboardCount(day.calls);
    const converted = Math.min(calls, agentDashboardCount(day.converted));
    const otherPx = Math.round((calls - converted) / maxCalls * maxPx);
    const convPx = converted ? Math.max(3, Math.round(converted / maxCalls * maxPx)) : 0;
    return `
      <div class="dash-col" title="${escapeHtml(title)}: ${calls} calls, ${converted} converted">
        <div class="dash-stack">
          ${otherPx ? `<i style="height:${otherPx}px;background:#D8D4EE"></i>` : ""}
          ${convPx ? `<i style="height:${convPx}px;background:#6247F5"></i>` : ""}
        </div>
        <span class="dash-day">${escapeHtml(label)}</span>
      </div>
    `;
  }).join("");
}

function renderAgentWeeklyComparison(rows) {
  const container = document.querySelector("#agentWeeklyComparison");
  if (!container) return;
  if (!Array.isArray(rows) || !rows.length) {
    container.innerHTML = '<p class="result-text" style="align-self:center;width:100%;text-align:center">No weekly comparison data available.</p>';
    return;
  }
  const thisWeek = rows.find(row => row.period === "this_week") || {};
  const lastWeek = rows.find(row => row.period === "last_week") || {};

  function trend(currentValue, previousValue) {
    const current = agentDashboardCount(currentValue);
    const previous = agentDashboardCount(previousValue);
    if (!previous) return current ? "New this week" : "No change";
    const percent = Math.round(((current - previous) / previous) * 100);
    return `${percent > 0 ? "+" : ""}${percent}% vs last week`;
  }

  container.innerHTML = [
    ["Calls", thisWeek.calls, lastWeek.calls],
    ["Conversions", thisWeek.converted, lastWeek.converted]
  ].map(([label, current, previous]) => `
    <article class="agent-weekly-item">
      <span>${label}</span>
      <strong>${agentDashboardCount(current)}</strong>
      <small>${agentDashboardCount(previous)} last week · ${trend(current, previous)}</small>
    </article>
  `).join("");
}

function renderAgentHourlyActivity(hourlyActivity) {
  const container = document.querySelector("#agentHourlyActivity");
  if (!container) return;
  if (!Array.isArray(hourlyActivity) || !hourlyActivity.length) {
    container.innerHTML = '<p class="result-text" style="align-self:center;width:100%;text-align:center">No hourly activity recorded yet.</p>';
    return;
  }
  const maxCalls = Math.max(1, ...hourlyActivity.map(hour => agentDashboardCount(hour.calls)));
  container.innerHTML = hourlyActivity.map(item => {
    const hour = agentDashboardCount(item.hour);
    const calls = agentDashboardCount(item.calls);
    const label = `${String(hour).padStart(2, "0")}:00`;
    return `
      <div class="agent-hour-slot" title="${label} · ${calls} calls" aria-label="${label}: ${calls} calls">
        <div class="agent-hour-bar" style="height:${Math.max(calls ? 3 : 0, calls / maxCalls * 100)}%"></div>
        ${hour % 6 === 0 ? `<span>${String(hour).padStart(2, "0")}</span>` : ""}
      </div>
    `;
  }).join("");
}

function renderAgentPauseSummary(pauses) {
  const container = document.querySelector("#agentPauseSummary");
  if (!container) return;
  if (!Array.isArray(pauses) || !pauses.length) {
    container.innerHTML = '<p class="result-text">No breaks or pauses recorded today.</p>';
    return;
  }

  const labels = {
    break: "Break",
    meal: "Meal / lunch",
    prayer: "Prayer",
    meeting: "Meeting / training",
    technical_issue: "Technical issue",
    personal: "Personal",
    other: "Other"
  };
  const totalSeconds = pauses.reduce((total, pause) => total + agentDashboardCount(pause.duration_seconds), 0);
  container.innerHTML = `
    <p class="agent-pause-total">Total pause time: <strong>${agentDashboardDuration(totalSeconds)}</strong></p>
    ${pauses.map(pause => `
      <article class="agent-dashboard-item">
        <div>
          <strong>${escapeHtml(labels[pause.reason] || pause.reason || "Pause")}</strong>
          <span>${escapeHtml(pause.reason_detail || (pause.resumed_at ? "Completed" : "Currently active"))}</span>
        </div>
        <div class="agent-dashboard-item-meta">
          <span>${escapeHtml(agentDashboardDuration(pause.duration_seconds))}${pause.resumed_at ? "" : " · Active"}</span>
          <time>${escapeHtml(agentDashboardDate(pause.paused_at, { hour: "numeric", minute: "2-digit" }))}</time>
        </div>
      </article>
    `).join("")}
  `;
}

function renderAgentRecentActivity(recentActivity) {
  const container = document.querySelector("#agentRecentActivity");
  if (!container) return;
  if (!Array.isArray(recentActivity) || !recentActivity.length) {
    container.innerHTML = '<p class="result-text">No calls have been completed yet.</p>';
    return;
  }

  container.innerHTML = recentActivity.map(item => `
    <article class="agent-timeline-item">
      <span class="agent-timeline-dot" aria-hidden="true"></span>
      <div>
        <div class="agent-timeline-heading">
          <strong>${escapeHtml(item.lead_name || "Customer")}</strong>
          <span>${escapeHtml(String(item.status || "unknown").replace(/_/g, " "))}</span>
        </div>
        <p>${escapeHtml(item.note || "No call note")}</p>
        <small>${escapeHtml(agentDashboardDate(item.created_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))} · ${escapeHtml(agentDashboardDuration(item.call_duration_seconds))}</small>
      </div>
    </article>
  `).join("");
}

function renderAgentStatusBreakdown(statusBreakdown) {
  const container = document.querySelector("#agentStatusBreakdown");
  if (!container) return;
  const rows = (statusBreakdown || [])
    .map(item => ({ status: item.status, count: agentDashboardCount(item.count) }))
    .filter(item => item.count > 0)
    .sort((a, b) => b.count - a.count);
  if (!rows.length) {
    container.innerHTML = '<p class="result-text">No call outcomes recorded in this period.</p>';
    return;
  }

  const total = rows.reduce((sum, item) => sum + item.count, 0);
  let fallbackIndex = 0;
  let cursor = 0;
  const stops = [];
  const legend = rows.map(item => {
    const color = DASH_STATUS_COLORS[item.status] || DASH_FALLBACK_COLORS[fallbackIndex++ % DASH_FALLBACK_COLORS.length];
    const share = item.count / total * 100;
    stops.push(`${color} ${cursor.toFixed(2)}% ${(cursor + share).toFixed(2)}%`);
    cursor += share;
    const label = String(item.status || "unknown").replace(/_/g, " ");
    return `<div><i style="background:${color}"></i>${escapeHtml(label)}<b>${Math.round(share)}% · ${item.count}</b></div>`;
  }).join("");

  container.innerHTML = `
    <div class="dash-donut" role="img" aria-label="Call outcomes, ${total} calls in total" style="background:conic-gradient(${stops.join(", ")})">
      <div class="dash-donut-in"><b>${total}</b><span>calls</span></div>
    </div>
    <div class="dash-donut-list">${legend}</div>
  `;
}

function renderAgentCallbacks(callbackLeads) {
  const container = document.querySelector("#agentDashboardCallbacks");
  if (!container) return;
  if (!Array.isArray(callbackLeads) || !callbackLeads.length) {
    container.innerHTML = '<p class="result-text">No callbacks due in the next two days.</p>';
    return;
  }

  container.innerHTML = callbackLeads.map(lead => {
    const status = lead.is_overdue ? "Overdue" : lead.is_due_today ? "Due today" : "Upcoming";
    return `
      <article class="agent-dashboard-item">
        <div>
          <strong>${escapeHtml(lead.name || "Customer")}</strong>
          <span>${escapeHtml(lead.phone || "")}</span>
          <p>${escapeHtml(lead.callback_reason || "No reason recorded")}</p>
        </div>
        <div class="agent-dashboard-item-meta">
          <span class="dash-chip ${lead.is_overdue ? "bad" : lead.is_due_today ? "warn" : "info"}">${status}</span>
          <time>${escapeHtml(agentDashboardDate(lead.callback_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</time>
        </div>
      </article>
    `;
  }).join("");
}

function renderAgentRetries(retryLeads) {
  const container = document.querySelector("#agentDashboardRetries");
  if (!container) return;
  if (!Array.isArray(retryLeads) || !retryLeads.length) {
    container.innerHTML = '<p class="result-text">No retry calls are due right now.</p>';
    return;
  }

  container.innerHTML = retryLeads.map(lead => `
    <article class="agent-dashboard-item">
      <div>
        <strong>${escapeHtml(lead.name || "Customer")}</strong>
        <span>${escapeHtml(lead.phone || "")}</span>
        <p>${escapeHtml(lead.last_status ? `Last status: ${String(lead.last_status).replace(/_/g, " ")}` : "Ready for another call")}</p>
      </div>
      <div class="agent-dashboard-item-meta">
        <span>${agentDashboardCount(lead.attempts)} attempts</span>
        <time>${escapeHtml(agentDashboardDate(lead.visible_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</time>
      </div>
    </article>
  `).join("");
}

function renderAgentDailyGoal(dailyCallGoal, callsToday) {
  const goalText = document.querySelector("#agentDailyGoalText");
  const ring = document.querySelector("#agentGoalRing");
  const percentEl = document.querySelector("#agentGoalPercent");
  const countsEl = document.querySelector("#agentGoalCounts");
  const input = document.querySelector("#agentDailyGoalInput");
  if (!goalText || !ring || !input) return;

  if (!dailyCallGoal) {
    goalText.textContent = "Set a daily call target to track progress.";
    input.value = "";
    ring.style.setProperty("--pct", "0");
    ring.setAttribute("aria-valuenow", "0");
    if (percentEl) percentEl.textContent = "0%";
    if (countsEl) countsEl.textContent = "No target";
    return;
  }

  const percent = Math.min(100, Math.round(callsToday / dailyCallGoal * 100));
  goalText.textContent = `${callsToday} of ${dailyCallGoal} calls completed (${percent}%).`;
  input.value = dailyCallGoal;
  ring.style.setProperty("--pct", String(percent));
  ring.setAttribute("aria-valuenow", String(percent));
  if (percentEl) percentEl.textContent = `${percent}%`;
  if (countsEl) countsEl.textContent = `${callsToday} / ${dailyCallGoal}`;
}

async function loadAgentDashboard() {
  const error = document.querySelector("#agentDashboardError");
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }

  try {
    let overview = {}, callbackData = { callbackLeads: [] }, retryData = { retryLeads: [] }, goalData = {};
    try { overview = await API.dashboard.myOverview() || {}; } catch (e) { console.warn("my-overview failed", e); }
    try { callbackData = await API.dashboard.callbackReminders() || { callbackLeads: [] }; } catch (e) { console.warn("callback-reminders failed", e); }
    try { retryData = await API.dashboard.retryDue() || { retryLeads: [] }; } catch (e) { console.warn("retry-due failed", e); }
    try { goalData = await API.dashboard.myGoal() || {}; } catch (e) { console.warn("my-goal failed", e); }

    if (!overview || typeof overview !== "object") overview = {};
    if (!callbackData || typeof callbackData !== "object") callbackData = { callbackLeads: [] };
    if (!retryData || typeof retryData !== "object") retryData = { retryLeads: [] };
    if (!goalData || typeof goalData !== "object") goalData = {};
    if (!Array.isArray(callbackData.callbackLeads)) callbackData.callbackLeads = [];
    if (!Array.isArray(retryData.retryLeads)) retryData.retryLeads = [];

    const summary = overview.summary || {};
    const callbacks = callbackData.callbackLeads;
    const retries = retryData.retryLeads;
    const callsToday = agentDashboardCount(summary.calls_today);
    const convertedToday = agentDashboardCount(summary.converted_today);
    const callbackDue = callbacks.filter(lead => lead.is_due_today || lead.is_overdue).length;
    const conversionRate = callsToday ? `${Math.round(convertedToday / callsToday * 100)}%` : "0%";

    renderMetricGrid("#agentDashboardMetrics", [
      ["Calls today", callsToday],
      ["Converted today", convertedToday],
      ["Conversion rate today", conversionRate],
      ["Average call duration", agentDashboardDuration(summary.average_call_seconds_today)],
      ["Callbacks due", callbackDue],
      ["Retries ready", retries.length],
      ["Active assigned leads", agentDashboardCount(overview.activeLeads)]
    ]);
    balanceKpiGrid();
    renderAgentDailyGoal(goalData.dailyCallGoal, callsToday);
    if (callbackDue > 0) {
      setDashboardInsight(`You have ${callbackDue} callback${callbackDue === 1 ? "" : "s"} due today or overdue.`);
    } else if (goalData.dailyCallGoal && callsToday < goalData.dailyCallGoal) {
      const left = goalData.dailyCallGoal - callsToday;
      setDashboardInsight(`${left} more call${left === 1 ? "" : "s"} to reach today's target.`);
    } else if (goalData.dailyCallGoal) {
      setDashboardInsight("Daily target reached. Great work!");
    } else {
      setDashboardInsight("");
    }
    renderAgentWeeklyComparison(Array.isArray(overview.weeklyComparison) ? overview.weeklyComparison : []);
    renderAgentActivity(Array.isArray(overview.activity) ? overview.activity : []);
    renderAgentStatusBreakdown(Array.isArray(overview.statusBreakdown) ? overview.statusBreakdown : []);
    renderAgentHourlyActivity(Array.isArray(overview.hourlyActivity) ? overview.hourlyActivity : []);
    renderAgentPauseSummary(Array.isArray(overview.pauses) ? overview.pauses : []);
    renderAgentCallbacks(callbacks);
    renderAgentRetries(retries);
    renderAgentRecentActivity(Array.isArray(overview.recentActivity) ? overview.recentActivity : []);
  } catch (err) {
    if (error) {
      error.textContent = `Could not load your dashboard: ${err.message}`;
      error.hidden = false;
    }
    toast(`Could not load your dashboard: ${err.message}`, "error");
  }
}

window.ViewControllers.agentDashboardView = {
  init() {
    document.querySelector("#agentDashboardName").textContent = currentUser?.name || "Agent";
    document.querySelector("#agentDashboardDate").textContent = new Date().toLocaleDateString(undefined, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    });
    document.querySelector("#refreshAgentDashboard").addEventListener("click", loadDashboard);
    syncPeriodButtons();
    window.addEventListener("resize", balanceKpiGrid);
    document.querySelector("#userProgressPeriod")?.addEventListener("click", event => {
      const btn = event.target.closest("[data-period]");
      if (!btn || btn.dataset.period === dashboardPeriod) return;
      dashboardPeriod = btn.dataset.period;
      syncPeriodButtons();
      loadUserProgress();
    });
    document.querySelector("#agentDailyGoalForm").addEventListener("submit", async event => {
      event.preventDefault();
      const input = document.querySelector("#agentDailyGoalInput");
      const dailyCallGoal = Number(input.value);
      if (!Number.isSafeInteger(dailyCallGoal) || dailyCallGoal < 1 || dailyCallGoal > 100000) {
        toast("Enter a whole-number daily target from 1 to 100000 calls", "error");
        return;
      }
      try {
        await API.dashboard.updateMyGoal(dailyCallGoal);
        toast("Daily call target saved", "success");
        await loadAgentDashboard();
      } catch (err) {
        toast(`Could not save your daily target: ${err.message}`, "error");
      }
    });
    document.querySelector("#agentDashboardView").addEventListener("click", async event => {
      const nextCallButton = event.target.closest("[data-agent-dashboard-next-call]");
      const viewButton = event.target.closest("[data-agent-dashboard-view]");
      const targetView = nextCallButton ? "agentView" : viewButton?.dataset.agentDashboardView;
      if (!targetView || !canAccess(targetView)) return;
      activeView = targetView;
      updateNav();
      await renderView();
      if (nextCallButton) {
        const nextLeadButton = document.querySelector("#nextLeadBtn");
        if (nextLeadButton && !nextLeadButton.disabled) nextLeadButton.click();
        else toast("You already have an active lead", "info");
      }
    });
  },
  render: loadDashboard
};
