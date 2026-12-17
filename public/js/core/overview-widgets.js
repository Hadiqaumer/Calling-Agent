/* ==========================================================================
   LeadGuard — shared overview widgets (used by every dashboard)
   Panels: goal ring, live agent board, lead pipeline, needs attention,
           campaign performance, follow-ups due, best time to call (heatmap)

   Usage:  LGOverview.mount(document.querySelector("#lgOverviewDash"),
                            { layout: "dashboard" | "manager" });

   Data comes from GET /api/dashboard/overview, which is already scoped on the
   server by role (agent = own numbers, branch users = their branch,
   super_admin = everything), so this file only decides what to draw.
   ========================================================================== */
(function () {
  const esc = (v) => (typeof escapeHtml === "function" ? escapeHtml(v) : String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
  const n = (v) => Number(v) || 0;
  const fmt = (v) => n(v).toLocaleString();
  const REFRESH_MS = 60000;
  let timer = null;

  function initials(name) {
    const parts = String(name || "?").trim().split(/\s+/).slice(0, 2);
    return parts.map(p => p[0] || "").join("").toUpperCase() || "?";
  }
  function duration(sec) {
    sec = n(sec);
    if (!sec) return "—";
    const m = Math.floor(sec / 60), s = sec % 60;
    return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
  }
  function hourLabel(h) {
    const suffix = h >= 12 ? "p" : "a";
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}${suffix}`;
  }
  function hourLabelLong(h) {
    const suffix = h >= 12 ? "PM" : "AM";
    return `${h % 12 === 0 ? 12 : h % 12} ${suffix}`;
  }
  function whenLabel(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    return sameDay
      ? `Today ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  function daysLate(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "Overdue";
    const days = Math.floor((Date.now() - d.getTime()) / 86400000);
    return days >= 1 ? `Overdue ${days} d` : "Overdue";
  }
  function panel(key, span, eyebrow, title, right, body) {
    return `
      <section class="panel dash-span-${span}" data-ov="${key}">
        <div class="panel-header">
          <div><p class="eyebrow">${esc(eyebrow)}</p><h3>${esc(title)}</h3></div>
          ${right || ""}
        </div>
        ${body}
      </section>`;
  }
  function empty(text) {
    return `<p class="result-text dash-empty">${esc(text)}</p>`;
  }
  function go(view) {
    if (!view) return;
    if (typeof canAccess === "function" && !canAccess(view)) return;
    document.querySelector(`.nav-button[data-view="${view}"]`)?.click();
  }

  /* ---------------------------------------------------------------- goal */
  function goalPanel(d, span) {
    const g = d.goal || {};
    const self = d.scope === "self";
    const calls = n(g.calls), target = g.target ? n(g.target) : null;
    const pct = target ? Math.min(100, Math.round(calls / target * 100)) : 0;
    let chip = '<span class="dash-chip mute">No target set</span>';
    if (target) {
      const hr = new Date().getHours() + new Date().getMinutes() / 60;
      const elapsed = Math.min(1, Math.max(0, (hr - 9) / 9));
      const onPace = pct / 100 >= elapsed * 0.8;
      chip = `<span class="dash-chip ${pct >= 100 || onPace ? "ok" : "warn"}">${pct >= 100 ? "Target hit" : onPace ? "On pace" : "Behind pace"}</span>`;
    }
    const body = `
      <div class="dash-goal">
        <div class="dash-ring" style="--pct:${pct}" role="progressbar" aria-label="Calls today against target" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
          <div class="dash-ring-in"><b>${target ? pct + "%" : fmt(calls)}</b><span>${target ? `${fmt(calls)} / ${fmt(target)}` : "calls today"}</span></div>
        </div>
        <div class="dash-mini-stats">
          <div><b>${fmt(g.converted)}</b><span>Converted today</span></div>
          <div><b>${duration(g.avgCallSeconds)}</b><span>Avg call time</span></div>
          <div><b>${n(g.contactRate)}%</b><span>Contact rate</span></div>
        </div>
      </div>`;
    return panel("goal", span, "Today's goal", self ? "Your calls vs target" : "Team calls vs target", chip, body);
  }

  /* --------------------------------------------------------------- board */
  const STATE = {
    working: { cls: "ok", label: () => "Working", dot: "#16A34A" },
    idle: { cls: "warn", label: (a) => (a.idleMinutes != null ? `Idle ${a.idleMinutes} min` : "Idle"), dot: "#F59E0B" },
    break: { cls: "info", label: () => "On break", dot: "#2468D4" },
    offline: { cls: "mute", label: () => "Offline", dot: "#A09EBE" }
  };
  function boardPanel(d, span) {
    const board = d.board || [];
    const count = (s) => board.filter(a => a.state === s).length;
    const legend = `
      <div class="dash-legend">
        <span><i style="background:#16A34A"></i>${count("working")} working</span>
        <span><i style="background:#F59E0B"></i>${count("idle")} idle</span>
        <span><i style="background:#2468D4"></i>${count("break")} on break</span>
        <span><i style="background:#A09EBE"></i>${count("offline")} offline</span>
      </div>`;
    const rows = board.length ? board.map((a, i) => {
      const st = STATE[a.state] || STATE.offline;
      return `
        <div class="dash-agrow">
          <div class="dash-av a${i % 5}" style="position:relative">${esc(initials(a.name))}<i class="dash-dot" style="background:${st.dot}"></i></div>
          <div class="dash-agrow-main"><strong>${esc(a.name)}</strong><small>${esc(a.detail || "")}</small></div>
          <span class="dash-chip ${st.cls}">${esc(st.label(a))}</span>
        </div>`;
    }).join("") : empty("No active agents in this scope.");
    return panel("board", span, "Live agent board", "Who is doing what right now", legend, `<div class="dash-agboard">${rows}</div>`);
  }

  /* ------------------------------------------------------------ pipeline */
  function pipelinePanel(d, span) {
    const p = d.pipeline || {};
    const total = n(p.total);
    const seg = [
      ["Pending", n(p.pending), "#6247F5"],
      ["Locked", n(p.locked), "#F59E0B"],
      ["Converted", n(p.converted), "#16A34A"],
      ["Closed", n(p.closed), "#B9B6D6"]
    ];
    const bar = total
      ? `<div class="dash-pipe" role="img" aria-label="Lead pipeline">${seg.map(([l, v, c]) => v ? `<i style="flex:${v};background:${c}" title="${l}: ${fmt(v)}"></i>` : "").join("")}</div>`
      : empty("No leads yet.");
    const mini = `<div class="dash-pipe-mini">${seg.map(([l, v, c]) => `<div><b>${fmt(v)}</b><span><i style="background:${c}"></i>${l}</span></div>`).join("")}</div>`;
    const sub = d.scope === "self" ? `Where your ${fmt(total)} leads sit right now` : `Where all ${fmt(total)} leads sit right now`;
    const link = (typeof canAccess === "function" && canAccess("campaignsView"))
      ? '<button type="button" class="dash-linkbtn" data-ov-go="campaignsView">Open campaigns</button>' : "";
    return panel("pipeline", span, "Lead pipeline", sub, link, bar + mini);
  }

  /* ----------------------------------------------------------- attention */
  function attentionPanel(d, span) {
    const items = d.attention || [];
    const body = items.length ? items.map(it => {
      const canGo = it.view && (typeof canAccess !== "function" || canAccess(it.view));
      return `
        <div class="dash-attn">
          <span class="dash-attn-dot ${esc(it.tone || "info")}" aria-hidden="true"></span>
          <div class="dash-attn-main"><strong>${esc(it.title)}</strong><small>${esc(it.detail || "")}</small></div>
          ${canGo ? `<button type="button" class="dash-linkbtn" data-ov-go="${esc(it.view)}" aria-label="Review: ${esc(it.title)}">Review</button>` : ""}
        </div>`;
    }).join("") : `<div class="dash-attn"><span class="dash-attn-dot ok" aria-hidden="true"></span><div class="dash-attn-main"><strong>All clear</strong><small>Nothing needs attention right now.</small></div></div>`;
    const cap = d.scope === "self" ? "Things to do next" : "Items waiting on a manager";
    return panel("attention", span, "Needs attention", cap, items.length ? `<span class="dash-chip bad">${items.length}</span>` : '<span class="dash-chip ok">Clear</span>', body);
  }

  /* ----------------------------------------------------------- campaigns */
  function campaignsPanel(d, span) {
    const list = d.campaigns || [];
    const total = list.reduce((s, c) => s + n(c.leads), 0);
    const body = list.length ? `
      <div class="table-wrap">
        <table style="min-width:520px">
          <thead><tr><th>Campaign</th><th>Leads</th><th>Worked</th><th>Conv %</th><th>Status</th></tr></thead>
          <tbody>${list.map(c => `
            <tr>
              <td><strong>${esc(c.name)}</strong></td>
              <td>${fmt(c.leads)}</td>
              <td><div class="dash-pg"><div class="dash-pg-track"><i style="width:${Math.min(100, n(c.workedPct))}%"></i></div><b>${n(c.workedPct)}%</b></div></td>
              <td><strong>${n(c.convRate)}%</strong></td>
              <td><span class="dash-chip ${esc(c.tone || "mute")}">${esc(c.status)}</span></td>
            </tr>`).join("")}</tbody>
        </table>
      </div>` : empty("No campaigns with leads yet.");
    const link = (typeof canAccess === "function" && canAccess("campaignsView"))
      ? '<button type="button" class="dash-linkbtn" data-ov-go="campaignsView">All campaigns</button>' : "";
    return panel("campaigns", span, "Campaign performance", `${list.length} campaign${list.length === 1 ? "" : "s"} · ${fmt(total)} leads`, link, body);
  }

  /* ----------------------------------------------------------- follow-ups */
  function followUpsPanel(d, span) {
    const f = d.followUps || { items: [] };
    const body = f.items.length ? f.items.map(it => `
      <div class="dash-attn">
        <div class="dash-attn-main"><strong>${esc(it.name)}</strong><small>${esc([it.agent, it.reason].filter(Boolean).join(" · ") || "Scheduled callback")}</small></div>
        <span class="dash-chip ${it.overdue ? "bad" : "warn"}">${it.overdue ? esc(daysLate(it.callbackAt)) : esc(whenLabel(it.callbackAt))}</span>
      </div>`).join("") : empty("No follow-ups due.");
    const link = (typeof canAccess === "function" && canAccess("followupsView"))
      ? '<button type="button" class="dash-linkbtn" data-ov-go="followupsView">See all</button>' : "";
    return panel("followups", span, "Follow-ups due", `${fmt(f.overdue)} overdue · ${fmt(f.dueToday)} due today`, link, body);
  }

  /* ------------------------------------------------------------- heatmap */
  const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
  function heatmapPanel(d, span) {
    const h = d.heatmap || { cells: [], best: null };
    const cells = h.cells || [];
    if (!cells.length) {
      return panel("heatmap", span, "Best time to call", "Contact rate by weekday and hour", "", empty("Not enough call history yet (last 30 days)."));
    }
    const hours = cells.map(c => c.hour);
    let lo = Math.min(...hours), hi = Math.max(...hours);
    while (hi - lo < 7 && (lo > 0 || hi < 23)) { if (lo > 0) lo--; if (hi - lo < 7 && hi < 23) hi++; }
    const cols = hi - lo + 1;
    const map = new Map(cells.map(c => [`${c.dow}-${c.hour}`, c]));
    const head = `<div></div>${Array.from({ length: cols }, (_, i) => `<span class="dash-hm-h">${hourLabel(lo + i)}</span>`).join("")}`;
    const rows = DAYS.map(([dow, label]) => {
      const tds = Array.from({ length: cols }, (_, i) => {
        const hr = lo + i, c = map.get(`${dow}-${hr}`);
        if (!c) return `<i class="dash-hm-c" title="${label} ${hourLabel(hr)}: no calls"></i>`;
        const alpha = (0.14 + 0.82 * Math.min(1, c.rate / 100)).toFixed(2);
        return `<i class="dash-hm-c on" style="background:rgba(98,71,245,${alpha})" title="${label} ${hourLabel(hr)}: ${c.rate}% contact (${c.calls} calls)"></i>`;
      }).join("");
      return `<span class="dash-hm-d">${label}</span>${tds}`;
    }).join("");
    const best = h.best;
    const chip = best ? `<span class="dash-chip info">Best: ${esc((DAYS.find(x => x[0] === best.dow) || [0, "—"])[1])} ${esc(hourLabelLong(best.hour))} · ${best.rate}%</span>` : "";
    const body = `
      <div class="dash-hm" style="grid-template-columns:42px repeat(${cols}, minmax(0,1fr))" role="img" aria-label="Contact rate heatmap by weekday and hour">${head}${rows}</div>
      <div class="dash-hm-scale"><span>Low</span><i></i><span>High</span></div>`;
    return panel("heatmap", span, "Best time to call", "Contact rate by weekday and hour (last 30 days)", chip, body);
  }

  /* --------------------------------------------------------------- layout */
  function build(d, layout) {
    const self = d.scope === "self";
    const out = [];
    if (!self) {
      out.push(goalPanel(d, 4), boardPanel(d, 8));
      if (layout === "manager") {
        out.push(attentionPanel(d, 5), followUpsPanel(d, 7), campaignsPanel(d, 7), heatmapPanel(d, 5));
      } else {
        out.push(pipelinePanel(d, 7), attentionPanel(d, 5), campaignsPanel(d, 7), heatmapPanel(d, 5));
      }
    } else {
      // agent: the dashboard already has its own goal ring, so skip it there
      if (layout === "manager") out.push(goalPanel(d, 4));
      out.push(pipelinePanel(d, 7), attentionPanel(d, 5), campaignsPanel(d, 7), heatmapPanel(d, 5));
    }
    return out.join("");
  }

  async function load(el, opts) {
    try {
      const d = await API.dashboard.overview();
      el.classList.remove("dash-ov-error");
      el.innerHTML = build(d, opts.layout || "dashboard");
      el.dispatchEvent(new CustomEvent("lg:overview", { detail: d, bubbles: true }));
      return d;
    } catch (e) {
      console.error("Overview error:", e);
      if (!el.querySelector("[data-ov]")) {
        el.classList.add("dash-ov-error");
        el.innerHTML = `<section class="panel dash-span-12"><p class="result-text" role="alert">Could not load overview widgets: ${esc(e.message || e)}</p></section>`;
      }
      return null;
    }
  }

  async function mount(el, opts = {}) {
    if (!el) return null;
    if (!el.dataset.ovBound) {
      el.dataset.ovBound = "1";
      el.addEventListener("click", (ev) => {
        const b = ev.target.closest("[data-ov-go]");
        if (b) go(b.dataset.ovGo);
      });
    }
    clearInterval(timer);
    const data = await load(el, opts);
    // keep the live board fresh while this view is on screen
    timer = setInterval(() => {
      if (!el.isConnected) return clearInterval(timer);
      const view = el.closest(".view");
      if (document.hidden || (view && !view.classList.contains("active"))) return;
      load(el, opts);
    }, REFRESH_MS);
    return data;
  }

  window.LGOverview = { mount, build };
})();
