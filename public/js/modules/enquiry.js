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

  const effectiveStatus = status || "interested,in_progress";
  const params = { search, status: effectiveStatus, page, limit: leadsPageSize };
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;

  if (currentUser?.role === "agent") {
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
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--muted)">Koi enquiry lead nahi mila</td></tr>`;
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
        </tr>
      `).join("");
    }
    const countEl = document.querySelector("#leadsCount");
    if (countEl) countEl.textContent = `Total: ${total}`;
    renderPagination("#leadsPagination", leadsPage, leadsTotalPages, loadLeads);
  } catch (e) {
    toast(e.message, "error");
  }
}

async function populateLeadsAgentFilter() {
  const select = document.querySelector("#leadAgentFilter");
  if (!select) return;

  if (currentUser?.role === "agent") {
    select.style.display = "none";
    return;
  }
  select.style.display = "";

  try {
    const users = await API.users.list();
    const agents = users.filter(u => u.role === "agent" && u.active);
    const currentVal = select.value;
    select.innerHTML = '<option value="">All Agents</option>' + agents.map(a =>
      `<option value="${a.id}">${escapeHtml(a.name)}</option>`
    ).join("");
    select.value = currentVal;
  } catch (e) {
    console.error("Load agents for leads filter error:", e);
  }
}

window.ViewControllers.leadsView = {
  init() {
    document.querySelector("#searchLeadsBtn")?.addEventListener("click", () => loadLeads(1));
    document.querySelector("#leadSearch")?.addEventListener("keypress", e => {
      if (e.key === "Enter") loadLeads(1);
    });
    document.querySelector("#leadsPageSize")?.addEventListener("change", () => loadLeads(1));
  },
  render() {
    populateLeadsAgentFilter();
    const titleEl = document.querySelector("#leadsView .panel-header h3");
    if (titleEl) titleEl.textContent = "Enquiry";
    const agentFilterEl = document.querySelector("#leadAgentFilter");
    if (agentFilterEl) {
      agentFilterEl.style.display = currentUser?.role === "agent" ? "none" : "";
    }
    document.querySelector("#leadStatusFilter").value = "interested";
    document.querySelector("#leadDateFrom").value = "";
    document.querySelector("#leadDateTo").value = "";
    document.querySelector("#leadSearch").value = "";
    loadLeads(1);
  }
};
