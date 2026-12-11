let offerLocations = [];
let categoryLocations = [];
let categoryLocationsRequestSequence = 0;
let selectedOfferLocation = null;
let selectedBulkLocations = new Map();
let currentLocationOffers = [];
let editingOfferId = null;
let offerLocationSearchTimer = null;
let offerLocationSearchSequence = 0;

function offerLocationKey(area) {
  return JSON.stringify([
    String(area.building || "").trim().toLowerCase(),
    String(area.zone_name || "").trim().toLowerCase(),
    String(area.location_category || "").trim().toLowerCase()
  ]);
}

function offerAreaLabel(area) {
  return [
    area.building,
    area.zone_name,
    area.emirate,
    area.zone_id ? `Zone ID: ${area.zone_id}` : "",
    area.location_category ? `Category: ${area.location_category}` : ""
  ].filter(Boolean).join(" — ");
}

function renderOfferLocations(locations) {
  const results = document.querySelector("#offerLocationResults");
  offerLocations = locations;
  if (!locations.length) {
    results.innerHTML = '<div class="search-result-item">No matching saved locations found.</div>';
    results.style.display = "block";
    return;
  }
  results.innerHTML = locations.map((area, index) => `
    <div class="offer-location-result-row">
      <button type="button" class="search-result-item" data-location-index="${index}">
        <strong>${escapeHtml(area.building || "Unnamed building")}</strong>
        <span>${escapeHtml([area.zone_name, area.emirate, area.zone_id ? `Zone ID: ${area.zone_id}` : ""].filter(Boolean).join(" — "))}</span>
        <span>${escapeHtml([area.location_category || "No category", area.area_type, area.retail_4_regions, area.retail_16_areas].filter(Boolean).join(" · "))}</span>
      </button>
      <button type="button" class="offer-bulk-toggle" data-bulk-location-index="${index}">
        ${selectedBulkLocations.has(area.id) ? "Remove from bulk" : "Add to bulk"}
      </button>
    </div>
  `).join("");
  results.style.display = "block";
  renderBulkSelection();
}

function renderBulkSelection() {
  const container = document.querySelector("#offerBulkSelection");
  const locations = Array.from(selectedBulkLocations.values());
  if (!locations.length) {
    container.style.display = "none";
    container.innerHTML = "";
    if (!editingOfferId) {
      document.querySelector("#offerEditorTitle").textContent = "Add offer";
      document.querySelector("#saveOfferBtn").textContent = "Save offer";
    }
    return;
  }
  container.style.display = "block";
  if (!editingOfferId) {
    document.querySelector("#offerEditorTitle").textContent = `Assign offer to ${locations.length} locations`;
    document.querySelector("#saveOfferBtn").textContent = `Assign to ${locations.length} locations`;
  }
  container.innerHTML = `
    <strong>${locations.length} location(s) selected for bulk assignment.</strong>
    <button type="button" id="clearOfferBulkSelection">Clear selection</button>
    <ul>${locations.map(location => `<li>${escapeHtml(offerAreaLabel(location))}</li>`).join("")}</ul>
  `;
}

function clearOfferForm() {
  editingOfferId = null;
  document.querySelector("#offerEditorTitle").textContent = "Add offer";
  document.querySelector("#saveOfferBtn").textContent = "Save offer";
  document.querySelector("#offerNameInput").value = "";
  document.querySelector("#offerPriceInput").value = "";
  document.querySelector("#offerDescriptionInput").value = "";
  document.querySelector("#offerDiscountInput").value = "";
  document.querySelector("#offerValidFromInput").value = "";
  document.querySelector("#offerValidToInput").value = "";
  document.querySelector("#offerActiveInput").checked = true;
  if (selectedBulkLocations.size) renderBulkSelection();
}

function renderOfferList() {
  const container = document.querySelector("#offerList");
  if (!currentLocationOffers.length) {
    container.innerHTML = '<p class="result-text">No offers have been added for this location yet.</p>';
    return;
  }
  container.innerHTML = `
    <table>
      <thead><tr><th>Offer</th><th>Price</th><th>Discount</th><th>Validity</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${currentLocationOffers.map((offer, index) => `
        <tr>
          <td><strong>${escapeHtml(offer.offer_name)}</strong>${offer.description ? `<div class="result-text">${escapeHtml(offer.description)}</div>` : ""}</td>
          <td>${offer.price === null || offer.price === "" ? "—" : escapeHtml(offer.price)}</td>
          <td>${escapeHtml(offer.discount_details || "—")}</td>
          <td>${escapeHtml([offer.valid_from, offer.valid_to].filter(Boolean).join(" to ") || "No date limit")}</td>
          <td>${offer.active ? "Active" : "Inactive"}</td>
          <td>
            <button type="button" data-edit-offer="${index}">Edit</button>
            <button type="button" data-delete-offer="${index}">Delete</button>
          </td>
        </tr>
      `).join("")}</tbody>
    </table>
  `;
}

function renderCatalogTable(containerSelector, rows, type) {
  const container = document.querySelector(containerSelector);
  if (!rows.length) {
    container.innerHTML = `<p class="result-text">No ${type} records imported yet.</p>`;
    return;
  }
  if (type === "package") {
    container.innerHTML = `
      <table>
        <thead><tr><th>Package</th><th>Code</th><th>Price</th><th>Discounts</th><th>Locations</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>${rows.map(row => `
          <tr>
            <td><strong>${escapeHtml(row.package_name)}</strong>${row.description ? `<div class="result-text">${escapeHtml(row.description)}</div>` : ""}</td>
            <td>${escapeHtml(row.package_code || "—")}</td>
            <td>${row.price === null ? "—" : escapeHtml(row.price)}</td>
            <td>${escapeHtml(row.discount_count)}</td>
            <td>${escapeHtml(row.location_count)}</td>
            <td>${row.active ? "Active" : "Draft"}</td>
            <td><button type="button" data-edit-package="${escapeHtml(row.id)}">Edit</button>
              <button type="button" data-toggle-package="${escapeHtml(row.id)}" data-active="${row.active}">${row.active ? "Move to Draft" : "Publish"}</button>
              <button type="button" data-delete-package="${escapeHtml(row.id)}">Delete</button></td>
          </tr>
        `).join("")}</tbody>
      </table>
    `;
    return;
  }
  if (type === "offer") {
    container.innerHTML = `
      <table>
        <thead><tr><th>Offer</th><th>Code</th><th>Description</th><th>Validity</th><th>Feeds</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>${rows.map(row => `
          <tr><td><strong>${escapeHtml(row.offer_name)}</strong></td>
            <td>${escapeHtml(row.offer_code || "—")}</td>
            <td>${escapeHtml(row.description || "—")}</td>
            <td>${escapeHtml([row.valid_from, row.valid_to].filter(Boolean).join(" to ") || "No date limit")}</td>
            <td>${escapeHtml(row.feed_count ?? 0)}</td>
            <td>${row.active ? "Active" : "Draft"}</td>
            <td><button type="button" data-edit-catalog-offer="${escapeHtml(row.id)}">Edit</button>
              <button type="button" data-toggle-catalog-offer="${escapeHtml(row.id)}" data-active="${row.active}">${row.active ? "Move to Draft" : "Publish"}</button>
              <button type="button" data-delete-catalog-offer="${escapeHtml(row.id)}">Delete</button></td></tr>
        `).join("")}</tbody>
      </table>`;
    return;
  }
  container.innerHTML = `
    <table>
      <thead><tr><th>Discount</th><th>Code</th><th>Details</th><th>Packages</th><th>Offers</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows.map(row => `
        <tr>
          <td><strong>${escapeHtml(row.discount_name)}</strong>${row.valid_from || row.valid_to ? `<div class="result-text">${escapeHtml([row.valid_from, row.valid_to].filter(Boolean).join(" to "))}</div>` : ""}</td>
          <td>${escapeHtml(row.discount_code || "—")}</td>
          <td>${escapeHtml(row.discount_details || "—")}</td>
          <td>${escapeHtml(row.package_count)}</td>
          <td>${escapeHtml(row.offer_count)}</td>
          <td>${row.active ? "Active" : "Draft"}</td>
          <td><button type="button" data-edit-discount="${escapeHtml(row.id)}">Edit</button>
            <button type="button" data-toggle-discount="${escapeHtml(row.id)}" data-active="${row.active}">${row.active ? "Move to Draft" : "Publish"}</button>
            <button type="button" data-delete-discount="${escapeHtml(row.id)}">Delete</button></td>
        </tr>
      `).join("")}</tbody>
    </table>
  `;
}

async function loadOfferCatalog() {
  const statuses = ["#packageCatalogStatus", "#offersCatalogStatus", "#discountCatalogStatus"]
    .map(selector => document.querySelector(selector)).filter(Boolean);
  statuses.forEach(status => status.textContent = "Loading catalog...");
  try {
    const catalog = await API.offers.catalog();
    renderCatalogTable("#packageCatalogTable", catalog.packages, "package");
    renderCatalogTable("#discountCatalogTable", catalog.discounts, "discount");
    renderCatalogTable("#offersCatalogTable", catalog.offers || [], "offer");
    const counts = `${catalog.packages.length} packages, ${(catalog.offers || []).length} offers, ${catalog.discounts.length} discounts`;
    statuses.forEach(status => status.textContent = counts);
  } catch (error) {
    statuses.forEach(status => status.textContent = `Could not load catalog: ${error.message}`);
    toast(error.message, "error");
  }
}

async function loadOffersForManagement() {
  if (!selectedOfferLocation && !selectedBulkLocations.size) return;
  const listPanel = document.querySelector("#offerListPanel");
  const editorPanel = document.querySelector("#offerEditorPanel");
  const importPanel = document.querySelector("#offerImportPanel");
  if (listPanel) listPanel.style.display = selectedOfferLocation ? "" : "none";
  if (editorPanel) editorPanel.style.display = "";
  if (importPanel) importPanel.style.display = "";
  if (!selectedOfferLocation) return;
  document.querySelector("#offerList").innerHTML = '<p class="result-text">Loading offers...</p>';
  try {
    currentLocationOffers = await API.offers.manage(
      selectedOfferLocation.building,
      selectedOfferLocation.zone_name || "",
      selectedOfferLocation.location_category || ""
    );
    renderOfferList();
  } catch (error) {
    document.querySelector("#offerList").innerHTML = `<p class="result-text">${escapeHtml(error.message)}</p>`;
    toast(error.message, "error");
  }
}

