let campaignsCache2 = [];
let selectedCampaign2 = null;
let campaignLeadsPage2 = 1;
let campaignLeadsTotal2 = 0;
const campaignLeadsLimit2 = 20;

function currentCampaignFilters2() {
  const params = {};
  const search = document.querySelector("#campaignSearch2")?.value?.trim();
  const dateFrom = document.querySelector("#campaignDateFrom2")?.value || "";
  const dateTo = document.querySelector("#campaignDateTo2")?.value || "";
  if (search) params.search = search;
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  return params;
}

async function loadCampaigns2() {
  try {
    campaignsCache2 = await API.campaigns.list(currentCampaignFilters2());
    renderCampaigns2();
    if (selectedCampaign2) {
      const fresh = campaignsCache2.find(c => c.id === selectedCampaign2.id);
      if (fresh) selectedCampaign2 = fresh;
      renderCampaignDetailHeader2();
      await loadCampaignLeads2();
    }
  } catch (e) {
    console.error("Load campaigns error:", e);
    toast(e.message, "error");
  }
}

function renderCampaigns2() {
  const canManage = hasPermission("manage_campaigns");
  const canDelete = hasPermission("delete_campaigns");
  const tbody = document.querySelector("#campaignTable2");
  if (!tbody) return;
  tbody.innerHTML = campaignsCache2.length ? campaignsCache2.map(c => `
    <tr class="campaign-row2 ${selectedCampaign2?.id === c.id ? "selected2" : ""}" data-campaign2-select="${c.id}" title="Click karo — andar ka data left side par dikhega">
      <td><strong>${escapeHtml(c.name)}</strong><br><small style="color:var(--muted)">${escapeHtml(c.branch_name || "Global")} • ${formatDate(c.created_at)}</small></td>
      <td><span class="status-pill ${c.status === "active" ? "converted" : "neutral"}">${escapeHtml(c.status)}</span></td>
      <td><strong>${c.lead_count ?? 0}</strong></td>
      <td>
        ${canManage ? `<button data-campaign2-edit='${escapeHtml(JSON.stringify({ id: c.id, name: c.name, status: c.status, branch_id: c.branch_id }))}'>Edit</button>` : ""}
        ${canDelete ? `<button class="danger" data-campaign2-delete="${c.id}">Delete</button>` : ""}
        ${!canManage && !canDelete ? `<span class="result-text">—</span>` : ""}
      </td>
    </tr>
  `).join("") : `<tr><td colspan="4" style="text-align:center;color:var(--muted)">Koi campaign nahi mili. Filters reset karke dekho.</td></tr>`;

  const statusEl = document.querySelector("#campaignTableStatus2");
  if (statusEl) statusEl.textContent = `${campaignsCache2.length} sheet/campaign(s) dikh rahi hain. Kisi par click karo, andar ka data left side par khul jayega.`;
}

function renderCampaignDetailHeader2() {
  const titleEl = document.querySelector("#campaignDetailTitle2");
  const metaEl = document.querySelector("#campaignDetailMeta2");
  if (!titleEl || !metaEl) return;
  if (!selectedCampaign2) {
    titleEl.textContent = "Koi campaign select karo";
    metaEl.textContent = "Right side se kisi sheet/campaign par click karo — us ke andar ki saari leads yahan dikhengi.";
    return;
  }
  titleEl.textContent = selectedCampaign2.name;
  metaEl.textContent = `${selectedCampaign2.status || ""} • ${selectedCampaign2.branch_name || "Global"} • Kul leads: ${selectedCampaign2.lead_count ?? campaignLeadsTotal2} • Created: ${formatDate(selectedCampaign2.created_at)}`;
}

function renderCampaignLeadsPlaceholder2(message) {
  const tbody = document.querySelector("#campaignLeadsTable2");
  if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted)">${escapeHtml(message)}</td></tr>`;
  const pageEl = document.querySelector("#campaignLeadsPageStatus2");
  if (pageEl) pageEl.textContent = "";
  const prevBtn = document.querySelector("#campaignLeadsPrev2");
  const nextBtn = document.querySelector("#campaignLeadsNext2");
  if (prevBtn) prevBtn.disabled = true;
  if (nextBtn) nextBtn.disabled = true;
}

