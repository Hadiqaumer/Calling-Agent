const allNotesOptions = {
  listSelector: "#allPersonalNotesList",
  limit: Infinity,
  showDelete: true
};

window.ViewControllers.notesView = {
  init() {
    const form = document.querySelector("#allPersonalNotesForm");
    const input = document.querySelector("#allPersonalNoteInput");
    const saveButton = document.querySelector("#allPersonalNoteSave");
    const list = document.querySelector("#allPersonalNotesList");

    form?.addEventListener("submit", async event => {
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
        await loadPersonalNotes(allNotesOptions);
      } catch (error) {
        toast(`Could not save note: ${error.message}`, "error");
      } finally {
        saveButton.disabled = false;
      }
    });

    list?.addEventListener("click", async event => {
      const button = event.target.closest("[data-note-id]");
      if (!button) return;
      button.disabled = true;
      try {
        await deletePersonalNote(button.dataset.noteId, allNotesOptions);
      } catch (error) {
        toast(`Could not delete note: ${error.message}`, "error");
        button.disabled = false;
      }
    });
  },
  render() {
    return loadPersonalNotes(allNotesOptions);
  }
};
