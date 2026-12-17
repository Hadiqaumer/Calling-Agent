let activityChart = null;
const CHART_JS_CDN = "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js";

async function renderActivityChart() {
  try {
    if (typeof Chart === "undefined") {
      await loadScriptOnce(CHART_JS_CDN);
    }
    const data = await API.dashboard.dailyActivity();
    const days = [...new Set(data.map(d => d.day))].sort();
    const statuses = [...new Set(data.map(d => d.status))];
    const colors = {
      not_answered: "#9a9bc0",
      busy: "#d97706",
      callback: "#6366f1",
      interested: "#8b5fcf",
      converted: "#2f8a5d",
      not_interested: "#5d6190",
      wrong_number: "#d3cbe8",
      do_not_call: "#e11d48"
    };

    const datasets = statuses.map(status => ({
      label: status.replace(/_/g, " "),
      data: days.map(day => {
        const row = data.find(d => d.day === day && d.status === status);
        return row ? row.count : 0;
      }),
      backgroundColor: colors[status] || "#999",
      borderRadius: 4
    }));

    const ctx = document.getElementById("activityChart");
    if (!ctx) return;

    if (activityChart) activityChart.destroy();
    activityChart = new Chart(ctx, {
      type: "bar",
      data: { labels: days, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { stacked: true, grid: { display: false } },
          y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } }
        },
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } }
        }
      }
    });
  } catch (e) {
    console.error("Chart error:", e);
  }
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

async function loadManagerStats() {
  try {
    const [stats, agents] = await Promise.all([
      API.dashboard.stats(),
      API.dashboard.agentPerformance()
    ]);

    renderMetricGrid("#managerMetrics", [
      { label: "Total Leads", value: stats.totalLeads, tone: "blue", icon: "list" },
      { label: "Pending", value: stats.pendingLeads, tone: "amber", icon: "clock" },
      { label: "Locked", value: stats.lockedLeads, tone: "violet", icon: "lock" },
      { label: "Converted", value: stats.convertedLeads, tone: "green", icon: "check" },
      { label: "Closed", value: stats.closedLeads, tone: "slate", icon: "archive" },
      { label: "Agents", value: stats.activeAgents, tone: "teal", icon: "users" }
    ]);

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

window.ViewControllers.managerView = {
  init() {
    document.querySelector("#uploadBtn")?.addEventListener("click", async () => {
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
  },
  render() {
    ensureBranchesLoaded();
    window.LGOverview?.mount(document.querySelector("#lgOverviewManager"), { layout: "manager" });
    loadManagerStats();
    const exportBtn = document.querySelector("#exportLeadsBtn");
    if (exportBtn) exportBtn.style.display = currentUser?.role === "super_admin" ? "" : "none";
  }
};
