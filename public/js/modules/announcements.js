(function () {
  const $ = (s) => document.querySelector(`#announcementsView ${s}`);
  const esc = (v) => escapeHtml(v);
  let editing = null;
  let list = [];

  function pad(n) { return String(n).padStart(2, "0"); }
  function toLocalInput(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fromInput(id) {
    const v = $(id).value;
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  }
  function when(value) {
    return new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function isGlobal() {
    return ["super_admin", "hr"].includes(currentUser?.role) || !currentUser?.branch_id;
  }

  function setDefaults() {
    const start = new Date(); start.setSeconds(0, 0);
    const end = new Date(start.getTime() + 60 * 60000);
    $("#annStart").value = toLocalInput(start);
    $("#annEnd").value = toLocalInput(end);
  }

  function formState() {
    return {
      title: $("#annTitle").value.trim(),
      message: $("#annMessage").value.trim(),
      priority: $("#annPriority").value,
      branchId: isGlobal() ? ($("#annBranch").value || null) : null,
      startsAt: fromInput("#annStart"),
      endsAt: fromInput("#annEnd"),
      active: $("#annActive").checked
    };
  }

  function validate(s) {
    if (!s.title) return "Please enter a title.";
    if (!s.message) return "Please enter a message.";
    if (!s.startsAt) return "Choose when the announcement should start.";
    if (!s.endsAt) return "Choose when the announcement should end.";
    if (s.endsAt <= s.startsAt) return "The end time must be after the start time.";
    if (!editing && s.endsAt <= new Date()) return "The end time is already in the past.";
    return "";
  }

  function renderPreview(replay) {
    const s = formState();
    const box = $("#annPreview");
    const card = {
      title: s.title || "Your title appears here",
      message: s.message || "Your message appears here. Agents see this in the top-right corner of their screen.",
      priority: s.priority,
      author: currentUser?.name || ""
    };
    const meta = s.endsAt ? `Until ${when(s.endsAt)}` : "";
    box.innerHTML = window.LGAnnouncements.cardHtml(card, { preview: true, metaOverride: meta });
    if (replay) {
      const el = box.querySelector(".ann-card");
      el.classList.add("entering");
      el.addEventListener("animationend", () => {
        el.classList.remove("entering");
        setTimeout(() => { el.classList.add("wobble"); }, 150);
      }, { once: true });
    }
  }

  function resetForm() {
    editing = null;
    $("#annForm").reset();
    $("#annId").value = "";
    $("#annFormTitle").textContent = "New announcement";
    $("#annSave").textContent = "Schedule announcement";
    $("#annCancel").hidden = true;
    $("#annError").textContent = "";
    $("#annCount").textContent = "0";
    $("#annActive").checked = true;
    setDefaults();
    renderPreview(false);
  }

  function startEdit(a) {
    editing = a.id;
    $("#annId").value = a.id;
    $("#annTitle").value = a.title;
    $("#annMessage").value = a.message;
    $("#annPriority").value = a.priority;
    if (isGlobal()) $("#annBranch").value = a.branchId || "";
    $("#annStart").value = toLocalInput(new Date(a.startsAt));
    $("#annEnd").value = toLocalInput(new Date(a.endsAt));
    $("#annActive").checked = a.active;
    $("#annCount").textContent = String(a.message.length);
    $("#annFormTitle").textContent = "Edit announcement";
    $("#annSave").textContent = "Save changes";
    $("#annCancel").hidden = false;
    $("#annError").textContent = "";
    renderPreview(true);
    $("#annForm").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function itemHtml(a) {
    const audience = a.branchName ? esc(a.branchName) : "All branches";
    const seen = a.status === "scheduled" ? "Not started" : `Seen by ${a.readCount} of ${a.audience} agents`;
    return `
      <article class="annm-item" data-id="${esc(a.id)}">
        <div class="annm-item-top">
          <h4>${esc(a.title)}</h4>
          <div class="annm-chips">
            <span class="annm-prio ${esc(a.priority)}">${esc(a.priority)}</span>
            <span class="annm-status ${esc(a.status)}">${esc(a.status)}</span>
          </div>
        </div>
        <p>${esc(a.message)}</p>
        <div class="annm-meta">
          <span>${esc(when(a.startsAt))} → ${esc(when(a.endsAt))}</span>
          <span>${audience}</span>
          <span>${esc(seen)}</span>
          ${a.author ? `<span>By ${esc(a.author)}</span>` : ""}
        </div>
        <div class="annm-item-actions">
          <button type="button" data-act="edit">Edit</button>
          <button type="button" data-act="toggle">${a.active ? "Disable" : "Enable"}</button>
          <button type="button" data-act="delete" class="danger">Delete</button>
        </div>
      </article>`;
  }

  async function load() {
    const el = $("#annList");
    try {
      const data = await API.announcements.list();
      list = data.announcements || [];
      $("#annListCount").textContent = String(list.length);
      el.innerHTML = list.length ? list.map(itemHtml).join("") : '<p class="result-text">No announcements yet. Schedule your first one above.</p>';
    } catch (e) {
      el.innerHTML = `<p class="result-text annm-error">${esc(e.message)}</p>`;
    }
  }

  async function submit(ev) {
    ev.preventDefault();
    const s = formState();
    const problem = validate(s);
    $("#annError").textContent = problem;
    if (problem) return;
    const body = { ...s, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString() };
    const btn = $("#annSave");
    btn.disabled = true;
    try {
      if (editing) await API.announcements.update(editing, body);
      else await API.announcements.create(body);
      toast(editing ? "Announcement updated" : "Announcement scheduled", "success");
      resetForm();
      await load();
    } catch (e) {
      $("#annError").textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function onListClick(ev) {
    const btn = ev.target.closest("[data-act]");
    if (!btn) return;
    const a = list.find(x => x.id === btn.closest("[data-id]").dataset.id);
    if (!a) return;
    try {
      if (btn.dataset.act === "edit") return startEdit(a);
      if (btn.dataset.act === "delete") {
        if (!confirm(`Delete "${a.title}"? Agents will stop seeing it immediately.`)) return;
        await API.announcements.delete(a.id);
        toast("Announcement deleted", "success");
      } else if (btn.dataset.act === "toggle") {
        await API.announcements.update(a.id, {
          title: a.title, message: a.message, priority: a.priority, branchId: a.branchId,
          startsAt: a.startsAt, endsAt: a.endsAt, active: !a.active
        });
        toast(a.active ? "Announcement disabled" : "Announcement enabled", "success");
      }
      if (editing === a.id) resetForm();
      await load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  function presetClick(ev) {
    const b = ev.target.closest("button");
    if (!b) return;
    const now = new Date(); now.setSeconds(0, 0);
    if (b.dataset.start !== undefined) {
      let d;
      if (b.dataset.start === "tomorrow") { d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); }
      else d = new Date(now.getTime() + Number(b.dataset.start) * 60000);
      $("#annStart").value = toLocalInput(d);
      const end = fromInput("#annEnd");
      if (!end || end <= d) $("#annEnd").value = toLocalInput(new Date(d.getTime() + 60 * 60000));
    } else if (b.dataset.end !== undefined) {
      const base = fromInput("#annStart") || now;
      let d;
      if (b.dataset.end === "eod") { d = new Date(base); d.setHours(18, 0, 0, 0); if (d <= base) d.setHours(23, 59, 0, 0); }
      else d = new Date(base.getTime() + Number(b.dataset.end) * 60000);
      $("#annEnd").value = toLocalInput(d);
    }
    renderPreview(false);
  }

  window.ViewControllers.announcementsView = {
    async init() {
      $("#annTz").textContent = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
      const audience = $("#annAudienceField");
      if (isGlobal()) {
        try {
          const branches = await API.branches.list();
          $("#annBranch").innerHTML = '<option value="">All branches</option>' +
            (branches || []).filter(b => b.active !== false).map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("");
        } catch (_) { /* audience stays "All branches" */ }
      } else {
        audience.hidden = true;
      }
      $("#annForm").addEventListener("submit", submit);
      $("#annCancel").addEventListener("click", resetForm);
      $("#annRefresh").addEventListener("click", load);
      $("#annReplay").addEventListener("click", () => renderPreview(true));
      $("#annList").addEventListener("click", onListClick);
      $("#annForm").addEventListener("click", ev => { if (ev.target.closest(".annm-presets")) presetClick(ev); });
      ["#annTitle", "#annMessage", "#annPriority", "#annEnd"].forEach(sel => $(sel).addEventListener("input", () => {
        $("#annCount").textContent = String($("#annMessage").value.length);
        renderPreview(false);
      }));
      $("#annStart").addEventListener("input", () => renderPreview(false));
      resetForm();
    },
    render() { load(); }
  };
})();
