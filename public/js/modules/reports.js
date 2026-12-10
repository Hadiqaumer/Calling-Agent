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
        <td style="color:#7347b8">${a.enquiry}</td>
        <td>${a.etisalat_count || 0}</td>
        <td>${a.du_count || 0}</td>
        <td>${a.inzone_count || 0}</td>
        <td>${a.tawn_count || 0}</td>
        <td>${a.fne_count || 0}</td>
      </tr>
    `).join("") + `
      <tr style="background:#f3effc;font-weight:700">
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
  const rows = lastMyReportData.agents.map(a => ({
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
    "Avg Duration (sec)": Math.round(a.avg_duration_seconds || 0),
    "Etisalat": a.etisalat_count || 0,
    "Du": a.du_count || 0,
    "Inzone": a.inzone_count || 0,
    "Tawn": a.tawn_count || 0,
    "FNE": a.fne_count || 0
  }));
  downloadCsv(`my-report-${date}.csv`, rows);
}

async function populateAgentSelector() {
  const select = document.querySelector("#myReportAgentSelect");
  if (!select) return;
  if (currentUser.role === "agent") {
    select.style.display = "none";
    return;
  }
  try {
    const users = await API.users.list();
    const agents = users.filter(u => u.role === "agent" && u.active);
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
          <td>${escapeHtml(r.zone_name ? `${r.area || ""} (${r.zone_name})` : (r.area || "—"))}</td>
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
  downloadCsv(`dncr-report-${date || "all"}.csv`, rows);
}

window.ViewControllers.reportsView = {
  init() {
    document.querySelector("#loadMyReportBtn")?.addEventListener("click", loadMyReport);
    document.querySelector("#myReportAgentSelect")?.addEventListener("change", loadMyReport);
    document.querySelector("#reportBranchSelect")?.addEventListener("change", () => {
      loadMyReport();
      loadDailySheet();
      loadDncrReport();
    });
    document.querySelector("#loadDailySheetBtn")?.addEventListener("click", loadDailySheet);
    document.querySelector("#loadDncrBtn")?.addEventListener("click", loadDncrReport);

    document.querySelector("#downloadMyReportBtn")?.addEventListener("click", downloadMyReport);
    document.querySelector("#downloadDailySheetBtn")?.addEventListener("click", downloadDailySheet);
    document.querySelector("#downloadDncrBtn")?.addEventListener("click", downloadDncrReport);
  },
  render() {
    ensureBranchesLoaded();
    const today = new Date().toISOString().split("T")[0];
    const isSuperAdmin = currentUser?.role === "super_admin";
    const isManager = ["super_admin", "manager", "team_leader", "auditor"].includes(currentUser?.role);

    document.querySelector("#dailySheetPanel").style.display = isManager ? "" : "none";
    document.querySelector("#dncrPanel").style.display = isManager ? "" : "none";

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
};
