function renderDuplicateAccessRequests(requests) {
  const list = document.querySelector("#duplicateAccessRequestList");
  if (!list) return;
  if (!requests.length) {
    list.innerHTML = '<p class="result-text">There are no pending duplicate lead requests.</p>';
    return;
  }

  list.innerHTML = requests.map(request => `
    <article class="duplicate-access-request">
      <div>
        <h4>Approval requested by ${escapeHtml(request.requester_name || "Agent")}</h4>
        <p><strong>Current owner:</strong> ${escapeHtml(request.owner_name || "No assigned agent")}</p>
        <p><strong>Lead:</strong> ${escapeHtml(request.candidate_name || "Unnamed customer")}
          ${request.candidate_phone_last4 ? ` · phone ending ${escapeHtml(request.candidate_phone_last4)}` : ""}
        </p>
        <p><strong>Current status:</strong> ${escapeHtml(String(request.candidate_status || "unknown").replace(/_/g, " "))}</p>
        <p><strong>Existing duplicate status:</strong> ${escapeHtml(String(request.duplicate_status || "unknown").replace(/_/g, " "))}</p>
        <time>${escapeHtml(formatDate(request.created_at))}</time>
      </div>
      <div class="duplicate-access-actions">
        <button type="button" data-duplicate-decision="denied" data-request-id="${escapeHtml(request.id)}">Reject</button>
        <button type="button" class="primary" data-duplicate-decision="approved" data-request-id="${escapeHtml(request.id)}">Approve</button>
      </div>
    </article>
  `).join("");
}

async function loadDuplicateAccessRequests() {
  const list = document.querySelector("#duplicateAccessRequestList");
  if (list) list.innerHTML = '<p class="result-text">Loading approval requests...</p>';
  try {
    renderDuplicateAccessRequests(await API.leads.duplicateAccessRequests());
  } catch (error) {
    if (list) list.innerHTML = `<p class="error-text">Could not load approval requests: ${escapeHtml(error.message)}</p>`;
    toast(`Could not load approval requests: ${error.message}`, "error");
  }
}

window.ViewControllers.duplicateAccessView = {
  init() {
    document.querySelector("#refreshDuplicateAccessRequests")?.addEventListener("click", loadDuplicateAccessRequests);
    document.querySelector("#duplicateAccessRequestList")?.addEventListener("click", async event => {
      const button = event.target.closest("[data-duplicate-decision]");
      if (!button || button.disabled) return;
      button.disabled = true;
      try {
        await API.leads.decideDuplicateAccessRequest(button.dataset.requestId, button.dataset.duplicateDecision);
        toast(
          button.dataset.duplicateDecision === "approved" ? "Duplicate lead request approved" : "Duplicate lead request rejected",
          "success"
        );
        await loadDuplicateAccessRequests();
      } catch (error) {
        button.disabled = false;
        toast(`Could not update request: ${error.message}`, "error");
      }
    });
    window.addEventListener("duplicate-access-requested", loadDuplicateAccessRequests);
  },
  render() {
    return loadDuplicateAccessRequests();
  }
};
