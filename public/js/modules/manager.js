(function () {
let activityChart = null;
let managerPeriod = "week";
const CHART_JS_CDN = "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js";
const STATUS_COLORS = {
  not_answered: "#9a9bc0", busy: "#d97706", callback: "#6366f1", interested: "#8b5fcf",
  converted: "#2f8a5d", not_interested: "#5d6190", wrong_number: "#d3cbe8", do_not_call: "#e11d48"
};
const num = (v) => Number(v) || 0;
const pctOf = (n, t) => (t ? Math.round((n / t) * 1000) / 10 : 0);
const $m = (sel) => document.querySelector(sel);
const initialsOf = (name) => String(name || "?").trim().split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
const mIcon = (key, fallback) => (typeof METRIC_ICONS !== "undefined" && METRIC_ICONS[key]) ? key : fallback;
const fmtSec = (s) => { s = num(s); if (!s) return "—"; const m = Math.floor(s / 60); return m ? `${m}m ${s % 60}s` : `${s}s`; };
const ago = (mins) => { mins = num(mins); return mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ago`; };
const chip = (text, tone) => `<span class="status-pill ${tone}">${escapeHtml(text)}</span>`;
const av = (name, i) => `<span class="who-av av${i % 5}">${escapeHtml(initialsOf(name))}</span>`;

function renderPipeline(stats) {
  const total = num(stats.totalLeads);
  const segs = [["Pending", num(stats.pendingLeads), "#6247F5"], ["Locked", num(stats.lockedLeads), "#F59E0B"], ["Converted", num(stats.convertedLeads), "#16A34A"], ["Closed", num(stats.closedLeads), "#B9B6D6"]];
  $m("#pipelineBar").innerHTML = segs.map(([l, n, c]) => `<i style="width:${total ? (n / total) * 100 : 0}%;background:${c}" title="${l}: ${n}"></i>`).join("");
  $m("#pipelineLegend").innerHTML = segs.map(([l, n, c]) => `<div><b>${n.toLocaleString()}</b><span><i style="background:${c}"></i>${l} · ${pctOf(n, total)}%</span></div>`).join("");
  const agents = Math.max(1, num(stats.activeAgents));
  let foot = $m("#pipelineFoot");
  if (!foot) { foot = document.createElement("div"); foot.id = "pipelineFoot"; foot.className = "pipe-foot"; $m("#pipelineLegend").after(foot); }
  foot.innerHTML = `<div><b>${pctOf(num(stats.convertedLeads), total)}%</b><span>of all leads converted</span></div><div><b>${(num(stats.pendingLeads) + num(stats.lockedLeads)).toLocaleString()}</b><span>open workload (pending + locked)</span></div><div><b>${Math.round(num(stats.pendingLeads) / agents).toLocaleString()}</b><span>pending leads per active agent</span></div>`;
}

function renderOutcomes(data) {
  const totals = {};
  data.forEach(d => { totals[d.status] = (totals[d.status] || 0) + num(d.count); });
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  let acc = 0;
  const stops = entries.map(([st, n]) => { const from = (acc / total) * 100; acc += n; return `${STATUS_COLORS[st] || "#999"} ${from}% ${(acc / total) * 100}%`; });
  $m("#outcomeDonut").style.background = total ? `conic-gradient(${stops.join(",")})` : "#ECE9F8";
  $m("#outcomeTotal").textContent = total.toLocaleString();
  $m("#outcomeList").innerHTML = entries.length
    ? entries.map(([st, n]) => `<div><i style="background:${STATUS_COLORS[st] || "#999"}"></i>${escapeHtml(st.replace(/_/g, " "))}<b>${pctOf(n, total)}%</b></div>`).join("")
    : `<p class="result-text">No calls in the last 14 days.</p>`;
}

async function renderActivityChart() {
  try {
    const data = await API.dashboard.dailyActivity();
    renderOutcomes(data);
    if (typeof Chart === "undefined") await loadScriptOnce(CHART_JS_CDN);
    const days = [...new Set(data.map(d => d.day))].sort();
    const statuses = [...new Set(data.map(d => d.status))];
    const datasets = statuses.map(status => ({
      label: status.replace(/_/g, " "),
      data: days.map(day => { const row = data.find(d => d.day === day && d.status === status); return row ? row.count : 0; }),
      backgroundColor: STATUS_COLORS[status] || "#999", borderRadius: 4
    }));
    const ctx = document.getElementById("activityChart");
    if (!ctx) return;
    if (activityChart) activityChart.destroy();
    activityChart = new Chart(ctx, {
      type: "bar", data: { labels: days, datasets },
      options: { responsive: true, maintainAspectRatio: false,
        scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } },
        plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } } } }
    });
  } catch (e) { console.error("Chart error:", e); }
}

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


