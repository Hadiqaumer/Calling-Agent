function agentDashboardCount(value) {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
}

function isAgentDashboardUser() {
  return currentUser?.role === "agent";
}

function applyDashboardRoleVisibility() {
  const isAgent = isAgentDashboardUser();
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
  const users = progressData?.users || [];
  const summary = progressData?.summary || {};
  if (summaryEl) {
    summaryEl.textContent = users.length
      ? `${summary.agents || users.length} agents · ${agentDashboardCount(summary.calls)} calls · ${agentDashboardCount(summary.converted)} converted (${summary.conversionRate || 0}%) · ${agentDashboardCount(summary.workingToday)} active today`
      : "";
  }
  if (!users.length) {
    body.innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--muted)">Is period me koi agent data nahi mila.</td></tr>`;
    return;
  }
  body.innerHTML = users.map((u, index) => {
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
    const daily = u.daily || [];
    const maxDayCalls = Math.max(1, ...daily.map(d => agentDashboardCount(d.calls)));
    const spark = daily.map(d => `<span style="height:${Math.max(8, agentDashboardCount(d.calls) / maxDayCalls * 100)}%" title="${escapeHtml(String(d.day).slice(5))}: ${agentDashboardCount(d.calls)} calls, ${agentDashboardCount(d.converted)} converted"></span>`).join("");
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
        <td><strong>${escapeHtml(u.name || "Agent")}</strong>${u.branchName ? `<br><small>${escapeHtml(u.branchName)}</small>` : ""}</td>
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
  const select = document.querySelector("#userProgressPeriod");
  try {
    const data = await API.dashboard.userProgress({ period: select ? select.value : "week" });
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
    const periodSelect = document.querySelector("#userProgressPeriod");
    const [stats, progressData, daily, followUpData] = await Promise.all([
      API.dashboard.stats(),
      API.dashboard.userProgress({ period: periodSelect ? periodSelect.value : "week" }),
      API.dashboard.dailyActivity(),
      API.dashboard.followUps()
    ]);

    renderMetricGrid("#agentDashboardMetrics", [
      { label: "Total Leads", value: agentDashboardCount(stats.totalLeads), tone: "blue", icon: "list" },
      { label: "Pending", value: agentDashboardCount(stats.pendingLeads), tone: "amber", icon: "clock" },
      { label: "Locked", value: agentDashboardCount(stats.lockedLeads), tone: "violet", icon: "lock" },
      { label: "Converted", value: agentDashboardCount(stats.convertedLeads), tone: "green", icon: "check" },
      { label: "Closed", value: agentDashboardCount(stats.closedLeads), tone: "slate", icon: "archive" },
      { label: "Active Agents", value: agentDashboardCount(stats.activeAgents), tone: "teal", icon: "users" },
      { label: "Open Alerts", value: agentDashboardCount(stats.openAlerts), tone: "red", icon: "alert" }
    ]);

    const byDay = new Map();
    const byStatus = new Map();
    (daily || []).forEach(row => {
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
    const callbacks = (followUpData.followUps || []).map(lead => ({
      ...lead,
      is_due_today: lead.callback_at ? new Date(lead.callback_at).toDateString() === todayStr : false,
      callback_reason: [lead.agent_name ? `Agent: ${lead.agent_name}` : "", lead.callback_reason || ""].filter(Boolean).join(" · ")
    }));
    renderAgentCallbacks(callbacks);

    renderUserProgress(progressData);
  } catch (err) {
    if (error) {
      error.textContent = `Could not load your dashboard: ${err.message}`;
      error.hidden = false;
    }
    toast(`Could not load your dashboard: ${err.message}`, "error");
  }
}

async function loadDashboard() {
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
  const maxCalls = Math.max(1, ...activity.map(day => agentDashboardCount(day.calls)));
  chart.innerHTML = activity.map(day => {
    const dayValue = String(day.day).slice(0, 10);
    const label = agentDashboardDate(`${dayValue}T12:00:00`, { weekday: "short", day: "numeric" });
    const calls = agentDashboardCount(day.calls);
    const converted = agentDashboardCount(day.converted);
    return `
      <div class="agent-activity-row">
        <span>${escapeHtml(label)}</span>
        <div class="agent-activity-bars">
          <div class="agent-activity-bar calls" style="width:${Math.max(calls ? 3 : 0, calls / maxCalls * 100)}%" title="${calls} calls"></div>
          <div class="agent-activity-bar converted" style="width:${Math.max(converted ? 3 : 0, converted / maxCalls * 100)}%" title="${converted} converted"></div>
        </div>
        <strong>${calls}</strong>
      </div>
    `;
  }).join("");
}

function renderAgentWeeklyComparison(rows) {
  const container = document.querySelector("#agentWeeklyComparison");
  if (!container) return;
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
  if (!pauses.length) {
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
  if (!recentActivity.length) {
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
  if (!statusBreakdown.length) {
    container.innerHTML = '<p class="result-text">No call outcomes recorded in the last seven days.</p>';
    return;
  }

  const maxCount = Math.max(1, ...statusBreakdown.map(item => agentDashboardCount(item.count)));
  container.innerHTML = statusBreakdown.map(item => {
    const count = agentDashboardCount(item.count);
    const label = String(item.status || "unknown").replace(/_/g, " ");
    return `
      <div class="agent-status-row">
        <span>${escapeHtml(label)}</span>
        <div class="agent-status-track"><div style="width:${count / maxCount * 100}%"></div></div>
        <strong>${count}</strong>
      </div>
    `;
  }).join("");
}

function renderAgentCallbacks(callbackLeads) {
  const container = document.querySelector("#agentDashboardCallbacks");
  if (!container) return;
  if (!callbackLeads.length) {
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
          <span class="${lead.is_overdue ? "overdue" : ""}">${status}</span>
          <time>${escapeHtml(agentDashboardDate(lead.callback_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</time>
        </div>
      </article>
    `;
  }).join("");
}

function renderAgentRetries(retryLeads) {
  const container = document.querySelector("#agentDashboardRetries");
  if (!container) return;
  if (!retryLeads.length) {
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
  const progress = document.querySelector("#agentDailyGoalProgress");
  const input = document.querySelector("#agentDailyGoalInput");
  const progressBar = document.querySelector(".agent-goal-track");
  if (!goalText || !progress || !input || !progressBar) return;

  if (!dailyCallGoal) {
    goalText.textContent = "Set a daily call target to track progress.";
    input.value = "";
    progress.style.width = "0%";
    progressBar.setAttribute("aria-valuenow", "0");
    return;
  }

  const percent = Math.min(100, Math.round(callsToday / dailyCallGoal * 100));
  goalText.textContent = `${callsToday} of ${dailyCallGoal} calls completed (${percent}%).`;
  input.value = dailyCallGoal;
  progress.style.width = `${percent}%`;
  progressBar.setAttribute("aria-valuenow", String(percent));
}

async function loadAgentDashboard() {
  const error = document.querySelector("#agentDashboardError");
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }

  try {
    const [overview, callbackData, retryData, goalData] = await Promise.all([
      API.dashboard.myOverview(),
      API.dashboard.callbackReminders(),
      API.dashboard.retryDue(),
      API.dashboard.myGoal()
    ]);
    const summary = overview.summary || {};
    const callbacks = callbackData.callbackLeads || [];
    const retries = retryData.retryLeads || [];
    const callsToday = agentDashboardCount(summary.calls_today);
    const convertedToday = agentDashboardCount(summary.converted_today);
    const callbackDue = callbacks.filter(lead => lead.is_due_today || lead.is_overdue).length;
    const conversionRate = callsToday ? `${Math.round(convertedToday / callsToday * 100)}%` : "0%";
    const activityRows = overview.activity || [];
    const calls7Days = activityRows.reduce((sum, day) => sum + agentDashboardCount(day.calls), 0);
    const converted7Days = activityRows.reduce((sum, day) => sum + agentDashboardCount(day.converted), 0);
    const conversionRate7Days = calls7Days ? `${Math.round(converted7Days / calls7Days * 100)}%` : "0%";

    renderMetricGrid("#agentDashboardMetrics", [
      { label: "Calls today", value: callsToday, tone: "blue", icon: "phone" },
      { label: "Converted today", value: convertedToday, tone: "green", icon: "check" },
      { label: "Conversion rate today", value: conversionRate, tone: "teal", icon: "trending" },
      { label: "Calls (7 days)", value: calls7Days, tone: "indigo", icon: "phone" },
      { label: "Conv rate (7 days)", value: conversionRate7Days, tone: "teal", icon: "percent" },
      { label: "Average call duration", value: agentDashboardDuration(summary.average_call_seconds_today), tone: "slate", icon: "clock" },
      { label: "Callbacks due", value: callbackDue, tone: "amber", icon: "phone" },
      { label: "Retries ready", value: retries.length, tone: "orange", icon: "refresh" },
      { label: "Active assigned leads", value: agentDashboardCount(overview.activeLeads), tone: "blue", icon: "inbox" }
    ]);
    renderAgentDailyGoal(goalData.dailyCallGoal, callsToday);
    renderAgentWeeklyComparison(overview.weeklyComparison || []);
    renderAgentActivity(overview.activity || []);
    renderAgentStatusBreakdown(overview.statusBreakdown || []);
    renderAgentHourlyActivity(overview.hourlyActivity || []);
    renderAgentPauseSummary(overview.pauses || []);
    renderAgentCallbacks(callbacks);
    renderAgentRetries(retries);
    renderAgentRecentActivity(overview.recentActivity || []);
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
    applyDashboardRoleVisibility();
    document.querySelector("#agentDashboardName").textContent = currentUser?.name || "Agent";
    document.querySelector("#agentDashboardDate").textContent = new Date().toLocaleDateString(undefined, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    });
    document.querySelector("#refreshAgentDashboard").addEventListener("click", loadDashboard);
    document.querySelector("#userProgressPeriod")?.addEventListener("change", loadUserProgress);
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
        await loadDashboard();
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
