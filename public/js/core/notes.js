function renderPersonalNotes(notes, list, showDelete) {
  if (!list) return;
  if (!notes.length) {
    list.innerHTML = '<p class="personal-notes-empty">No notes yet. Add one from the My Notes tab.</p>';
    return;
  }

  list.innerHTML = notes.map(note => `
    <article class="personal-note">
      <div class="personal-note-meta">
        <time>${escapeHtml(formatDate(note.created_at))}</time>
        ${showDelete
          ? `<button type="button" class="personal-note-delete" data-note-id="${escapeHtml(note.id)}" aria-label="Delete note">Delete</button>`
          : ""}
      </div>
      <p>${escapeHtml(note.content)}</p>
    </article>
  `).join("");
}

async function loadPersonalNotes({
  listSelector = "#personalNotesList",
  limit = 3,
  showDelete = false,
  latest = false
} = {}) {
  const list = document.querySelector(listSelector);
  if (list) list.innerHTML = '<p class="personal-notes-empty">Loading notes...</p>';
  try {
    const notes = await (latest ? API.personalNotes.latest() : API.personalNotes.list());
    renderPersonalNotes(Number.isFinite(limit) ? notes.slice(0, limit) : notes, list, showDelete);
  } catch (error) {
    if (list) list.innerHTML = `<p class="personal-notes-error">${escapeHtml(error.message)}</p>`;
    toast(`Could not load notes: ${error.message}`, "error");
  }
}

async function deletePersonalNote(id, options) {
  await API.personalNotes.delete(id);
  toast("Note deleted", "success");
  await loadPersonalNotes(options);
}

function initPersonalNotesWidget() {
  const allowedRoles = ["super_admin", "manager", "team_leader", "hr", "agent"];
  const widget = document.querySelector("#personalNotesWidget");
  const toggle = document.querySelector("#personalNotesToggle");
  const panel = document.querySelector("#personalNotesPanel");
  const form = document.querySelector("#widgetPersonalNoteForm");
  const input = document.querySelector("#widgetPersonalNoteInput");
  const saveButton = document.querySelector("#widgetPersonalNoteSave");
  const list = document.querySelector("#personalNotesList");
  if (!widget || !toggle || !panel || !form || !input || !saveButton || !list ||
      !allowedRoles.includes(currentUser?.role)) return;

  widget.hidden = false;
  const closePanel = () => {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  };

  toggle.addEventListener("click", async () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) {
      await loadPersonalNotes({ listSelector: "#personalNotesList", limit: 3, latest: true });
    }
  });
  document.querySelector("#personalNotesClose")?.addEventListener("click", closePanel);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const content = input.value.trim();
    if (!content) {
      toast("Enter a note before saving", "warning");
      input.focus();
      return;
    }

    saveButton.disabled = true;
    try {
      await API.personalNotes.create(content);
      form.reset();
      toast("Private note saved", "success");
      await loadPersonalNotes({ listSelector: "#personalNotesList", limit: 3, latest: true });
    } catch (error) {
      toast(`Could not save note: ${error.message}`, "error");
    } finally {
      saveButton.disabled = false;
    }
  });
  document.querySelector("#personalNotesViewAll")?.addEventListener("click", () => {
    closePanel();
    document.querySelector('[data-view="notesView"]')?.click();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !panel.hidden) closePanel();
  });
}