function renderGoal(today) {
  const users = today.users || [];
  const withGoal = users.filter(u => u.dailyGoal);
  const goalSum = withGoal.reduce((s, u) => s + u.dailyGoal, 0);
  const goalCalls = withGoal.reduce((s, u) => s + u.todayCalls, 0);
  const calls = users.reduce((s, u) => s + u.todayCalls, 0);
  const pct = goalSum ? Math.min(100, Math.round((goalCalls / goalSum) * 100)) : 0;
  $m("#goalRing").style.background = `conic-gradient(#6247F5 0%, #E0489B ${pct}%, #E4DEF4 ${pct}%)`;
  $m("#goalPct").textContent = goalSum ? `${pct}%` : String(calls);
  $m("#goalSub").textContent = goalSum ? `${goalCalls.toLocaleString()} / ${goalSum.toLocaleString()}` : "calls today";
  $m("#goalChip").textContent = goalSum ? `${withGoal.length} of ${users.length} agents have goals` : "No daily goals set";
  const totalCalls = users.reduce((s, u) => s + u.calls, 0);
  const notAns = users.reduce((s, u) => s + u.notAnswered, 0);
  const avgUsers = users.filter(u => u.avgCallSeconds > 0);
  const avgW = avgUsers.reduce((s, u) => s + u.calls, 0);
  $m("#goalConverted").textContent = users.reduce((s, u) => s + u.todayConverted, 0);
  $m("#goalAvg").textContent = avgW ? fmtSec(Math.round(avgUsers.reduce((s, u) => s + u.avgCallSeconds * u.calls, 0) / avgW)) : "—";
  $m("#goalContact").textContent = totalCalls ? `${pctOf(totalCalls - notAns, totalCalls)}%` : "—";
}

function renderLive(overview, today) {
  const board = $m("#liveBoard");
  if (!overview) { board.innerHTML = `<p class="result-text">Live board is unavailable right now.</p>`; $m("#liveLegend").innerHTML = ""; return; }
  const calls = new Map((today.users || []).map(u => [u.id, u.todayCalls]));
  const tone = { active: "ok", idle: "warn", break: "info", offline: "neutral" };
  const dot = { active: "#16A34A", idle: "#F59E0B", break: "#2468D4", offline: "#A09EBE" };
  board.innerHTML = overview.team.length ? overview.team.map((a, i) => {
    let label = "Offline", sub = "Not signed in";
    if (a.status === "active") { label = "Active"; sub = `Last call ${ago(a.idleMinutes)}`; }
    else if (a.status === "idle") { label = a.idleMinutes === null ? "Online" : `Idle ${a.idleMinutes} min`; sub = a.idleMinutes === null ? "No calls yet" : "Signed in, not calling"; }
    else if (a.status === "break") { label = a.reason || "On break"; sub = `For ${num(a.pausedMinutes)} min`; }
    return `<div class="agent-card"><div class="who-av av${i % 5}" style="position:relative">${escapeHtml(initialsOf(a.name))}<span class="presence" style="background:${dot[a.status]}"></span></div><div class="grow"><b>${escapeHtml(a.name)}</b><span class="s">${escapeHtml(sub)} · ${num(calls.get(a.id))} calls today</span></div>${chip(label, tone[a.status])}</div>`;
  }).join("") : `<p class="result-text">No active agents.</p>`;
  const c = (k) => overview.team.filter(a => a.status === k).length;
  $m("#liveLegend").innerHTML = `<span><i style="background:#16A34A"></i>${c("active")} active</span><span><i style="background:#F59E0B"></i>${c("idle")} idle</span><span><i style="background:#2468D4"></i>${c("break")} on break</span><span><i style="background:#A09EBE"></i>${c("offline")} offline</span>`;
}