function editOffer(offer) {
  editingOfferId = offer.id;
  document.querySelector("#offerEditorTitle").textContent = "Edit offer";
  document.querySelector("#saveOfferBtn").textContent = "Save changes";
  document.querySelector("#offerNameInput").value = offer.offer_name || "";
  document.querySelector("#offerPriceInput").value = offer.price ?? "";
  document.querySelector("#offerDescriptionInput").value = offer.description || "";
  document.querySelector("#offerDiscountInput").value = offer.discount_details || "";
  document.querySelector("#offerValidFromInput").value = offer.valid_from ? String(offer.valid_from).slice(0, 10) : "";
  document.querySelector("#offerValidToInput").value = offer.valid_to ? String(offer.valid_to).slice(0, 10) : "";
  document.querySelector("#offerActiveInput").checked = !!offer.active;
  document.querySelector("#offerEditorPanel").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function saveOffer() {
  const bulkLocations = Array.from(selectedBulkLocations.values());
  if (!selectedOfferLocation && !bulkLocations.length) {
    toast("Select a location before saving an offer", "error");
    return;
  }
  const offerName = document.querySelector("#offerNameInput").value.trim();
  if (!offerName) {
    toast("Offer/package name is required", "error");
    document.querySelector("#offerNameInput").focus();
    return;
  }
  const payload = {
    offer_name: offerName,
    price: document.querySelector("#offerPriceInput").value || null,
    description: document.querySelector("#offerDescriptionInput").value.trim(),
    discount_details: document.querySelector("#offerDiscountInput").value.trim(),
    valid_from: document.querySelector("#offerValidFromInput").value || null,
    valid_to: document.querySelector("#offerValidToInput").value || null,
    active: document.querySelector("#offerActiveInput").checked
  };
  try {
    if (bulkLocations.length) {
      if (editingOfferId) {
        toast("Finish or cancel the current offer edit before bulk assigning", "error");
        return;
      }
      if (document.querySelector("#offerZoneLevelInput").checked) {
        toast("Turn off whole-zone assignment when using a selected-location bulk assignment", "error");
        return;
      }
      const result = await API.offers.bulk({
        ...payload,
        location_ids: bulkLocations.map(location => location.id)
      });
      selectedBulkLocations.clear();
      renderBulkSelection();
      clearOfferForm();
      toast(`Offer assigned to ${result.assigned} locations`, "success");
      loadAllFeeds();
      if (selectedOfferLocation) await loadOffersForManagement();
      return;
    }

    payload.building = selectedOfferLocation.building;
    payload.zone_name = selectedOfferLocation.zone_name || "";
    payload.location_category = selectedOfferLocation.location_category || "";
    if (editingOfferId) {
      await API.offers.update(editingOfferId, payload);
      toast("Offer updated", "success");
    } else {
      await API.offers.create(payload);
      toast("Offer added", "success");
    }
    clearOfferForm();
    await loadOffersForManagement();
    loadAllFeeds();
  } catch (error) {
    toast(error.message, "error");
  }
}

async function importOffersFiles(files) {
  const input = document.querySelector("#offerImportFile");
  const status = document.querySelector("#offerImportStatus");
  const outcomes = [];
  let successfulImports = 0;
  let firstImportedLocation = null;
  let firstImportedOfferLocation = null;
  input.disabled = true;
  status.textContent = `Importing ${files.length} file(s)...`;

  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    status.textContent = `Importing file ${index + 1} of ${files.length}: ${file.name}...`;
    try {
      const result = await API.offers.importFile(file);
      successfulImports++;
      if (!firstImportedLocation) firstImportedLocation = result.firstLocation;
      if (!firstImportedOfferLocation) firstImportedOfferLocation = result.firstOfferLocation;
      const sheetSummary = result.sheets.map(sheet =>
        `${sheet.name}: ${sheet.type} (${sheet.rows} row(s))`
      ).join("; ");
      outcomes.push(
        `${file.name}: ${sheetSummary || "No classified worksheets"}; ` +
        `${result.locations.created} locations added, ${result.locations.updated} updated; ` +
        `${result.packages.created} packages added, ${result.packages.updated} updated; ` +
        `${result.discounts.created} discounts added, ${result.discounts.updated} updated; ` +
        `${result.assignments.linked} location-package links processed, ` +
        `${result.assignments.unmatched} unmatched location link(s), ` +
        `${result.unlinkedDiscounts} discount(s) waiting for a matching package/location.` +
        (result.warnings.length ? ` Warnings: ${result.warnings.slice(0, 5).join("; ")}` : "")
      );
    } catch (error) {
      outcomes.push(`${file.name}: Import failed — ${error.message}`);
    }
    status.textContent = [
      ...outcomes,
      index + 1 < files.length ? `Importing file ${index + 2} of ${files.length}...` : ""
    ].filter(Boolean).join("\n");
  }

  status.textContent = outcomes.join("\n");
  input.disabled = false;
  input.value = "";
  if (successfulImports) {
    await loadOfferCatalog();
    loadLocationManagement();
    loadAllFeeds(1);
  }
  const displayLocation = firstImportedOfferLocation || firstImportedLocation || selectedOfferLocation;
  if (successfulImports && displayLocation) {
    selectedOfferLocation = displayLocation;
    document.querySelector("#offerLocationSearch").value = displayLocation.building;
    document.querySelector("#offerSelectedLocation").textContent = `Selected: ${offerAreaLabel(displayLocation)}`;
    document.querySelector("#offerLocationResults").style.display = "none";
    await loadOffersForManagement();
    outcomes.push(`Showing offers for: ${offerAreaLabel(displayLocation)}`);
  }
  status.textContent = outcomes.join("\n");

  const failedImports = files.length - successfulImports;
  if (failedImports) {
    toast(`${successfulImports} file(s) imported; ${failedImports} failed. See details below.`, "error");
  } else {
    toast(`${successfulImports} file(s) imported successfully.`, "success");
  }
}

