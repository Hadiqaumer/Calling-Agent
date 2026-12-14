let agentMap = null;
let agentMapMarker = null;
let areaSearchLayer = null;
let activeMapLookup = 0;
let selectedMapCoordinates = null;
let mapTilerApiKey = null;
let availableLocationOffers = [];
let currentLocationPackagePlans = [];
let activeLocationOfferKey = null;
let offerLoadSequence = 0;
let activeAgentPause = null;
let agentPauseStateLoaded = false;
let pauseDialogActive = false;
let pauseDialogCooldownWasRunning = false;
let clientDocumentsLoadSequence = 0;
let uploadingClientDocuments = false;
let customerHistoryRequestSequence = 0;
let activeQuoteData = null;
let activeDuplicatePrompt = null;
let emailDuplicateApprovalRequired = false;
let emailDuplicateCheckSequence = 0;
let addressServiceabilitySequence = 0;
let currentServiceability = null;

let availableScripts = [];

async function loadAgentScripts() {
  try {
    const rows = await API.scripts.list({ active: "true" });
    availableScripts = rows || [];
  } catch (error) {
    console.error("Load scripts error:", error);
  }
}

function openScriptModal(script) {
  const modalOverlay = document.getElementById("modalOverlay");
  const modalTitle = document.getElementById("modalTitle");
  const modalBody = document.getElementById("modalBody");
  const modalFooter = document.getElementById("modalFooter");
  if (!modalOverlay || !modalTitle || !modalBody || !modalFooter) return;

  if (!script) {
    modalOverlay.style.display = "none";
    return;
  }

  modalTitle.textContent = script.title || "Call Script";

  // Script selector dropdown
  const optionsHtml = availableScripts.length
    ? availableScripts.map(s =>
        `<option value="${escapeHtml(s.id)}" ${s.id === script.id ? "selected" : ""}>${escapeHtml(s.title)}</option>`
      ).join("")
    : '<option value="">No scripts available</option>';

  modalBody.innerHTML = `
    <div style="margin-bottom:12px;">
      <label style="display:block;font-size:12px;color:var(--muted);margin-bottom:4px;">Select script</label>
      <select id="modalScriptSelect" style="width:100%;padding:6px 8px;font-size:13px;border:1px solid var(--line);border-radius:6px;background:#fff;">
        <option value="">Select a script</option>
        ${optionsHtml}
      </select>
    </div>
    <div style="white-space:pre-wrap;line-height:1.6;padding:16px;background:#f8fafc;border:1px solid var(--line);border-radius:8px;color:var(--ink);font-size:14px;">
      ${escapeHtml(script.content || "")}
    </div>
  `;

  modalFooter.innerHTML = `<button type="button" class="primary" id="closeScriptModal">Close</button>`;

  modalOverlay.style.display = "flex";

  const select = document.getElementById("modalScriptSelect");
  if (select) {
    select.addEventListener("change", () => {
      const chosen = availableScripts.find(s => s.id === select.value) || null;
      openScriptModal(chosen || null);
    }, { once: false });
  }

  document.getElementById("closeScriptModal")?.addEventListener("click", () => {
    modalOverlay.style.display = "none";
  }, { once: true });
}

function displayScript(script) {
  openScriptModal(script || null);
}

const agentPauseReasons = {
  break: "Break",
  meal: "Meal / lunch",
  prayer: "Prayer",
  meeting: "Meeting / training",
  technical_issue: "Technical issue",
  personal: "Personal",
  other: "Other purpose"
};

function makeAgentLocationOfferKey(area) {
  return JSON.stringify([
    String(area.building || "").trim().toLowerCase(),
    String(area.zone_name || "").trim().toLowerCase(),
    String(area.location_category || area.package || "").trim().toLowerCase()
  ]);
}