function renderAttention(stats, overview, followUps) {
  const items = [];
  const overdue = followUps.filter(f => f.is_overdue);
  const idle = overview ? overview.team.filter(a => a.status === "idle" && num(a.idleMinutes) >= 30) : [];
  if (num(stats.openAlerts) > 0) items.push(["bad", `${stats.openAlerts} open security alert${stats.openAlerts > 1 ? "s" : ""}`, "Review and resolve in Security", "securityView"]);
  if (overdue.length) items.push(["warn", `${overdue.length} overdue follow-up${overdue.length > 1 ? "s" : ""}`, `Oldest: ${overdue[0].name || "lead"} · ${overdue[0].agent_name || "unassigned"}`, "followupsView"]);
  if (idle.length) items.push(["warn", `${idle.length} agent${idle.length > 1 ? "s" : ""} idle 30+ min`, idle.slice(0, 3).map(a => a.name).join(", "), null]);
  if (overview && overview.pendingDuplicateRequests > 0) items.push(["info", `${overview.pendingDuplicateRequests} duplicate access request${overview.pendingDuplicateRequests > 1 ? "s" : ""}`, "Waiting for approval", "duplicateAccessView"]);
  $m("#attentionList").innerHTML = items.length ? items.map(([t, title, sub, go]) => `<div class="att-item"><span class="att-dot ${t}"></span><div class="grow"><b>${escapeHtml(title)}</b><span class="s">${escapeHtml(sub)}</span></div>${go && canAccess(go) ? `<button type="button" class="small" data-go="${go}">Review</button>` : ""}</div>`).join("")
    : `<p class="result-text">All clear. Nothing needs your attention right now.</p>`;
  const strip = $m("#managerInsight");
  const worst = idle.slice().sort((a, b) => b.idleMinutes - a.idleMinutes)[0];
  strip.hidden = !worst;
  if (worst) strip.innerHTML = `<b>${escapeHtml(worst.name)}</b> has been idle for ${worst.idleMinutes} min. Check the live agent board and follow up with them.`;
}

function renderFollowUps(followUps) {
  const today = new Date().toDateString();
  const overdue = followUps.filter(f => f.is_overdue).length;
  const dueToday = followUps.filter(f => !f.is_overdue && f.callback_at && new Date(f.callback_at).toDateString() === today).length;
  $m("#followupSummary").innerHTML = `${chip(`${overdue} overdue`, overdue ? "danger" : "neutral")}${chip(`${dueToday} due today`, dueToday ? "locked" : "neutral")}${chip(`${followUps.length} scheduled`, "neutral")}`;
  $m("#followupList").innerHTML = followUps.length ? followUps.slice(0, 5).map(f => `<div class="att-item"><span class="att-dot ${f.is_overdue ? "bad" : "warn"}"></span><div class="grow"><b>${escapeHtml(f.name || "Lead")}</b><span class="s">${escapeHtml(f.agent_name || "Unassigned")}${f.city ? " · " + escapeHtml(f.city) : ""}</span></div>${chip(f.is_overdue ? "Overdue" : formatDate(f.callback_at), f.is_overdue ? "danger" : "locked")}</div>`).join("")
    : `<p class="result-text">No callbacks scheduled.</p>`;
}

