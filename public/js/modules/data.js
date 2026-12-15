let dataTotalPages = 1;
let currentDataTab = 'leads';
let categories = [];

async function loadData(page = 1) {
  dataPage = page;
  const search = document.querySelector("#dataSearch").value.trim();
  const status = document.querySelector("#dataStatusFilter").value;
  const interestTag = document.querySelector("#dataInterestFilter").value;
  const dateFrom = document.querySelector("#dataDateFrom").value;
  const dateTo = document.querySelector("#dataDateTo").value;
  const assignedTo = document.querySelector("#dataAgentFilter").value;
  const params = { search, status, interest_tag: interestTag, page, limit: 20 };
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  if (assignedTo) params.assigned_to = assignedTo;
  try {
    const result = await API.leads.list(params);
    const leads = Array.isArray(result) ? result : (result.rows || []);
    const total = Array.isArray(result) ? leads.length : (result.total || leads.length);
    dataTotalPages = Math.max(1, Math.ceil(total / 20));

    const tbody = document.querySelector("#dataTable");
    if (leads.length === 0) {
      tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;color:var(--muted)">No records found</td></tr>`;
    } else {
      tbody.innerHTML = leads.map(l => `
        <tr>
          <td>${escapeHtml(normalizePhoneDisplay(l.phone))}</td>
          <td>${escapeHtml(l.name || "—")}</td>
          <td>${escapeHtml(l.email || "—")}</td>
          <td>${escapeHtml(l.city || "—")}</td>
          <td>${escapeHtml(l.zone_name ? `${l.area || ""} (${l.zone_name})` : (l.area || "—"))}</td>
          <td>${escapeHtml(l.campaign_name || "—")}</td>
          <td><span class="status-pill ${l.status === "locked" ? "locked" : l.status === "converted" || l.status === "interested" ? "converted" : "neutral"}">${escapeHtml(l.status)}</span></td>
          <td>${escapeHtml(l.interest_tag ? l.interest_tag.replace(/_/g, " ") : "—")}</td>
          <td>${l.attempts}</td>
          <td>${escapeHtml(l.last_agent_name || l.assigned_name || "—")}</td>
          <td>${formatDate(l.created_at)}</td>
        </tr>
      `).join("");
    }
    renderPagination("#dataPagination", dataPage, dataTotalPages, loadData);
  } catch (e) {
    toast(e.message, "error");
  }
}

async function populateDataAgentFilter() {
  const select = document.querySelector("#dataAgentFilter");
  const exportAgentFilter = document.querySelector("#exportAgentFilter");
  if (!select || currentUser.role === "agent") {
    if (select) select.style.display = "none";
    return;
  }
  select.style.display = "";
  try {
    const users = await API.users.list();
    const agents = users.filter(u => u.role === "agent" && u.active);
    const currentVal = select.value;
    const options = '<option value="">All Agents</option>' + agents.map(a =>
      `<option value="${a.id}">${escapeHtml(a.name)}</option>`
    ).join("");
    select.innerHTML = options;
    select.value = currentVal;
    if (exportAgentFilter) {
      exportAgentFilter.innerHTML = options;
    }
  } catch (e) {
    console.error("Load agents for data filter error:", e);
  }
}

async function populateExportCampaigns() {
  const select = document.querySelector("#exportCampaignFilter");
  if (!select) return;
  try {
    const campaigns = await API.campaigns.list();
    const rows = Array.isArray(campaigns) ? campaigns : (campaigns.rows || []);
    const currentVal = select.value;
    select.innerHTML = '<option value="">All Campaigns</option>' + rows.map(c =>
      `<option value="${c.id}">${escapeHtml(c.name)}</option>`
    ).join("");
    select.value = currentVal;
  } catch (e) {
    console.error("Load campaigns for export filter error:", e);
  }
}

