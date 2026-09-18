const API_BASE = "";

function getToken() {
  return localStorage.getItem("leadguard_token");
}

function getUser() {
  try { return JSON.parse(localStorage.getItem("leadguard_user")); } catch { return null; }
}

async function api(path, opts = {}) {
  const url = `${API_BASE}/api${path}`;
  const res = await fetch(url, {
    ...opts,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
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
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}

const API = {
  auth: {
    login: (email, password) => api("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
    login2FA: (tempToken, code) => api("/auth/login/2fa", { method: "POST", body: JSON.stringify({ tempToken, code }) }),
    logout: () => api("/auth/logout", { method: "POST" }),
    me: () => api("/auth/me"),
    setup2FA: () => api("/auth/2fa/setup", { method: "POST" }),
    enable2FA: (code) => api("/auth/2fa/enable", { method: "POST", body: JSON.stringify({ code }) }),
    disable2FA: () => api("/auth/2fa/disable", { method: "POST" }),
    changePassword: (currentPassword, newPassword) => api("/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),
    forgotPassword: (email) => api("/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) })
  },
  users: {
    list: () => api("/users"),
    create: (data) => api("/users", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/users/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/users/${id}`, { method: "DELETE" })
  },
  campaigns: {
    list: () => api("/campaigns"),
    create: (data) => api("/campaigns", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/campaigns/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/campaigns/${id}`, { method: "DELETE" })
  },
  leads: {
    list: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/leads?${qs}`);
    },
    next: () => api("/leads/next", { method: "POST" }),
    reveal: (id) => api(`/leads/${id}/reveal`, { method: "POST" }),
    importCsv: (rows, campaignName, branchId, distributeToAgents) => api("/leads/import", { method: "POST", body: JSON.stringify({ rows, campaignName, branch_id: branchId || null, distributeToAgents: !!distributeToAgents }) }),
    delete: (id) => api(`/leads/${id}`, { method: "DELETE" })
  },
  attempts: {
    create: (data) => api("/attempts", { method: "POST", body: JSON.stringify(data) }),
    list: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/attempts?${qs}`);
    }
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
    stats: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/dashboard/stats${qs ? `?${qs}` : ""}`);
    },
    agentPerformance: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/dashboard/agent-performance${qs ? `?${qs}` : ""}`);
    },
    dailyActivity: () => api("/dashboard/daily-activity"),
    dncReminder: () => api("/dashboard/dnc-reminder"),
    enquiryReminder: () => api("/dashboard/enquiry-reminder"),
    retryDue: () => api("/dashboard/retry-due")
  },
  reports: {
    agentDetail: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/agent-detail?${qs}`);
    },
    dncr: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/dncr?${qs}`);
    },
    response: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/response?${qs}`);
    },
    dailySheet: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/daily-sheet?${qs}`);
    },
    myReport: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/my-report?${qs}`);
    },
    followup: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/followup?${qs}`);
    },
    converted: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/converted?${qs}`);
    },
    overall: (params) => {
      const qs = new URLSearchParams(params).toString();
      return api(`/reports/overall?${qs}`);
    }
  },
  branches: {
    list: () => api("/branches"),
    create: (data) => api("/branches", { method: "POST", body: JSON.stringify(data) }),
    update: (id, data) => api(`/branches/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (id) => api(`/branches/${id}`, { method: "DELETE" })
  },
  areas: {
    zones: () => api("/areas/zones"),
    buildings: (zone) => api(`/areas?zone=${encodeURIComponent(zone)}`),
    search: (q) => api(`/areas/search?q=${encodeURIComponent(q)}`),
    create: (data) => api("/areas", { method: "POST", body: JSON.stringify(data) })
  },
  export: {
    leads: (params) => {
      const qs = new URLSearchParams(params).toString();
      return fetch(`${API_BASE}/api/export/leads?${qs}`, {
        headers: { "Authorization": `Bearer ${getToken()}` }
      });
    }
  }
};