async function loadCampaignLeads2() {
  const tbody = document.querySelector("#campaignLeadsTable2");
  if (!tbody) return;
  if (!selectedCampaign2) {
    renderCampaignLeadsPlaceholder2("Pehle right side se koi campaign select karo.");
    return;
  }
  try {
    const params = { page: campaignLeadsPage2, limit: campaignLeadsLimit2 };
    const search = document.querySelector("#campaignLeadSearch2")?.value?.trim();
    const status = document.querySelector("#campaignLeadStatus2")?.value || "";
    const dateFrom = document.querySelector("#campaignLeadDateFrom2")?.value || "";
    const dateTo = document.querySelector("#campaignLeadDateTo2")?.value || "";
    if (search) params.search = search;
    if (status) params.status = status;
    if (dateFrom) params.date_from = dateFrom;
    if (dateTo) params.date_to = dateTo;

    const data = await API.campaigns.leads(selectedCampaign2.id, params);
    campaignLeadsTotal2 = data.total || 0;
    const totalPages = Math.max(1, Math.ceil(campaignLeadsTotal2 / campaignLeadsLimit2));
    if (campaignLeadsPage2 > totalPages) campaignLeadsPage2 = totalPages;

    if (data.campaign) {
      selectedCampaign2 = { ...selectedCampaign2, ...data.campaign };
      renderCampaignDetailHeader2();
      renderCampaigns2();
    }

    tbody.innerHTML = (data.rows || []).length ? data.rows.map(l => `
      <tr>
        <td>${escapeHtml(l.phone || "—")}</td>
        <td>${escapeHtml(l.name || "—")}</td>
        <td>${escapeHtml(l.city || "—")}</td>
        <td><span class="status-pill">${escapeHtml(l.status || "—")}</span></td>
        <td>${escapeHtml(l.assigned_name || "—")}</td>
        <td>${l.attempts ?? 0}</td>
        <td>${formatDate(l.created_at)}</td>
      </tr>
    `).join("") : `<tr><td colspan="7" style="text-align:center;color:var(--muted)">Is campaign mein koi lead nahi mili. Filters reset karke dekho.</td></tr>`;

    const pageEl = document.querySelector("#campaignLeadsPageStatus2");
    if (pageEl) pageEl.textContent = `Page ${campaignLeadsPage2} / ${totalPages} — ${campaignLeadsTotal2} lead(s)`;
    const prevBtn = document.querySelector("#campaignLeadsPrev2");
    const nextBtn = document.querySelector("#campaignLeadsNext2");
    if (prevBtn) prevBtn.disabled = campaignLeadsPage2 <= 1;
    if (nextBtn) nextBtn.disabled = campaignLeadsPage2 >= totalPages;
  } catch (e) {
    console.error("Load campaign leads error:", e);
    toast(e.message, "error");
    renderCampaignLeadsPlaceholder2(`Leads load nahi hui: ${e.message}`);
  }
}

function selectCampaign2(id) {
  const campaign = campaignsCache2.find(c => c.id === id);
  if (!campaign) return;
  selectedCampaign2 = campaign;
  campaignLeadsPage2 = 1;
  campaignLeadsTotal2 = 0;
  const searchEl = document.querySelector("#campaignLeadSearch2");
  const statusEl = document.querySelector("#campaignLeadStatus2");
  const leadFromEl = document.querySelector("#campaignLeadDateFrom2");
  const leadToEl = document.querySelector("#campaignLeadDateTo2");
  if (searchEl) searchEl.value = "";
  if (statusEl) statusEl.value = "";
  if (leadFromEl) leadFromEl.value = "";
  if (leadToEl) leadToEl.value = "";
  renderCampaignDetailHeader2();
  renderCampaigns2();
  loadCampaignLeads2();
}

function clearCampaignDetail2() {
  selectedCampaign2 = null;
  campaignLeadsPage2 = 1;
  campaignLeadsTotal2 = 0;
  renderCampaignDetailHeader2();
  renderCampaignLeadsPlaceholder2("Pehle right side se koi campaign select karo.");
}