function renderCampaigns(rows) {
  $m("#campaignTable").innerHTML = rows.length ? rows.map(c => {
    const worked = pctOf(num(c.worked), num(c.leads));
    return `<tr><td><strong>${escapeHtml(c.name)}</strong></td><td>${num(c.leads).toLocaleString()}</td><td><div class="pg-cell"><div class="mini-track"><i style="width:${Math.min(100, worked)}%"></i></div><strong>${worked}%</strong></div></td><td>${num(c.converted)}</td><td><strong>${num(c.worked) ? pctOf(num(c.converted), num(c.worked)) + "%" : "—"}</strong></td><td>${chip(c.status, c.status === "active" ? "converted" : "neutral")}</td></tr>`;
  }).join("") : `<tr><td colspan="6" class="result-text">No campaigns yet.</td></tr>`;
}

function renderHeatmap(rows) {
  const order = [1, 2, 3, 4, 5, 6, 0], names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const inRange = rows.filter(r => r.hour >= 7 && r.hour <= 22);
  const lo = inRange.length ? Math.min(9, ...inRange.map(r => r.hour)) : 9;
  const hi = inRange.length ? Math.max(18, ...inRange.map(r => r.hour)) : 18;
  const map = new Map(rows.map(r => [`${r.dow}-${r.hour}`, r]));
  const h12 = (h) => `${h % 12 || 12}${h < 12 ? "a" : "p"}`;
  const cols = hi - lo + 1;
  const MIN = 3;
  const rates = rows.filter(r => r.calls >= MIN).map(r => r.reached / r.calls);
  const maxRate = Math.max(0.01, ...rates, 0);
  let best = null, html = `<div></div>` + Array.from({ length: cols }, (_, k) => `<span class="hh">${h12(lo + k)}</span>`).join("");
  order.forEach((dow, ri) => {
    html += `<span class="hd">${names[ri]}</span>`;
    for (let h = lo; h <= hi; h++) {
      const r = map.get(`${dow}-${h}`);
      if (!r || r.calls < MIN) { html += `<i class="cell none" title="${names[ri]} ${h12(h)}: not enough calls"></i>`; continue; }
      const rate = r.reached / r.calls;
      if (r.calls >= 10 && (!best || rate > best.rate)) best = { rate, day: names[ri], h, calls: r.calls };
      html += `<i class="cell" style="background:rgba(98,71,245,${(0.14 + 0.86 * (rate / maxRate)).toFixed(2)})" title="${names[ri]} ${h12(h)}: ${Math.round(rate * 100)}% contact (${r.calls} calls)"></i>`;
    }
  });
  const grid = $m("#heatmap");
  grid.style.gridTemplateColumns = `40px repeat(${cols}, minmax(0, 1fr))`;
  grid.innerHTML = html;
  $m("#bestSlot").textContent = best ? `Best: ${best.day} ${h12(best.h)} · ${Math.round(best.rate * 100)}%` : "Not enough data yet";
}

function renderLeaderboard(users) {
  const top = users.slice().sort((a, b) => b.converted - a.converted || b.calls - a.calls).slice(0, 5);
  const max = Math.max(1, ...top.map(u => u.converted));
  $m("#leaderboard").innerHTML = top.length ? top.map((u, i) => `<div class="lb-row"><span class="rank r${i}">${i + 1}</span>${av(u.name, i)}<div class="grow"><b>${escapeHtml(u.name)}</b><div class="mini-track"><i style="width:${(u.converted / max) * 100}%"></i></div></div><div class="lb-val"><b>${u.converted}</b><span class="s">${u.calls} calls</span></div></div>`).join("")
    : `<p class="result-text">No activity in this period.</p>`;
}

