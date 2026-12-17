/* Adds icons, grouped sections and a user avatar to the sidebar. Presentation only. */
(function () {
  const P = {
    home: "M3 11l9-8 9 8v10a1 1 0 01-1 1h-5v-7H9v7H4a1 1 0 01-1-1z",
    phone: "M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .4 1.9.7 2.8a2 2 0 01-.5 2.1L8.1 9.9a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.4c.9.3 1.8.6 2.8.7a2 2 0 011.7 2z",
    bell: "M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0",
    inbox: "M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.5-6.9A2 2 0 0016.7 4H7.3a2 2 0 00-1.8 1.1z",
    chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
    users: "M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8M23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8",
    shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
    folder: "M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z",
    sliders: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
    copy: "M9 9h11v11H9zM5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1",
    clock: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 6v6l4 2",
    pin: "M12 22s7-6.2 7-12a7 7 0 10-14 0c0 5.8 7 12 7 12zM12 12a2.5 2.5 0 100-5 2.5 2.5 0 000 5",
    send: "M22 2L11 13M22 2l-7 20-4-9-9-4z",
    db: "M12 8c4.4 0 8-1.1 8-2.5S16.4 3 12 3 4 4.1 4 5.5 7.6 8 12 8zM4 5.5v13C4 19.9 7.6 21 12 21s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5",
    note: "M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6M8 13h8M8 17h5",
    doc: "M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6",
    key: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 11-7.8 7.8 5.5 5.5 0 017.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3"
  };
  const GROUPS = [
    ["My work", [["agentDashboardView", "home"], ["agentView", "phone"], ["offersView", "pin"], ["followupsView", "bell"], ["leadsView", "inbox"], ["dataView", "db"], ["notesView", "note"], ["remindersView", "clock"], ["scriptsView", "doc"]]],
    ["Manage", [["managerView", "users"], ["campaignsView", "folder"], ["submittedEnquiriesView", "send"], ["duplicateAccessView", "copy"], ["reportsView", "chart"]]],
    ["System", [["securityView", "shield"], ["usersView", "users"], ["adminView", "key"], ["settingsView", "sliders"]]]
  ];
  const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[k]}"/></svg>`;

  function build() {
    const nav = document.getElementById("mainNav");
    if (!nav || nav.dataset.themed) return;
    nav.dataset.themed = "1";
    const groups = GROUPS.map(([label, items]) => {
      const el = document.createElement("div");
      el.className = "nav-group";
      el.innerHTML = `<div class="nav-group-label">${label}</div>`;
      items.forEach(([view, icon]) => {
        const btn = nav.querySelector(`.nav-button[data-view="${view}"]`);
        if (!btn) return;
        btn.insertAdjacentHTML("afterbegin", svg(icon));
        el.appendChild(btn);
      });
      return el;
    });
    nav.querySelectorAll(":scope > .nav-button").forEach((b) => { groups[0].appendChild(b); });
    groups.forEach((g) => nav.appendChild(g));
    const refresh = () => groups.forEach((g) => {
      const any = [...g.querySelectorAll(".nav-button")].some((b) => b.style.display !== "none");
      g.style.display = any ? "" : "none";
    });
    new MutationObserver(refresh).observe(nav, { subtree: true, attributes: true, attributeFilter: ["style"] });
    refresh();

    const box = document.querySelector(".sidebar-session");
    const nameEl = document.getElementById("sessionUser");
    if (box && nameEl) {
      const av = document.createElement("div");
      av.className = "nav-avatar";
      const txt = document.createElement("div");
      txt.className = "sess-text";
      while (box.firstChild) txt.appendChild(box.firstChild);
      box.append(av, txt);
      const setAv = () => { av.textContent = (nameEl.textContent.trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2) || "U").toUpperCase(); };
      setAv();
      new MutationObserver(setAv).observe(nameEl, { childList: true, characterData: true, subtree: true });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