async function populateCampaignBranchFilter2() {
  try {
    await ensureBranchesLoaded();
    const sel = document.querySelector("#campaignBranchFilter2");
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = `<option value="">Sab Branches</option>` + (branchesCache || []).map(b => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join("");
    sel.value = current;
  } catch (e) {
    console.error("Load branches for campaign filter failed:", e);
  }
}

async function downloadCampaignsExport2() {
  const statusEl = document.querySelector("#campaignImportStatus2");
  try {
    const params = currentCampaignFilters2();
    const response = await API.export.entity("campaigns", params);
    if (!response.ok) {
      const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : await response.text();
      throw new Error(data.error || data.message || `HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const today = new Date().toISOString().split("T")[0];
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `campaigns-export-${today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Campaigns export downloaded successfully", "success");
    if (statusEl) statusEl.textContent = `Export downloaded (filters: ${JSON.stringify(params) || "none"}).`;
  } catch (e) {
    console.error("Campaigns export error:", e);
    toast(e.message, "error");
    if (statusEl) statusEl.textContent = `Export failed: ${e.message}`;
  }
}

async function downloadCampaignLeadsExport2() {
  if (!selectedCampaign2) { toast("Pehle koi campaign select karo", "error"); return; }
  try {
    const params = { campaign_id: selectedCampaign2.id };
    const search = document.querySelector("#campaignLeadSearch2")?.value?.trim();
    const status = document.querySelector("#campaignLeadStatus2")?.value || "";
    const dateFrom = document.querySelector("#campaignLeadDateFrom2")?.value || "";
    const dateTo = document.querySelector("#campaignLeadDateTo2")?.value || "";
    if (search) params.search = search;
    if (status) params.status = status;
    if (dateFrom) params.date_from = dateFrom;
    if (dateTo) params.date_to = dateTo;
    const response = await API.export.entity("leads", params);
    if (!response.ok) {
      const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : await response.text();
      throw new Error(data.error || data.message || `HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const today = new Date().toISOString().split("T")[0];
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `campaign-leads-${today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Campaign leads export downloaded", "success");
  } catch (e) {
    console.error("Campaign leads export error:", e);
    toast(e.message, "error");
  }
}

registerModalAction("createCampaignManaged", async () => {
  try {
    const created = await API.campaigns.create({
      name: document.querySelector("#newCName2").value,
      branch_id: document.querySelector("#newCampaignBranch2")?.value || null
    });
    closeModal();
    toast("Campaign created", "success");
    await loadCampaigns2();
    if (created?.id) selectCampaign2(created.id);
  } catch (err) {
    console.error("Create campaign error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("saveCampaignManaged", async (id) => {
  try {
    await API.campaigns.update(id, {
      name: document.querySelector("#editCName2").value,
      status: document.querySelector("#editCStatus2").value,
      branch_id: document.querySelector("#editCampaignBranch2")?.value || null
    });
    closeModal();
    await loadCampaigns2();
    toast("Campaign updated", "success");
  } catch (err) {
    console.error("Update campaign error:", err);
    toast(err.message, "error");
  }
});

window.ViewControllers.campaignsView = {
  init() {
    const addBtn = document.querySelector("#addCampaignBtn2");
    if (addBtn && !hasPermission("manage_campaigns")) addBtn.style.display = "none";
    const importPanel = document.querySelector("#campaignImportPanel2");
    if (importPanel && !hasPermission("import_campaigns")) importPanel.style.display = "none";
    const exportLeadsBtn = document.querySelector("#btnExportCampaignLeads2");
    if (exportLeadsBtn && !hasPermission("export_leads")) exportLeadsBtn.style.display = "none";

    ["#campaignSearch2", "#campaignDateFrom2", "#campaignDateTo2"].forEach(sel => {
      const el = document.querySelector(sel);
      el?.addEventListener("input", loadCampaigns2);
      el?.addEventListener("change", loadCampaigns2);
    });

    document.querySelector("#campaignResetFilters2")?.addEventListener("click", () => {
      const s = document.querySelector("#campaignSearch2"); if (s) s.value = "";
      const df = document.querySelector("#campaignDateFrom2"); if (df) df.value = "";
      const dt = document.querySelector("#campaignDateTo2"); if (dt) dt.value = "";
      loadCampaigns2();
    });

    ["#campaignLeadSearch2", "#campaignLeadStatus2", "#campaignLeadDateFrom2", "#campaignLeadDateTo2"].forEach(sel => {
      const el = document.querySelector(sel);
      el?.addEventListener("input", () => { campaignLeadsPage2 = 1; loadCampaignLeads2(); });
      el?.addEventListener("change", () => { campaignLeadsPage2 = 1; loadCampaignLeads2(); });
    });

    document.querySelector("#campaignLeadReset2")?.addEventListener("click", () => {
      const s = document.querySelector("#campaignLeadSearch2"); if (s) s.value = "";
      const st = document.querySelector("#campaignLeadStatus2"); if (st) st.value = "";
      const df = document.querySelector("#campaignLeadDateFrom2"); if (df) df.value = "";
      const dt = document.querySelector("#campaignLeadDateTo2"); if (dt) dt.value = "";
      campaignLeadsPage2 = 1;
      loadCampaignLeads2();
    });

    document.querySelector("#campaignLeadsPrev2")?.addEventListener("click", () => {
      if (campaignLeadsPage2 > 1) { campaignLeadsPage2--; loadCampaignLeads2(); }
    });
    document.querySelector("#campaignLeadsNext2")?.addEventListener("click", () => {
      campaignLeadsPage2++; loadCampaignLeads2();
    });

    exportLeadsBtn?.addEventListener("click", downloadCampaignLeadsExport2);

    document.querySelector("#btnImportCampaigns2")?.addEventListener("click", async () => {
      const input = document.querySelector("#campaignImportFile2");
      const statusEl = document.querySelector("#campaignImportStatus2");
      const file = input?.files?.[0];
      if (!file) { toast("Pehle CSV/Excel file select karo", "error"); return; }
      try {
        if (statusEl) statusEl.textContent = "Import ho raha hai...";
        const result = await API.campaigns.importFile(file);
        if (statusEl) statusEl.textContent = result.message || `${result.imported} campaigns imported.`;
        toast(result.message || "Campaigns imported", "success");
        input.value = "";
        loadCampaigns2();
      } catch (e) {
        console.error("Campaigns import error:", e);
        toast(e.message, "error");
        if (statusEl) statusEl.textContent = `Import failed: ${e.message}`;
      }
    });

    document.querySelector("#campaignTable2")?.addEventListener("click", async e => {
      const btn = e.target.closest("button");

      if (btn?.dataset.campaign2Edit) {
        await ensureBranchesLoaded();
        const data = JSON.parse(btn.dataset.campaign2Edit);
        openModal("Edit Campaign", `
          <label class="field"><span>Name</span><input id="editCName2" value="${escapeHtml(data.name)}"></label>
          <label class="field"><span>Status</span>
            <select id="editCStatus2">
              <option value="active" ${data.status === "active" ? "selected" : ""}>Active</option>
              <option value="paused" ${data.status === "paused" ? "selected" : ""}>Paused</option>
              <option value="archived" ${data.status === "archived" ? "selected" : ""}>Archived</option>
            </select>
          </label>
          <label class="field"><span>Branch</span>
            <select id="editCampaignBranch2">${renderBranchOptions(data.branch_id || "", "Global / No Branch")}</select>
          </label>
        `, `<button class="primary" data-action="saveCampaignManaged" data-id="${data.id}">Save</button>`);
        return;
      }

      if (btn?.dataset.campaign2Delete) {
        if (!confirm("Delete this campaign? Us ke andar ki leads ke campaign link hat jayenge.")) return;
        try {
          const deletedId = btn.dataset.campaign2Delete;
          await API.campaigns.delete(deletedId);
          if (selectedCampaign2?.id === deletedId) clearCampaignDetail2();
          loadCampaigns2();
          toast("Campaign deleted", "success");
        } catch (err) {
          console.error("Delete campaign error:", err);
          toast(err.message, "error");
        }
        return;
      }

      const row = e.target.closest("[data-campaign2-select]");
      if (row) selectCampaign2(row.dataset.campaign2Select);
    });

    addBtn?.addEventListener("click", async () => {
      await ensureBranchesLoaded();
      openModal("Add Campaign", `
        <label class="field"><span>Name</span><input id="newCName2" placeholder="Campaign name"></label>
        <label class="field"><span>Branch</span>
          <select id="newCampaignBranch2">${renderBranchOptions("", "Global / No Branch")}</select>
        </label>
      `, `<button class="primary" data-action="createCampaignManaged">Create</button>`);
    });

    renderCampaignDetailHeader2();
    renderCampaignLeadsPlaceholder2("Pehle right side se koi campaign select karo.");
  },
  async render() {
    await loadCampaigns2();
    if (!selectedCampaign2) renderCampaignLeadsPlaceholder2("Pehle right side se koi campaign select karo.");
  }
};