function downloadOffersTemplate(event) {
  event.preventDefault();
  const header = "building,zone_name,location_category,ga_id,area_type,emirate,zone_id,retail_4_regions,retail_16_areas,latitude,longitude,residential_units,taawun_project_code,taawun_project_name,zone_type,sub_zone,pis_area,offer_name,description,price,discount_details,valid_from,valid_to,active\r\n";
  const blob = new Blob([header], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "location-offers-template.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function downloadLocationTemplate(event) {
  event.preventDefault();
  const header = "building,zone_name,location_category,ga_id,area_type,emirate,zone_id,retail_4_regions,retail_16_areas,latitude,longitude,residential_units,taawun_project_code,taawun_project_name,zone_type,sub_zone,pis_area\r\n";
  const blob = new Blob([header], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "locations-only-template.csv";
  link.click();
  URL.revokeObjectURL(url);
}

async function loadLocationsByCategory(selectedCategory = "", page = 1) {
  const categoryFilter = document.querySelector("#locationCategoryFilter");
  const browser = document.querySelector("#locationCategoryBrowser");
  if (!categoryFilter || !browser) return;
  const requestId = ++categoryLocationsRequestSequence;
  try {
    const data = await API.offers.locationsByCategory(selectedCategory, page);
    if (requestId !== categoryLocationsRequestSequence) return;
    const categories = Array.isArray(data) ? data : (data?.categories || []);
    categoryFilter.innerHTML = '<option value="">All categories</option>' +
      categories.map(c => `<option value="${escapeHtml(c.category)}">${escapeHtml(c.category)} (${c.location_count})</option>`).join("");
    categoryFilter.value = selectedCategory;
    browser.style.display = categories.length ? "block" : "none";
    renderLocationCategoryBrowser(
      categories,
      selectedCategory,
      data.locations || [],
      data.page || 1,
      data.pageSize || 20,
      data.totalPages || 0
    );
  } catch (error) {
    if (requestId !== categoryLocationsRequestSequence) return;
    console.error("Load locations by category error:", error);
    browser.style.display = "block";
    browser.textContent = `Could not load locations: ${error.message}`;
  }
}

function renderLocationCategoryBrowser(categories, selectedCategory, locations = [], page = 1, pageSize = 20, totalPages = 0) {
  const browser = document.querySelector("#locationCategoryBrowser");
  if (!browser) return;
  const category = categories.find(item => item.category === selectedCategory);
  if (!selectedCategory) {
    categoryLocations = [];
    browser.innerHTML = '<p class="result-text">Choose a category to browse 20 locations per page. Use Search location to find any location.</p>';
    return;
  }
  if (!category) {
    categoryLocations = [];
    browser.innerHTML = '<p class="result-text">No locations found.</p>';
    return;
  }
  categoryLocations = locations;
  browser.innerHTML = `
    <div style="margin-bottom:8px;">
      <div style="font-weight:700;margin-bottom:4px;">
        ${escapeHtml(category.category)}
        <span style="font-weight:normal;font-size:12px;opacity:0.7;">(${category.location_count} locations)</span>
      </div>
      <p class="result-text">Showing ${category.location_count ? (page - 1) * pageSize + 1 : 0}–${Math.min(page * pageSize, category.location_count)} of ${category.location_count} locations.</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${locations.map((loc, index) => `
          <button type="button" class="category-location-chip" data-category-location-index="${index}" style="padding:6px 10px;border:1px solid var(--border);border-radius:4px;background:var(--panel);cursor:pointer;font-size:12px;">
            ${escapeHtml(loc.building)}${loc.zone_name ? `<br><small style="opacity:0.7;">${escapeHtml(loc.zone_name)}</small>` : ""}
          </button>
        `).join("")}
      </div>
      <div id="offerCategoryPagination" class="pagination"></div>
    </div>
  `;

  if (totalPages > 1) {
    renderPagination("#offerCategoryPagination", page, totalPages, nextPage =>
      loadLocationsByCategory(selectedCategory, nextPage)
    );
  }

  browser.querySelectorAll(".category-location-chip").forEach(btn => {
    btn.addEventListener("click", () => {
      const location = categoryLocations[Number(btn.dataset.categoryLocationIndex)];
      if (!location) return;
      const search = document.querySelector("#offerLocationSearch");
      if (search) search.value = location.building;
      const results = document.querySelector("#offerLocationResults");
      if (results) results.style.display = "none";
      selectedOfferLocation = location;
      document.querySelector("#offerSelectedLocation").textContent = `Selected: ${offerAreaLabel(selectedOfferLocation)}`;
      search.value = selectedOfferLocation.building || "";
      clearOfferForm();
      loadOffersForManagement();
    });
  });
}

async function loadPackageTable() {
  const modal = document.querySelector("#modalPackageTable");
  const status = document.querySelector("#packageTableStatus");
  const wrap = document.querySelector("#packageTableWrap");
  if (!status || !wrap) return;
  if (modal) {
    modal.style.display = "flex";
    document.body.style.overflow = "hidden";
  }
  status.textContent = "Loading packages...";
  try {
    const data = await API.offers.offerPackages();
    const rows = Array.isArray(data) ? data : (data?.rows || []);
    renderPackageTable(rows);
    const withPackages = rows.filter(r => r.package_name).length;
    status.textContent = `${rows.length} location(s)${rows.length >= 5000 ? '+ (first 5000)' : ''}, ${withPackages} with package(s) assigned.`;
  } catch (error) {
    status.textContent = `Could not load packages: ${error.message}`;
    toast(error.message, "error");
  }
}

function renderPackageTable(rows) {
  const wrap = document.querySelector("#packageTableWrap");
  if (!wrap) return;
  if (!rows.length) {
    wrap.innerHTML = '<p class="result-text">No locations found.</p>';
    return;
  }
  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Building</th>
          <th>Zone / Area</th>
          <th>Category</th>
          <th>Package / Offer</th>
          <th>Price</th>
          <th>Discount</th>
          <th>Validity</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(row => `
          <tr>
            <td><strong>${escapeHtml(row.building || "—")}</strong></td>
            <td>${escapeHtml(row.zone_name || "—")}</td>
            <td><span style="font-size:11px;text-transform:uppercase;opacity:0.8;">${escapeHtml(row.location_category || "—")}</span></td>
            <td>${row.package_name ? `<strong>${escapeHtml(row.package_name)}</strong>${row.description ? `<div class="result-text" style="font-size:11px;">${escapeHtml(row.description)}</div>` : ""}` : '<span style="opacity:0.5;">No package assigned</span>'}</td>
            <td>${row.price === null || row.price === "" ? "—" : escapeHtml(row.price)}</td>
            <td>${row.discount_details ? escapeHtml(row.discount_details) : '<span style="opacity:0.5;">—</span>'}</td>
            <td>${row.valid_from || row.valid_to ? escapeHtml([row.valid_from, row.valid_to].filter(Boolean).join(" to ")) : '<span style="opacity:0.5;">No limit</span>'}</td>
            <td>${row.active ? '<span style="color:var(--success);font-weight:700;">Active</span>' : row.package_name ? '<span style="color:var(--danger);font-weight:700;">Inactive</span>' : '<span style="opacity:0.5;">—</span>'}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

let linkSelectedLocation = null;
let linkLocationResultsCache = [];
let linkCatalogPackages = [];
let linkCatalogOffers = [];
let linkLocationSearchTimer = null;
let linkLocationSearchSequence = 0;
let locationManagementRows = [];
const selectedLocationIds = new Set();
let catalogRows = { packages: [], discounts: [], offers: [] };
let editingCatalogLocationId = null;
let editingPackageId = null;
let editingDiscountId = null;
let editingCatalogOfferId = null;
let pkgSelectedLocation = null;
let pkgLocationResultsCache = [];
let pkgLocationSearchTimer = null;
let pkgLocationSearchSequence = 0;

function openModalById(modalId) {
  const modal = document.querySelector(`#${modalId}`);
  if (!modal) return;
  modal.style.display = "flex";
  modal.classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeModalById(modalId) {
  const modal = document.querySelector(`#${modalId}`);
  if (!modal) return;
  modal.style.display = "none";
  modal.classList.remove("open");
  document.body.style.overflow = "";
}

function activateOfferTab(tabId) {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".tab-panel").forEach(panel => {
    const active = panel.id === `tabpanel-${tabId}`;
    panel.classList.toggle("active", active);
    panel.hidden = !active;
  });
  if (tabId === "locations") loadLocationManagement();
  if (["packages", "offerCatalog", "discounts"].includes(tabId)) loadOfferCatalog();
}

function clearLinkLocationSelection() {
  linkSelectedLocation = null;
  const hidden = document.querySelector("#linkLocationId");
  if (hidden) hidden.value = "";
  const label = document.querySelector("#linkSelectedLocation");
  if (label) label.textContent = "No location selected — pehle search karke ek location select karein.";
}

function selectLinkLocation(location) {
  if (!location) return;
  linkSelectedLocation = location;
  const hidden = document.querySelector("#linkLocationId");
  if (hidden) hidden.value = location.id || "";
  const select = document.querySelector("#linkLocationSelect");
  if (select) {
    if (![...select.options].some(option => option.value === String(location.id || ""))) {
      select.add(new Option(offerAreaLabel(location), location.id || ""));
    }
    select.value = location.id || "";
  }
  const label = document.querySelector("#linkSelectedLocation");
  if (label) label.textContent = `Selected: ${offerAreaLabel(location)}`;
  const search = document.querySelector("#linkLocationSearch");
  if (search) search.value = location.building || "";
  const results = document.querySelector("#linkLocationResults");
  if (results) results.style.display = "none";
}

function clearPkgLocationSelection() {
  pkgSelectedLocation = null;
  const hidden = document.querySelector("#pkgLocationId");
  if (hidden) hidden.value = "";
  const label = document.querySelector("#pkgSelectedLocation");
  if (label) label.textContent = "No location selected — package sirf catalog mein save hoga.";
}

function selectPkgLocation(location) {
  if (!location) return;
  pkgSelectedLocation = location;
  const hidden = document.querySelector("#pkgLocationId");
  if (hidden) hidden.value = location.id || "";
  const label = document.querySelector("#pkgSelectedLocation");
  if (label) label.textContent = `Selected: ${offerAreaLabel(location)}`;
  const search = document.querySelector("#pkgLocationSearch");
  if (search) search.value = location.building || "";
  const results = document.querySelector("#pkgLocationResults");
  if (results) results.style.display = "none";
}

function renderPkgLocationResults(locations) {
  const results = document.querySelector("#pkgLocationResults");
  if (!results) return;
  pkgLocationResultsCache = locations;
  if (!locations.length) {
    results.innerHTML = '<div class="search-result-item">No matching saved locations. Pehle "Add Location" se ye location add karein.</div>';
    results.style.display = "block";
    return;
  }
  results.innerHTML = locations.map((area, index) => `
    <button type="button" class="search-result-item" data-pkg-location-index="${index}">
      <strong>${escapeHtml(area.building || "Unnamed building")}</strong>
      <span>${escapeHtml([area.zone_name, area.emirate, area.zone_id ? `Zone ID: ${area.zone_id}` : ""].filter(Boolean).join(" — "))}</span>
      <span>${escapeHtml([area.location_category || "No category", area.area_type].filter(Boolean).join(" · "))}</span>
    </button>
  `).join("");
  results.style.display = "block";
}

function renderLinkLocationResults(locations) {
  const results = document.querySelector("#linkLocationResults");
  if (!results) return;
  linkLocationResultsCache = locations;
  const locationSelect = document.querySelector("#linkLocationSelect");
  if (locationSelect) {
    locationSelect.innerHTML = '<option value="">Choose a matching location...</option>' + locations.map(area =>
      `<option value="${escapeHtml(area.id)}">${escapeHtml(offerAreaLabel(area))}</option>`).join("");
  }
  if (!locations.length) {
    results.innerHTML = '<div class="search-result-item">No matching saved locations. Pehle "Add Location" se ye location add karein.</div>';
    results.style.display = "block";
    return;
  }
  results.innerHTML = locations.map((area, index) => `
    <button type="button" class="search-result-item" data-link-location-index="${index}">
      <strong>${escapeHtml(area.building || "Unnamed building")}</strong>
      <span>${escapeHtml([area.zone_name, area.emirate, area.zone_id ? `Zone ID: ${area.zone_id}` : ""].filter(Boolean).join(" — "))}</span>
      <span>${escapeHtml([area.location_category || "No category", area.area_type, area.ga_id ? `GA ID: ${area.ga_id}` : ""].filter(Boolean).join(" · "))}</span>
    </button>
  `).join("");
  results.style.display = "block";
}

async function populateLinkOfferDropdowns() {
  const pkgSelect = document.querySelector("#linkPackageId");
  const offerSelect = document.querySelector("#linkCatalogOfferId");
  const discSelect = document.querySelector("#linkDiscountId");
  const catalog = await API.offers.catalog();
    catalogRows = catalog;
  linkCatalogPackages = (catalog.packages || []).filter(pkg => pkg.active !== false);
  if (pkgSelect) {
    pkgSelect.innerHTML = linkCatalogPackages.length
      ? '<option value="">Select a package...</option>' + linkCatalogPackages.map((pkg, index) =>
        `<option value="${escapeHtml(pkg.id)}" data-package-index="${index}">${escapeHtml(pkg.package_name)}${pkg.package_code ? ` (${escapeHtml(pkg.package_code)})` : ""}${pkg.price !== null && pkg.price !== "" ? ` — ${escapeHtml(pkg.price)}` : ""}</option>`).join("")
      : '<option value="">No packages yet — pehle Add Package karein</option>';
  }
  linkCatalogOffers = (catalog.offers || []).filter(offer => offer.active !== false);
  if (offerSelect) offerSelect.innerHTML = '<option value="">Select an offer...</option>' + linkCatalogOffers.map(offer =>
    `<option value="${escapeHtml(offer.id)}">${escapeHtml(offer.offer_name)}${offer.offer_code ? ` (${escapeHtml(offer.offer_code)})` : ""}</option>`).join("");
  const discounts = (catalog.discounts || []).filter(disc => disc.active !== false);
  if (discSelect) {
    discSelect.innerHTML = '<option value="">No Discount</option>' + discounts.map(disc =>
      `<option value="${escapeHtml(disc.id)}">${escapeHtml(disc.discount_name)}${disc.discount_details ? ` — ${escapeHtml(disc.discount_details)}` : ""}</option>`).join("");
  }
}

let catalogImportEntity = "location";
function openCatalogImportModal(entity) {
  catalogImportEntity = entity;
  const title = document.querySelector("#importEntityTitle");
  if (title) title.textContent = `Import ${entity} from Excel / CSV`;
  const hint = document.querySelector("#importEntityHint");
  if (hint) hint.textContent = `Choose a ${entity} spreadsheet. Each row will be saved as a ${entity} catalog record.`;
  const file = document.querySelector("#catalogImportFile");
  if (file) file.value = "";
  const status = document.querySelector("#catalogImportStatus");
  if (status) status.textContent = "";
  openModalById("modalImportEntity");
}

let linkModalMode = "link";
let feedsRows = [];
let feedsPage = 1;
let feedsTotalPages = 1;
let feedsSearchTimer = null;

async function loadAllFeeds(page = feedsPage) {
  const wrap = document.querySelector("#allFeedsTable");
  const status = document.querySelector("#allFeedsStatus");
  if (!wrap) return;
  const queryText = document.querySelector("#feedsSearch")?.value.trim() || "";
  const pageSize = Number(document.querySelector("#feedsPageSize")?.value || 20);
  feedsPage = Math.max(1, page);
  try {
    const data = await API.offers.feeds(queryText, feedsPage, pageSize);
    feedsRows = data.rows || [];
    feedsTotalPages = data.totalPages || 1;
    feedsPage = data.page || feedsPage;
    if (status) {
      status.textContent = data.feeds_count !== undefined && data.feeds_count !== null
        ? `${data.feeds_count} feed(s) · ${data.total - data.feeds_count} location(s) without feed${queryText ? ` for "${queryText}"` : ""}`
        : `${data.total} row(s)${queryText ? ` for "${queryText}"` : ""}`;
    }
    renderAllFeeds(feedsRows, pageSize);
    const pageInfo = document.querySelector("#feedsPageInfo");
    if (pageInfo) pageInfo.textContent = `Page ${feedsPage} of ${feedsTotalPages}`;
    const prevBtn = document.querySelector("#feedsPrevBtn");
    if (prevBtn) prevBtn.disabled = feedsPage <= 1;
    const nextBtn = document.querySelector("#feedsNextBtn");
    if (nextBtn) nextBtn.disabled = feedsPage >= feedsTotalPages;
  } catch (error) {
    wrap.innerHTML = `<p class="result-text">${escapeHtml(error.message)}</p>`;
    toast(error.message, "error");
  }
}

function renderAllFeeds(rows, pageSize = 20) {
  const wrap = document.querySelector("#allFeedsTable");
  if (!wrap) return;
  if (!rows.length) {
    wrap.innerHTML = '<p class="result-text">Kuch nahi mila — search badal kar dekhein. Feed → By Manually se nayi feed add karein.</p>';
    return;
  }
  wrap.innerHTML = `
    <table>
      <thead><tr><th>#</th><th>Location</th><th>Offer</th><th>Package</th><th>Price</th><th>Discount</th><th>Validity</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows.map((row, index) => `
        <tr>
          <td>${escapeHtml((feedsPage - 1) * pageSize + index + 1)}</td>
          <td><strong>${escapeHtml(row.building || `Zone: ${row.zone_name || "—"}`)}</strong>
            <div class="result-text">${escapeHtml([row.zone_name, row.location_category, row.emirate, row.zone_id ? `Zone ID: ${row.zone_id}` : "", row.ga_id ? `GA ID: ${row.ga_id}` : ""].filter(Boolean).join(" — ") || "—")}</div></td>
          <td>${row.has_feed ? `<strong>${escapeHtml(row.catalog_offer_name || row.offer_name || "No offer")}</strong>${row.description ? `<div class="result-text">${escapeHtml(row.description)}</div>` : ""}` : '<span style="opacity:0.6;">No feed yet</span>'}</td>
          <td>${row.package_name ? `<strong>${escapeHtml(row.package_name)}</strong>${row.package_code ? `<div class="result-text">${escapeHtml(row.package_code)}</div>` : ""}` : row.available_packages ? `<strong>${escapeHtml(row.available_packages)}</strong><div class="result-text">Available — feed not created yet</div>` : '<span style="opacity:0.5;">No package</span>'}</td>
          <td>${row.price === null || row.price === "" ? "—" : escapeHtml(row.price)}</td>
          <td>${row.discount_details ? escapeHtml(row.discount_details) : row.discount_names ? escapeHtml(row.discount_names) : '<span style="opacity:0.5;">No discount</span>'}</td>
          <td>${row.has_feed ? (row.valid_from || row.valid_to ? escapeHtml([row.valid_from, row.valid_to].filter(Boolean).join(" to ")) : '<span style="opacity:0.5;">No limit</span>') : '<span style="opacity:0.5;">—</span>'}</td>
          <td>${row.has_feed ? (row.active ? '<span style="color:var(--success);font-weight:700;">Active</span>' : '<span style="color:var(--danger);font-weight:700;">Inactive</span>') : '<span style="opacity:0.7;">No feed</span>'}</td>
          <td>${row.has_feed ? `
            <button type="button" data-feed-edit-index="${index}">Edit</button>
            <button type="button" data-feed-delete-index="${index}">Delete</button>` : `
            <button type="button" data-feed-add-location-index="${index}">Add Feed</button>`}
          </td>
        </tr>
      `).join("")}</tbody>
    </table>
  `;
}

async function openLinkModal(preselectLocation = null, mode = "link") {
  linkModalMode = mode === "feed" ? "feed" : "link";
  const isFeed = linkModalMode === "feed";
  const title = document.querySelector("#modalLinkTitle");
  if (title) title.textContent = isFeed ? "Add Feed Manually — Location + Offer (+ Package) + Discount" : "Link Location + Package + Discount = Location Offer";
  const hint = document.querySelector("#linkModalHint");
  if (hint) hint.textContent = isFeed
    ? "Location select karein aur Offer Name likhein. Package aur Discount lazmi nahi hain — agar na dein to bhi feed add ho jayegi."
    : "Select an existing location, package, and discount to combine them into an active Location Offer.";
  const pkgLabel = document.querySelector("#linkPackageLabel");
  if (pkgLabel) pkgLabel.textContent = isFeed ? "2. Select Package (Optional)" : "2. Select Package *";
  const pkgSelect = document.querySelector("#linkPackageId");
  if (pkgSelect) pkgSelect.required = !isFeed;
  const submitBtn = document.querySelector("#linkSubmitBtn");
  if (submitBtn) submitBtn.textContent = isFeed ? "Add Feed" : "Create Location Offer";
  const preselect = preselectLocation || (selectedOfferLocation?.id ? selectedOfferLocation : null);
  const locationSelect = document.querySelector("#linkLocationSelect");
  if (locationSelect) locationSelect.innerHTML = '<option value="">Search above, then choose a location...</option>';
  if (preselect) selectLinkLocation(preselect);
  else clearLinkLocationSelection();
  const results = document.querySelector("#linkLocationResults");
  if (results) results.style.display = "none";
  const offerName = document.querySelector("#linkOfferName");
  if (offerName) offerName.value = "";
  const offerSelect = document.querySelector("#linkCatalogOfferId");
  if (offerSelect) offerSelect.value = "";
  const price = document.querySelector("#linkPrice");
  if (price) price.value = "";
  const validFrom = document.querySelector("#linkValidFrom");
  if (validFrom) validFrom.value = "";
  const validTo = document.querySelector("#linkValidTo");
  if (validTo) validTo.value = "";
  const description = document.querySelector("#linkDescription");
  if (description) description.value = "";
  const discountDetails = document.querySelector("#linkDiscountDetails");
  if (discountDetails) discountDetails.value = "";
  try {
    await populateLinkOfferDropdowns();
  } catch (error) {
    toast(error.message, "error");
  }
  openModalById("modalLinkOffer");
}

async function loadLocationManagement() {
  const status = document.querySelector("#locationManagementStatus");
  const wrap = document.querySelector("#locationManagementTable");
  if (!wrap) return;
  if (status) status.textContent = "Loading locations...";
  try {
    const data = await API.offers.allLocations("", 1);
    locationManagementRows = data.rows || [];
    if (status) {
      status.textContent = `${data.total ?? locationManagementRows.length} location(s) saved — showing first ${locationManagementRows.length}. Har location ke samne "Link" dabayein to usi location ke sath Location Offer banayein. Koi bhi location khojne ke liye Offers tab mein search karein.`;
    }
    if (!locationManagementRows.length) {
      wrap.innerHTML = '<p class="result-text">No locations yet — "Add Location" se pehli location add karein.</p>';
      syncLocationBulkControls();
      return;
    }
    wrap.innerHTML = `
      <table>
        <thead><tr><th><input type="checkbox" id="locationSelectAllTable" aria-label="Select all locations" style="width:auto;"></th><th>Building</th><th>Zone</th><th>Category</th><th>Emirate</th><th>GA ID</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>${locationManagementRows.map((loc, index) => `
          <tr>
            <td><input type="checkbox" class="location-row-select" data-location-id="${escapeHtml(loc.id)}" aria-label="Select location" style="width:auto;" ${selectedLocationIds.has(loc.id) ? "checked" : ""}></td>
            <td><strong>${escapeHtml(loc.building || "—")}</strong></td>
            <td>${escapeHtml(loc.zone_name || "—")}</td>
            <td>${escapeHtml(loc.location_category || "—")}</td>
            <td>${escapeHtml(loc.emirate || "—")}</td>
            <td>${escapeHtml(loc.ga_id || "—")}</td>
            <td>${loc.active ? "Active" : "Draft"}</td>
            <td>
              <button type="button" data-edit-location="${index}">Edit</button>
              <button type="button" data-toggle-location="${index}" data-active="${loc.active}">${loc.active ? "Move to Draft" : "Publish"}</button>
              <button type="button" data-management-link-index="${index}">Link</button>
              <button type="button" data-management-delete-index="${index}">Delete</button>
            </td>
          </tr>
        `).join("")}</tbody>
      </table>
    `;
    syncLocationBulkControls();
  } catch (error) {
    if (status) status.textContent = `Could not load locations: ${error.message}`;
    toast(error.message, "error");
  }
}

function syncLocationBulkControls() {
  const count = selectedLocationIds.size;
  const countLabel = document.querySelector("#selectedLocationCount");
  const deleteButton = document.querySelector("#bulkDeleteLocationsBtn");
  if (countLabel) countLabel.textContent = String(count);
  if (deleteButton) deleteButton.disabled = count === 0;
  const allSelected = locationManagementRows.length > 0 && locationManagementRows.every(row => selectedLocationIds.has(row.id));
  ["#locationSelectAll", "#locationSelectAllTable"].forEach(selector => {
    const checkbox = document.querySelector(selector);
    if (checkbox) checkbox.checked = allSelected;
  });
}

function setLocationSelection(checked) {
  selectedLocationIds.clear();
  if (checked) locationManagementRows.forEach(row => selectedLocationIds.add(row.id));
  document.querySelectorAll(".location-row-select").forEach(checkbox => { checkbox.checked = checked; });
  syncLocationBulkControls();
}

window.ViewControllers.offersView = {
  async init() {
    this.initTabs();
    this.initHeaderDropdowns();
    this.initAddCategoryButton();

    document.querySelectorAll("#offersView .offerImportShortcut").forEach(button => {
      button.addEventListener("click", () => {
        activateOfferTab("imports");
        window.setTimeout(() => document.querySelector("#offerImportFile")?.click(), 0);
      });
    });

    const search = document.querySelector("#offerLocationSearch");
    const results = document.querySelector("#offerLocationResults");

    if (search && results) {
      search.addEventListener("input", () => {
        clearTimeout(offerLocationSearchTimer);
        const requestId = ++offerLocationSearchSequence;
        const term = search.value.trim();
        if (term.length < 2) {
          results.style.display = "none";
          return;
        }
        offerLocationSearchTimer = setTimeout(async () => {
          try {
            const locations = await API.offers.locations(term);
            if (requestId === offerLocationSearchSequence) renderOfferLocations(locations);
          } catch (error) {
            if (requestId === offerLocationSearchSequence) {
              results.innerHTML = `<div class="search-result-item">${escapeHtml(error.message)}</div>`;
              results.style.display = "block";
            }
          }
        }, 250);
      });

      results.addEventListener("click", async event => {
        const bulkButton = event.target.closest("[data-bulk-location-index]");
        if (bulkButton) {
          const location = offerLocations[Number(bulkButton.dataset.bulkLocationIndex)];
          if (!location) return;
          if (selectedBulkLocations.has(location.id)) {
            selectedBulkLocations.delete(location.id);
          } else if (selectedBulkLocations.size >= 2000) {
            toast("Bulk assignment is limited to 2000 locations at a time", "error");
            return;
          } else {
            selectedBulkLocations.set(location.id, location);
          }
          renderOfferLocations(offerLocations);
          if (selectedBulkLocations.size && !selectedOfferLocation) {
            clearOfferForm();
            renderBulkSelection();
            await loadOffersForManagement();
          }
          return;
        }

        const button = event.target.closest("[data-location-index]");
        if (!button) return;
        selectedOfferLocation = offerLocations[Number(button.dataset.locationIndex)];
        document.querySelector("#offerSelectedLocation").textContent = `Selected: ${offerAreaLabel(selectedOfferLocation)}`;
        search.value = selectedOfferLocation.building || "";
        results.style.display = "none";
        clearOfferForm();
        await loadOffersForManagement();
      });

      document.addEventListener("click", event => {
        if (!search.contains(event.target) && !results.contains(event.target)) results.style.display = "none";
      });
    }

    document.querySelector("#offerBulkSelection")?.addEventListener("click", event => {
      if (event.target.closest("#clearOfferBulkSelection")) {
        selectedBulkLocations.clear();
        renderBulkSelection();
        if (!selectedOfferLocation) {
          const editorPanel = document.querySelector("#offerEditorPanel");
          const listPanel = document.querySelector("#offerListPanel");
          if (editorPanel) editorPanel.style.display = "none";
          if (listPanel) listPanel.style.display = "none";
        }
        if (results) renderOfferLocations(offerLocations);
      }
    });

    // ==== MODAL OPEN BUTTONS (Offers / Catalog / Locations tabs) ====
    document.querySelectorAll("#btnOpenLocationModal, .btnOpenLocationModal").forEach(btn =>
      btn.addEventListener("click", () => {
        editingCatalogLocationId = null;
        document.querySelector("#formAddLocation")?.reset();
        document.querySelector("#locModalTitle").textContent = "Add New Location";
        document.querySelector("#locSubmitBtn").textContent = "Save Location";
        openModalById("modalAddLocation");
      }));
    document.querySelectorAll("#btnOpenPackageModal, .btnOpenPackageModal").forEach(btn =>
      btn.addEventListener("click", () => {
        clearPkgLocationSelection();
        const pkgResults = document.querySelector("#pkgLocationResults");
        if (pkgResults) pkgResults.style.display = "none";
        const pkgSearch = document.querySelector("#pkgLocationSearch");
        if (pkgSearch) pkgSearch.value = "";
        openModalById("modalAddPackage");
      }));
    document.querySelectorAll("#btnOpenDiscountModal, .btnOpenDiscountModal").forEach(btn =>
      btn.addEventListener("click", () => openModalById("modalAddDiscount")));
    document.querySelectorAll("#btnOpenLinkOfferModal, .btnOpenLinkOfferModal").forEach(btn =>
      btn.addEventListener("click", () => openLinkModal(null, btn.dataset.openFeed ? "feed" : "link")));

    document.querySelector("#formAddOffer")?.addEventListener("submit", async event => {
      event.preventDefault();
      const data = {
        offer_name: document.querySelector("#catalogOfferName").value.trim(),
        offer_code: document.querySelector("#catalogOfferCode").value.trim() || null,
        valid_from: document.querySelector("#catalogOfferFrom").value || null,
        valid_to: document.querySelector("#catalogOfferTo").value || null,
        description: document.querySelector("#catalogOfferDescription").value.trim() || null,
        active: document.querySelector("#catalogOfferActive")?.value !== "false"
      };
      try {
        if (editingCatalogOfferId) await API.offers.updateCatalogOffer(editingCatalogOfferId, data);
        else await API.offers.createCatalogOffer(data);
        const wasEditing = !!editingCatalogOfferId;
        editingCatalogOfferId = null;
        document.querySelector("#catalogOfferModalTitle").textContent = "Add Offer";
        document.querySelector("#catalogOfferSubmitBtn").textContent = "Save Offer";
        closeModalById("modalAddOffer");
        event.target.reset();
        toast(wasEditing ? "Offer updated" : "Offer saved", "success");
        await loadOfferCatalog();
      } catch (error) { toast(error.message, "error"); }
    });

    document.querySelector("#catalogImportSubmit")?.addEventListener("click", async () => {
      const file = document.querySelector("#catalogImportFile")?.files?.[0];
      const status = document.querySelector("#catalogImportStatus");
      if (!file) { if (status) status.textContent = "Choose an Excel or CSV file first."; return; }
      const button = document.querySelector("#catalogImportSubmit");
      button.disabled = true;
      if (status) status.textContent = "Uploading and saving rows...";
      try {
        const result = await API.offers.importCatalogFile(catalogImportEntity, file);
        if (status) status.textContent = `Saved ${result.created || 0} new and updated ${result.updated || 0} existing ${catalogImportEntity} records.`;
        await loadOfferCatalog();
        await loadLocationManagement();
        await loadAllFeeds(1);
        toast("Spreadsheet imported", "success");
      } catch (error) { if (status) status.textContent = error.message; toast(error.message, "error"); }
      finally { button.disabled = false; }
    });

    const locationNameInput = document.querySelector("#locBuilding");
    const locationSuggestions = document.querySelector("#locationSuggestionList");
    let locationSuggestionTimer;
    if (locationNameInput && locationSuggestions) {
      locationNameInput.addEventListener("input", () => {
        clearTimeout(locationSuggestionTimer);
        const term = locationNameInput.value.trim();
        if (term.length < 2) { locationSuggestions.style.display = "none"; return; }
        locationSuggestionTimer = setTimeout(async () => {
          try {
            const matches = await API.offers.locations(term);
            locationSuggestions.innerHTML = matches.length ? matches.map((row, index) =>
              `<button type="button" class="search-result-item" data-location-suggestion="${index}"><strong>${escapeHtml(row.building)}</strong><span>${escapeHtml([row.zone_name, row.emirate, row.postal_code, row.full_address].filter(Boolean).join(" · "))}</span></button>`).join("") : '<div class="search-result-item">No saved match. Enter area, zone, address, country and postal code manually.</div>';
            locationSuggestions._rows = matches;
            locationSuggestions.style.display = "block";
          } catch (error) { locationSuggestions.innerHTML = `<div class="search-result-item">${escapeHtml(error.message)}</div>`; locationSuggestions.style.display = "block"; }
        }, 250);
      });
      locationSuggestions.addEventListener("click", event => {
        const button = event.target.closest("[data-location-suggestion]");
        if (!button) return;
        const row = locationSuggestions._rows?.[Number(button.dataset.locationSuggestion)];
        if (!row) return;
        const values = { locBuilding: row.building, locZoneName: row.zone_name, locZoneId: row.zone_id, locFullAddress: row.full_address, locCountry: row.country, locPostalCode: row.postal_code, locCategory: row.location_category, locEmirate: row.emirate };
        Object.entries(values).forEach(([id, value]) => { const field = document.getElementById(id); if (field && value != null) field.value = value; });
        locationSuggestions.style.display = "none";
      });
    }

    // Close modals: X / Cancel buttons (data-close-modal) and overlay click
    document.addEventListener("click", event => {
      const closeButton = event.target.closest("[data-close-modal]");
      if (closeButton) {
        closeModalById(closeButton.dataset.closeModal);
        return;
      }
      if (event.target.classList?.contains("modal-overlay")) closeModalById(event.target.id);
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      document.querySelectorAll(".modal-overlay.open").forEach(modal => closeModalById(modal.id));
    });

    // ==== ADD LOCATION (alehda) ====
    document.querySelector("#formAddLocation")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = {
        building: document.querySelector("#locBuilding").value.trim(),
        zone_name: document.querySelector("#locZoneName")?.value.trim() || null,
        location_category: document.querySelector("#locCategory")?.value.trim() || null,
        emirate: document.querySelector("#locEmirate")?.value.trim() || null,
        zone_id: document.querySelector("#locZoneId")?.value.trim() || null,
        full_address: document.querySelector("#locFullAddress")?.value.trim() || null,
        country: document.querySelector("#locCountry")?.value.trim() || null,
        postal_code: document.querySelector("#locPostalCode")?.value.trim() || null,
        ga_id: document.querySelector("#locGaId")?.value.trim() || null,
        area_type: document.querySelector("#locAreaType")?.value.trim() || null,
        active: document.querySelector("#locActive")?.value !== "false"
      };
      if (!data.building) {
        toast("Building name is required", "error");
        return;
      }
      try {
        const created = editingCatalogLocationId
          ? await API.offers.updateLocation(editingCatalogLocationId, data)
          : await API.offers.createLocation(data);
        toast(editingCatalogLocationId ? "Location updated" : "Location created successfully", "success");
        editingCatalogLocationId = null;
        document.querySelector("#locModalTitle").textContent = "Add New Location";
        document.querySelector("#locSubmitBtn").textContent = "Save Location";
        closeModalById("modalAddLocation");
        document.querySelector("#formAddLocation").reset();
        selectedOfferLocation = created;
        const mainSearch = document.querySelector("#offerLocationSearch");
        if (mainSearch) mainSearch.value = created.building || "";
        const label = document.querySelector("#offerSelectedLocation");
        if (label) label.textContent = `Selected: ${offerAreaLabel(created)}`;
        clearOfferForm();
        await loadOffersForManagement();
        loadLocationsByCategory(document.querySelector("#locationCategoryFilter")?.value || "", 1);
        loadLocationManagement();
      } catch (error) {
        toast(error.message, "error");
      }
    });

    // ==== ADD PACKAGE (alehda) ====
    document.querySelector("#formAddPackage")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = {
        package_name: document.querySelector("#pkgName").value.trim(),
        package_code: document.querySelector("#pkgCode").value.trim() || null,
        price: document.querySelector("#pkgPrice").value ? parseFloat(document.querySelector("#pkgPrice").value) : null,
        description: document.querySelector("#pkgDescription").value.trim() || null,
        active: document.querySelector("#pkgActive")?.value !== "false",
        location_id: pkgSelectedLocation?.id || document.querySelector("#pkgLocationId")?.value || null
      };
      if (!data.package_name) {
        toast("Package name is required", "error");
        return;
      }
      try {
        if (editingPackageId) await API.offers.updatePackage(editingPackageId, data);
        else await API.offers.createPackage(data);
        toast(editingPackageId ? "Package updated" : data.location_id ? "Package created and linked with the selected location" : "Package created successfully", "success");
        editingPackageId = null;
        document.querySelector("#pkgModalTitle").textContent = "Add New Catalog Package";
        document.querySelector("#pkgSubmitBtn").textContent = "Save Package";
        closeModalById("modalAddPackage");
        document.querySelector("#formAddPackage").reset();
        clearPkgLocationSelection();
        await loadOfferCatalog();
        loadAllFeeds();
      } catch (error) {
        toast(error.message, "error");
      }
    });

    // ==== ADD DISCOUNT (alehda) ====
    document.querySelector("#formAddDiscount")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = {
        discount_name: document.querySelector("#discName").value.trim(),
        discount_code: document.querySelector("#discCode").value.trim() || null,
        discount_details: document.querySelector("#discDetails").value.trim() || null,
        valid_from: document.querySelector("#discValidFrom").value || null,
        valid_to: document.querySelector("#discValidTo").value || null
        ,active: document.querySelector("#discActive")?.value !== "false"
      };
      if (!data.discount_name) {
        toast("Discount name is required", "error");
        return;
      }
      try {
        if (editingDiscountId) await API.offers.updateDiscount(editingDiscountId, data);
        else await API.offers.createDiscount(data);
        toast(editingDiscountId ? "Discount updated" : "Discount created successfully", "success");
        editingDiscountId = null;
        document.querySelector("#discModalTitle").textContent = "Add New Catalog Discount";
        document.querySelector("#discSubmitBtn").textContent = "Save Discount";
        closeModalById("modalAddDiscount");
        document.querySelector("#formAddDiscount").reset();
        await loadOfferCatalog();
      } catch (error) {
        toast(error.message, "error");
      }
    });

    // ==== LINK: searchable location picker inside Link modal ====
    const linkSearch = document.querySelector("#linkLocationSearch");
    const linkResults = document.querySelector("#linkLocationResults");
    document.querySelector("#linkLocationSelect")?.addEventListener("change", event => {
      const chosen = linkLocationResultsCache.find(row => String(row.id) === event.target.value);
      if (chosen) selectLinkLocation(chosen);
      else if (!event.target.value) clearLinkLocationSelection();
    });
    if (linkSearch && linkResults) {
      linkSearch.addEventListener("input", () => {
        if (linkSelectedLocation && linkSearch.value.trim() !== linkSelectedLocation.building) {
          clearLinkLocationSelection();
        }
        clearTimeout(linkLocationSearchTimer);
        const requestId = ++linkLocationSearchSequence;
        const term = linkSearch.value.trim();
        if (term.length < 2) {
          linkResults.style.display = "none";
          return;
        }
        linkLocationSearchTimer = setTimeout(async () => {
          try {
            const locations = await API.offers.locations(term);
            if (requestId === linkLocationSearchSequence) renderLinkLocationResults(locations);
          } catch (error) {
            if (requestId === linkLocationSearchSequence) {
              linkResults.innerHTML = `<div class="search-result-item">${escapeHtml(error.message)}</div>`;
              linkResults.style.display = "block";
            }
          }
        }, 250);
      });
      linkResults.addEventListener("click", event => {
        const button = event.target.closest("[data-link-location-index]");
        if (!button) return;
        selectLinkLocation(linkLocationResultsCache[Number(button.dataset.linkLocationIndex)]);
      });
    }

    // Package select karne par offer name/price auto-fill (listener sirf ek dafa)
    document.querySelector("#linkPackageId")?.addEventListener("change", (e) => {
      const selectedOption = e.target.options[e.target.selectedIndex];
      const pkg = linkCatalogPackages[Number(selectedOption?.dataset.packageIndex)];
      if (!pkg) return;
      const nameInput = document.querySelector("#linkOfferName");
      if (nameInput) nameInput.value = pkg.package_name || "";
      const priceInput = document.querySelector("#linkPrice");
      if (priceInput) priceInput.value = pkg.price ?? "";
    });

    document.querySelector("#linkCatalogOfferId")?.addEventListener("change", event => {
      const offer = linkCatalogOffers.find(row => row.id === event.target.value);
      if (!offer) return;
      document.querySelector("#linkOfferName").value = offer.offer_name || "";
      document.querySelector("#linkDescription").value = offer.description || "";
      document.querySelector("#linkValidFrom").value = offer.valid_from?.slice(0, 10) || "";
      document.querySelector("#linkValidTo").value = offer.valid_to?.slice(0, 10) || "";
    });

    // ==== ADD PACKAGE: optional location picker (package us location par available) ====
    const pkgLocationSearch = document.querySelector("#pkgLocationSearch");
    const pkgLocationResults = document.querySelector("#pkgLocationResults");
    if (pkgLocationSearch && pkgLocationResults) {
      pkgLocationSearch.addEventListener("input", () => {
        if (pkgSelectedLocation && pkgLocationSearch.value.trim() !== pkgSelectedLocation.building) {
          clearPkgLocationSelection();
        }
        clearTimeout(pkgLocationSearchTimer);
        const requestId = ++pkgLocationSearchSequence;
        const term = pkgLocationSearch.value.trim();
        if (term.length < 2) {
          pkgLocationResults.style.display = "none";
          return;
        }
        pkgLocationSearchTimer = setTimeout(async () => {
          try {
            const locations = await API.offers.locations(term);
            if (requestId === pkgLocationSearchSequence) renderPkgLocationResults(locations);
          } catch (error) {
            if (requestId === pkgLocationSearchSequence) {
              pkgLocationResults.innerHTML = `<div class="search-result-item">${escapeHtml(error.message)}</div>`;
              pkgLocationResults.style.display = "block";
            }
          }
        }, 250);
      });
      pkgLocationResults.addEventListener("click", event => {
        const button = event.target.closest("[data-pkg-location-index]");
        if (!button) return;
        selectPkgLocation(pkgLocationResultsCache[Number(button.dataset.pkgLocationIndex)]);
      });
    }

    // ==== LINK SUBMIT: Location + Package + Discount = Location Offer ====
    document.querySelector("#formLinkOffer")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const locationId = linkSelectedLocation?.id || document.querySelector("#linkLocationId")?.value || "";
      const packageId = document.querySelector("#linkPackageId")?.value || "";
      const catalogOfferId = document.querySelector("#linkCatalogOfferId")?.value || "";
      if (!locationId) {
        toast("Select a location first — search karke result par click karein", "error");
        document.querySelector("#linkLocationSearch")?.focus();
        return;
      }
      const offerNameValue = document.querySelector("#linkOfferName")?.value.trim() || "";
      if (!packageId && !offerNameValue && !catalogOfferId) {
        toast(linkModalMode === "feed"
          ? "Offer/Package name lazmi hai — ya Offer Name likhein ya Package select karein"
          : "Select a package — agar koi package mojood nahi to pehle Add Package karein", "error");
        document.querySelector("#linkOfferName")?.focus();
        return;
      }
      const data = {
        location_id: locationId,
        package_id: packageId || null,
        catalog_offer_id: catalogOfferId || null,
        discount_id: document.querySelector("#linkDiscountId")?.value || null,
        discount_details: document.querySelector("#linkDiscountDetails")?.value.trim() || null,
        description: document.querySelector("#linkDescription")?.value.trim() || null,
        offer_name: offerNameValue || null,
        price: document.querySelector("#linkPrice")?.value ? parseFloat(document.querySelector("#linkPrice").value) : null,
        valid_from: document.querySelector("#linkValidFrom")?.value || null,
        valid_to: document.querySelector("#linkValidTo")?.value || null
      };
      try {
        const created = await API.offers.linkOffer(data);
        toast(linkModalMode === "feed"
          ? `Feed added: ${created.offer_name} at ${created.building}`
          : `Location Offer created: ${created.offer_name} linked with ${created.building}`, "success");
        closeModalById("modalLinkOffer");
        document.querySelector("#formLinkOffer").reset();
        clearLinkLocationSelection();
        selectedOfferLocation = {
          id: created.location_id || locationId,
          building: created.building,
          zone_name: created.zone_name,
          location_category: created.location_category
        };
        const mainSearch = document.querySelector("#offerLocationSearch");
        if (mainSearch) mainSearch.value = created.building || "";
        const label = document.querySelector("#offerSelectedLocation");
        if (label) label.textContent = `Selected: ${offerAreaLabel(selectedOfferLocation)}`;
        clearOfferForm();
        activateOfferTab("offers");
        await loadOffersForManagement();
        await loadOfferCatalog();
        loadLocationManagement();
        const feedsSearchInput = document.querySelector("#feedsSearch");
        if (feedsSearchInput) feedsSearchInput.value = "";
        await loadAllFeeds(1);
      } catch (error) {
        toast(error.message, "error");
      }
    });

    // Catalog delete buttons
    document.addEventListener("click", async event => {
      const editPackage = event.target.closest("[data-edit-package]");
      if (editPackage) {
        const row = catalogRows.packages.find(item => item.id === editPackage.dataset.editPackage);
        if (!row) return;
        editingPackageId = row.id;
        document.querySelector("#pkgName").value = row.package_name || "";
        document.querySelector("#pkgCode").value = row.package_code || "";
        document.querySelector("#pkgPrice").value = row.price ?? "";
        document.querySelector("#pkgDescription").value = row.description || "";
        document.querySelector("#pkgActive").value = row.active ? "true" : "false";
        document.querySelector("#pkgModalTitle").textContent = "Edit Package";
        document.querySelector("#pkgSubmitBtn").textContent = "Update Package";
        openModalById("modalAddPackage");
        return;
      }
      const editDiscount = event.target.closest("[data-edit-discount]");
      if (editDiscount) {
        const row = catalogRows.discounts.find(item => item.id === editDiscount.dataset.editDiscount);
        if (!row) return;
        editingDiscountId = row.id;
        document.querySelector("#discName").value = row.discount_name || "";
        document.querySelector("#discCode").value = row.discount_code || "";
        document.querySelector("#discDetails").value = row.discount_details || "";
        document.querySelector("#discValidFrom").value = row.valid_from?.slice(0, 10) || "";
        document.querySelector("#discValidTo").value = row.valid_to?.slice(0, 10) || "";
        document.querySelector("#discActive").value = row.active ? "true" : "false";
        document.querySelector("#discModalTitle").textContent = "Edit Discount";
        document.querySelector("#discSubmitBtn").textContent = "Update Discount";
        openModalById("modalAddDiscount");
        return;
      }
      const editCatalogOffer = event.target.closest("[data-edit-catalog-offer]");
      if (editCatalogOffer) {
        const row = catalogRows.offers.find(item => item.id === editCatalogOffer.dataset.editCatalogOffer);
        if (!row) return;
        editingCatalogOfferId = row.id;
        document.querySelector("#catalogOfferName").value = row.offer_name || "";
        document.querySelector("#catalogOfferCode").value = row.offer_code || "";
        document.querySelector("#catalogOfferFrom").value = row.valid_from?.slice(0, 10) || "";
        document.querySelector("#catalogOfferTo").value = row.valid_to?.slice(0, 10) || "";
        document.querySelector("#catalogOfferDescription").value = row.description || "";
        document.querySelector("#catalogOfferActive").value = row.active ? "true" : "false";
        document.querySelector("#catalogOfferModalTitle").textContent = "Edit Offer";
        document.querySelector("#catalogOfferSubmitBtn").textContent = "Update Offer";
        openModalById("modalAddOffer");
        return;
      }
      const togglePackage = event.target.closest("[data-toggle-package]");
      if (togglePackage) {
        const row = catalogRows.packages.find(item => item.id === togglePackage.dataset.togglePackage);
        if (!row) return;
        try { await API.offers.updatePackage(row.id, { ...row, active: !row.active }); await loadOfferCatalog(); }
        catch (error) { toast(error.message, "error"); }
        return;
      }
      const toggleDiscount = event.target.closest("[data-toggle-discount]");
      if (toggleDiscount) {
        const row = catalogRows.discounts.find(item => item.id === toggleDiscount.dataset.toggleDiscount);
        if (!row) return;
        try { await API.offers.updateDiscount(row.id, { ...row, active: !row.active }); await loadOfferCatalog(); }
        catch (error) { toast(error.message, "error"); }
        return;
      }
      const toggleCatalogOffer = event.target.closest("[data-toggle-catalog-offer]");
      if (toggleCatalogOffer) {
        const row = catalogRows.offers.find(item => item.id === toggleCatalogOffer.dataset.toggleCatalogOffer);
        if (!row) return;
        try { await API.offers.updateCatalogOffer(row.id, { ...row, active: !row.active }); await loadOfferCatalog(); }
        catch (error) { toast(error.message, "error"); }
        return;
      }
      const offerButton = event.target.closest("[data-delete-catalog-offer]");
      if (offerButton) {
        if (!window.confirm("Delete this offer? Linked feeds must be removed first.")) return;
        try {
          await API.offers.deleteCatalogOffer(offerButton.dataset.deleteCatalogOffer);
          toast("Offer deleted", "success");
          await loadOfferCatalog();
        } catch (error) { toast(error.message, "error"); }
        return;
      }
      const packageButton = event.target.closest("[data-delete-package]");
      if (packageButton) {
        if (!window.confirm("Delete this package? Agar ye kisi Location Offer ke sath linked hai to pehle wo offer delete karein.")) return;
        try {
          await API.offers.deletePackage(packageButton.dataset.deletePackage);
          toast("Package deleted", "success");
          await loadOfferCatalog();
        } catch (error) {
          toast(error.message, "error");
        }
        return;
      }
      const discountButton = event.target.closest("[data-delete-discount]");
      if (discountButton) {
        if (!window.confirm("Delete this discount? Agar ye kisi Location Offer ke sath linked hai to pehle wo offer delete karein.")) return;
        try {
          await API.offers.deleteDiscount(discountButton.dataset.deleteDiscount);
          toast("Discount deleted", "success");
          await loadOfferCatalog();
        } catch (error) {
          toast(error.message, "error");
        }
      }
    });

    // Location Management table: Link / Delete per row
    const locationManagementTable = document.querySelector("#locationManagementTable");
    locationManagementTable?.addEventListener("change", event => {
      if (event.target.id === "locationSelectAllTable") {
        setLocationSelection(event.target.checked);
        return;
      }
      const checkbox = event.target.closest(".location-row-select");
      if (!checkbox) return;
      if (checkbox.checked) selectedLocationIds.add(checkbox.dataset.locationId);
      else selectedLocationIds.delete(checkbox.dataset.locationId);
      syncLocationBulkControls();
    });
    document.querySelector("#locationSelectAll")?.addEventListener("change", event => setLocationSelection(event.target.checked));
    document.querySelector("#bulkDeleteLocationsBtn")?.addEventListener("click", async event => {
      const ids = [...selectedLocationIds];
      if (!ids.length || !window.confirm(`Delete ${ids.length} selected location(s)? Linked locations will be skipped.`)) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await API.offers.bulkDeleteLocations(ids);
        selectedLocationIds.clear();
        const failedNames = (result.failed || []).map(item => {
          const row = locationManagementRows.find(location => location.id === item.id);
          return `${row?.building || item.id}: ${item.error}`;
        });
        await loadLocationManagement();
        loadLocationsByCategory(document.querySelector("#locationCategoryFilter")?.value || "", 1);
        if (failedNames.length) {
          const status = document.querySelector("#locationManagementStatus");
          if (status) status.textContent = `Deleted ${result.deleted.length}; skipped ${failedNames.length}: ${failedNames.join(" | ")}`;
        } else toast(`Deleted ${result.deleted.length} location(s)`, "success");
      } catch (error) { toast(error.message, "error"); }
      finally { syncLocationBulkControls(); }
    });
    document.querySelector("#locationManagementTable")?.addEventListener("click", async event => {
      const editLocation = event.target.closest("[data-edit-location]");
      if (editLocation) {
        const row = locationManagementRows[Number(editLocation.dataset.editLocation)];
        if (!row) return;
        editingCatalogLocationId = row.id;
        const fields = {
          locBuilding: row.building, locZoneName: row.zone_name, locZoneId: row.zone_id,
          locCategory: row.location_category, locEmirate: row.emirate, locGaId: row.ga_id,
          locAreaType: row.area_type, locFullAddress: row.full_address, locCountry: row.country,
          locPostalCode: row.postal_code, locActive: row.active ? "true" : "false"
        };
        Object.entries(fields).forEach(([id, value]) => { const input = document.getElementById(id); if (input) input.value = value ?? ""; });
        document.querySelector("#locModalTitle").textContent = "Edit Location";
        document.querySelector("#locSubmitBtn").textContent = "Update Location";
        openModalById("modalAddLocation");
        return;
      }
      const toggleLocation = event.target.closest("[data-toggle-location]");
      if (toggleLocation) {
        const row = locationManagementRows[Number(toggleLocation.dataset.toggleLocation)];
        if (!row) return;
        try {
          await API.offers.updateLocation(row.id, { ...row, active: !row.active });
          selectedLocationIds.delete(row.id);
          await loadLocationManagement();
          loadOfferCatalog();
          toast(row.active ? "Location moved to draft" : "Location published", "success");
        } catch (error) { toast(error.message, "error"); }
        return;
      }
      const linkButton = event.target.closest("[data-management-link-index]");
      if (linkButton) {
        openLinkModal(locationManagementRows[Number(linkButton.dataset.managementLinkIndex)]);
        return;
      }
      const deleteButton = event.target.closest("[data-management-delete-index]");
      if (!deleteButton) return;
      const location = locationManagementRows[Number(deleteButton.dataset.managementDeleteIndex)];
      if (!location || !window.confirm(`Delete location "${location.building}"? Agar ye kisi Location Offer ke sath linked hai to pehle wo offer delete karein.`)) return;
      try {
        await API.offers.deleteLocation(location.id);
        toast("Location deleted", "success");
        selectedLocationIds.delete(location.id);
        syncLocationBulkControls();
        if (selectedOfferLocation?.id === location.id) selectedOfferLocation = null;
        await loadLocationManagement();
        loadLocationsByCategory(document.querySelector("#locationCategoryFilter")?.value || "", 1);
      } catch (error) {
        toast(error.message, "error");
      }
    });

    document.querySelector("#saveOfferBtn")?.addEventListener("click", saveOffer);
    document.querySelector("#newOfferBtn")?.addEventListener("click", clearOfferForm);
    document.querySelector("#cancelOfferEditBtn")?.addEventListener("click", clearOfferForm);
    document.querySelector("#downloadOffersTemplate")?.addEventListener("click", downloadOffersTemplate);
    document.querySelector("#downloadLocationTemplate")?.addEventListener("click", downloadLocationTemplate);
    document.querySelector("#showPackageTableBtn")?.addEventListener("click", loadPackageTable);
    document.querySelector("#refreshPackageTable")?.addEventListener("click", loadPackageTable);
    document.querySelector("#offerImportFile")?.addEventListener("change", event => {
      const files = Array.from(event.target.files || []);
      if (files.length) importOffersFiles(files);
    });
    document.querySelector("#refreshOfferCatalog")?.addEventListener("click", loadOfferCatalog);

    const categoryFilter = document.querySelector("#locationCategoryFilter");
    if (categoryFilter) {
      categoryFilter.addEventListener("change", () => loadLocationsByCategory(categoryFilter.value, 1));
    }

    // ==== ALL FEEDS: search + pagination + row actions (first tab) ====
    const feedsSearch = document.querySelector("#feedsSearch");
    if (feedsSearch) {
      feedsSearch.addEventListener("input", () => {
        clearTimeout(feedsSearchTimer);
        feedsSearchTimer = setTimeout(() => loadAllFeeds(1), 300);
      });
    }
    document.querySelector("#feedsPrevBtn")?.addEventListener("click", () => loadAllFeeds(feedsPage - 1));
    document.querySelector("#feedsNextBtn")?.addEventListener("click", () => loadAllFeeds(feedsPage + 1));
    document.querySelector("#feedsPageSize")?.addEventListener("change", () => loadAllFeeds(1));

    document.querySelector("#allFeedsTable")?.addEventListener("click", async event => {
      const addFeedButton = event.target.closest("[data-feed-add-location-index]");
      if (addFeedButton) {
        const row = feedsRows[Number(addFeedButton.dataset.feedAddLocationIndex)];
        if (row) {
          openLinkModal({
            id: row.location_id,
            building: row.building,
            zone_name: row.zone_name,
            location_category: row.location_category,
            emirate: row.emirate,
            zone_id: row.zone_id,
            ga_id: row.ga_id
          }, "feed");
        }
        return;
      }
      const editButton = event.target.closest("[data-feed-edit-index]");
      if (editButton) {
        const row = feedsRows[Number(editButton.dataset.feedEditIndex)];
        if (!row) return;
        const advancedManager = document.querySelector("#offerAdvancedManager");
        if (advancedManager) advancedManager.open = true;
        selectedOfferLocation = {
          id: row.location_id || null,
          building: row.building,
          zone_name: row.zone_name,
          location_category: row.location_category
        };
        const mainSearch = document.querySelector("#offerLocationSearch");
        if (mainSearch) mainSearch.value = row.building || "";
        const label = document.querySelector("#offerSelectedLocation");
        if (label) label.textContent = `Selected: ${offerAreaLabel(selectedOfferLocation)}`;
        clearOfferForm();
        editOffer(row);
        await loadOffersForManagement();
        return;
      }
      const deleteButton = event.target.closest("[data-feed-delete-index]");
      if (!deleteButton) return;
      const row = feedsRows[Number(deleteButton.dataset.feedDeleteIndex)];
      if (!row || !window.confirm(`Delete feed "${row.offer_name}"?`)) return;
      try {
        await API.offers.delete(row.id);
        toast("Feed deleted", "success");
        await loadOfferCatalog();
        await loadAllFeeds(feedsPage);
        if (!feedsRows.length && feedsPage > 1) await loadAllFeeds(feedsPage - 1);
        if (selectedOfferLocation) await loadOffersForManagement();
      } catch (error) {
        toast(error.message, "error");
      }
    });

    document.querySelector("#offerList")?.addEventListener("click", async event => {
      const editButton = event.target.closest("[data-edit-offer]");
      if (editButton) {
        editOffer(currentLocationOffers[Number(editButton.dataset.editOffer)]);
        return;
      }
      const deleteButton = event.target.closest("[data-delete-offer]");
      if (!deleteButton) return;
      const offer = currentLocationOffers[Number(deleteButton.dataset.deleteOffer)];
      if (!offer || !window.confirm(`Delete "${offer.offer_name}" from this location?`)) return;
      try {
        await API.offers.delete(offer.id);
        toast("Offer deleted", "success");
        await loadOffersForManagement();
        await loadOfferCatalog();
        loadAllFeeds();
      } catch (error) {
        toast(error.message, "error");
      }
    });

    await loadOfferCatalog();
    await loadLocationsByCategory();
    loadLocationManagement();
    loadAllFeeds(1);
  },

  render() {
    if (selectedOfferLocation) {
      const label = document.querySelector("#offerSelectedLocation");
      if (label) label.textContent = `Selected: ${offerAreaLabel(selectedOfferLocation)}`;
      loadOffersForManagement();
    }
    loadOfferCatalog();
    loadAllFeeds();
  },

  initTabs() {
    document.querySelectorAll(".tab-btn").forEach(button => {
      button.addEventListener("click", () => activateOfferTab(button.dataset.tab));
    });
  },

  initHeaderDropdowns() {
    const dropdowns = document.querySelectorAll("#offersView .offer-actionbar .dropdown");
    const closeAllDropdowns = (except = null) => {
      dropdowns.forEach(dropdown => {
        if (dropdown === except) return;
        dropdown.querySelector(".dropdown-menu")?.classList.remove("open");
        dropdown.querySelector(".dropdown-toggle")?.setAttribute("aria-expanded", "false");
      });
    };

    dropdowns.forEach(dropdown => {
      const toggle = dropdown.querySelector(".dropdown-toggle");
      const menu = dropdown.querySelector(".dropdown-menu");
      if (!toggle || !menu) return;

      toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = menu.classList.contains("open");
        closeAllDropdowns();
        menu.classList.toggle("open", !isOpen);
        toggle.setAttribute("aria-expanded", String(!isOpen));
      });

      menu.querySelectorAll(".dropdown-item").forEach(item => {
        item.addEventListener("click", () => {
          menu.classList.remove("open");
          toggle.setAttribute("aria-expanded", "false");
          this.handleHeaderMenuAction(item.dataset.menu);
        });
      });
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#offersView .offer-actionbar .dropdown")) closeAllDropdowns();
    });
  },

  handleHeaderMenuAction(action) {
    switch (action) {
      case "feed-manual":
        activateOfferTab("offers");
        openLinkModal(null, "feed");
        break;
      case "feed-sheet":
      case "location-sheet":
      case "package-sheet":
      case "offer-sheet":
      case "discount-sheet":
        openCatalogImportModal(action.replace("-sheet", ""));
        break;
      case "location-manual":
        editingCatalogLocationId = null;
        document.querySelector("#formAddLocation")?.reset();
        document.querySelector("#locModalTitle").textContent = "Add New Location";
        document.querySelector("#locSubmitBtn").textContent = "Save Location";
        openModalById("modalAddLocation");
        break;
      case "package-manual":
        editingPackageId = null;
        document.querySelector("#formAddPackage")?.reset();
        document.querySelector("#pkgModalTitle").textContent = "Add New Catalog Package";
        document.querySelector("#pkgSubmitBtn").textContent = "Save Package";
        clearPkgLocationSelection();
        openModalById("modalAddPackage");
        break;
      case "offer-manual":
        editingCatalogOfferId = null;
        document.querySelector("#formAddOffer")?.reset();
        document.querySelector("#catalogOfferModalTitle").textContent = "Add Offer";
        document.querySelector("#catalogOfferSubmitBtn").textContent = "Save Offer";
        openModalById("modalAddOffer");
        break;
      case "discount-manual":
        editingDiscountId = null;
        document.querySelector("#formAddDiscount")?.reset();
        document.querySelector("#discModalTitle").textContent = "Add New Catalog Discount";
        document.querySelector("#discSubmitBtn").textContent = "Save Discount";
        openModalById("modalAddDiscount");
        break;
      default:
        break;
    }
  },

  initAddCategoryButton() {
    const addCategoryBtn = document.querySelector("#btnAddCategory");
    if (addCategoryBtn) {
      addCategoryBtn.addEventListener("click", () => {
        this.openAddCategoryModal();
      });
    }
  },

  openAddFeedModal(type) {
    if (type === "file") {
      // File se add karna hai to Imports tab par file upload mojood hai
      activateOfferTab("imports");
    } else {
      // Manually feed add karna hai — Package/Discount optional hain
      activateOfferTab("offers");
      openLinkModal(null, "feed");
    }
  },

  openAddLocationModal() {
    const modal = document.querySelector("#modalAddLocation");
    if (!modal) return;
    modal.style.display = "flex";
    document.body.style.overflow = "hidden";
  },

  openAddCategoryModal() {
    // Check if we have a category modal or need to use a different approach
    const modal = document.querySelector("#addCategoryModal");
    if (modal) {
      modal.classList.add("open");
      document.body.style.overflow = "hidden";
    } else {
      // Could redirect to data view for category management or show a simple prompt
      toast("Category management is in the Data view", "info");
    }
  },

  closeModal(modalId) {
    closeModalById(modalId);
  },

  refreshCurrentTab() {
    const activeTab = document.querySelector(".tab-btn.active");
    if (!activeTab) return;

    const tabId = activeTab.dataset.tab;

    switch(tabId) {
      case "catalog":
        loadOfferCatalog();
        break;
      case "locations":
        loadLocationManagement();
        loadLocationsByCategory();
        break;
      case "offers":
        loadOffersForManagement();
        break;
      case "imports":
        break;
    }
  }
};


