let campaignsCache2 = [];
let campaignLeadsPage2 = 1;
let campaignLeadsTotal2 = 0;
const campaignLeadsLimit2 = 20;

function currentCampaignFilters2() {
  const params = {};
  const search = document.querySelector("#campaignSearch2")?.value?.trim();
  const status = document.querySelector("#campaignStatusFilter2")?.value || "";
  const dateFrom = document.querySelector("#campaignDateFrom2")?.value || "";
  const dateTo = document.querySelector("#campaignDateTo2")?.value || "";
  if (search) params.search = search;
  if (status) params.status = status;
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  return params;
}

function currentLeadFilters2() {
  const params = {};
  const campaignId = document.querySelector("#campaignFilterSelect2")?.value || "";
  const assignedTo = document.querySelector("#campaignLeadAgent2")?.value || "";
  const phone = document.querySelector("#campaignLeadPhone2")?.value?.trim();
  const name = document.querySelector("#campaignLeadName2")?.value?.trim();
  const city = document.querySelector("#campaignLeadCity2")?.value?.trim();
  const dateFrom = document.querySelector("#campaignLeadDateFrom2")?.value || "";
  const dateTo = document.querySelector("#campaignLeadDateTo2")?.value || "";
  const minAttempts = document.querySelector("#campaignLeadMinAttempts2")?.value || "";
  const maxAttempts = document.querySelector("#campaignLeadMaxAttempts2")?.value || "";
  if (campaignId) params.campaign_id = campaignId;
  if (assignedTo) params.assigned_to = assignedTo;
  if (phone) params.phone = phone;
  if (name) params.name = name;
  if (city) params.city = city;
  if (minAttempts !== "") params.min_attempts = minAttempts;
  if (maxAttempts !== "") params.max_attempts = maxAttempts;
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  return params;
}

async function populateCampaignFilter2() {
  try {
    const all = await API.campaigns.list();
    const sel = document.querySelector("#campaignFilterSelect2");
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = `<option value="">All Campaigns</option>` + (all || []).map(c =>
      `<option value="${c.id}">${escapeHtml(c.name)} (${c.lead_count ?? 0} leads)</option>`
    ).join("");
    if (current && (all || []).some(c => c.id === current)) sel.value = current;
  } catch (e) {
    console.error("Campaign filter options load failed:", e);
  }
}

function populateLeadAgents2(agents) {
  const sel = document.querySelector("#campaignLeadAgent2");
  if (!sel || !Array.isArray(agents)) return;
  const current = sel.value;
  sel.innerHTML = `<option value="">All Agents</option>` + agents.map(a =>
    `<option value="${a.id}">${escapeHtml(a.name)}</option>`
  ).join("");
  if (current && agents.some(a => a.id === current)) sel.value = current;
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
      <td><strong>${escapeHtml(c.name)}</strong></td>
      <td><span class="status-pill ${c.status === "active" ? "converted" : "neutral"}">${escapeHtml(c.status)}</span></td>
      <td>${escapeHtml(c.branch_name || "Global")}</td>
      <td><strong>${c.lead_count ?? 0}</strong></td>
      <td>${formatDate(c.created_at)}</td>
      <td>
        ${canManage ? `<button data-campaign2-edit='${escapeHtml(JSON.stringify({ id: c.id, name: c.name, status: c.status, branch_id: c.branch_id }))}'>Edit</button>` : ""}
        ${canDelete ? `<button class="danger" data-campaign2-delete="${c.id}">Delete</button>` : ""}
        ${!canManage && !canDelete ? `<span class="result-text">—</span>` : ""}
      </td>
    </tr>
  `).join("") : `<tr><td colspan="6" style="text-align:center;color:var(--muted)">Koi campaign nahi mili. Filters reset karke dekho.</td></tr>`;

  const statusEl = document.querySelector("#campaignTableStatus2");
  if (statusEl) statusEl.textContent = `${campaignsCache2.length} campaign(s)/sheet(s) dikh rahi hain.`;
}

async function loadCampaignLeads2() {
  const tbody = document.querySelector("#campaignLeadsTable2");
  if (!tbody) return;
  try {
    const params = { ...currentLeadFilters2(), page: campaignLeadsPage2, limit: campaignLeadsLimit2 };
    const data = await API.campaigns.allLeads(params);
    populateLeadAgents2(data.agents);
    campaignLeadsTotal2 = data.total || 0;
    const totalPages = Math.max(1, Math.ceil(campaignLeadsTotal2 / campaignLeadsLimit2));
    if (campaignLeadsPage2 > totalPages) {
      campaignLeadsPage2 = totalPages;
      return loadCampaignLeads2();
    }

    tbody.innerHTML = (data.rows || []).length ? data.rows.map(l => `
      <tr>
        <td>${escapeHtml(l.phone || "—")}</td>
        <td>${escapeHtml(l.name || "—")}</td>
        <td>${escapeHtml(l.campaign_name || "—")}</td>
        <td>${escapeHtml(l.city || "—")}</td>
        <td><span class="status-pill">${escapeHtml(l.status || "—")}</span></td>
        <td>${escapeHtml(l.assigned_name || "—")}</td>
        <td>${l.attempts ?? 0}</td>
        <td>${formatDate(l.created_at)}</td>
      </tr>
    `).join("") : `<tr><td colspan="8" style="text-align:center;color:var(--muted)">Koi lead nahi mili. Filters reset karke dekho.</td></tr>`;

    const metaEl = document.querySelector("#campaignLeadsMeta2");
    if (metaEl) {
      const campaignId = params.campaign_id;
      const campaignName = campaignId ? (data.campaign?.name || "") : "";
      metaEl.textContent = campaignId
        ? `${campaignName} ki ${campaignLeadsTotal2} lead(s) dikh rahi hain (filters applied).`
        : `All campaigns ki kul ${campaignLeadsTotal2} lead(s) dikh rahi hain (filters applied).`;
    }

    const pageEl = document.querySelector("#campaignLeadsPageStatus2");
    if (pageEl) pageEl.textContent = `Page ${campaignLeadsPage2} / ${totalPages} — ${campaignLeadsTotal2} lead(s)`;
    const prevBtn = document.querySelector("#campaignLeadsPrev2");
    const nextBtn = document.querySelector("#campaignLeadsNext2");
    if (prevBtn) prevBtn.disabled = campaignLeadsPage2 <= 1;
    if (nextBtn) nextBtn.disabled = campaignLeadsPage2 >= totalPages;
  } catch (e) {
    console.error("Load campaign leads error:", e);
    toast(e.message, "error");
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted)">Leads load nahi hui: ${escapeHtml(e.message)}</td></tr>`;
  }
}

