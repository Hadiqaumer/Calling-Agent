/* ==========================================================================
   LeadGuard — live announcements for agents
   Cards appear at the top-right with a wobble, stay until their end time
   (or until the agent taps "Got it"), and show up / disappear exactly at the
   start / end date-time the creator picked.

   How it stays accurate:
   - GET /api/announcements/active returns only what is live *now* for this
     agent and the next moment the list will change (nextChangeAt).
   - We schedule a refresh for that moment (corrected for clock skew between
     this browser and the server), refresh on the socket event, when the tab
     becomes visible again, and as a slow poll (serverless hosts have no sockets).
   ========================================================================== */
(function () {
  const POLL_MS = 45000;
  const WOBBLE_EVERY = { urgent: 4500, important: 7000, normal: 11000 };
  const MAX_VISIBLE = 3;

  let stack = null;
  let items = new Map();          // id -> announcement (as last fetched)
  let seen = new Set();           // ids we already played the sound for
  let skewMs = 0;                 // serverTime - browserTime
  let pollTimer = null, boundaryTimer = null, wobbleTimer = null, endTimers = new Map();
  let started = false, loading = false, reloadQueued = false;

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const serverNow = () => Date.now() + skewMs;
  const reducedMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const ICON = {
    normal: '<path d="M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1zM15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13"/>',
    important: '<path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0"/>',
    urgent: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0zM12 9v4M12 17h.01"/>'
  };
  const LABEL = { normal: "Announcement", important: "Important", urgent: "Urgent" };

  function endsLabel(endsAt) {
    const end = new Date(endsAt).getTime();
    if (Number.isNaN(end)) return "";
    const mins = Math.round((end - serverNow()) / 60000);
    if (mins <= 0) return "Ending now";
    if (mins < 60) return `Ends in ${mins} min`;
    const sameDay = new Date(end).toDateString() === new Date(serverNow()).toDateString();
    const when = new Date(end);
    return sameDay
      ? `Until ${when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : `Until ${when.toLocaleDateString([], { month: "short", day: "numeric" })}, ${when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  }

  // Shared with the creator's live preview (preview = true → no actions)
  function cardHtml(a, opts = {}) {
    const p = LABEL[a.priority] ? a.priority : "normal";
    const meta = [a.author ? `From ${esc(a.author)}` : "", opts.metaOverride || endsLabel(a.endsAt)].filter(Boolean).join(" · ");
    return `
      <article class="ann-card ann-${p}${opts.preview ? " ann-preview" : ""}" data-ann-id="${esc(a.id || "")}" role="${p === "urgent" ? "alert" : "status"}" aria-label="${esc(LABEL[p])}: ${esc(a.title)}">
        <span class="ann-bar" aria-hidden="true"></span>
        <div class="ann-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[p]}</svg></div>
        <div class="ann-body">
          <div class="ann-top"><span class="ann-tag">${esc(LABEL[p])}</span><span class="ann-meta">${meta}</span></div>
          <h4 class="ann-title">${esc(a.title)}</h4>
          <p class="ann-msg">${esc(a.message)}</p>
          ${opts.preview ? "" : '<div class="ann-actions"><button type="button" class="ann-ack" data-ann-ack>Got it</button></div>'}
        </div>
      </article>`;
  }

  function ensureStack() {
    if (stack && stack.isConnected) return stack;
    stack = document.createElement("div");
    stack.id = "announcementStack";
    stack.className = "ann-stack";
    stack.setAttribute("role", "region");
    stack.setAttribute("aria-label", "Announcements");
    stack.addEventListener("click", onClick);
    stack.addEventListener("mouseenter", () => stack.classList.add("paused"));
    stack.addEventListener("mouseleave", () => stack.classList.remove("paused"));
    document.body.appendChild(stack);
    return stack;
  }

  async function onClick(ev) {
    const btn = ev.target.closest("[data-ann-ack]");
    if (btn) {
      const card = btn.closest("[data-ann-id]");
      const id = card?.dataset.annId;
      if (!id) return;
      btn.disabled = true;
      removeCard(id);                       // optimistic
      items.delete(id);
      try { await API.announcements.markRead(id); }
      catch (e) { console.warn("Could not save acknowledgement:", e); load(); }
      return;
    }
    const more = ev.target.closest("[data-ann-more]");
    if (more) { stack.classList.toggle("expanded"); render(); }
  }

  function removeCard(id) {
    clearTimeout(endTimers.get(id)); endTimers.delete(id);
    const el = stack?.querySelector(`[data-ann-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.classList.add("leaving");
    setTimeout(() => { el.remove(); updateMore(); }, reducedMotion() ? 0 : 260);
  }

  function updateMore() {
    if (!stack) return;
    stack.querySelector(".ann-more")?.remove();
    const hidden = Math.max(0, items.size - (stack.classList.contains("expanded") ? items.size : MAX_VISIBLE));
    if (items.size > MAX_VISIBLE) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "ann-more"; b.dataset.annMore = "1";
      b.textContent = stack.classList.contains("expanded") ? "Show less" : `+${hidden} more announcement${hidden === 1 ? "" : "s"}`;
      stack.appendChild(b);
    }
    if (!items.size) stack.classList.remove("expanded");
  }

  function render() {
    ensureStack();
    const list = [...items.values()];
    const expanded = stack.classList.contains("expanded");
    const visible = expanded ? list : list.slice(0, MAX_VISIBLE);
    const visibleIds = new Set(visible.map(a => a.id));

    // drop cards that are gone / pushed out of the visible set
    stack.querySelectorAll("[data-ann-id]").forEach(el => {
      if (!visibleIds.has(el.dataset.annId)) { if (!items.has(el.dataset.annId)) removeCard(el.dataset.annId); else el.remove(); }
    });
    // add new cards (in priority order), keep existing ones untouched so animations don't restart
    let anchor = null;
    visible.forEach(a => {
      let el = stack.querySelector(`[data-ann-id="${CSS.escape(a.id)}"]`);
      if (!el) {
        const tpl = document.createElement("template");
        tpl.innerHTML = cardHtml(a).trim();
        el = tpl.content.firstElementChild;
        el.classList.add("entering");
        el.addEventListener("animationend", () => el.classList.remove("entering"), { once: true });
        if (!reducedMotion()) setTimeout(() => wobble(el), 650);
      } else {
        el.querySelector(".ann-meta").innerHTML = [a.author ? `From ${esc(a.author)}` : "", endsLabel(a.endsAt)].filter(Boolean).join(" · ");
      }
      const ref = anchor ? anchor.nextSibling : stack.firstChild;
      if (el.parentNode !== stack || el.previousElementSibling !== anchor) stack.insertBefore(el, ref && ref !== el ? ref : null);
      anchor = el;
      scheduleEnd(a);
    });
    updateMore();
  }

  function wobble(el) {
    if (!el || reducedMotion()) return;
    el.classList.remove("wobble");
    void el.offsetWidth;                    // restart the animation
    el.classList.add("wobble");
  }

  function startWobbleLoop() {
    clearInterval(wobbleTimer);
    if (reducedMotion()) return;
    let tick = 0;
    wobbleTimer = setInterval(() => {
      if (!stack || stack.classList.contains("paused") || document.hidden) return;
      tick += 1500;
      stack.querySelectorAll(".ann-card:not(.leaving):not(.entering)").forEach(el => {
        const p = ["urgent", "important"].find(x => el.classList.contains(`ann-${x}`)) || "normal";
        if (tick % WOBBLE_EVERY[p] < 1500) wobble(el);
      });
    }, 1500);
  }

  function scheduleEnd(a) {
    clearTimeout(endTimers.get(a.id));
    const ms = new Date(a.endsAt).getTime() - serverNow();
    if (!Number.isFinite(ms)) return;
    // setTimeout caps at ~24.8 days; the periodic poll covers anything longer
    if (ms <= 0) { items.delete(a.id); removeCard(a.id); return; }
    if (ms < 2147000000) {
      endTimers.set(a.id, setTimeout(() => { items.delete(a.id); removeCard(a.id); }, ms + 50));
    }
  }

  async function load() {
    if (loading) { reloadQueued = true; return; }
    loading = true;
    try {
      const data = await API.announcements.active();
      if (data.serverNow) skewMs = new Date(data.serverNow).getTime() - Date.now();
      const next = new Map((data.announcements || []).map(a => [a.id, a]));
      let fresh = false;
      next.forEach((a, id) => { if (!seen.has(id)) { seen.add(id); fresh = true; } });
      items = next;
      render();
      if (fresh && typeof playNotificationSound === "function") playNotificationSound();
      scheduleBoundary(data.nextChangeAt);
    } catch (e) {
      console.warn("Announcements refresh failed:", e);
    } finally {
      loading = false;
      if (reloadQueued) { reloadQueued = false; load(); }
    }
  }

  // refresh exactly when the next announcement starts or ends
  function scheduleBoundary(nextChangeAt) {
    clearTimeout(boundaryTimer);
    if (!nextChangeAt) return;
    const ms = new Date(nextChangeAt).getTime() - serverNow();
    if (!Number.isFinite(ms) || ms > 2147000000) return;
    boundaryTimer = setTimeout(load, Math.max(500, ms + 300));
  }

  function start() {
    if (started) return;
    started = true;
    ensureStack();
    load();
    pollTimer = setInterval(load, POLL_MS);
    startWobbleLoop();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
    window.addEventListener("online", load);
  }

  function init() {
    // The popup is for agents. Everyone else manages announcements from the Announcements page.
    if (typeof currentUser === "undefined" || currentUser?.role !== "agent") return;
    start();
  }

  window.LGAnnouncements = { init, refresh: load, cardHtml };
})();