function renderRecent(rows) {
  const label = { converted: ["Converted", "ok"], interested: ["Interested", "locked"], callback: ["Callback", "neutral"] };
  $m("#recentFeed").innerHTML = rows.length ? rows.map(r => `<div class="att-item"><span class="att-dot ${r.status === "converted" ? "ok" : r.status === "interested" ? "info" : "warn"}"></span><div class="grow"><b>${escapeHtml(r.agent_name)}</b><span class="s">${escapeHtml(r.lead_name || "Lead")}${r.city ? " · " + escapeHtml(r.city) : ""} · ${ago(r.minutes_ago)}</span></div>${chip(label[r.status][0], label[r.status][1])}</div>`).join("")
    : `<p class="result-text">No recent activity.</p>`;
}

function renderProgress(prog) {
  const users = prog.users || [];
  const s = prog.summary || {};
  $m("#progressSummary").textContent = `${num(s.calls).toLocaleString()} calls · ${num(s.converted)} converted · ${num(s.conversionRate)}% conversion · ${num(s.workingToday)} working today`;
  $m("#progressTable").innerHTML = users.length ? users.map((u, i) => {
    const max = Math.max(1, ...u.daily.map(d => d.calls));
    const spark = `<div class="spark">${u.daily.map(d => `<i style="height:${Math.max(3, Math.round((d.calls / max) * 26))}px" title="${d.day}: ${d.calls}"></i>`).join("")}</div>`;
    const d = u.callsDeltaPct;
    const delta = d === null || d === undefined ? "—" : `<span class="delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "▲" : "▼"} ${Math.abs(d)}%</span>`;
    const goal = u.dailyGoal ? `<div class="pg-cell"><div class="mini-track"><i style="width:${Math.min(100, pctOf(u.todayCalls, u.dailyGoal))}%"></i></div><strong>${u.todayCalls}/${u.dailyGoal}</strong></div>` : `<strong>${u.todayCalls}</strong>`;
    return `<tr><td><div class="who">${av(u.name, i)}<div>${escapeHtml(u.name)}<span class="s" style="display:block;font-weight:400">${escapeHtml(u.branchName || "")}</span></div></div></td><td><strong>${u.calls}</strong></td><td>${delta}</td><td>${u.converted}</td><td><strong>${u.conversionRate}%</strong></td><td>${u.contactRate}%</td><td>${goal}</td><td>${u.activeLeads}</td><td>${fmtSec(u.avgCallSeconds)}</td><td>${spark}</td><td>${escapeHtml(formatDate(u.lastActiveAt))}</td></tr>`;
  }).join("") : `<tr><td colspan="11" class="result-text">No agents found.</td></tr>`;
}