// Dropdown functionality
function initAddFeedDropdown() {
  const dropdown = document.querySelector("#addFeedDropdown");
  const toggle = dropdown?.querySelector(".dropdown-toggle");
  const menu = dropdown?.querySelector(".dropdown-menu");

  if (!dropdown || !toggle || !menu) return;

  toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    const expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", !expanded);
    menu.hidden = expanded;
  });

  menu.querySelectorAll(".dropdown-item").forEach(item => {
    item.addEventListener("click", async () => {
      const action = item.dataset.action;
      toggle.setAttribute("aria-expanded", "false");
      menu.hidden = true;

      if (action === "through-file") {
        // Trigger file import
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = ".csv,.xlsx,.xls";
        fileInput.multiple = true;
        fileInput.onchange = async (e) => {
          const files = Array.from(e.target.files);
          if (files.length === 0) return;
          
          const file = files[0]; // Use first file for import
          
          try {
            const result = await API.leads.importFile(file);
            toast(`Imported ${result.imported || files.length} leads`, "success");
            loadData(1);
          } catch (err) {
            toast(err.message, "error");
          }
        };
        fileInput.click();
      } else if (action === "manually") {
        // Open modal for manual lead entry
        showManualLeadModal();
      }
    });
  });

  // Close dropdown when clicking outside
  document.addEventListener("click", (e) => {
    if (!dropdown.contains(e.target)) {
      toggle.setAttribute("aria-expanded", "false");
      menu.hidden = true;
    }
  });

  // Close on Escape
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
      toggle.setAttribute("aria-expanded", "false");
      menu.hidden = true;
      toggle.focus();
    }
  });
}

// Tab functionality
function initTabs() {
  const tabNav = document.querySelector(".tab-nav");
  const tabBtns = tabNav?.querySelectorAll(".tab-btn");
  const tabPanels = document.querySelectorAll(".tab-panel");

  if (!tabNav || !tabBtns.length) return;

  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      switchTab(tab);
    });

    // Keyboard navigation
    btn.addEventListener("keydown", (e) => {
      const index = Array.from(tabBtns).indexOf(btn);
      let newIndex = index;
      
      if (e.key === "ArrowRight") newIndex = (index + 1) % tabBtns.length;
      else if (e.key === "ArrowLeft") newIndex = (index - 1 + tabBtns.length) % tabBtns.length;
      else if (e.key === "Home") newIndex = 0;
      else if (e.key === "End") newIndex = tabBtns.length - 1;
      else return;

      e.preventDefault();
      tabBtns[newIndex].focus();
      tabBtns[newIndex].click();
    });
  });
}

function switchTab(tabName) {
  const tabNav = document.querySelector(".tab-nav");
  const tabBtns = tabNav?.querySelectorAll(".tab-btn");
  const tabPanels = document.querySelectorAll(".tab-panel");

  tabBtns?.forEach(btn => {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", isActive);
  });

  tabPanels.forEach(panel => {
    const isActive = panel.id === `tabpanel-${tabName}`;
    panel.classList.toggle("active", isActive);
    panel.hidden = !isActive;
  });

  currentDataTab = tabName;

  // Load data for specific tabs
  if (tabName === "categories") {
    loadCategories();
  } else if (tabName === "exports") {
    populateDataAgentFilter(); // Refresh agent filter for export
    populateExportCampaigns();
    refreshOtherExportPanel();
  }
}

// Category management
async function loadCategories() {
  const container = document.querySelector("#categoryList");
  if (!container) return;

  container.innerHTML = '<p class="result-text" style="text-align:center;padding:40px;color:var(--muted);">Loading categories...</p>';

  try {
    // Use the new feed-categories API
    categories = await API.feedCategories.list();
    renderCategories();
  } catch (e) {
    console.error("Load categories error:", e);
    container.innerHTML = '<p class="result-text" style="text-align:center;padding:40px;color:var(--danger);">Failed to load categories</p>';
  }
}

