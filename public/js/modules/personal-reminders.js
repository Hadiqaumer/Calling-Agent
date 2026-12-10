function renderPersonalReminderList(reminders) {
  const list = document.querySelector("#personalReminderList");
  if (!list) return;
  if (!reminders.length) {
    list.innerHTML = '<p class="personal-notes-empty">No reminders yet.</p>';
    return;
  }

  list.innerHTML = reminders.map(reminder => `
    <article class="personal-reminder-card${reminder.done_at ? " is-done" : ""}">
      <div class="personal-reminder-card-header">
        <h4>${escapeHtml(reminder.title)}</h4>
        ${reminder.done_at
          ? '<span class="personal-reminder-done-label">Done</span>'
          : `<button type="button" class="personal-reminder-mark-done" data-reminder-id="${escapeHtml(reminder.id)}">Mark done</button>`}
      </div>
      ${reminder.description ? `<p>${escapeHtml(reminder.description)}</p>` : ""}
      <time>${escapeHtml(formatPersonalReminderDate(reminder.remind_at))}</time>
      ${reminder.done_at ? `<small>Completed ${escapeHtml(formatPersonalReminderDate(reminder.done_at))}</small>` : ""}
    </article>
  `).join("");
}

async function loadPersonalReminders() {
  const list = document.querySelector("#personalReminderList");
  if (list) list.innerHTML = '<p class="personal-notes-empty">Loading reminders...</p>';
  try {
    renderPersonalReminderList(await API.personalReminders.list());
  } catch (error) {
    if (list) list.innerHTML = `<p class="personal-notes-error">${escapeHtml(error.message)}</p>`;
    toast(`Could not load reminders: ${error.message}`, "error");
  }
}

function localDateTimeInputMinimum() {
  const date = new Date(Date.now() + 60 * 1000);
  date.setSeconds(0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

window.ViewControllers.remindersView = {
  init() {
    const form = document.querySelector("#personalReminderForm");
    const title = document.querySelector("#personalReminderTitle");
    const details = document.querySelector("#personalReminderDetails");
    const remindAt = document.querySelector("#personalReminderAt");
    const saveButton = document.querySelector("#personalReminderSave");
    const list = document.querySelector("#personalReminderList");
    remindAt.min = localDateTimeInputMinimum();

    form.addEventListener("submit", async event => {
      event.preventDefault();
      const reminderDate = new Date(remindAt.value);
      if (!remindAt.value || Number.isNaN(reminderDate.getTime()) || reminderDate <= new Date()) {
        toast("Choose a future reminder date and time", "error");
        remindAt.focus();
        return;
      }

      saveButton.disabled = true;
      try {
        await API.personalReminders.create({
          title: title.value.trim(),
          description: details.value.trim(),
          remind_at: reminderDate.toISOString()
        });
        form.reset();
        remindAt.min = localDateTimeInputMinimum();
        toast("Reminder saved", "success");
        await loadPersonalReminders();
      } catch (error) {
        toast(`Could not save reminder: ${error.message}`, "error");
      } finally {
        saveButton.disabled = false;
      }
    });

    list.addEventListener("click", async event => {
      const button = event.target.closest("[data-reminder-id]");
      if (!button) return;
      button.disabled = true;
      try {
        await completePersonalReminder(button.dataset.reminderId);
        await loadPersonalReminders();
      } catch (error) {
        toast(`Could not complete reminder: ${error.message}`, "error");
        button.disabled = false;
      }
    });
  },
  render() {
    return loadPersonalReminders();
  }
};
