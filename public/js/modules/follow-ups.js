function getFollowUpDayKey(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatFollowUpDay(value) {
  return new Intl.DateTimeFormat("en", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  }).format(new Date(value));
}

function renderFollowUpRow(lead) {
  const isAgent = currentUser?.role === "agent";
  const status = lead.is_overdue
    ? '<span class="status-pill danger">Overdue</span>'
    : '<span class="status-pill neutral">Callback scheduled</span>';
  const agent = escapeHtml(lead.agent_name || "—");
  const action = isAgent ? `
    <div class="followup-editor">
      <select class="followup-status-select" aria-label="Select follow-up status">
        <option value="">Change status...</option>
        <option value="not_answered">Not Answered</option>
        <option value="busy">Busy</option>
        <option value="callback">Callback Requested</option>
        <option value="interested">Interested</option>
        <option value="not_interested">Not Interested</option>
        <option value="wrong_number">Wrong Number</option>
        <option value="do_not_call">Do Not Call</option>
        <option value="converted">Converted</option>
      </select>
      <div class="followup-reschedule-fields" hidden>
        <input class="followup-callback-at" type="datetime-local" aria-label="New callback date and time">
        <textarea class="followup-callback-reason" rows="2" placeholder="Reason for new callback"></textarea>
      </div>
      <textarea class="followup-update-note" rows="2" placeholder="Optional update note"></textarea>
      <button class="primary small followup-save-btn" data-lead-id="${escapeHtml(lead.id)}" disabled>Update</button>
    </div>
  ` : "";

  return `
    <tr>
      <td>${formatDate(lead.callback_at)}</td>
      <td>
        <strong>${escapeHtml(normalizePhoneDisplay(lead.phone))}</strong>
        ${lead.name ? `<div>${escapeHtml(lead.name)}</div>` : ""}
        ${lead.city ? `<small>${escapeHtml(lead.city)}</small>` : ""}
      </td>
      <td class="followup-reason">${escapeHtml(lead.callback_reason || "No reason recorded")}</td>
      <td>${agent || "—"}</td>
      <td>${status}</td>
      ${isAgent ? `<td>${action}</td>` : ""}
    </tr>
  `;
}

async function refreshFollowUps() {
  const content = document.querySelector("#followUpsContent");
  if (!content) return;

  try {
    const data = await API.dashboard.followUps();
    const followUps = data.followUps || [];
    if (!followUps.length) {
      content.innerHTML = "<p class='result-text'>No callback follow-ups found.</p>";
      return;
    }

    const groups = new Map();
    for (const lead of followUps) {
      const key = getFollowUpDayKey(lead.callback_at);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(lead);
    }

    const isAgent = currentUser?.role === "agent";
    content.innerHTML = Array.from(groups.values()).map(leads => `
      <section class="followup-day-group">
        <h4>${formatFollowUpDay(leads[0].callback_at)} <span>${leads.length}</span></h4>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Callback date/time</th>
                <th>Lead</th>
                <th>Reason</th>
                <th>Agent</th>
                <th>Status</th>
                ${isAgent ? "<th>Update status</th>" : ""}
              </tr>
            </thead>
            <tbody>${leads.map(renderFollowUpRow).join("")}</tbody>
          </table>
        </div>
      </section>
    `).join("");
  } catch (e) {
    console.error("Load callback follow-ups failed:", e);
    content.innerHTML = `<p class="result-text error-text">Could not load follow-ups: ${escapeHtml(e.message)}</p>`;
  }
}

window.ViewControllers.followupsView = {
  init() {
    document.querySelector("#refreshFollowUpsBtn")?.addEventListener("click", refreshFollowUps);

    document.querySelector("#followUpsContent")?.addEventListener("change", (event) => {
      const select = event.target.closest(".followup-status-select");
      if (!select) return;
      const row = select.closest("tr");
      const callbackFields = row.querySelector(".followup-reschedule-fields");
      const isCallback = select.value === "callback";
      callbackFields.hidden = !isCallback;
      row.querySelector(".followup-update-note").hidden = isCallback;
      row.querySelector(".followup-callback-at").required = isCallback;
      row.querySelector(".followup-callback-reason").required = isCallback;
      row.querySelector(".followup-save-btn").disabled = !select.value;
    });

    document.querySelector("#followUpsContent")?.addEventListener("click", async (event) => {
      const button = event.target.closest(".followup-save-btn");
      if (!button) return;

      const row = button.closest("tr");
      const status = row.querySelector(".followup-status-select").value;
      const callbackAt = row.querySelector(".followup-callback-at").value;
      const callbackReason = row.querySelector(".followup-callback-reason").value.trim();
      const note = status === "callback"
        ? callbackReason
        : row.querySelector(".followup-update-note").value.trim();

      if (!status) {
        toast("Select a status first", "warning");
        return;
      }
      if (status === "callback" && (!callbackAt || !callbackReason)) {
        toast("A new callback date/time and reason are required", "error");
        return;
      }

      button.disabled = true;
      try {
        await API.attempts.updateCallbackFollowUp({
          lead_id: button.dataset.leadId,
          status,
          note,
          callback_at: callbackAt
        });
        toast("Follow-up status updated", "success");
        await refreshFollowUps();
        if (typeof refreshCallbackReminders === "function") refreshCallbackReminders();
      } catch (e) {
        toast(e.message, "error");
        button.disabled = false;
      }
    });
  },
  render: refreshFollowUps
};
