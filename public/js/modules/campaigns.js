let campaignsCache2 = [];

function currentCampaignFilters2() {
  const params = {};
  const search = document.querySelector("#campaignSearch2")?.value?.trim();
  const status = document.querySelector("#campaignStatusFilter2")?.value || "";
  const branchId = document.querySelector("#campaignBranchFilter2")?.value || "";
  const dateFrom = document.querySelector("#campaignDateFrom2")?.value || "";
  const dateTo = document.querySelector("#campaignDateTo2")?.value || "";
  if (search) params.search = search;
  if (status) params.status = status;
  if (branchId) params.branch_id = branchId;
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  return params;
}

async function loadCampaigns2() {
  try {
    campaignsCache2 = await API.campaigns.list(currentCampaignFilters2());
    renderCampaigns2();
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
    <tr>
      <td>${escapeHtml(c.name)}</td>
      <td><span class="status-pill ${c.status === "active" ? "converted" : "neutral"}">${escapeHtml(c.status)}</span></td>
      <td>${escapeHtml(c.branch_name || "Global")}</td>
      <td>${formatDate(c.created_at)}</td>
      <td>
        ${canManage ? `<button data-campaign2-edit='${escapeHtml(JSON.stringify({ id: c.id, name: c.name, status: c.status, branch_id: c.branch_id }))}'>Edit</button>` : ""}
        ${canDelete ? `<button class="danger" data-campaign2-delete="${c.id}">Delete</button>` : ""}
        ${!canManage && !canDelete ? `<span class="result-text">—</span>` : ""}
      </td>
    </tr>
  `).join("") : `<tr><td colspan="5" style="text-align:center;color:var(--muted)">Koi campaign nahi mili. Filters reset karke dekho.</td></tr>`;

  const statusEl = document.querySelector("#campaignTableStatus2");
  if (statusEl) statusEl.textContent = `${campaignsCache2.length} campaign(s) dikh rahi hain (filters applied). Export mein bhi yahi filters jayenge.`;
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

registerModalAction("createCampaignManaged", async () => {
  try {
    await API.campaigns.create({
      name: document.querySelector("#newCName2").value,
      branch_id: document.querySelector("#newCampaignBranch2")?.value || null
    });
    closeModal();
    loadCampaigns2();
    toast("Campaign created", "success");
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
    loadCampaigns2();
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
    const exportBtn = document.querySelector("#btnExportCampaigns2");
    if (exportBtn && !hasPermission("export_campaigns")) exportBtn.style.display = "none";
    const importPanel = document.querySelector("#campaignImportPanel2");
    if (importPanel && !hasPermission("import_campaigns")) importPanel.style.display = "none";

    ["#campaignSearch2", "#campaignStatusFilter2", "#campaignBranchFilter2", "#campaignDateFrom2", "#campaignDateTo2"].forEach(sel => {
      const el = document.querySelector(sel);
      el?.addEventListener("input", loadCampaigns2);
      el?.addEventListener("change", loadCampaigns2);
    });

    document.querySelector("#campaignResetFilters2")?.addEventListener("click", () => {
      const s = document.querySelector("#campaignSearch2"); if (s) s.value = "";
      const st = document.querySelector("#campaignStatusFilter2"); if (st) st.value = "";
      const br = document.querySelector("#campaignBranchFilter2"); if (br) br.value = "";
      const df = document.querySelector("#campaignDateFrom2"); if (df) df.value = "";
      const dt = document.querySelector("#campaignDateTo2"); if (dt) dt.value = "";
      loadCampaigns2();
    });

    exportBtn?.addEventListener("click", downloadCampaignsExport2);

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
      if (!btn) return;

      if (btn.dataset.campaign2Edit) {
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
      }

      if (btn.dataset.campaign2Delete) {
        if (!confirm("Delete this campaign?")) return;
        try {
          await API.campaigns.delete(btn.dataset.campaign2Delete);
          loadCampaigns2();
          toast("Campaign deleted", "success");
        } catch (err) {
          console.error("Delete campaign error:", err);
          toast(err.message, "error");
        }
      }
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
  },
  async render() {
    await populateCampaignBranchFilter2();
    loadCampaigns2();
  }
};