function renderCategories() {
  const container = document.querySelector("#categoryList");
  if (!container) return;

  if (categories.length === 0) {
    container.innerHTML = '<p class="result-text" style="text-align:center;padding:40px;color:var(--muted);">No categories yet. Click "Add Category" to create one.</p>';
    return;
  }

  container.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Description</th>
            <th>Color</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${categories.map(cat => `
            <tr data-id="${cat.id}">
              <td>${escapeHtml(cat.name)}</td>
              <td>${escapeHtml(cat.description || "—")}</td>
              <td><span class="color-badge" style="background:${escapeHtml(cat.color)};"></span></td>
              <td>${formatDate(cat.created_at)}</td>
              <td>
                <button type="button" class="btn-icon btn-edit-category" aria-label="Edit ${escapeHtml(cat.name)}" title="Edit">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button type="button" class="btn-icon btn-delete-category" aria-label="Delete ${escapeHtml(cat.name)}" title="Delete">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  // Attach event listeners
  container.querySelectorAll(".btn-edit-category").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const row = e.target.closest("tr");
      const id = row?.dataset.id;
      if (id) editCategory(id);
    });
  });

  container.querySelectorAll(".btn-delete-category").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const row = e.target.closest("tr");
      const id = row?.dataset.id;
      if (id) deleteCategory(id);
    });
  });
}

function showAddCategoryModal(category = null) {
  const isEditing = category !== null;
  const title = isEditing ? "Edit Category" : "Add Category";

  const modalHtml = `
    <form id="categoryForm" class="modal-form">
      <input type="hidden" name="id" value="${category?.id || ""}">
      <div class="field">
        <label for="categoryName">Name *</label>
        <input type="text" id="categoryName" name="name" required maxlength="100" value="${escapeHtml(category?.name || "")}" placeholder="Category name">
      </div>
      <div class="field">
        <label for="categoryDescription">Description</label>
        <textarea id="categoryDescription" name="description" maxlength="500" rows="3" placeholder="Optional description">${escapeHtml(category?.description || "")}</textarea>
      </div>
      <div class="field">
        <label for="categoryColor">Color</label>
        <input type="color" id="categoryColor" name="color" value="${category?.color || "#8b5fcf"}">
      </div>
      <div class="button-row" style="margin-top:24px;">
        <button type="submit" class="primary">${isEditing ? "Save Changes" : "Add Category"}</button>
        <button type="button" class="secondary" id="cancelCategoryModal">Cancel</button>
      </div>
    </form>
  `;

  openModal(title, modalHtml);

  document.querySelector("#categoryForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const categoryData = {
      name: formData.get("name").trim(),
      description: formData.get("description").trim(),
      color: formData.get("color")
    };

    if (!categoryData.name) {
      toast("Category name is required", "error");
      return;
    }

    try {
      if (isEditing) {
        await API.feedCategories.update(category.id, categoryData);
      } else {
        await API.feedCategories.create(categoryData);
      }
      
      toast(isEditing ? "Category updated" : "Category added", "success");
      closeModal();
      loadCategories(); // Reload from API
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.querySelector("#cancelCategoryModal")?.addEventListener("click", closeModal);
}

function editCategory(id) {
  const category = categories.find(c => c.id === id);
  if (category) showAddCategoryModal(category);
}

async function deleteCategory(id) {
  if (!confirm("Are you sure you want to delete this category?")) return;

  try {
    await API.feedCategories.delete(id);
    toast("Category deleted", "success");
    loadCategories(); // Reload from API
  } catch (err) {
    toast(err.message, "error");
  }
}

// Manual lead entry modal
function showManualLeadModal(lead = null) {
  const isEditing = lead !== null;
  const title = isEditing ? "Edit Lead" : "Add Lead Manually";

  const modalHtml = `
    <form id="manualLeadForm" class="modal-form">
      <input type="hidden" name="id" value="${lead?.id || ""}">
      <div class="grid-2">
        <div class="field">
          <label for="leadPhone">Phone *</label>
          <input type="tel" id="leadPhone" name="phone" required maxlength="20" value="${escapeHtml(lead?.phone || "")}" placeholder="e.g. +971 50 123 4567">
        </div>
        <div class="field">
          <label for="leadName">Name</label>
          <input type="text" id="leadName" name="name" maxlength="100" value="${escapeHtml(lead?.name || "")}" placeholder="Full name">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="leadEmail">Email</label>
          <input type="email" id="leadEmail" name="email" maxlength="255" value="${escapeHtml(lead?.email || "")}" placeholder="email@example.com">
        </div>
        <div class="field">
          <label for="leadCity">City</label>
          <input type="text" id="leadCity" name="city" maxlength="100" value="${escapeHtml(lead?.city || "")}" placeholder="City">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="leadArea">Area</label>
          <input type="text" id="leadArea" name="area" maxlength="100" value="${escapeHtml(lead?.area || "")}" placeholder="Area/Zone">
        </div>
        <div class="field">
          <label for="leadCampaign">Campaign</label>
          <input type="text" id="leadCampaign" name="campaign" maxlength="100" value="${escapeHtml(lead?.campaign_name || "")}" placeholder="Campaign name">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="leadStatus">Status</label>
          <select id="leadStatus" name="status">
            <option value="new" ${lead?.status === "new" ? "selected" : ""}>New</option>
            <option value="locked" ${lead?.status === "locked" ? "selected" : ""}>Locked</option>
            <option value="interested" ${lead?.status === "interested" ? "selected" : ""}>Interested</option>
            <option value="callback_scheduled" ${lead?.status === "callback_scheduled" ? "selected" : ""}>Callback Scheduled</option>
            <option value="retry_scheduled" ${lead?.status === "retry_scheduled" ? "selected" : ""}>Retry Scheduled</option>
            <option value="in_progress" ${lead?.status === "in_progress" ? "selected" : ""}>In Progress</option>
            <option value="converted" ${lead?.status === "converted" ? "selected" : ""}>Converted</option>
            <option value="closed" ${lead?.status === "closed" ? "selected" : ""}>Closed</option>
            <option value="do_not_call" ${lead?.status === "do_not_call" ? "selected" : ""}>Do Not Call</option>
          </select>
        </div>
        <div class="field">
          <label for="leadInterest">Interest Tag</label>
          <select id="leadInterest" name="interest_tag">
            <option value="">None</option>
            <option value="interested" ${lead?.interest_tag === "interested" ? "selected" : ""}>Interested</option>
            <option value="need_to_think" ${lead?.interest_tag === "need_to_think" ? "selected" : ""}>Need to think</option>
            <option value="price_concern" ${lead?.interest_tag === "price_concern" ? "selected" : ""}>Price concern</option>
          </select>
        </div>
      </div>
      <div class="button-row" style="margin-top:24px;">
        <button type="submit" class="primary">${isEditing ? "Save Changes" : "Add Lead"}</button>
        <button type="button" class="secondary" id="cancelLeadModal">Cancel</button>
      </div>
    </form>
  `;

  openModal(title, modalHtml);

  document.querySelector("#manualLeadForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const leadData = {
      phone: formData.get("phone").trim(),
      name: formData.get("name").trim(),
      email: formData.get("email").trim(),
      city: formData.get("city").trim(),
      area: formData.get("area").trim(),
      campaign_name: formData.get("campaign").trim(),
      status: formData.get("status"),
      interest_tag: formData.get("interest_tag") || null
    };

    if (!leadData.phone) {
      toast("Phone number is required", "error");
      return;
    }

    try {
      if (isEditing) {
        await API.leads.update(lead.id, leadData);
        toast("Lead updated", "success");
      } else {
        await API.leads.create(leadData);
        toast("Lead added", "success");
      }
      closeModal();
      loadData(1);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.querySelector("#cancelLeadModal")?.addEventListener("click", closeModal);
}

// Import functionality
async function handleImport() {
  const fileInput = document.querySelector("#importFile");
  const files = fileInput?.files;
  if (!files || files.length === 0) {
    toast("Please select a file to import", "error");
    return;
  }

  const file = files[0]; // Use first file for import

  const statusEl = document.querySelector("#importStatus");
  statusEl.textContent = "Importing...";
  statusEl.style.color = "var(--muted)";

  try {
    const result = await API.leads.importFile(file);
    statusEl.textContent = `Successfully imported ${result.imported || files.length} leads`;
    statusEl.style.color = "var(--success)";
    fileInput.value = "";
    loadData(1);
  } catch (err) {
    statusEl.textContent = `Import failed: ${err.message}`;
    statusEl.style.color = "var(--danger)";
  }
}
// Export functionality
async function downloadExportCsv(responsePromise, filename) {
  const res = await responsePromise;
  if (!res.ok) {
    let msg = `Export failed (HTTP ${res.status})`;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function handleExport() {
  const dateFrom = document.querySelector("#exportDateFrom")?.value;
  const dateTo = document.querySelector("#exportDateTo")?.value;
  const status = document.querySelector("#exportStatusFilter")?.value;
  const assignedTo = document.querySelector("#exportAgentFilter")?.value;
  const search = document.querySelector("#exportSearch")?.value.trim();
  const campaignId = document.querySelector("#exportCampaignFilter")?.value;

  const params = {};
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  if (status) params.status = status;
  if (assignedTo) params.assigned_to = assignedTo;
  if (search) params.search = search;
  if (campaignId) params.campaign_id = campaignId;

  const statusEl = document.querySelector("#exportStatus");
  statusEl.textContent = "Preparing export...";
  statusEl.style.color = "var(--muted)";

  try {
    await downloadExportCsv(
      API.leads.export(params),
      `leads-export-${new Date().toISOString().split("T")[0]}.csv`
    );
    statusEl.textContent = "Export downloaded successfully";
    statusEl.style.color = "var(--success)";
  } catch (err) {
    statusEl.textContent = `Export failed: ${err.message}`;
    statusEl.style.color = "var(--danger)";
  }
}

// Export other tables (users, campaigns, attempts, calls, locations, packages, discounts, offers)
const OTHER_EXPORT_CONFIG = {
  campaigns: { statusParam: "status", label: "Status", options: [["", "All"], ["active", "Active"], ["paused", "Paused"], ["archived", "Archived"]], dates: true },
  attempts: { statusParam: "status", label: "Status", options: [["", "All"], ["not_answered", "Not Answered"], ["busy", "Busy"], ["callback", "Callback"], ["interested", "Interested"], ["converted", "Converted"], ["not_interested", "Not Interested"], ["wrong_number", "Wrong Number"], ["do_not_call", "Do Not Call"]], dates: true },
  calls: { statusParam: "status", label: "Status", options: [["", "All"], ["answered", "Connected"], ["missed", "Missed"], ["declined", "Declined"]], dates: true },
  locations: { statusParam: null, dates: false },
  packages: { statusParam: null, active: true, dates: false },
  discounts: { statusParam: null, active: true, dates: false },
  offers: { statusParam: null, active: true, dates: false },
  users: { statusParam: "role", label: "Role", options: [["", "All Roles"], ["super_admin", "Super Admin"], ["manager", "Manager"], ["team_leader", "Team Leader"], ["agent", "Agent"], ["hr", "HR"], ["auditor", "Auditor"]], active: true, dates: true }
};

function refreshOtherExportPanel() {
  const entity = document.querySelector("#otherExportEntity")?.value || "campaigns";
  const cfg = OTHER_EXPORT_CONFIG[entity] || OTHER_EXPORT_CONFIG.campaigns;
  const statusWrap = document.querySelector("#otherExportStatusWrap");
  const statusLabel = document.querySelector("#otherExportStatusLabel");
  const statusSelect = document.querySelector("#otherExportStatusFilter");
  if (statusWrap) statusWrap.hidden = !cfg.statusParam;
  if (statusLabel) statusLabel.textContent = cfg.label || "Status";
  if (statusSelect && cfg.statusParam) {
    statusSelect.innerHTML = cfg.options.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  }
  const activeWrap = document.querySelector("#otherExportActiveWrap");
  if (activeWrap) activeWrap.hidden = !cfg.active;
  const datesWrap = document.querySelector("#otherExportDates");
  if (datesWrap) datesWrap.style.display = cfg.dates ? "" : "none";
}

async function handleOtherExport() {
  const entity = document.querySelector("#otherExportEntity")?.value;
  const cfg = OTHER_EXPORT_CONFIG[entity];
  const statusEl = document.querySelector("#otherExportStatus");
  if (!entity || !cfg || !statusEl) return;

  const params = {};
  const search = document.querySelector("#otherExportSearch")?.value.trim();
  if (search) params.search = search;
  if (cfg.statusParam) {
    const v = document.querySelector("#otherExportStatusFilter")?.value;
    if (v) params[cfg.statusParam] = v;
  }
  if (cfg.active) {
    const v = document.querySelector("#otherExportActiveFilter")?.value;
    if (v) params.active = v;
  }
  if (cfg.dates) {
    const df = document.querySelector("#otherExportDateFrom")?.value;
    const dt = document.querySelector("#otherExportDateTo")?.value;
    if (df) params.date_from = df;
    if (dt) params.date_to = dt;
  }

  statusEl.textContent = "Preparing export...";
  statusEl.style.color = "var(--muted)";

  try {
    await downloadExportCsv(
      API.export.entity(entity, params),
      `${entity}-export-${new Date().toISOString().split("T")[0]}.csv`
    );
    statusEl.textContent = "Export downloaded successfully";
    statusEl.style.color = "var(--success)";
  } catch (err) {
    statusEl.textContent = `Export failed: ${err.message}`;
    statusEl.style.color = "var(--danger)";
  }
}
window.ViewControllers.dataView = {
  init() {
    // Search and filter handlers
    document.querySelector("#searchDataBtn")?.addEventListener("click", () => loadData(1));
    document.querySelector("#dataInterestFilter")?.addEventListener("change", () => loadData(1));
    document.querySelector("#dataSearch")?.addEventListener("keypress", e => {
      if (e.key === "Enter") loadData(1);
    });
    document.querySelector("#btnDataToday")?.addEventListener("click", () => {
      const today = getLocalDateStr();
      document.querySelector("#dataDateFrom").value = today;
      document.querySelector("#dataDateTo").value = today;
      loadData(1);
    });
    document.querySelector("#btnDataYesterday")?.addEventListener("click", () => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      const yesterday = getLocalDateStr(d);
      document.querySelector("#dataDateFrom").value = yesterday;
      document.querySelector("#dataDateTo").value = yesterday;
      loadData(1);
    });
    document.querySelector("#btnDataAllDates")?.addEventListener("click", () => {
      document.querySelector("#dataDateFrom").value = "";
      document.querySelector("#dataDateTo").value = "";
      loadData(1);
    });

    // Dropdown and tabs
    initAddFeedDropdown();
    initTabs();

    // Category button
    document.querySelector("#btnAddCategory")?.addEventListener("click", () => showAddCategoryModal());
    // Import/Export handlers

    document.querySelector("#btnImportLeads")?.addEventListener("click", handleImport);
    document.querySelector("#btnExportLeads")?.addEventListener("click", handleExport);
    document.querySelector("#btnExportOther")?.addEventListener("click", handleOtherExport);
    document.querySelector("#otherExportEntity")?.addEventListener("change", refreshOtherExportPanel);
    if (typeof currentUser !== "undefined" && currentUser?.role !== "super_admin") {
      document.querySelector("#otherExportUsersOption")?.remove();
    }
    refreshOtherExportPanel();
  },
  render() {
    populateDataAgentFilter();
    document.querySelector("#dataDateFrom").value = "";
    document.querySelector("#dataDateTo").value = "";
    loadData(1);
    
    // Reset to first tab
    switchTab("leads");
  }
};