async function loadManagerStats() {
  try {
    const [stats, agents, today, prog, overview, fu] = await Promise.all([
      API.dashboard.stats(),
      API.dashboard.agentPerformance(),
      API.dashboard.userProgress({ period: "today" }),
      managerPeriod === "today" ? Promise.resolve(null) : API.dashboard.userProgress({ period: managerPeriod }),
      API.dashboard.managerOverview().catch(() => null),
      API.dashboard.followUps().catch(() => ({ followUps: [] }))
    ]);
    const followUps = fu.followUps || [];
    const period = prog || today;
    const periodLabel = { today: "today", week: "7 days", month: "30 days", all: "all time" }[managerPeriod];
    const tUsers = today.users || [];
    const tCalls = tUsers.reduce((s, u) => s + u.calls, 0);
    const tNot = tUsers.reduce((s, u) => s + u.notAnswered, 0);

    renderMetricGrid("#managerMetrics", [
      { label: "Total Leads", value: num(stats.totalLeads).toLocaleString(), tone: "blue", icon: mIcon("list", "list") },
      { label: "Pending", value: num(stats.pendingLeads).toLocaleString(), tone: "amber", icon: mIcon("clock", "clock") },
      { label: "Converted", value: num(stats.convertedLeads).toLocaleString(), tone: "green", icon: mIcon("check", "check") },
      { label: "Closed", value: num(stats.closedLeads).toLocaleString(), tone: "slate", icon: mIcon("archive", "archive") },
      { label: "Calls today", value: tCalls.toLocaleString(), tone: "violet", icon: mIcon("phone", "list") },
      { label: "Contact rate today", value: tCalls ? `${pctOf(tCalls - tNot, tCalls)}%` : "—", tone: "indigo", icon: mIcon("chart", "check") },
      { label: `Conversion (${periodLabel})`, value: `${num(period.summary?.conversionRate)}%`, tone: "teal", icon: mIcon("users", "users") },
      { label: "Open alerts", value: num(stats.openAlerts), tone: "red", icon: mIcon("lock", "lock") }
    ]);

    $m("#managerHeroSub").textContent = `${num(stats.activeAgents)} active agents · ${num(today.summary?.workingToday)} working today · ${num(stats.openAlerts)} open alerts`;
    renderPipeline(stats);
    renderGoal(today);
    renderLive(overview, today);
    renderAttention(stats, overview, followUps);
    renderFollowUps(followUps);
    renderCampaigns(overview ? overview.campaigns : []);
    renderHeatmap(overview ? overview.heatmap : []);
    renderRecent(overview ? overview.recent : []);
    renderLeaderboard(period.users || []);
    renderProgress(period);

    $m("#agentTable").innerHTML = agents.map((a, i) => {
      const completion = pctOf(num(a.completed), num(a.viewed));
      return `<tr><td><div class="who">${av(a.name, i)}${escapeHtml(a.name)}</div></td><td>${a.viewed}</td><td>${a.completed}</td><td>${a.converted}</td><td><strong>${pctOf(num(a.converted), num(a.completed))}%</strong></td><td><div class="pg-cell"><div class="mini-track"><i style="width:${Math.min(100, completion)}%"></i></div><strong>${completion}%</strong></div></td><td>${num(a.flags) > 0 ? chip(a.flags, "danger") : chip("0", "neutral")}</td></tr>`;
    }).join("");

    renderActivityChart();
  } catch (e) {
    toast(e.message, "error");
  }
}

window.ViewControllers.managerView = {
  init() {
    $m("#managerView").addEventListener("click", async (event) => {
      const go = event.target.closest("[data-go]");
      if (go && canAccess(go.dataset.go)) { activeView = go.dataset.go; updateNav(); await renderView(); return; }
      const per = event.target.closest("#managerPeriod [data-period]");
      if (per) {
        managerPeriod = per.dataset.period;
        document.querySelectorAll("#managerPeriod button").forEach(b => b.setAttribute("aria-pressed", String(b === per)));
        loadManagerStats();
      }
    });
    $m("#managerRefreshBtn")?.addEventListener("click", () => loadManagerStats());

    $m("#uploadBtn")?.addEventListener("click", async () => {
      const file = $m("#csvFile").files[0];
      if (!file) { toast("Choose a CSV file first", "warning"); return; }
      const rows = parseCsv(await file.text());
      const campaignName = $m("#campaignName").value.trim();
      const branchId = $m("#importBranchSelect")?.value || null;
      const distributeToAgents = $m("#distributeToggle")?.checked || false;
      try {
        const result = await API.leads.importCsv(rows, campaignName, branchId, distributeToAgents);
        let msg = result.message;
        if (result.distributed > 0) msg += ` Distributed to ${result.agentsCount} agents.`;
        $m("#uploadResult").textContent = msg;
        toast(msg, "success");
        loadManagerStats();
      } catch (e) { toast(e.message, "error"); }
    });

    $m("#exportLeadsBtn")?.addEventListener("click", async () => {
      try {
        const res = await API.export.leads({});
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = `leads-export-${Date.now()}.csv`; a.click();
        URL.revokeObjectURL(url);
        toast("Export downloaded", "success");
      } catch (e) { toast(e.message, "error"); }
    });
  },
  render() {
    ensureBranchesLoaded();
    loadManagerStats();
    const exportBtn = $m("#exportLeadsBtn");
    if (exportBtn) exportBtn.style.display = currentUser?.role === "super_admin" ? "" : "none";
  }
};
})();