function parseAgentCoordinatePair(value) {
  const coordinateText = String(value || "").trim().replace(/^[\[(]|[\])]$/g, "");
  const match = coordinateText.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

// Normalize a package plan row so it can be used everywhere an offer is used.
function packagePlanAsOffer(plan) {
  return {
    id: `plan:${plan.package_id}`,
    offer_name: plan.package_name,
    description: plan.description,
    price: plan.price,
    discount_details: plan.promotion_details || plan.promotion_names || "",
    valid_from: null,
    valid_to: null,
    isPackagePlan: true,
    package_id: plan.package_id,
    location_category: plan.location_category,
    company_names: plan.company_names
  };
}

function renderSelectedOfferDetails(offer, emptyText = "Select an offer to view its details.") {
  const details = document.getElementById("selectedOfferDetails");
  if (!details) return;
  if (!offer) {
    details.textContent = emptyText;
    return;
  }
  details.innerHTML = [
    offer.description ? `<div>${escapeHtml(offer.description)}</div>` : "",
    offer.discount_details ? `<div><strong>Discount:</strong> ${escapeHtml(offer.discount_details)}</div>` : "",
    offer.price !== null && offer.price !== "" ? `<div><strong>Price:</strong> ${escapeHtml(offer.price)}</div>` : "",
    offer.valid_from || offer.valid_to
      ? `<div><strong>Valid:</strong> ${escapeHtml([offer.valid_from, offer.valid_to].filter(Boolean).join(" to "))}</div>`
      : ""
  ].filter(Boolean).join("") || "No extra details for this offer.";
}

// Selectable options list shown inside the form — sources offers first,
// falling back to package plans so there is only ONE selectable list (no duplicates).
// The same plan can arrive from both the building-level and zone-level
// offers (or from package plans), so identical name+price+discount rows are
// collapsed to a single entry — agents never see double-double plans.
function dedupePlanOffers(offers) {
  const seen = new Set();
  return (offers || []).filter(offer => {
    const key = [
      String(offer.offer_name || "").trim().toLowerCase(),
      String(offer.price ?? "").trim(),
      String(offer.discount_details || "").trim().toLowerCase()
    ].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getSelectableOffers() {
  const source = availableLocationOffers.length
    ? availableLocationOffers
    : (currentLocationPackagePlans || []).map(packagePlanAsOffer);
  return dedupePlanOffers(source);
}

// Company Name field (#alreadyPackageSelect): jab package select ho to us
// package mein saved company name auto-select ho jaye (option mojood na ho
// to add kar diya jata hai). DB column already_package VARCHAR(50) hai.
function syncCompanyFieldFromOffer(offer) {
  const select = document.querySelector("#alreadyPackageSelect");
  if (!select || !offer) return;
  const companies = Array.isArray(offer.company_names)
    ? offer.company_names
    : String(offer.company_names || "").split(",").map(value => value.trim()).filter(Boolean);
  const company = (companies.find(value => String(value || "").trim()) || "").trim();
  if (!company) return;
  const existing = [...select.options].find(option => option.value.toLowerCase() === company.toLowerCase());
  if (existing) {
    select.value = existing.value;
    return;
  }
  const option = document.createElement("option");
  option.value = company.slice(0, 50);
  option.textContent = company;
  select.appendChild(option);
  select.value = option.value;
}

function renderLocationOfferSelection(selectedOfferId) {
  const select = document.getElementById("packageNameSelect");
  if (!select) return;
  if (!getSelectableOffers().length) {
    const quoteButton = document.getElementById("buildOfferQuoteBtn");
    if (quoteButton) quoteButton.disabled = true;
    select.innerHTML = '<option value="">No offers available for this location</option>';
    select.disabled = true;
    renderSelectedOfferDetails(null, "No offers are configured for this selected location yet.");
    renderAvailableOffersList(null);
    return;
  }
  const selectableOffers = getSelectableOffers();
  const selectedOffer = selectableOffers.find(offer => offer.id === selectedOfferId);
  const quoteButton = document.getElementById("buildOfferQuoteBtn");
  if (quoteButton) quoteButton.disabled = !currentLead || !selectedOffer;
  select.disabled = false;
  select.innerHTML = [
    '<option value="">— Select a package —</option>',
    ...selectableOffers.map(offer =>
      `<option value="${escapeHtml(offer.id)}">${escapeHtml(offer.offer_name)}${offer.price !== null && offer.price !== "" ? ` — ${escapeHtml(offer.price)}` : ""}</option>`)
  ].join("");
  select.value = selectedOffer?.id || "";
  renderSelectedOfferDetails(selectedOffer, selectedOffer ? null : "All packages are listed below — select one to continue, or leave it unselected.");
  renderAvailableOffersList(selectedOffer);
  if (selectedOffer) syncCompanyFieldFromOffer(selectedOffer);
}

function renderAvailableOffersList(selectedOffer) {
  const container = document.getElementById("locationOffersList");
  if (!container) return;
  const selectableOffers = getSelectableOffers();
  if (!selectableOffers.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `
    <div class="serviceability-offers-header">
      <strong>Available packages & discounts</strong>
      <span>${selectableOffers.length} plan${selectableOffers.length === 1 ? "" : "s"}</span>
    </div>
    <div class="serviceability-offer-list">
      ${selectableOffers.map(offer => `
        <button type="button" class="serviceability-offer-card ${selectedOffer?.id === offer.id ? "selected" : ""}"
                data-offer-id="${escapeHtml(offer.id)}">
          <strong>${escapeHtml(offer.offer_name)}</strong>
          ${offer.price !== null && offer.price !== "" ? `<span>Price: ${escapeHtml(offer.price)}</span>` : ""}
          ${offer.discount_details ? `<span class="discount">Discount: ${escapeHtml(offer.discount_details)}</span>` : ""}
          ${offer.valid_from || offer.valid_to
            ? `<small>Valid: ${escapeHtml([offer.valid_from, offer.valid_to].filter(Boolean).join(" to "))}</small>`
            : ""}
        </button>
      `).join("")}
    </div>
  `;
}

function renderLocationPackages(packages) {
  // Package plans are stored for the selectable dropdown/cards. The separate
  // read-only grid is no longer rendered in the form to avoid duplicate lists.
  if (Array.isArray(packages)) currentLocationPackagePlans = packages;
  else if (packages === null || packages === undefined) currentLocationPackagePlans = [];
}

function renderServiceabilityStatus(message, type = "info") {
  const status = document.getElementById("serviceabilityStatus");
  if (!status) return;
  status.textContent = message;
  status.dataset.status = type;
}

function renderServiceabilityMatches(matches) {
  const container = document.getElementById("serviceabilityMatches");
  if (!container) return;
  if (!matches.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = matches.map((match, index) => {
    const categories = Array.isArray(match.categories) && match.categories.length
      ? match.categories
      : match.location_category ? [match.location_category] : [];
    return `
      <button type="button" class="serviceability-match" data-serviceability-index="${index}">
        <strong>${escapeHtml(match.building || "Unnamed area")}</strong>
        <span>${escapeHtml(match.zone_name || "")}</span>
        ${categories.length ? `<span class="serviceability-categories">${categories.map(category => `<em>${escapeHtml(category)}</em>`).join("")}</span>` : ""}
        <small>${match.matchType === "building" ? "Address match" : "Zone match"} · ${(match.packages || []).length} package${(match.packages || []).length === 1 ? "" : "s"}</small>
      </button>
    `;
  }).join("");
}

async function selectServiceabilityMatch(match) {
  if (!match) return;
  const area = {
    building: match.building,
    zone_name: match.zone_name,
    location_category: match.location_category,
    package: match.location_category,
    latitude: match.latitude,
    longitude: match.longitude
  };
  applySelectedArea(area, false);
  availableLocationOffers = match.offers || [];
  renderLocationPackages(match.packages || []);
  activeLocationOfferKey = makeAgentLocationOfferKey(area);
  renderLocationOfferSelection("");
  setAgentMapStatus(match.packages?.length
    ? `${match.building} selected. ${match.packages.length} package${match.packages.length === 1 ? "" : "s"} available.`
    : `${match.building} is covered, but no packages are assigned yet.`);
  if (match.offers.length === 1) {
    renderLocationOfferSelection(match.offers[0].id);
  }
}

async function checkAddressServiceability(query) {
  const requestId = ++addressServiceabilitySequence;
  const address = String(query || "").trim();
  if (address.length < 2) {
    currentServiceability = null;
    renderServiceabilityStatus("");
    renderServiceabilityMatches([]);
    renderLocationPackages(null);
    return;
  }
  renderServiceabilityStatus("Checking service availability...");
  renderServiceabilityMatches([]);
  try {
    const result = await API.offers.serviceability(address);
    if (requestId !== addressServiceabilitySequence) return;
    currentServiceability = result;
    renderServiceabilityStatus(result.message, result.serviceable ? "success" : "error");
    renderServiceabilityMatches(result.matches || []);

    if (!result.serviceable || !result.matches?.length) {
      activeLocationOfferKey = null;
      availableLocationOffers = [];
      renderLocationPackages(null);
      renderLocationOfferSelection("");
      return;
    }

    const buildingMatches = result.matches.filter(match => match.matchType === "building");
    const exactMatches = buildingMatches.length ? buildingMatches : result.matches;
    if (exactMatches.length === 1) {
      await selectServiceabilityMatch(exactMatches[0]);
    } else if (exactMatches.length > 1) {
      activeLocationOfferKey = null;
      availableLocationOffers = [];
      renderLocationPackages(null);
      renderLocationOfferSelection("");
      renderSelectedOfferDetails(null, "Select the matching address to view its packages and discounts.");
    }
  } catch (error) {
    if (requestId !== addressServiceabilitySequence) return;
    currentServiceability = null;
    renderServiceabilityStatus(`Serviceability check failed: ${error.message}`, "error");
  }
}

async function loadLocationOffers(area, selectedOfferId) {
  const select = document.getElementById("packageNameSelect");
  if (!select) return;
  const building = String(area.building || "").trim();
  const zoneName = String(area.zone_name || "").trim();
  const category = String(area.location_category || area.package || "").trim();
  if (!building) {
    activeLocationOfferKey = null;
    availableLocationOffers = [];
    const quoteButton = document.getElementById("buildOfferQuoteBtn");
    if (quoteButton) quoteButton.disabled = true;
    select.innerHTML = '<option value="">Select a location to see offers</option>';
    select.disabled = true;
    renderSelectedOfferDetails(null, "Select a saved location to check available offers and discounts.");
    return [];
  }
  const key = makeAgentLocationOfferKey({ building, zone_name: zoneName, location_category: category });
  if (key === activeLocationOfferKey) {
    renderLocationOfferSelection(selectedOfferId || "");
    return availableLocationOffers;
  }
  activeLocationOfferKey = key;
  availableLocationOffers = [];
  select.innerHTML = '<option value="">Loading location offers...</option>';
  select.disabled = true;
  renderSelectedOfferDetails(null);
  const requestId = ++offerLoadSequence;
  try {
    const [offersResult, plansResult] = await Promise.allSettled([
      API.offers.byLocation(building, zoneName, category),
      API.offers.packagePlansByLocation(building, zoneName, category)
    ]);
    if (requestId !== offerLoadSequence || key !== activeLocationOfferKey) return;
    availableLocationOffers = offersResult.status === "fulfilled" ? offersResult.value : [];
    currentLocationPackagePlans = plansResult.status === "fulfilled" ? plansResult.value : [];
    // Offer ke sath usi package ki company jod dein taake popup/form mein
    // package select hote hi Company Name field khud fetch ho jaye. Offer
    // mein package link na ho to plan se package_id / naam match karte hain.
    const plansAsOffers = (currentLocationPackagePlans || []).map(packagePlanAsOffer);
    availableLocationOffers = availableLocationOffers.map(offer => {
      if (offer.company_names && String(offer.company_names).trim()) return offer;
      const plan = plansAsOffers.find(plan =>
        (offer.package_id && plan.package_id === offer.package_id)
        || String(plan.offer_name || "").trim().toLowerCase() === String(offer.offer_name || "").trim().toLowerCase());
      return plan?.company_names ? { ...offer, company_names: plan.company_names } : offer;
    });
    renderLocationOfferSelection(selectedOfferId || "");
    return availableLocationOffers;
  } catch (error) {
    if (requestId !== offerLoadSequence || key !== activeLocationOfferKey) return;
    select.innerHTML = '<option value="">Could not load offers</option>';
    select.disabled = true;
    renderSelectedOfferDetails(null);
    toast(`Location offers could not be loaded: ${error.message}`, "error");
    return [];
  }
}

// Location select/add hone par saved packages ka popup — user yahan se
// package select kare to wo form mein selected ho jata hai (dropdown +
// cards + Company Name field usi waqt sync ho jate hain). List
// getSelectableOffers se aati hai taake identical plans duplicate na hon.
async function showAreaOffersPopup(area) {
  const building = String(area?.building || "").trim();
  const zoneName = String(area?.zone_name || "").trim();
  const category = String(area?.location_category || area?.package || "").trim();
  if (!building) return;
  const key = makeAgentLocationOfferKey({ building, zone_name: zoneName, location_category: category });
  await loadLocationOffers(area);
  if (key !== activeLocationOfferKey) return;
  const offers = getSelectableOffers();
  const label = [building, zoneName].filter(Boolean).join(" — ");
  const currentValue = document.getElementById("packageNameSelect")?.value || "";
  const selectedId = offers.some(offer => offer.id === currentValue) ? currentValue
    : offers.some(offer => offer.id === currentLead?.offer_id) ? currentLead.offer_id : "";
  const stripTags = value => String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const body = offers.length ? `<h4>Select a package</h4>` + offers.map(offer => `
      <label class="area-offer-choice">
        <input type="radio" name="areaOfferChoice" value="${escapeHtml(offer.id)}" ${offer.id === selectedId ? "checked" : ""}>
        <span><strong>${escapeHtml(offer.offer_name)}</strong>
          ${stripTags(offer.description) ? `<span class="area-offer-description">${escapeHtml(stripTags(offer.description))}</span>` : ""}
          ${offer.company_names ? `<span><strong>Company:</strong> ${escapeHtml(Array.isArray(offer.company_names) ? offer.company_names.join(", ") : offer.company_names)}</span>` : ""}
          ${offer.discount_details ? `<span><strong>Discount:</strong> ${escapeHtml(offer.discount_details)}</span>` : ""}
          ${offer.price !== null && offer.price !== "" ? `<span><strong>Price:</strong> ${escapeHtml(offer.price)}</span>` : ""}
          ${offer.valid_from || offer.valid_to ? `<span><strong>Validity:</strong> ${escapeHtml([offer.valid_from, offer.valid_to].filter(Boolean).join(" to "))}</span>` : ""}
        </span>
      </label>`).join("")
    : '<p class="result-text">No package plans are assigned to this saved location.</p>';
  openModal(
    `Package plans for ${label}`,
    body,
    offers.length
      ? '<button type="button" data-action="closeAreaPlans">Close</button><button type="button" class="primary" data-action="selectAreaPlan">Use selected plan</button>'
      : '<button type="button" data-action="closeAreaPlans">Close</button>'
  );
  // Radio select hote hi company usi package se fetch karke Company Name
  // field mein bhar dein — "Use selected plan" par bhi ye sync hota hai.
  const modalBody = document.querySelector("#modalBody");
  if (modalBody && !modalBody.dataset.popupCompanyBound) {
    modalBody.dataset.popupCompanyBound = "true";
    modalBody.addEventListener("change", event => {
      const radio = event.target.closest('input[name="areaOfferChoice"]');
      if (!radio) return;
      const offer = getSelectableOffers().find(item => item.id === radio.value);
      if (offer) syncCompanyFieldFromOffer(offer);
    });
  }
}

registerModalAction("closeAreaPlans", closeModal);
registerModalAction("selectAreaPlan", () => {
  const selected = document.querySelector('#modalBody input[name="areaOfferChoice"]:checked');
  if (!selected) {
    toast("Choose a plan first", "warning");
    return;
  }
  const offer = getSelectableOffers().find(item => item.id === selected.value);
  if (!offer) {
    toast("The selected plan is no longer available", "error");
    return;
  }
  renderLocationOfferSelection(offer.id);
  closeModal();
  toast(`${offer.offer_name} selected for this area`, "success");
});

function renderQuoteDetails(quote) {
  const price = quote.offer.price === null || quote.offer.price === ""
    ? "Contact us for pricing"
    : quote.offer.price;
  return `
    <article class="offer-quote-document">
      <p class="eyebrow">Customer quote</p>
      <h2>${escapeHtml(quote.offer.offer_name)}</h2>
      <p><strong>Customer:</strong> ${escapeHtml(quote.customerName || "Customer")}</p>
      ${quote.email ? `<p><strong>Email:</strong> ${escapeHtml(quote.email)}</p>` : ""}
      <p><strong>Location:</strong> ${escapeHtml([quote.area, quote.zoneName].filter(Boolean).join(" — "))}</p>
      <p><strong>Price:</strong> ${escapeHtml(price)}</p>
      ${quote.offer.company_names ? `<p><strong>Company:</strong> ${escapeHtml(quote.offer.company_names)}</p>` : ""}
      <p><strong>Discount:</strong> ${escapeHtml(quote.offer.discount_details || "No discount listed")}</p>
      <p><strong>Validity:</strong> ${escapeHtml([quote.offer.valid_from, quote.offer.valid_to].filter(Boolean).join(" to ") || "As available")}</p>
      ${quote.offer.description ? `<p>${escapeHtml(quote.offer.description)}</p>` : ""}
      <small>Prepared ${escapeHtml(formatDate(quote.createdAt))}</small>
    </article>
  `;
}

function openOfferQuote() {
  if (!currentLead) return;
  const offerId = document.querySelector("#packageNameSelect")?.value;
  const offer = availableLocationOffers.find(item => item.id === offerId)
    || (currentLocationPackagePlans || []).map(packagePlanAsOffer).find(item => item.id === offerId);
  if (!offer) {
    toast("Select an available package before building a quote", "warning");
    return;
  }
  const zoneSelect = document.querySelector("#zoneSelect");
  activeQuoteData = {
    offer,
    leadId: currentLead.id,
    customerName: document.querySelector("#leadNameInput")?.value.trim() || currentLead.name || "",
    email: document.querySelector("#leadEmailInput")?.value.trim() || "",
    area: zoneSelect?.value.trim() || "",
    zoneName: zoneSelect?.dataset.zoneName || "",
    locationCategory: zoneSelect?.dataset.locationCategory || "",
    createdAt: new Date().toISOString()
  };
  openModal(
    "Customer quote",
    renderQuoteDetails(activeQuoteData),
    `<button type="button" data-action="closeOfferQuote">Close</button>
     <button type="button" data-action="printOfferQuote">Print quote</button>
     <button type="button" class="primary" data-action="emailOfferQuote" ${activeQuoteData.email ? "" : "disabled"}>Email quote</button>`
  );
}

function printOfferQuote() {
  if (!activeQuoteData) return;
  const quoteWindow = window.open("", "_blank");
  if (!quoteWindow) {
    toast("Allow pop-ups to print the customer quote", "warning");
    return;
  }
  quoteWindow.document.open();
  quoteWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Customer quote</title>
    <style>body{font-family:Arial,sans-serif;max-width:720px;margin:48px auto;padding:0 24px;color:#222}
    h2{margin-bottom:24px}p{line-height:1.6;border-bottom:1px solid #ddd;padding-bottom:8px}
    small{color:#666}</style></head><body>${renderQuoteDetails(activeQuoteData)}</body></html>`);
  quoteWindow.document.close();
  quoteWindow.focus();
  setTimeout(() => quoteWindow.print(), 150);
}

async function emailOfferQuote() {
  if (!activeQuoteData?.email) {
    toast("Enter the customer's email address first", "warning");
    return;
  }
  const button = document.querySelector('[data-action="emailOfferQuote"]');
  if (button) button.disabled = true;
  try {
    await API.leads.sendQuoteEmail(activeQuoteData.leadId, {
      offer_id: activeQuoteData.offer.id,
      email: activeQuoteData.email,
      customer_name: activeQuoteData.customerName,
      area: activeQuoteData.area,
      zone_name: activeQuoteData.zoneName,
      location_category: activeQuoteData.locationCategory
    });
    toast("Quote emailed to the customer", "success");
    closeModal();
  } catch (error) {
    toast(`Could not email quote: ${error.message}`, "error");
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

registerModalAction("closeOfferQuote", closeModal);
registerModalAction("printOfferQuote", printOfferQuote);
registerModalAction("emailOfferQuote", emailOfferQuote);

function setAgentMapStatus(message) {
  const status = document.getElementById("agentMapStatus");
  if (status) status.textContent = message;
}

function setAgentMapMarker(latitude, longitude, label) {
  if (latitude === null || latitude === undefined || String(latitude).trim() === "" ||
      longitude === null || longitude === undefined || String(longitude).trim() === "") return false;
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lon) || lon < -180 || lon > 180) return false;

  selectedMapCoordinates = { latitude: lat, longitude: lon };
  const popup = escapeHtml(label || "Selected area");
  if (agentMapMarker) {
    agentMapMarker.setLatLng([lat, lon]).setPopupContent(popup);
  } else {
    agentMapMarker = L.marker([lat, lon]).addTo(agentMap);
    agentMapMarker.bindPopup(popup);
  }
  agentMap.setView([lat, lon], Math.max(agentMap.getZoom(), 15));
  const openButton = document.getElementById("openLeadMapBtn");
  if (openButton) openButton.disabled = false;
  return true;
}

function clearAgentMapMarker() {
  activeMapLookup++;
  if (agentMap && agentMapMarker) agentMap.removeLayer(agentMapMarker);
  agentMapMarker = null;
  selectedMapCoordinates = null;
  const openButton = document.getElementById("openLeadMapBtn");
  if (openButton) openButton.disabled = true;
}

function clearAreaSearchMarkers() {
  if (areaSearchLayer) areaSearchLayer.clearLayers();
}

function filterMapToAreaResults(results, query) {
  if (!agentMap || !areaSearchLayer) return;
  clearAreaSearchMarkers();
  const mappedResults = results.filter(area => {
    const lat = Number(area.latitude);
    const lon = Number(area.longitude);
    return area.latitude !== null && area.latitude !== "" &&
      area.longitude !== null && area.longitude !== "" &&
      Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
      Number.isFinite(lon) && lon >= -180 && lon <= 180;
  });

  if (!mappedResults.length) {
    setAgentMapStatus(results.length
      ? `Found ${results.length} matching areas, but none have map coordinates.`
      : `No saved areas match "${query}". Use + to add this address.`);
    return;
  }

  const bounds = [];
  mappedResults.forEach(area => {
    const position = [Number(area.latitude), Number(area.longitude)];
    const label = [area.building || area.ga_id, area.zone_name].filter(Boolean).join(" — ");
    const marker = L.circleMarker(position, {
      radius: 7,
      color: "#56319a",
      weight: 2,
      fillColor: "#8b5fcf",
      fillOpacity: 0.85
    }).bindPopup(escapeHtml(label || "Saved area"));
    areaSearchLayer.addLayer(marker);
    bounds.push(position);
  });

  if (bounds.length === 1) agentMap.setView(bounds[0], Math.max(agentMap.getZoom(), 14));
  else agentMap.fitBounds(bounds, { padding: [24, 24], maxZoom: 15 });
  setAgentMapStatus(`${mappedResults.length} matching saved area${mappedResults.length === 1 ? "" : "s"} shown on the map.`);
}

async function searchMapTilerAddresses(query) {
  if (!mapTilerApiKey) throw new Error("MapTiler is not configured");
  const params = new URLSearchParams({
    key: mapTilerApiKey,
    limit: "5",
    language: "en"
  });
  const response = await fetch(
    `https://api.maptiler.com/geocoding/${encodeURIComponent(query)}.json?${params}`,
    { cache: "no-store" }
  );
  if (!response.ok) throw new Error(`Address search returned HTTP ${response.status}`);
  const data = await response.json();
  return (data.features || []).map(feature => {
    const center = feature.center || [];
    const zone = (feature.context || []).find(item =>
      /^(place|locality|district|region)\./.test(item.id || "")
    );
    const building = String(feature.place_name || feature.text || "").slice(0, 255);
    return {
      building,
      zone_name: zone?.text || feature.text || "",
      latitude: center[1],
      longitude: center[0],
      package: "",
      ga_id: "",
      source: "maptiler"
    };
  }).filter(feature =>
    feature.building &&
    Number.isFinite(Number(feature.latitude)) &&
    Number.isFinite(Number(feature.longitude))
  );
}

function applySelectedArea(area, loadOffers = true) {
  const zoneSelect = document.getElementById("zoneSelect");
  if (!zoneSelect) return;
  const building = area.building || area.zone_name || "";
  const category = area.location_category || area.package || "";
  zoneSelect.value = building;
  zoneSelect.dataset.zoneName = area.zone_name || "";
  zoneSelect.dataset.locationCategory = category;
  zoneSelect.dataset.locationSelected = "true";
  zoneSelect.dataset.latitude = area.latitude ?? "";
  zoneSelect.dataset.longitude = area.longitude ?? "";
  const formArea = document.getElementById("leadAreaDisplay");
  if (formArea) formArea.value = building;
  if (loadOffers) {
    loadLocationOffers({
      building,
      zone_name: zoneSelect.dataset.zoneName,
      location_category: category
    }, currentLead?.offer_id);
  } else {
    activeLocationOfferKey = null;
    availableLocationOffers = [];
    renderLocationPackages(null);
    const select = document.getElementById("packageNameSelect");
    if (select) {
      select.innerHTML = '<option value="">Loading plans for this area...</option>';
      select.disabled = true;
    }
    renderSelectedOfferDetails(null, "Loading plans for the selected area...");
  }

  const badge = document.getElementById("selectedAreaBadge");
  if (badge) {
    badge.textContent = category;
    badge.style.display = category ? "inline-block" : "none";
  }
}

async function setupAgentMap() {
  const mapElement = document.getElementById("agentLeadMap");
  if (!mapElement || typeof L === "undefined") {
    setAgentMapStatus("The map could not be loaded. Check your internet connection and reload.");
    return;
  }

  let apiKey;
  try {
    ({ apiKey } = await API.areas.mapConfig());
  } catch (error) {
    setAgentMapStatus(`Map configuration could not be loaded: ${error.message}`);
    return;
  }
  if (!apiKey) {
    setAgentMapStatus("MapTiler API key is missing. Add MAPTILER_API_KEY to the server .env file.");
    return;
  }
  mapTilerApiKey = apiKey;

  agentMap = L.map(mapElement).setView([25.2048, 55.2708], 10);
  L.tileLayer(`https://api.maptiler.com/maps/streets-v4/{z}/{x}/{y}.png?key=${encodeURIComponent(apiKey)}`, {
    tileSize: 512,
    zoomOffset: -1,
    minZoom: 1,
    maxZoom: 19,
    crossOrigin: true,
    attribution: '&copy; <a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener noreferrer">MapTiler</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
  }).addTo(agentMap);
  areaSearchLayer = L.layerGroup().addTo(agentMap);

  agentMap.on("click", async event => {
    clearAreaSearchMarkers();
    const lookupId = ++activeMapLookup;
    setAgentMapMarker(event.latlng.lat, event.latlng.lng, "Finding nearest saved area...");
    setAgentMapStatus("Looking for a saved area near this point...");
    try {
      const areas = await API.areas.nearby(event.latlng.lat, event.latlng.lng);
      if (lookupId !== activeMapLookup) return;
      if (!areas.length) {
        setAgentMapStatus("No saved area within 5 km. Try a mapped area or building from the search field.");
        if (agentMapMarker) agentMapMarker.setPopupContent("No saved area within 5 km");
        return;
      }

      const nearest = areas[0];
      applySelectedArea(nearest, false);
      const label = [nearest.building, nearest.zone_name].filter(Boolean).join(" — ");
      setAgentMapMarker(nearest.latitude, nearest.longitude, label);
      const distance = Math.round(Number(nearest.distance_m));
      setAgentMapStatus(`Nearest saved area: ${label}${Number.isFinite(distance) ? ` (${distance} m)` : ""}. Area filled.`);
            await showAreaOffersPopup(nearest);
    } catch (error) {
      if (lookupId !== activeMapLookup) return;
      setAgentMapStatus(`Could not find a nearby area: ${error.message}`);
    }
  });

  document.getElementById("showLeadAreaBtn")?.addEventListener("click", showLeadAreaOnMap);
  document.getElementById("openLeadMapBtn")?.addEventListener("click", () => {
    if (!selectedMapCoordinates) return;
    const { latitude, longitude } = selectedMapCoordinates;
    window.open(
      `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`,
      "_blank",
      "noopener,noreferrer"
    );
  });

  setAgentMapStatus("Select a point on the map to find the nearest saved area.");
  setTimeout(() => agentMap.invalidateSize(), 100);
}

async function showLeadAreaOnMap() {
  const zoneSelect = document.getElementById("zoneSelect");
  if (!agentMap || !zoneSelect) return;
  const areaName = zoneSelect.value.trim();
  const zoneName = zoneSelect.dataset.zoneName || "";
  if (!areaName) {
    setAgentMapStatus("Select a lead area first, or click a point on the map.");
    return;
  }

  clearAreaSearchMarkers();
  const pastedCoordinates = parseAgentCoordinatePair(areaName);
  if (pastedCoordinates) {
    setAgentMapMarker(pastedCoordinates.latitude, pastedCoordinates.longitude, "Searched coordinates");
    agentMap.setView([pastedCoordinates.latitude, pastedCoordinates.longitude], Math.max(agentMap.getZoom(), 14));
    setAgentMapStatus("Searching saved areas near these coordinates...");
    try {
      const nearbyAreas = await API.areas.nearby(pastedCoordinates.latitude, pastedCoordinates.longitude);
      if (nearbyAreas.length) {
        applySelectedArea(nearbyAreas[0], false);
        await showAreaOffersPopup(nearbyAreas[0]);
        setAgentMapStatus(`Nearest saved area: ${[nearbyAreas[0].building, nearbyAreas[0].zone_name].filter(Boolean).join(" — ")}. Packages loaded.`);
      } else {
        setAgentMapStatus("No saved area within 5 km of these coordinates.");
      }
    } catch (error) {
      setAgentMapStatus(`Could not load nearby areas: ${error.message}`);
    }
    return;
  }
  const directCoordinates = setAgentMapMarker(
    zoneSelect.dataset.latitude,
    zoneSelect.dataset.longitude,
    [areaName, zoneName].filter(Boolean).join(" — ")
  );
  if (directCoordinates) {
    setAgentMapStatus(`Showing ${[areaName, zoneName].filter(Boolean).join(" — ")}.`);
    return;
  }

  setAgentMapStatus("Searching saved areas for map coordinates...");
  try {
    const results = await API.areas.search(areaName);
    const normalizedArea = areaName.toLowerCase();
    const normalizedZone = zoneName.toLowerCase();
    const match = results.find(item =>
      (item.building || "").toLowerCase() === normalizedArea &&
      (!normalizedZone || (item.zone_name || "").toLowerCase() === normalizedZone)
    ) || results.find(item => (item.zone_name || "").toLowerCase() === normalizedArea);
    if (!match || !setAgentMapMarker(match.latitude, match.longitude, [match.building, match.zone_name].filter(Boolean).join(" — "))) {
      setAgentMapStatus("No map coordinates are saved for this area.");
      return;
    }
    const sameSelection = zoneSelect.dataset.locationSelected === "true"
      && zoneSelect.value.trim().toLowerCase() === String(match.building || "").trim().toLowerCase()
      && String(zoneSelect.dataset.zoneName || "").trim().toLowerCase() === String(match.zone_name || "").trim().toLowerCase()
      && String(zoneSelect.dataset.locationCategory || "").trim().toLowerCase() === String(match.package || "").trim().toLowerCase();
    if (sameSelection) {
      zoneSelect.dataset.latitude = match.latitude ?? "";
      zoneSelect.dataset.longitude = match.longitude ?? "";
    } else {
      applySelectedArea(match);
    }
    setAgentMapStatus(`Showing ${[match.building, match.zone_name].filter(Boolean).join(" — ")}.`);
  } catch (error) {
    setAgentMapStatus(`Could not load area coordinates: ${error.message}`);
  }
}

function updateTimerDisplay() {
  const m = Math.floor(callTimerSeconds / 60).toString().padStart(2, "0");
  const s = (callTimerSeconds % 60).toString().padStart(2, "0");
  const el = document.querySelector("#callTimer");
  if (el) el.textContent = `${m}:${s}`;
}

function checkLateResponse() {
  const m = Math.floor(callTimerSeconds / 60).toString().padStart(2, "0");
  const s = (callTimerSeconds % 60).toString().padStart(2, "0");
  if (callTimerSeconds >= 180 && !latePopupShown) {
    latePopupShown = true;
    document.querySelector("#latePopupTimer").textContent = `${m}:${s}`;
    document.querySelector("#latePopup").style.display = "grid";
  } else if (latePopupShown) {
    document.querySelector("#latePopupTimer").textContent = `${m}:${s}`;
  }
}

function startCallTimer() {
  stopCallTimer();
  callTimerSeconds = 0;
  latePopupShown = false;
  resumeCallTimer();
}

function pauseCallTimer() {
  if (callTimerInterval) {
    clearInterval(callTimerInterval);
    callTimerInterval = null;
  }
}

function resumeCallTimer() {
  if (!currentLead || activeAgentPause || callTimerInterval) return;
  const timerEl = document.querySelector("#callTimer");
  if (timerEl) timerEl.style.display = "block";
  updateTimerDisplay();
  callTimerInterval = setInterval(() => {
    callTimerSeconds++;
    updateTimerDisplay();
    checkLateResponse();
  }, 1000);
}

function stopCallTimer() {
  if (callTimerInterval) {
    clearInterval(callTimerInterval);
    callTimerInterval = null;
  }
  callTimerSeconds = 0;
  latePopupShown = false;
  const timerEl = document.querySelector("#callTimer");
  if (timerEl) {
    timerEl.style.display = "none";
    timerEl.textContent = "00:00";
  }
  const latePopup = document.querySelector("#latePopup");
  if (latePopup) latePopup.style.display = "none";
}

function updateAgentPauseControls() {
  const pauseButton = document.querySelector("#toggleAgentPauseBtn");
  if (pauseButton) {
    pauseButton.disabled = !agentPauseStateLoaded;
    pauseButton.textContent = activeAgentPause ? "Resume timers" : "Pause timers";
    pauseButton.setAttribute("aria-pressed", activeAgentPause ? "true" : "false");
  }
  const status = document.querySelector("#agentPauseStatus");
  if (status) {
    status.hidden = !activeAgentPause;
    status.textContent = activeAgentPause
      ? `Paused: ${agentPauseReasons[activeAgentPause.reason] || activeAgentPause.reason}${activeAgentPause.reason_detail ? ` — ${activeAgentPause.reason_detail}` : ""}. Resume when ready.`
      : "";
  }
  const nextButton = document.querySelector("#nextLeadBtn");
  if (nextButton) {
    nextButton.disabled = !agentPauseStateLoaded
      || !!activeAgentPause
      || !!currentLead
      || cooldownSeconds > 0
      || !!cooldownInterval;
  }
}

function renderCooldownState() {
  const box = document.querySelector("#cooldownBox");
  const timerEl = document.querySelector("#cooldownTimer");
  const timerLabel = document.querySelector("#cooldownLabel");
  const pauseMessage = document.querySelector("#cooldownPauseMessage");
  const bar = document.querySelector("#cooldownBar");
  const skipButton = document.querySelector("#skipCooldownBtn");
  if (!box) return;

  box.style.display = cooldownSeconds > 0 ? "block" : "none";
  if (timerEl) timerEl.textContent = cooldownSeconds;
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, (cooldownSeconds / 30) * 100))}%`;
  if (activeAgentPause && cooldownSeconds > 0) {
    if (timerLabel) timerLabel.style.display = "none";
    if (pauseMessage) {
      pauseMessage.style.display = "block";
      pauseMessage.textContent = `Paused — ${agentPauseReasons[activeAgentPause.reason] || activeAgentPause.reason}. ${cooldownSeconds} seconds remain.`;
    }
    if (skipButton) {
      skipButton.disabled = true;
      skipButton.textContent = "Paused";
    }
  } else {
    if (timerLabel) timerLabel.style.display = "";
    if (pauseMessage) pauseMessage.style.display = "none";
    if (skipButton) {
      skipButton.disabled = !cooldownInterval;
      skipButton.textContent = "Skip Wait";
    }
  }
  updateAgentPauseControls();
}

function stopCooldownTimer(resetCountdown = true) {
  if (cooldownInterval) {
    clearInterval(cooldownInterval);
    cooldownInterval = null;
  }
  if (resetCountdown) cooldownSeconds = 0;
  renderCooldownState();
}

function startCooldownTimer(resetCountdown = true) {
  stopCooldownTimer(false);
  if (resetCountdown) cooldownSeconds = 30;
  renderCooldownState();
  if (cooldownSeconds <= 0 || activeAgentPause || !agentPauseStateLoaded) return;

  cooldownInterval = setInterval(() => {
    cooldownSeconds--;
    renderCooldownState();
    if (cooldownSeconds <= 0) {
      stopCooldownTimer();
      loadNextLead();
    }
  }, 1000);
  renderCooldownState();
}

function pauseCooldownTimer() {
  if (cooldownInterval) {
    clearInterval(cooldownInterval);
    cooldownInterval = null;
  }
  renderCooldownState();
}

async function loadAgentPauseState() {
  try {
    const pause = await API.agentPauses.current();
    if (pause !== null && (
      typeof pause !== "object" ||
      typeof pause.id !== "string" ||
      !Object.prototype.hasOwnProperty.call(agentPauseReasons, pause.reason)
    )) {
      throw new Error("The server returned an invalid pause status");
    }
    activeAgentPause = pause;
    agentPauseStateLoaded = true;
    if (activeAgentPause) {
      pauseCooldownTimer();
      pauseCallTimer();
    }
    updateAgentPauseControls();
  } catch (error) {
    agentPauseStateLoaded = false;
    updateAgentPauseControls();
    toast(`Agent pause status could not be loaded: ${error.message}`, "error");
  }
}

function openAgentPauseDialog() {
  pauseDialogActive = true;
  pauseDialogCooldownWasRunning = !!cooldownInterval;
  pauseCooldownTimer();
  openModal("Pause automatic lead assignment", `
    <p class="result-text">Pausing stops the call and next-lead timers and prevents another lead from loading. Your current call stays open; resume when ready.</p>
    <label class="field">
      <span>Pause reason</span>
      <select id="agentPauseReason">
        <option value="break">Break</option>
        <option value="meal">Meal / lunch</option>
        <option value="prayer">Prayer</option>
        <option value="meeting">Meeting / training</option>
        <option value="technical_issue">Technical issue</option>
        <option value="personal">Personal</option>
        <option value="other">Other purpose</option>
      </select>
    </label>
    <label class="field" id="agentPauseOtherField" hidden>
      <span>Describe the other purpose *</span>
      <textarea id="agentPauseOtherReason" rows="3" maxlength="500" placeholder="Enter the pause reason"></textarea>
    </label>
  `, `
    <button type="button" data-action="closeAgentPause">Cancel</button>
    <button type="button" class="primary" data-action="confirmAgentPause">Pause</button>
  `);

  const reasonSelect = document.querySelector("#agentPauseReason");
  const otherField = document.querySelector("#agentPauseOtherField");
  reasonSelect.addEventListener("change", () => {
    otherField.hidden = reasonSelect.value !== "other";
  });
}

function closeAgentPauseDialog() {
  closeModal();
  pauseDialogActive = false;
  if (pauseDialogCooldownWasRunning && !activeAgentPause) startCooldownTimer(false);
  pauseDialogCooldownWasRunning = false;
}

document.querySelector("#modalClose")?.addEventListener("click", () => {
  if (pauseDialogActive) closeAgentPauseDialog();
});
document.querySelector("#modalOverlay")?.addEventListener("click", event => {
  if (event.target === document.querySelector("#modalOverlay") && pauseDialogActive) {
    closeAgentPauseDialog();
  }
});

registerModalAction("closeAgentPause", closeAgentPauseDialog);
registerModalAction("confirmAgentPause", async () => {
  const reason = document.querySelector("#agentPauseReason")?.value;
  const reasonDetail = document.querySelector("#agentPauseOtherReason")?.value.trim() || "";
  if (reason === "other" && !reasonDetail) {
    toast("Please describe the other pause reason", "error");
    document.querySelector("#agentPauseOtherReason").focus();
    return;
  }

  const wasCooldownRunning = pauseDialogCooldownWasRunning;
  pauseDialogActive = false;
  pauseDialogCooldownWasRunning = false;
  pauseCooldownTimer();
  try {
    activeAgentPause = await API.agentPauses.pause(reason, reasonDetail);
    pauseCallTimer();
    renderCooldownState();
    closeModal();
    toast(`Auto-next paused: ${agentPauseReasons[reason]}`, "success");
  } catch (error) {
    toast(error.message, "error");
    await loadAgentPauseState();
    if (agentPauseStateLoaded && !activeAgentPause) {
      if (wasCooldownRunning) {
        closeModal();
        startCooldownTimer(false);
      }
      resumeCallTimer();
    }
  }
});

async function resumeAgentPause() {
  try {
    const pause = await API.agentPauses.resume();
    activeAgentPause = null;
    renderCooldownState();
    resumeCallTimer();
    if (!currentLead && cooldownSeconds > 0) startCooldownTimer(false);
    const duration = Number(pause.duration_seconds);
    toast(`Auto-next resumed${Number.isFinite(duration) ? ` after ${duration} seconds` : ""}`, "success");
  } catch (error) {
    toast(error.message, "error");
    await loadAgentPauseState();
  }
}

function showDuplicateLeadPrompt(duplicatePrompt) {
  activeDuplicatePrompt = duplicatePrompt;
  const isSameAgent = duplicatePrompt.duplicateType === "same_agent";
  const details = duplicatePrompt.duplicateDetails;
  const body = isSameAgent
    ? `<p>A matching lead already belongs to you. Review its existing status and details before deciding whether to continue.</p>
       <div class="duplicate-lead-details">
         <p><strong>Customer:</strong> ${escapeHtml(details.name || "Unnamed customer")}</p>
         <p><strong>Status:</strong> ${escapeHtml(String(details.status || "unknown").replace(/_/g, " "))}</p>
         ${details.email ? `<p><strong>Email:</strong> ${escapeHtml(details.email)}</p>` : ""}
         ${details.campaign_name ? `<p><strong>Campaign:</strong> ${escapeHtml(details.campaign_name)}</p>` : ""}
         ${details.area || details.zone_name ? `<p><strong>Area:</strong> ${escapeHtml([details.area, details.zone_name].filter(Boolean).join(" — "))}</p>` : ""}
         ${details.package_name ? `<p><strong>Offer:</strong> ${escapeHtml(details.package_name)}</p>` : ""}
         <p><strong>Attempts:</strong> ${escapeHtml(details.attempts ?? 0)}</p>
         ${details.interest_tag ? `<p><strong>Interest:</strong> ${escapeHtml(details.interest_tag.replace(/_/g, " "))}</p>` : ""}
         ${details.last_note ? `<p><strong>Last note:</strong> ${escapeHtml(details.last_note)}</p>` : ""}
         <small>Matched by ${escapeHtml(duplicatePrompt.matchedOn)} · Updated ${escapeHtml(formatDate(details.updated_at))}</small>
       </div>`
    : `<p>This customer has a matching lead assigned to another agent.</p>
       <p><strong>Assigned agent:</strong> ${escapeHtml(duplicatePrompt.ownerName || "No assigned agent")}</p>
       <p>Customer details stay hidden. Request approval from HR, a manager, team leader, or admin before calling.</p>
       ${duplicatePrompt.requestStatus === "pending" ? "<p class=\"duplicate-request-status\">Approval request is pending.</p>" : ""}
       ${duplicatePrompt.requestStatus === "denied" ? "<p class=\"duplicate-request-status\">Approval request was rejected.</p>" : ""}
       ${duplicatePrompt.requestStatus === "approved"
         ? "<p class=\"duplicate-request-status\">Approval granted. Retry to load the lead.</p>"
         : ""}`;
  const footer = isSameAgent
    ? `<button type="button" data-action="closeDuplicatePrompt">Close</button>
       <button type="button" class="primary" data-action="continueSameAgentDuplicate">${duplicatePrompt.emailCheck ? "Continue current call" : "Continue with lead"}</button>`
    : duplicatePrompt.requestStatus === "approved"
      ? `<button type="button" data-action="closeDuplicatePrompt">Close</button>
         <button type="button" class="primary" data-action="retryApprovedDuplicate">${duplicatePrompt.emailCheck ? "Continue current call" : "Try again"}</button>`
      : duplicatePrompt.requestStatus === "pending"
        ? `<button type="button" data-action="closeDuplicatePrompt">Close</button>
           <button type="button" class="primary" data-action="checkDuplicateApproval">Check approval</button>`
        : `<button type="button" data-action="closeDuplicatePrompt">Close</button>
           <button type="button" class="primary" data-action="requestDuplicateApproval">Request approval</button>`;
  openModal("Duplicate lead check", body, footer);
}

registerModalAction("closeDuplicatePrompt", closeModal);
registerModalAction("continueSameAgentDuplicate", async () => {
  if (!activeDuplicatePrompt || activeDuplicatePrompt.duplicateType !== "same_agent") return;
  if (activeDuplicatePrompt.emailCheck) {
    emailDuplicateApprovalRequired = false;
    closeModal();
    return;
  }
  const duplicateLeadId = activeDuplicatePrompt.duplicateLeadId;
  closeModal();
  await loadNextLead(duplicateLeadId);
});
registerModalAction("requestDuplicateApproval", async () => {
  if (!activeDuplicatePrompt || activeDuplicatePrompt.duplicateType !== "other_agent") return;
  try {
    const request = await API.leads.requestDuplicateAccess(
      activeDuplicatePrompt.candidateLeadId,
      activeDuplicatePrompt.duplicateLeadId,
      activeDuplicatePrompt.emailCheck ? document.querySelector("#leadEmailInput")?.value.trim() : ""
    );
    activeDuplicatePrompt.requestId = request.id;
    activeDuplicatePrompt.requestStatus = request.status;
    showDuplicateLeadPrompt(activeDuplicatePrompt);
    toast("Approval request sent to HR, managers, team leaders, and admin", "success");
  } catch (error) {
    toast(`Could not request approval: ${error.message}`, "error");
  }
});
registerModalAction("checkDuplicateApproval", async () => {
  if (!activeDuplicatePrompt?.requestId) return;
  try {
    const request = await API.leads.duplicateAccessRequestStatus(activeDuplicatePrompt.requestId);
    activeDuplicatePrompt.requestStatus = request.status;
    showDuplicateLeadPrompt(activeDuplicatePrompt);
  } catch (error) {
    toast(`Could not check approval status: ${error.message}`, "error");
  }
});
registerModalAction("retryApprovedDuplicate", async () => {
  if (activeDuplicatePrompt?.emailCheck) {
    emailDuplicateApprovalRequired = false;
    closeModal();
    return;
  }
  closeModal();
  await loadNextLead();
});

function handleDuplicateAccessDecision(data) {
  if (!activeDuplicatePrompt || activeDuplicatePrompt.requestId !== data?.requestId) return;
  activeDuplicatePrompt.requestStatus = data.status;
  if (activeDuplicatePrompt.emailCheck && data.status === "approved") {
    emailDuplicateApprovalRequired = false;
  }
  showDuplicateLeadPrompt(activeDuplicatePrompt);
}

async function checkCustomerEmailDuplicate(email) {
  if (!currentLead) return;
  const requestId = ++emailDuplicateCheckSequence;
  const normalizedEmail = String(email || "").trim();
  if (!normalizedEmail) {
    emailDuplicateApprovalRequired = false;
    return;
  }

  emailDuplicateApprovalRequired = true;
  try {
    const result = await API.leads.checkEmailDuplicate(currentLead.id, normalizedEmail);
    if (requestId !== emailDuplicateCheckSequence || !currentLead) return;
    if (!result.duplicateCheck) {
      emailDuplicateApprovalRequired = false;
      return;
    }
    activeDuplicatePrompt = result;
    const canProceedWithoutApproval = result.duplicateType === "same_agent" || result.requestStatus === "approved";
    emailDuplicateApprovalRequired = !canProceedWithoutApproval;
    showDuplicateLeadPrompt(result);
  } catch (error) {
    if (requestId !== emailDuplicateCheckSequence) return;
    emailDuplicateApprovalRequired = true;
    toast(`Could not check the customer's email for duplicate leads: ${error.message}`, "error");
  }
}

async function loadNextLead(acknowledgeDuplicateLeadId = null) {
  if (!agentPauseStateLoaded) {
    toast("Pause status is not available; try again shortly", "error");
    return;
  }
  if (activeAgentPause) {
    toast("Resume auto-next before loading another lead", "warning");
    return;
  }
  try {
    stopCooldownTimer();
    if (typeof checkDncReminder === "function") await checkDncReminder();

    const lead = await API.leads.next(acknowledgeDuplicateLeadId);
    if (lead.duplicateCheck) {
      renderAgentDesk();
      showDuplicateLeadPrompt(lead);
      return;
    }
    emailDuplicateApprovalRequired = false;
    currentLead = lead;
    currentLead.revealed = true;
    dncPopupShownForLeadId = null;
    startCallTimer();

    if (lead.dncWarning && typeof showDncrPopup === "function") {
      dncPopupShownForLeadId = lead.id;
      showDncrPopup(lead.dncWarning);
    }

    renderAgentDesk();
    await Promise.all([
      loadClientDocuments(lead.id),
      loadCustomerHistory(lead.id)
    ]);
    toast("Lead locked to you - Number revealed", "success");
  } catch (e) {
    toast(e.message, "error");
  }
}

function renderCustomerHistory(history) {
  const timeline = document.querySelector("#customerHistoryTimeline");
  const summary = document.querySelector("#customerHistoryPanel summary");
  if (!timeline || !summary) return;
  const events = history.events || [];
  summary.textContent = `Customer history (${events.length} previous call${events.length === 1 ? "" : "s"})`;
  if (!events.length) {
    timeline.innerHTML = '<p class="result-text">No previous calls have been recorded for this customer.</p>';
    return;
  }

  timeline.innerHTML = events.map(event => `
    <article class="customer-history-item">
      <header>
        <strong>${escapeHtml(String(event.status || "Call").replace(/_/g, " "))}</strong>
        <time>${escapeHtml(formatDate(event.created_at))}</time>
      </header>
      <small>${escapeHtml(event.user_name || "Unknown agent")}</small>
      ${event.note ? `<p>${escapeHtml(event.note)}</p>` : ""}
      ${event.callback_at ? `<p><strong>Follow-up:</strong> ${escapeHtml(formatDate(event.callback_at))}</p>` : ""}
      ${event.interest_tag ? `<p><strong>Interest:</strong> ${escapeHtml(event.interest_tag.replace(/_/g, " "))}</p>` : ""}
      ${event.offer_name ? `<p><strong>Offer:</strong> ${escapeHtml(event.offer_name)}${event.offer_price !== null ? ` · ${escapeHtml(event.offer_price)}` : ""}${event.offer_discount ? ` · ${escapeHtml(event.offer_discount)}` : ""}</p>` : ""}
      ${Number(event.call_duration_seconds) > 0 ? `<small>Call duration: ${escapeHtml(event.call_duration_seconds)} sec</small>` : ""}
    </article>
  `).join("");
}

async function loadCustomerHistory(leadId) {
  const timeline = document.querySelector("#customerHistoryTimeline");
  if (!timeline) return;
  const requestId = ++customerHistoryRequestSequence;
  timeline.innerHTML = '<p class="result-text">Loading customer history...</p>';
  try {
    const history = await API.leads.history(leadId);
    if (requestId !== customerHistoryRequestSequence || currentLead?.id !== leadId) return;
    renderCustomerHistory(history);
  } catch (error) {
    if (requestId !== customerHistoryRequestSequence || currentLead?.id !== leadId) return;
    timeline.innerHTML = `<p class="error-text">Could not load customer history: ${escapeHtml(error.message)}</p>`;
  }
}

function formatClientDocumentSize(size) {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderClientDocuments(documents) {
  const list = document.querySelector("#clientDocumentsList");
  if (!list) return;
  if (!documents.length) {
    list.innerHTML = '<p class="result-text">No client documents saved for this lead.</p>';
    return;
  }

  list.innerHTML = documents.map(document => `
    <article class="client-document-item">
      <div>
        <strong>${escapeHtml(document.original_name)}</strong>
        <small>${escapeHtml(formatClientDocumentSize(document.file_size))} · ${escapeHtml(formatDate(document.created_at))}</small>
      </div>
      <button type="button" class="client-document-download" data-client-document-id="${escapeHtml(document.id)}">Download</button>
    </article>
  `).join("");
}

async function loadClientDocuments(leadId) {
  const list = document.querySelector("#clientDocumentsList");
  if (!list) return;
  const requestId = ++clientDocumentsLoadSequence;
  list.innerHTML = '<p class="result-text">Loading client documents...</p>';
  try {
    const documents = await API.leads.documents(leadId);
    if (requestId !== clientDocumentsLoadSequence || currentLead?.id !== leadId) return;
    renderClientDocuments(documents);
  } catch (error) {
    if (requestId !== clientDocumentsLoadSequence || currentLead?.id !== leadId) return;
    list.innerHTML = `<p class="error-text">${escapeHtml(error.message)}</p>`;
    toast(`Could not load client documents: ${error.message}`, "error");
  }
}

function updateClientDocumentControls() {
  const input = document.querySelector("#clientDocumentsInput");
  const uploadButton = document.querySelector("#uploadClientDocumentsBtn");
  if (input) input.disabled = !currentLead || uploadingClientDocuments;
  if (uploadButton) {
    uploadButton.disabled = !currentLead || uploadingClientDocuments || !input?.files.length;
  }
  const submitButton = document.querySelector("#submitStatusBtn");
  if (submitButton && uploadingClientDocuments) submitButton.disabled = true;
}

async function uploadClientDocuments() {
  const input = document.querySelector("#clientDocumentsInput");
  const uploadButton = document.querySelector("#uploadClientDocumentsBtn");
  const submitButton = document.querySelector("#submitStatusBtn");
  if (!currentLead || !input || !uploadButton || uploadingClientDocuments) return;

  const files = Array.from(input.files || []);
  if (!files.length) {
    toast("Choose at least one client document", "warning");
    input.focus();
    return;
  }
  if (files.length > 5 || files.some(file => file.size > 10 * 1024 * 1024) ||
      files.reduce((total, file) => total + file.size, 0) > 25 * 1024 * 1024) {
    toast("Choose up to 5 files, each 10 MB or less and 25 MB total", "error");
    return;
  }

  const leadId = currentLead.id;
  uploadingClientDocuments = true;
  uploadButton.disabled = true;
  input.disabled = true;
  if (submitButton) submitButton.disabled = true;
  try {
    const savedDocuments = await API.leads.uploadDocuments(leadId, files);
    if (currentLead?.id !== leadId) return;
    input.value = "";
    toast(`${savedDocuments.length} client document${savedDocuments.length === 1 ? "" : "s"} saved`, "success");
    await loadClientDocuments(leadId);
  } catch (error) {
    toast(`Could not save client documents: ${error.message}`, "error");
  } finally {
    uploadingClientDocuments = false;
    updateClientDocumentControls();
    if (submitButton) submitButton.disabled = !currentLead;
  }
}

async function downloadClientDocument(documentId, button) {
  if (!currentLead || !documentId || button.disabled) return;
  button.disabled = true;
  try {
    const file = await API.leads.downloadDocument(currentLead.id, documentId);
    const url = URL.createObjectURL(file.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  } catch (error) {
    toast(`Could not download client document: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
}

async function copyNumber() {
  if (!currentLead || !currentLead.revealed || !policy.allowCopyButton) return;
  try {
    await navigator.clipboard.writeText(normalizePhoneDisplay(currentLead.phone));
    toast("Number copied", "success");
  } catch {
    toast("Copy failed", "error");
  }
}

async function submitStatus() {
  if (!currentLead) return;
  if (emailDuplicateApprovalRequired) {
    toast("This email matches another agent's lead. Get approval before submitting this call.", "warning");
    return;
  }
  if (uploadingClientDocuments) {
    toast("Wait for client documents to finish uploading", "warning");
    return;
  }
  const status = document.querySelector("#statusSelect").value;
  const name = document.querySelector("#leadNameInput")?.value.trim() || "";
  const email = document.querySelector("#leadEmailInput")?.value.trim() || "";
  const note = document.querySelector("#noteInput").value.trim();
  const callbackAt = document.querySelector("#callbackAt").value;
  const area = document.querySelector("#zoneSelect").value;
  const zoneSelect = document.querySelector("#zoneSelect");
  const zoneName = zoneSelect.dataset.locationSelected === "true"
    ? zoneSelect.dataset.zoneName || ""
    : area;
  const locationCategory = zoneSelect.dataset.locationCategory || "";
  const alreadyPackage = document.querySelector("#alreadyPackageSelect").value;
  const selectedOfferId = document.querySelector("#packageNameSelect")?.value || "";
  const selectedOffer = availableLocationOffers.find(offer => offer.id === selectedOfferId)
    || (currentLocationPackagePlans || []).map(packagePlanAsOffer).find(offer => offer.id === selectedOfferId);
  const interestTag = document.querySelector("#interestTagSelect")?.value || "";

  if (email && (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  )) {
    toast("Enter a valid customer email address", "error");
    document.querySelector("#leadEmailInput").focus();
    return;
  }

  if (status === "callback") {
    const callbackDate = new Date(callbackAt);
    if (!callbackAt || Number.isNaN(callbackDate.getTime()) || callbackDate <= new Date()) {
      toast("Callback date and time must be in the future", "error");
      document.querySelector("#callbackAt").focus();
      return;
    }
    if (!note) {
      toast("Please enter a callback reason/description", "error");
      document.querySelector("#noteInput").focus();
      return;
    }
  }

  try {
    await API.attempts.create({
      lead_id: currentLead.id,
      status,
      name,
      email,
      note,
      callback_at: callbackAt,
      area,
      zone_name: zoneName,
      location_category: locationCategory,
      already_package: alreadyPackage,
      offer_id: selectedOffer?.package_id || selectedOffer?.id || null,
      interest_tag: interestTag
    });
    stopCallTimer();
    currentLead = null;
    emailDuplicateApprovalRequired = false;
    emailDuplicateCheckSequence++;
    clientDocumentsLoadSequence++;
    customerHistoryRequestSequence++;
    dncPopupShownForLeadId = null;
    if (document.querySelector("#leadNameInput")) document.querySelector("#leadNameInput").value = "";
    if (document.querySelector("#leadEmailInput")) document.querySelector("#leadEmailInput").value = "";
    document.querySelector("#noteInput").value = "";
    document.querySelector("#callbackAt").value = "";
    document.querySelector("#zoneSelect").value = "";
    document.querySelector("#zoneSelect").dataset.zoneName = "";
    document.querySelector("#zoneSelect").dataset.locationCategory = "";
    document.querySelector("#zoneSelect").dataset.locationSelected = "";
    document.querySelector("#zoneSelect").dataset.latitude = "";
    document.querySelector("#zoneSelect").dataset.longitude = "";
    if (document.querySelector("#leadAreaDisplay")) document.querySelector("#leadAreaDisplay").value = "";
    document.querySelector("#alreadyPackageSelect").value = "";
    if (document.querySelector("#packageNameSelect")) document.querySelector("#packageNameSelect").value = "";
    if (document.querySelector("#interestTagSelect")) document.querySelector("#interestTagSelect").value = "";
    const historyPanel = document.querySelector("#customerHistoryPanel");
    if (historyPanel) historyPanel.open = false;
    const historyTimeline = document.querySelector("#customerHistoryTimeline");
    if (historyTimeline) historyTimeline.innerHTML = '<p class="result-text">History will appear when a lead is selected.</p>';
    const historySummary = document.querySelector("#customerHistoryPanel summary");
    if (historySummary) historySummary.textContent = "Customer history";
    if (document.querySelector("#clientDocumentsInput")) document.querySelector("#clientDocumentsInput").value = "";
    if (document.querySelector("#clientDocumentsList")) {
      document.querySelector("#clientDocumentsList").innerHTML = '<p class="result-text">No lead selected.</p>';
    }
    loadLocationOffers({ building: "" });
    renderAgentDesk();
    toast("Status submitted", "success");
    if (typeof refreshCallbackReminders === "function") refreshCallbackReminders();
    startCooldownTimer();
  } catch (e) {
    toast(e.message, "error");
  }
}

function renderAgentDesk() {
  if (currentLead) {
    document.querySelector("#currentLeadTitle").textContent = currentLead.name || "Client";
    document.querySelector("#leadLockStatus").textContent = "Locked to you";
    document.querySelector("#leadLockStatus").className = "status-pill locked";
    document.querySelector("#numberDisplay").textContent = currentLead.revealed ? normalizePhoneDisplay(currentLead.phone) : maskPhone(currentLead.phone);
    document.querySelector("#leadMeta").textContent = `${currentLead.campaign_name || ""} ${currentLead.city ? "| " + currentLead.city : ""} | Attempts: ${currentLead.attempts}`;
    if (document.querySelector("#leadNameInput")) document.querySelector("#leadNameInput").value = currentLead.name || "";
    if (document.querySelector("#leadEmailInput")) document.querySelector("#leadEmailInput").value = currentLead.email || "";
    const targetArea = currentLead.zone_name || currentLead.area || currentLead.city || "";
    const zoneSelect = document.querySelector("#zoneSelect");
    zoneSelect.value = currentLead.area || targetArea;
    zoneSelect.dataset.zoneName = currentLead.zone_name || "";
    zoneSelect.dataset.locationCategory = currentLead.location_category || "";
    zoneSelect.dataset.locationSelected = currentLead.area || currentLead.zone_name ? "true" : "";
    zoneSelect.dataset.latitude = "";
    zoneSelect.dataset.longitude = "";
    const formArea = document.getElementById("leadAreaDisplay");
    if (formArea) formArea.value = zoneSelect.value;
    loadLocationOffers({
      building: zoneSelect.value,
      zone_name: zoneSelect.dataset.zoneName,
      location_category: zoneSelect.dataset.locationCategory
    }, currentLead.offer_id);
    clearAgentMapMarker();
    if (agentMap) {
      showLeadAreaOnMap();
    }

    const badge = document.getElementById("selectedAreaBadge");
    if (badge) {
      badge.style.display = "none";
      badge.textContent = "";
    }

    document.querySelector("#alreadyPackageSelect").value = currentLead.already_package || "";
    const interestTagSelect = document.querySelector("#interestTagSelect");
    if (interestTagSelect) interestTagSelect.value = currentLead.interest_tag || "";
    document.querySelector("#copyNumberBtn").disabled = !currentLead.revealed || !policy.allowCopyButton;
    document.querySelector("#submitStatusBtn").disabled = false;
    document.querySelector("#nextLeadBtn").disabled = true;
    stopCooldownTimer();
  } else {
    document.querySelector("#currentLeadTitle").textContent = "No lead selected";
    document.querySelector("#leadLockStatus").textContent = "Unlocked";
    document.querySelector("#leadLockStatus").className = "status-pill neutral";
    document.querySelector("#numberDisplay").textContent = "Click Get Next Call";
    document.querySelector("#leadMeta").textContent = "";
    if (document.querySelector("#leadNameInput")) document.querySelector("#leadNameInput").value = "";
    if (document.querySelector("#leadEmailInput")) document.querySelector("#leadEmailInput").value = "";
    document.querySelector("#zoneSelect").value = "";
    document.querySelector("#zoneSelect").dataset.zoneName = "";
    document.querySelector("#zoneSelect").dataset.locationCategory = "";
    document.querySelector("#zoneSelect").dataset.locationSelected = "";
    document.querySelector("#zoneSelect").dataset.latitude = "";
    document.querySelector("#zoneSelect").dataset.longitude = "";
    document.querySelector("#alreadyPackageSelect").value = "";
    if (document.querySelector("#interestTagSelect")) document.querySelector("#interestTagSelect").value = "";
    customerHistoryRequestSequence++;
    const historyPanel = document.querySelector("#customerHistoryPanel");
    if (historyPanel) historyPanel.open = false;
    const historyTimeline = document.querySelector("#customerHistoryTimeline");
    if (historyTimeline) historyTimeline.innerHTML = '<p class="result-text">History will appear when a lead is selected.</p>';
    const historySummary = document.querySelector("#customerHistoryPanel summary");
    if (historySummary) historySummary.textContent = "Customer history";
    const quoteButton = document.querySelector("#buildOfferQuoteBtn");
    if (quoteButton) quoteButton.disabled = true;
    clearAgentMapMarker();
    loadLocationOffers({ building: "" });
    setAgentMapStatus("Select a point on the map to find the nearest saved area.");

    const badge = document.getElementById("selectedAreaBadge");
    if (badge) {
      badge.style.display = "none";
      badge.textContent = "";
    }

    document.querySelector("#copyNumberBtn").disabled = true;
    document.querySelector("#submitStatusBtn").disabled = true;
    document.querySelector("#nextLeadBtn").disabled = false;
  }

  updateClientDocumentControls();

  if (typeof refreshCallbackReminders === "function") refreshCallbackReminders();
  updateAgentPauseControls();
}

function setupAreaSearch() {
  const zoneSelect = document.getElementById("zoneSelect");
  const searchResults = document.getElementById("areaSearchResults");
  const addLocBtn = document.getElementById("addLocationBtn");
  let debounceTimer;
  let searchRequestId = 0;

  if (addLocBtn) {
    addLocBtn.addEventListener("click", () => {
      const building = zoneSelect?.value.trim() || "";
      const coordinates = selectedMapCoordinates;
      openModal("Add Manual Area/Building", `
        <label class="field"><span>Building Name (Required)</span><input id="newLocBuilding" value="${escapeHtml(building)}" placeholder="e.g. 151 RESIDENCE JUMEIRA GARDENS"></label>
        <label class="field"><span>Zone Name (Optional)</span><input id="newLocZone" placeholder="e.g. DUBAI_AL SATWA"></label>
        <label class="field"><span>GID (Optional)</span><input id="newLocGid" placeholder="e.g. 12345"></label>
        <p class="result-text">${coordinates
          ? `Selected map point: ${coordinates.latitude.toFixed(6)}, ${coordinates.longitude.toFixed(6)}`
          : "No map point selected. Select a point on the map first to save coordinates with this area."}</p>
        <input id="newLocLatitude" type="hidden" value="${coordinates ? coordinates.latitude : ""}">
        <input id="newLocLongitude" type="hidden" value="${coordinates ? coordinates.longitude : ""}">
      `, `<button class="primary" data-action="createLocation">Save Area</button>`);
    });
  }

  if (!zoneSelect || !searchResults) return;

  zoneSelect.addEventListener("input", (e) => {
    clearTimeout(debounceTimer);
    const requestId = ++searchRequestId;
    const badge = document.getElementById("selectedAreaBadge");
    if (badge) {
      badge.style.display = "none";
      badge.textContent = "";
    }
    const q = e.target.value.trim();
    zoneSelect.dataset.zoneName = "";
    zoneSelect.dataset.locationCategory = "";
    zoneSelect.dataset.locationSelected = "";
    zoneSelect.dataset.latitude = "";
    zoneSelect.dataset.longitude = "";
    loadLocationOffers({ building: "" });
    const formArea = document.getElementById("leadAreaDisplay");
    if (formArea) formArea.value = q;
    clearAgentMapMarker();
    clearAreaSearchMarkers();
    if (q.length < 2) {
      addressServiceabilitySequence++;
      currentServiceability = null;
      renderServiceabilityStatus("");
      renderServiceabilityMatches([]);
      setAgentMapStatus("Choose a saved area from the search results, or click a point on the map.");
      searchResults.style.display = "none";
      return;
    }

    debounceTimer = setTimeout(async () => {
      try {
        const coordinates = parseAgentCoordinatePair(q);
        if (coordinates) {
          addressServiceabilitySequence++;
          currentServiceability = null;
          renderServiceabilityStatus("Searching saved locations near these coordinates...");
          renderServiceabilityMatches([]);
          clearAreaSearchMarkers();
          setAgentMapMarker(coordinates.latitude, coordinates.longitude, "Searched coordinates");
          agentMap?.setView([coordinates.latitude, coordinates.longitude], Math.max(agentMap.getZoom(), 14));
          const nearbyAreas = await API.areas.nearby(coordinates.latitude, coordinates.longitude);
          if (requestId !== searchRequestId) return;
          const savedMatches = nearbyAreas.map(area => ({ ...area, source: "saved" }));
          filterMapToAreaResults(savedMatches, q);
          renderSearchResults(savedMatches);
          setAgentMapStatus(savedMatches.length
            ? `${savedMatches.length} saved location${savedMatches.length === 1 ? "" : "s"} found near these coordinates.`
            : "No saved location found within 5 km of these coordinates.");
          if (savedMatches.length) {
            const nearest = savedMatches[0];
            applySelectedArea(nearest, false);
      await showAreaOffersPopup(nearest);
            renderLocationPackages(nearest.packages || []);
            setAgentMapStatus(`Nearest saved location to these coordinates: ${[nearest.building, nearest.zone_name].filter(Boolean).join(" — ")}.`);
          } else {
            loadLocationOffers({ building: "" });
          }
          return;
        }
        const addressSearch = q.length >= 3
          ? searchMapTilerAddresses(q)
          : Promise.resolve([]);
        const [savedResult, addressResult] = await Promise.allSettled([
          API.areas.search(q),
          addressSearch,
          checkAddressServiceability(q)
        ]);
        if (requestId !== searchRequestId) return;
        if (savedResult.status === "rejected") throw savedResult.reason;
        const savedAreas = savedResult.value;
        const addressResults = addressResult.status === "fulfilled" ? addressResult.value : [];
        const addressSearchError = addressResult.status === "rejected" ? addressResult.reason : null;
        const results = [...savedAreas, ...addressResults];
        filterMapToAreaResults(results, q);
        renderSearchResults(results);
        if (addressSearchError) {
          setAgentMapStatus(`Saved areas shown, but address search failed: ${addressSearchError.message}`);
        }
      } catch (err) {
        if (requestId !== searchRequestId) return;
        console.error("Search error:", err);
        setAgentMapStatus(`Area search failed: ${err.message}`);
      }
    }, 300);
  });

  document.getElementById("serviceabilityMatches")?.addEventListener("click", event => {
    const button = event.target.closest("[data-serviceability-index]");
    if (!button || !currentServiceability?.matches) return;
    const match = currentServiceability.matches[Number(button.dataset.serviceabilityIndex)];
    selectServiceabilityMatch(match);
  });

  document.getElementById("locationOffersList")?.addEventListener("click", event => {
    const button = event.target.closest("[data-offer-id]");
    if (!button) return;
    const offer = availableLocationOffers.find(item => item.id === button.dataset.offerId)
      || (currentLocationPackagePlans || []).map(packagePlanAsOffer).find(item => item.id === button.dataset.offerId);
    if (!offer) return;
    renderLocationOfferSelection(offer.id);
    const select = document.getElementById("packageNameSelect");
    if (select) select.value = offer.id;
    toast(`${offer.offer_name} selected`, "success");
  });

  document.addEventListener("click", (e) => {
    if (!zoneSelect.contains(e.target) && !searchResults.contains(e.target)) {
      searchResults.style.display = "none";
    }
  });

  zoneSelect.addEventListener("focus", () => {
    if (searchResults.innerHTML.trim() !== "" && zoneSelect.value.trim().length >= 2) {
      searchResults.style.display = "block";
    }
  });

  function renderSearchResults(results) {
    if (!results || results.length === 0) {
      searchResults.innerHTML = '<div style="padding: 8px; color: var(--muted);">No results found</div>';
      searchResults.style.display = "block";
      return;
    }

    searchResults.innerHTML = results.map(r => `
      <div class="search-result-item" style="padding: 8px; border-bottom: 1px solid var(--line); cursor: pointer;"
           data-building="${escapeHtml(r.building || r.ga_id || r.zone_name || "")}"
           data-zone="${escapeHtml(r.zone_name || "")}"
           data-package="${escapeHtml(r.package || "")}"
           data-latitude="${escapeHtml(r.latitude ?? "")}"
           data-longitude="${escapeHtml(r.longitude ?? "")}"
           data-source="${escapeHtml(r.source || "saved")}">
        <div style="font-weight: 500;">${escapeHtml(r.building || r.ga_id || r.zone_name)}</div>
        <div style="font-size: 0.85em; color: var(--muted); display: flex; gap: 4px; align-items: center; flex-wrap: wrap;">
          <span>${r.source === "maptiler" ? "Map address" : "Saved area"}</span>
          ${r.zone_name ? `<span>Zone: ${escapeHtml(r.zone_name)}</span>` : ""}
          ${r.ga_id ? `<span>| GID: ${escapeHtml(r.ga_id)}</span>` : ""}
          ${r.package ? `<span style="background: var(--primary); color: white; padding: 2px 6px; border-radius: 4px; font-size: 0.8em; margin-left: auto;">${escapeHtml(r.package)}</span>` : ""}
        </div>
      </div>
    `).join("");

    searchResults.style.display = "block";

    searchResults.querySelectorAll(".search-result-item").forEach(item => {
      item.addEventListener("click", () => {
        clearAreaSearchMarkers();
        const selectedArea = {
          building: item.getAttribute("data-building"),
          zone_name: item.getAttribute("data-zone"),
          package: item.getAttribute("data-package"),
          location_category: item.getAttribute("data-package"),
          latitude: item.getAttribute("data-latitude"),
          longitude: item.getAttribute("data-longitude")
        };
        applySelectedArea(selectedArea, false);
        showLeadAreaOnMap();
        searchResults.style.display = "none";
        showAreaOffersPopup(selectedArea);
      });
    });
  }
}

registerModalAction("createLocation", async () => {
  try {
    const building = document.querySelector("#newLocBuilding").value.trim();
    if (!building) {
      toast("Building Name is required", "error");
      return;
    }

    const res = await API.areas.create({
      building,
      zone_name: document.querySelector("#newLocZone").value.trim(),
      ga_id: document.querySelector("#newLocGid").value.trim(),
      latitude: document.querySelector("#newLocLatitude").value || null,
      longitude: document.querySelector("#newLocLongitude").value || null,
      package: null
    });

    const zoneSelect = document.getElementById("zoneSelect");
    if (zoneSelect) {
      applySelectedArea(res, false);
      showLeadAreaOnMap();
      const badge = document.getElementById("selectedAreaBadge");
      if (badge) {
        if (res.package) {
          badge.textContent = res.package;
          badge.style.display = "inline-block";
        } else {
          badge.style.display = "none";
          badge.textContent = "";
        }
      }
    }

    closeModal();
    toast("Location added and selected!", "success");
    await showAreaOffersPopup(res);
  } catch (err) {
    console.error("Create location error:", err);
    toast(err.message, "error");
  }
});

window.ViewControllers.agentView = {
  async init() {
    await loadAgentPauseState();
    await setupAgentMap();
    await loadAgentScripts();

    // Show "Script" button in top-right corner (only on Agent Desk)
    const showScriptBtn = document.getElementById("showScriptBtn");
    if (showScriptBtn) showScriptBtn.style.display = "";

    document.querySelector("#nextLeadBtn")?.addEventListener("click", loadNextLead);
    document.querySelector("#toggleAgentPauseBtn")?.addEventListener("click", () => {
      if (activeAgentPause) resumeAgentPause();
      else openAgentPauseDialog();
    });
    document.querySelector("#copyNumberBtn")?.addEventListener("click", copyNumber);
    document.querySelector("#submitStatusBtn")?.addEventListener("click", submitStatus);
    document.querySelector("#clientDocumentsInput")?.addEventListener("change", updateClientDocumentControls);
    document.querySelector("#uploadClientDocumentsBtn")?.addEventListener("click", uploadClientDocuments);
    document.querySelector("#clientDocumentsList")?.addEventListener("click", event => {
      const button = event.target.closest("[data-client-document-id]");
      if (button) downloadClientDocument(button.dataset.clientDocumentId, button);
    });
    document.querySelector("#packageNameSelect")?.addEventListener("change", event => {
      renderLocationOfferSelection(event.target.value);
      const offer = availableLocationOffers.find(item => item.id === event.target.value)
        || (currentLocationPackagePlans || []).map(packagePlanAsOffer).find(item => item.id === event.target.value);
      if (offer) toast(`${offer.offer_name} selected`, "success");
    });
    document.querySelector("#buildOfferQuoteBtn")?.addEventListener("click", openOfferQuote);
    document.querySelector("#skipCooldownBtn")?.addEventListener("click", () => {
      if (activeAgentPause) return;
      stopCooldownTimer();
      loadNextLead();
    });

    setupAreaSearch();

    document.getElementById("showScriptBtn")?.addEventListener("click", () => {
      const script = availableScripts.find(s => s.id === (document.getElementById("modalScriptSelect")?.value || "")) || availableScripts[0];
      displayScript(script || null);
    });

    document.getElementById("scriptSelect")?.addEventListener("change", () => {
      const select = document.getElementById("scriptSelect");
      const script = availableScripts.find(s => s.id === select.value) || null;
      displayScript(script);
    });

    document.querySelector("#addCustomStatusBtn")?.addEventListener("click", async () => {
      const newStatus = prompt("Enter new custom status:");
      if (!newStatus || !newStatus.trim()) return;
      const statusStr = newStatus.trim();
      try {
        const settings = await API.settings.get();
        const statuses = settings.customStatuses ? JSON.parse(settings.customStatuses) : [];
        if (!statuses.includes(statusStr)) {
          statuses.push(statusStr);
          await API.settings.update({ customStatuses: statuses });
          await loadCustomStatuses(true);
          const statusSelect = document.querySelector("#statusSelect");
          if (statusSelect) statusSelect.value = statusStr;
          toast("Custom status added", "success");
        } else {
          toast("Status already exists", "info");
        }
      } catch (e) {
        toast(e.message, "error");
      }
    });

    document.addEventListener("copy", (event) => {
      if (!currentLead || !currentLead.revealed) return;
      const selected = String(document.getSelection());
      if (selected && selected.includes(normalizePhoneDisplay(currentLead.phone).slice(-4))) {
        event.preventDefault();
        toast("Manual copy blocked by security policy", "warning");
      }
    });
  },
  render() {
    renderAgentDesk();
  }
};
