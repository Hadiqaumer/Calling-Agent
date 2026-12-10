function formatPersonalReminderDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

async function completePersonalReminder(id) {
  const reminder = await API.personalReminders.done(id);
  toast("Reminder marked done", "success");
  window.dispatchEvent(new CustomEvent("personal-reminder-completed", { detail: { id } }));
  return reminder;
}

function personalReminderInputMinimum() {
  const date = new Date(Date.now() + 60 * 1000);
  date.setSeconds(0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function renderPersonalRemindersWidget(reminders) {
  const list = document.querySelector("#personalRemindersList");
  if (!list) return;
  const visibleReminders = reminders.slice(0, 3);
  if (!visibleReminders.length) {
    list.innerHTML = '<p class="personal-notes-empty">No reminders yet. Add one above.</p>';
    return;
  }

  list.innerHTML = visibleReminders.map(reminder => `
    <article class="personal-reminder-card${reminder.done_at ? " is-done" : ""}">
      <div class="personal-reminder-card-header">
        <h4>${escapeHtml(reminder.title)}</h4>
        ${reminder.done_at
          ? '<span class="personal-reminder-done-label">Done</span>'
          : `<button type="button" class="personal-reminder-mark-done" data-widget-reminder-id="${escapeHtml(reminder.id)}">Done</button>`}
      </div>
      ${reminder.description ? `<p>${escapeHtml(reminder.description)}</p>` : ""}
      <time>${escapeHtml(formatPersonalReminderDate(reminder.remind_at))}</time>
    </article>
  `).join("");
}

async function loadPersonalRemindersWidget() {
  const list = document.querySelector("#personalRemindersList");
  if (list) list.innerHTML = '<p class="personal-notes-empty">Loading reminders...</p>';
  try {
    renderPersonalRemindersWidget(await API.personalReminders.list());
  } catch (error) {
    if (list) list.innerHTML = `<p class="personal-notes-error">${escapeHtml(error.message)}</p>`;
    toast(`Could not load reminders: ${error.message}`, "error");
  }
}

function initPersonalRemindersWidget() {
  const allowedRoles = ["super_admin", "manager", "team_leader", "hr", "agent", "auditor"];
  const widget = document.querySelector("#personalRemindersWidget");
  const toggle = document.querySelector("#personalRemindersToggle");
  const panel = document.querySelector("#personalRemindersPanel");
  const form = document.querySelector("#widgetPersonalReminderForm");
  const title = document.querySelector("#widgetPersonalReminderTitle");
  const details = document.querySelector("#widgetPersonalReminderDetails");
  const remindAt = document.querySelector("#widgetPersonalReminderAt");
  const saveButton = document.querySelector("#widgetPersonalReminderSave");
  const list = document.querySelector("#personalRemindersList");
  if (!widget || !toggle || !panel || !form || !title || !details || !remindAt || !saveButton || !list ||
      !allowedRoles.includes(currentUser?.role)) return;

  widget.hidden = false;
  remindAt.min = personalReminderInputMinimum();
  const closePanel = () => {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  };

  toggle.addEventListener("click", async () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) {
      remindAt.min = personalReminderInputMinimum();
      await loadPersonalRemindersWidget();
    }
  });
  document.querySelector("#personalRemindersClose")?.addEventListener("click", closePanel);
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
      remindAt.min = personalReminderInputMinimum();
      toast("Reminder saved", "success");
      await loadPersonalRemindersWidget();
    } catch (error) {
      toast(`Could not save reminder: ${error.message}`, "error");
    } finally {
      saveButton.disabled = false;
    }
  });
  list.addEventListener("click", async event => {
    const button = event.target.closest("[data-widget-reminder-id]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      await completePersonalReminder(button.dataset.widgetReminderId);
    } catch (error) {
      toast(`Could not complete reminder: ${error.message}`, "error");
      button.disabled = false;
    }
  });
  document.querySelector("#personalRemindersViewAll")?.addEventListener("click", () => {
    closePanel();
    document.querySelector('[data-view="remindersView"]')?.click();
  });
  window.addEventListener("personal-reminder-completed", () => {
    if (!panel.hidden) loadPersonalRemindersWidget();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !panel.hidden) closePanel();
  });
}

function initPersonalReminders() {
  initPersonalRemindersWidget();
  const popup = document.querySelector("#personalReminderPopup");
  const title = document.querySelector("#personalReminderPopupTitle");
  const description = document.querySelector("#personalReminderPopupDescription");
  const time = document.querySelector("#personalReminderPopupTime");
  const dismissButton = document.querySelector("#personalReminderDismiss");
  const doneButton = document.querySelector("#personalReminderDone");
  if (!popup || !title || !description || !time || !dismissButton || !doneButton) return;

  const queue = [];
  const queuedIds = new Set();
  let activeReminder = null;
  let checkInProgress = false;
  let pollErrorShown = false;

  const showNextReminder = () => {
    if (activeReminder || !queue.length) return;
    activeReminder = queue.shift();
    title.textContent = activeReminder.title;
    description.textContent = activeReminder.description || "";
    description.hidden = !activeReminder.description;
    time.textContent = `Scheduled for ${formatPersonalReminderDate(activeReminder.remind_at)}`;
    dismissButton.disabled = false;
    doneButton.disabled = false;
    popup.hidden = false;
  };

  const dismissActiveReminder = () => {
    if (!activeReminder) return;
    queuedIds.delete(activeReminder.id);
    activeReminder = null;
    popup.hidden = true;
    showNextReminder();
  };

  dismissButton.addEventListener("click", dismissActiveReminder);
  doneButton.addEventListener("click", async () => {
    if (!activeReminder || doneButton.disabled) return;
    doneButton.disabled = true;
    try {
      await completePersonalReminder(activeReminder.id);
    } catch (error) {
      toast(`Could not complete reminder: ${error.message}`, "error");
      doneButton.disabled = false;
    }
  });

  window.addEventListener("personal-reminder-completed", event => {
    const completedId = event.detail?.id;
    if (!completedId) return;
    queuedIds.delete(completedId);
    const remaining = queue.filter(reminder => reminder.id !== completedId);
    queue.splice(0, queue.length, ...remaining);
    if (activeReminder?.id === completedId) {
      activeReminder = null;
      popup.hidden = true;
      showNextReminder();
    }
    if (activeView === "remindersView") {
      window.ViewControllers.remindersView?.render();
    }
  });

  const checkDueReminders = async () => {
    if (checkInProgress) return;
    checkInProgress = true;
    try {
      const reminders = await API.personalReminders.due();
      pollErrorShown = false;
      reminders.forEach(reminder => {
        if (queuedIds.has(reminder.id)) return;
        queuedIds.add(reminder.id);
        queue.push(reminder);
      });
      showNextReminder();
    } catch (error) {
      console.error("Personal reminder check failed:", error);
      if (!pollErrorShown) {
        toast(`Could not check reminders: ${error.message}`, "error");
        pollErrorShown = true;
      }
    } finally {
      checkInProgress = false;
    }
  };

  checkDueReminders();
  setInterval(checkDueReminders, 15 * 1000);
}
