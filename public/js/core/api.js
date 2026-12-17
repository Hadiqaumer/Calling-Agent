const API_BASE = "";

function getToken() {
  return localStorage.getItem("leadguard_token");
}

function getUser() {
  try { return JSON.parse(localStorage.getItem("leadguard_user")); } catch { return null; }
}

async function api(path, opts = {}) {
  const url = `${API_BASE}/api${path}`;
  const isFormData = typeof FormData !== "undefined" && opts.body instanceof FormData;
  const res = await fetch(url, {
    ...opts,
    cache: "no-store",
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      "Authorization": `Bearer ${getToken()}`,
      ...(opts.headers || {})
    }
  });

  if (res.status === 401) {
    localStorage.removeItem("leadguard_token");
    localStorage.removeItem("leadguard_user");
    window.location.href = "/login.html";
    throw new Error("Session expired");
  }

  const data = res.headers.get("content-type")?.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    const conflicts = Array.isArray(data.conflicts)
      ? `\n${data.conflicts.map(item => [item.building, item.zone_name, item.location_category].filter(Boolean).join(" — ")).join("\n")}` +
        (data.conflict_count > data.conflicts.length ? `\n…and ${data.conflict_count - data.conflicts.length} more.` : "")
      : "";
    throw new Error(`${data.error || data.message || `HTTP ${res.status}`}${conflicts}`);
  }
  return data;
}

async function apiDownload(path) {
  const res = await fetch(`${API_BASE}/api${path}`, {
    cache: "no-store",
    headers: { "Authorization": `Bearer ${getToken()}` }
  });

  if (res.status === 401) {
    localStorage.removeItem("leadguard_token");
    localStorage.removeItem("leadguard_user");
    window.location.href = "/login.html";
    throw new Error("Session expired");
  }
  if (!res.ok) {
    const data = res.headers.get("content-type")?.includes("application/json")
      ? await res.json()
      : { error: await res.text() };
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }

  const disposition = res.headers.get("content-disposition") || "";
  const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const quotedName = disposition.match(/filename="([^"]*)"/i)?.[1];
  let filename = quotedName || "client-document";
  if (encodedName) {
    try { filename = decodeURIComponent(encodedName); } catch {}
  }
  return { blob: await res.blob(), filename };
}