async function refreshCampaignsView2() {
  await populateCampaignFilter2();
  await loadCampaigns2();
  await loadCampaignLeads2();
}

async function downloadCampaignLeadsExport2() {
  try {
    const params = currentLeadFilters2();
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
    toast("Leads export downloaded (filtered)", "success");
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
    await refreshCampaignsView2();
    if (created?.id) {
      const sel = document.querySelector("#campaignFilterSelect2");
      if (sel) sel.value = created.id;
      campaignLeadsPage2 = 1;
      await loadCampaignLeads2();
    }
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
    await refreshCampaignsView2();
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

    ["#campaignSearch2", "#campaignStatusFilter2", "#campaignDateFrom2", "#campaignDateTo2"].forEach(sel => {
      const el = document.querySelector(sel);
      el?.addEventListener("input", loadCampaigns2);
      el?.addEventListener("change", loadCampaigns2);
    });

    document.querySelector("#campaignResetFilters2")?.addEventListener("click", () => {
      const s = document.querySelector("#campaignSearch2"); if (s) s.value = "";
      const st = document.querySelector("#campaignStatusFilter2"); if (st) st.value = "";
      const df = document.querySelector("#campaignDateFrom2"); if (df) df.value = "";
      const dt = document.querySelector("#campaignDateTo2"); if (dt) dt.value = "";
      loadCampaigns2();
    });

    ["#campaignLeadPhone2", "#campaignLeadName2", "#campaignLeadCity2", "#campaignLeadAgent2", "#campaignFilterSelect2", "#campaignLeadDateFrom2", "#campaignLeadDateTo2", "#campaignLeadMinAttempts2", "#campaignLeadMaxAttempts2"].forEach(sel => {
      const el = document.querySelector(sel);
      el?.addEventListener("input", () => { campaignLeadsPage2 = 1; loadCampaignLeads2(); });
      el?.addEventListener("change", () => { campaignLeadsPage2 = 1; loadCampaignLeads2(); });
    });

    document.querySelector("#campaignLeadReset2")?.addEventListener("click", () => {
      ["#campaignLeadPhone2", "#campaignLeadName2", "#campaignLeadCity2", "#campaignLeadDateFrom2", "#campaignLeadDateTo2", "#campaignLeadMinAttempts2", "#campaignLeadMaxAttempts2"].forEach(sel => {
        const el = document.querySelector(sel); if (el) el.value = "";
      });
      const c = document.querySelector("#campaignFilterSelect2"); if (c) c.value = "";
      const ag = document.querySelector("#campaignLeadAgent2"); if (ag) ag.value = "";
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
        await refreshCampaignsView2();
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
        return;
      }

      if (btn.dataset.campaign2Delete) {
        if (!confirm("Delete this campaign? Us ki leads ke campaign link hat jayenge.")) return;
        try {
          const deletedId = btn.dataset.campaign2Delete;
          await API.campaigns.delete(deletedId);
          const sel = document.querySelector("#campaignFilterSelect2");
          if (sel && sel.value === deletedId) sel.value = "";
          campaignLeadsPage2 = 1;
          await refreshCampaignsView2();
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
    await refreshCampaignsView2();
  }
};