const API = {
  auth: {
    login: (email, password) => api("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
    login2FA: (tempToken, code) => api("/auth/login/2fa", { method: "POST", body: JSON.stringify({ tempToken, code }) }),
    logout: () => api("/auth/logout", { method: "POST" }),
    me: () => api("/auth/me"),
    preferences: () => api("/auth/preferences"),
    updatePreferences: (data) => api("/auth/preferences", { method: "PUT", body: JSON.stringify(data) }),
    updateProfile: (data) => api("/auth/profile", { method: "PUT", body: JSON.stringify(data) }),
    setup2FA: () => api("/auth/2fa/setup", { method: "POST" }),
    enable2FA: (code) => api("/auth/2fa/enable", { method: "POST", body: JSON.stringify({ code }) }),
    disable2FA: () => api("/auth/2fa/disable", { method: "POST" }),
    changePassword: (currentPassword, newPassword) => api("/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),
    forgotPassword: (email) => api("/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) })
  },
  users: {
    list: () => api("/users"),
    permissionCatalog: () => api("/users/permission-catalog"),
    create: (data) => api("/users", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/users/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/users/${id}`, { method: "DELETE" })
  },
  campaigns: {
    list: (params = {}) => api(`/campaigns?${new URLSearchParams(params).toString()}`),
    create: (data) => api("/campaigns", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/campaigns/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/campaigns/${id}`, { method: "DELETE" }),
    importFile: async (file) => {
      const formData = new FormData();
      formData.append("file", file, file.name);
      const response = await fetch(`${API_BASE}/api/campaigns/import`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${getToken()}` },
        body: formData
      });
      if (response.status === 401) {
        localStorage.removeItem("leadguard_token");
        localStorage.removeItem("leadguard_user");
        window.location.href = "/login.html";
        throw new Error("Session expired");
      }
      const data = response.headers.get("content-type")?.includes("application/json")
        ? await response.json()
        : await response.text();
      if (!response.ok) throw new Error(data.error || data.message || `HTTP ${response.status}`);
      return data;
    },
    exportFiltered: (params) => API.export.entity("campaigns", params),
    leads: (id, params = {}) => api(`/campaigns/${encodeURIComponent(id)}/leads?${new URLSearchParams(params).toString()}`),
    allLeads: (params = {}) => api(`/campaigns/leads?${new URLSearchParams(params).toString()}`)
  },
  leads: {
    list: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/leads?${qs}`);
    },
    next: (acknowledgeDuplicateLeadId) => api("/leads/next", {
      method: "POST",
      body: JSON.stringify({
        acknowledge_duplicate_lead_id: acknowledgeDuplicateLeadId || null
      })
    }),
    reveal: (id) => api(`/leads/${id}/reveal`, { method: "POST" }),
    documents: (id) => api(`/leads/${encodeURIComponent(id)}/documents`),
    uploadDocuments: (id, files) => {
      const body = new FormData();
      files.forEach(file => body.append("documents", file, file.name));
      return api(`/leads/${encodeURIComponent(id)}/documents`, { method: "POST", body });
    },
    downloadDocument: (leadId, documentId) => apiDownload(
      `/leads/${encodeURIComponent(leadId)}/documents/${encodeURIComponent(documentId)}`
    ),
    history: (id) => api(`/leads/${encodeURIComponent(id)}/history`),
    sendQuoteEmail: (id, data) => api(`/leads/${encodeURIComponent(id)}/quote-email`, {
      method: "POST",
      body: JSON.stringify(data)
    }),
    requestDuplicateAccess: (candidateLeadId, duplicateLeadId, email) => api(
      `/leads/${encodeURIComponent(candidateLeadId)}/duplicate-access-requests`,
      { method: "POST", body: JSON.stringify({ duplicate_lead_id: duplicateLeadId, email: email || "" }) }
    ),
    checkEmailDuplicate: (leadId, email) => api(
      `/leads/${encodeURIComponent(leadId)}/duplicate-check`,
      { method: "POST", body: JSON.stringify({ email }) }
    ),
    duplicateAccessRequestStatus: (requestId) => api(
      `/leads/duplicate-access-requests/${encodeURIComponent(requestId)}`
    ),
    duplicateAccessRequests: () => api("/leads/duplicate-access-requests"),
    decideDuplicateAccessRequest: (requestId, decision) => api(
      `/leads/duplicate-access-requests/${encodeURIComponent(requestId)}/decision`,
      { method: "PUT", body: JSON.stringify({ decision }) }
    ),
    importCsv: (rows, campaignName, branchId, distributeToAgents) => api("/leads/import", {
      method: "POST",
      body: JSON.stringify({ rows, campaignName, branch_id: branchId || null, distributeToAgents: !!distributeToAgents })
    }),
    importFile: async (input) => {
      const files = Array.from(input && typeof input.length === "number" ? input : [input]).filter(Boolean);
      let merged = null;
      for (const f of files) {
        const formData = new FormData();
        formData.append("file", f);
        const response = await fetch(`${API_BASE}/api/leads/import-file`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${getToken()}` },
          body: formData
        });
        if (response.status === 401) {
          localStorage.removeItem("leadguard_token");
          localStorage.removeItem("leadguard_user");
          window.location.href = "/login.html";
          throw new Error("Session expired");
        }
        const data = response.headers.get("content-type")?.includes("application/json")
          ? await response.json()
          : await response.text();
        if (!response.ok) {
          throw new Error(data.error || data.message || `HTTP ${response.status}`);
        }
        if (!merged) {
          merged = { ...data };
        } else {
          for (const k of ["imported", "skipped", "duplicate", "invalid", "dncSkipped", "distributed"]) {
            merged[k] = (merged[k] || 0) + (data[k] || 0);
          }
          merged.message = `${merged.imported} leads imported. ${merged.skipped} skipped.`;
        }
      }
      return merged || { imported: 0, skipped: 0, duplicate: 0, invalid: 0, dncSkipped: 0, distributed: 0, message: "No files imported." };
    },
    export: (params) => API.export.entity("leads", params),
    delete: (id) => api(`/leads/${id}`, { method: "DELETE" })
  },
  calls: {
    directory: () => api("/calls/directory"),
    history: () => api("/calls/history")
  },
  attempts: {
    create: (data) => api("/attempts", { method: "POST", body: JSON.stringify(data) }),
    updateCallbackFollowUp: (data) => api("/attempts/callback-follow-up", { method: "POST", body: JSON.stringify(data) }),
    list: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/attempts?${qs}`);
    }
  },
  agentPauses: {
    current: () => api("/agent-pauses/current"),
    pause: (reason, reasonDetail) => api("/agent-pauses/pause", {
      method: "POST",
      body: JSON.stringify({ reason, reason_detail: reasonDetail || "" })
    }),
    resume: () => api("/agent-pauses/resume", { method: "POST" })
  },
  personalNotes: {
    list: () => api("/personal-notes"),
    latest: () => api("/personal-notes/latest"),
    create: (content) => api("/personal-notes", {
      method: "POST",
      body: JSON.stringify({ content })
    }),
    delete: (id) => api(`/personal-notes/${encodeURIComponent(id)}`, { method: "DELETE" })
  },
  personalReminders: {
    list: () => api("/personal-reminders"),
    due: () => api("/personal-reminders/due"),
    create: (data) => api("/personal-reminders", {
      method: "POST",
      body: JSON.stringify(data)
    }),
    done: (id) => api(`/personal-reminders/${encodeURIComponent(id)}/done`, { method: "PUT" })
  },
  audit: {
    list: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/audit?${qs}`);
    }
  },
  alerts: {
    list: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/alerts?${qs}`);
    },
    update: (id, data) => api(`/alerts/${id}`, { method: "PUT", body: JSON.stringify(data) })
  },
  settings: {
    get: () => api("/settings"),
    update: (data) => api("/settings", { method: "PUT", body: JSON.stringify(data) })
  },
  ipWhitelist: {
    list: () => api("/ip-whitelist"),
    create: (data) => api("/ip-whitelist", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/ip-whitelist/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/ip-whitelist/${id}`, { method: "DELETE" })
  },
  dashboard: {
    myOverview: () => api("/dashboard/my-overview"),
    myGoal: () => api("/dashboard/my-goal"),
    updateMyGoal: (dailyCallGoal) => api("/dashboard/my-goal", {
      method: "PUT",
      body: JSON.stringify({ dailyCallGoal })
    }),
    stats: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/dashboard/stats${qs ? `?${qs}` : ""}`);
    },
    agentPerformance: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/dashboard/agent-performance${qs ? `?${qs}` : ""}`);
    },
    userProgress: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/dashboard/user-progress${qs ? `?${qs}` : ""}`);
    },
    dailyActivity: () => api("/dashboard/daily-activity"),
    overview: () => api("/dashboard/overview"),
    dncReminder: () => api("/dashboard/dnc-reminder"),
    enquiryReminder: () => api("/dashboard/enquiry-reminder"),
    retryDue: () => api("/dashboard/retry-due"),
    callbackReminders: () => api("/dashboard/callback-reminders"),
    followUps: () => api("/dashboard/follow-ups")
  },
  reports: {
    agentDetail: (params) => api(`/reports/agent-detail?${new URLSearchParams(params).toString()}`),
    dncr: (params) => api(`/reports/dncr?${new URLSearchParams(params).toString()}`),
    response: (params) => api(`/reports/response?${new URLSearchParams(params).toString()}`),
    dailySheet: (params) => api(`/reports/daily-sheet?${new URLSearchParams(params).toString()}`),
    myReport: (params) => api(`/reports/my-report?${new URLSearchParams(params).toString()}`),
    followup: (params) => api(`/reports/followup?${new URLSearchParams(params).toString()}`),
    converted: (params) => api(`/reports/converted?${new URLSearchParams(params).toString()}`),
    overall: (params) => api(`/reports/overall?${new URLSearchParams(params).toString()}`)
  },
  branches: {
    list: () => api("/branches"),
    create: (data) => api("/branches", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/branches/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/branches/${id}`, { method: "DELETE" })
  },
  areas: {
    mapConfig: () => api("/areas/map-config"),
    zones: () => api("/areas/zones"),
    buildings: (zone) => api(`/areas?zone=${encodeURIComponent(zone)}`),
    search: (q) => api(`/areas/search?q=${encodeURIComponent(q)}`),
    serviceability: (address) => api(`/areas/serviceability?${new URLSearchParams({ address }).toString()}`),
    nearby: (latitude, longitude) => api(`/areas/nearby?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`),
    create: (data) => api("/areas", { method: "POST", body: JSON.stringify(data) })
  },
  offers: {
    locations: (q) => api(`/offers/locations?q=${encodeURIComponent(q)}`),
    geocodeAddress: (q) => api(`/offers/geocode?q=${encodeURIComponent(q)}`),
    feeds: (q = "", page = 1, pageSize = 20) => api(`/offers/feeds?${new URLSearchParams({
      q,
      page: String(page),
      pageSize: String(pageSize)
    })}`),
    allLocations: (q = "", page = 1, pageSize = 50, filters = {}) => api(`/offers/all-locations?${new URLSearchParams({
      q, page: String(page), pageSize: String(pageSize), ...filters
    })}`),
    locationFilterOptions: () => api("/offers/location-filter-options"),
    locationsByCategory: (category = "", page = 1) => api(`/offers/locations-by-category?${new URLSearchParams({
      category,
      page: String(page)
    })}`),
    offerPackages: () => api("/offers/offer-packages"),
    catalog: () => api("/offers/catalog"),
    packagePlansByLocation: (building, zoneName = "", category = "") => api(`/offers/package-plans?${new URLSearchParams({
      building, zone_name: zoneName, location_category: category
    }).toString()}`),
    serviceability: (address) => api(`/offers/serviceability?${new URLSearchParams({ address }).toString()}`),
    byLocation: (building, zoneName, category) => api(`/offers?${new URLSearchParams({
      building,
      zone_name: zoneName,
      location_category: category || ""
    }).toString()}`),
    manage: (building, zoneName, category) => api(`/offers/manage?${new URLSearchParams({
      building,
      zone_name: zoneName,
      location_category: category || ""
    }).toString()}`),
    create: (data) => api("/offers", { method: "POST", body: JSON.stringify(data) }),
    createLocation: (data) => api("/offers/locations", { method: "POST", body: JSON.stringify(data) }),
    updateLocation: (id, data) => api(`/offers/locations/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    deleteLocation: (id) => api(`/offers/locations/${encodeURIComponent(id)}`, { method: "DELETE" }),
    bulkDeleteLocations: (ids) => api("/offers/locations/bulk-delete", { method: "POST", body: JSON.stringify({ ids }) }),
    createPackage: (data) => api("/offers/packages", { method: "POST", body: JSON.stringify(data) }),
    updatePackage: (id, data) => api(`/offers/packages/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    deletePackage: (id) => api(`/offers/packages/${encodeURIComponent(id)}`, { method: "DELETE" }),
    bulkDeletePackages: (ids) => api("/offers/packages/bulk-delete", { method: "POST", body: JSON.stringify({ ids }) }),
    packageFormOptions: () => api("/offers/package-form-options"),
    packageLocations: (categories, q = "") => api(`/offers/package-locations?${new URLSearchParams({ categories: JSON.stringify(categories), q })}`),
    createCatalogOffer: (data) => api("/offers/catalog-offers", { method: "POST", body: JSON.stringify(data) }),
    updateCatalogOffer: (id, data) => api(`/offers/catalog-offers/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    deleteCatalogOffer: (id) => api(`/offers/catalog-offers/${encodeURIComponent(id)}`, { method: "DELETE" }),
    promotionFormOptions: () => api("/offers/promotion-form-options"),
    createDiscount: (data) => api("/offers/discounts", { method: "POST", body: JSON.stringify(data) }),
    updateDiscount: (id, data) => api(`/offers/discounts/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    deleteDiscount: (id) => api(`/offers/discounts/${encodeURIComponent(id)}`, { method: "DELETE" }),
    linkOffer: (data) => api("/offers/link", { method: "POST", body: JSON.stringify(data) }),
    bulk: (data) => api("/offers/bulk", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/offers/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/offers/${encodeURIComponent(id)}`, { method: "DELETE" }),
    importFile: async (file) => {
      const response = await fetch(`${API_BASE}/api/offers/import`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${getToken()}`,
          "Content-Type": "application/octet-stream"
        },
        body: file
      });
      if (response.status === 401) {
        localStorage.removeItem("leadguard_token");
        localStorage.removeItem("leadguard_user");
        window.location.href = "/login.html";
        throw new Error("Session expired");
      }
      const data = response.headers.get("content-type")?.includes("application/json")
        ? await response.json()
        : await response.text();
      if (!response.ok) {
        const rowErrors = Array.isArray(data.errors) ? `\n${data.errors.join("\n")}` : "";
        const conflicts = Array.isArray(data.conflicts)
          ? `\n${data.conflicts.map(item => [item.building, item.zone_name, item.location_category].filter(Boolean).join(" — ")).join("\n")}` +
            (data.conflict_count > data.conflicts.length ? `\n…and ${data.conflict_count - data.conflicts.length} more.` : "")
          : "";
        throw new Error(`${data.error || data.message || `HTTP ${response.status}`}${rowErrors}${conflicts}`);
      }
      return data;
    },
    importCatalogFile: async (entity, file) => {
      const response = await fetch(`${API_BASE}/api/offers/import-catalog/${encodeURIComponent(entity)}`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${getToken()}`,
          "Content-Type": "application/octet-stream"
        },
        body: file
      });
      if (response.status === 401) {
        localStorage.removeItem("leadguard_token");
        localStorage.removeItem("leadguard_user");
        window.location.href = "/login.html";
        throw new Error("Session expired");
      }
      const data = response.headers.get("content-type")?.includes("application/json")
        ? await response.json()
        : await response.text();
      if (!response.ok) throw new Error(data.error || data.message || `HTTP ${response.status}`);
      return data;
    }
  },
  scripts: {
    list: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/scripts${qs ? "?" + qs : ""}`);
    },
    create: (data) => api("/scripts", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/scripts/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/scripts/${encodeURIComponent(id)}`, { method: "DELETE" })
  },
  announcements: {
    active: () => api("/announcements/active"),
    list: () => api("/announcements"),
    create: (data) => api("/announcements", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/announcements/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/announcements/${encodeURIComponent(id)}`, { method: "DELETE" }),
    markRead: (id) => api(`/announcements/${encodeURIComponent(id)}/read`, { method: "POST" })
  },
  enquiries: {
    list: () => api("/enquiries"),
    create: (data) => api("/enquiries", { method: "POST", body: JSON.stringify(data) }),
    clearAll: () => api("/enquiries", { method: "DELETE" })
  },
  feedCategories: {
    list: () => api("/feed-categories"),
    create: (data) => api("/feed-categories", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/feed-categories/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/feed-categories/${encodeURIComponent(id)}`, { method: "DELETE" })
  },
  export: {
    entity: (entity, params) => fetch(`${API_BASE}/api/export/${entity}?${new URLSearchParams(params || {}).toString()}`, {
      headers: { "Authorization": `Bearer ${getToken()}` }
    }),
    leads: (params) => {
      const qs = new URLSearchParams(params).toString();
      return fetch(`${API_BASE}/api/export/leads?${qs}`, {
        headers: { "Authorization": `Bearer ${getToken()}` }
      });
    }
  }
};
