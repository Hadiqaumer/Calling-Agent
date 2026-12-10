function showEnquiryPopup(data) {
  const popupId = `enq-popup-${data.leadId}`;
  if (document.getElementById(popupId)) return;

  let container = document.getElementById("enquiryNotificationContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "enquiryNotificationContainer";
    container.style.position = "fixed";
    container.style.bottom = "20px";
    container.style.right = "20px";
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "15px";
    container.style.zIndex = "9999";
    container.style.maxHeight = "90vh";
    container.style.overflowY = "auto";
    container.style.padding = "10px";
    document.body.appendChild(container);
  }

  const box = document.createElement("div");
  box.id = popupId;
  box.style.backgroundColor = "white";
  box.style.padding = "20px";
  box.style.borderRadius = "8px";
  box.style.boxShadow = "0 4px 12px rgba(0,0,0,0.25)";
  box.style.borderLeft = "5px solid #8b5fcf";
  box.style.width = "320px";
  box.style.textAlign = "left";
  box.style.transition = "background-color 0.3s";

  box.innerHTML = `
    <h3 style="margin:0 0 10px 0;color:#7347b8;font-size:18px;">New Enquiry!</h3>
    <div style="font-size:14px; margin-bottom: 10px;">
      <p style="margin:4px 0;"><strong>Agent:</strong> ${escapeHtml(data.agentName || "Unknown")}</p>
      <p style="margin:4px 0;"><strong>Customer Name:</strong> ${escapeHtml(data.leadName || "-")}</p>
      <p style="margin:4px 0;"><strong>Phone:</strong> ${escapeHtml(data.leadPhone || "-")}</p>
      <p style="margin:4px 0;"><strong>Area:</strong> ${escapeHtml(data.area || "-")}</p>
      <p style="margin:4px 0;"><strong>Package:</strong> ${escapeHtml(data.packageName || "-")}</p>
    </div>
    <p id="timer-${data.leadId}" style="color:#666; font-size:13px; margin-bottom: 10px; font-weight: 500;">Please acknowledge this enquiry.</p>
    <div style="display: flex; flex-direction: column; gap: 8px;">
      <button id="btn-submit-${data.leadId}" class="primary" style="width:100%; padding:8px; font-size: 14px; cursor:pointer;">Submit</button>
      <button id="btn-pending-${data.leadId}" style="width:100%; padding:8px; font-size: 14px; cursor:pointer; background-color: #f59e0b; color: white; border: none; border-radius: 6px;">Pending</button>
      <button id="btn-alreadysubmit-${data.leadId}" style="width:100%; padding:8px; font-size: 14px; cursor:pointer; background-color: #6366f1; color: white; border: none; border-radius: 6px;">Already Submit</button>
    </div>
  `;

  container.appendChild(box);

  let seconds = 0;
  const interval = setInterval(() => {
    seconds++;
    if (seconds >= 180) {
      box.style.backgroundColor = "#fee2e2";
      box.style.borderLeftColor = "#dc2626";
      box.querySelector("h3").style.color = "#dc2626";
      const timerEl = box.querySelector(`#timer-${data.leadId}`);
      if (timerEl) {
        timerEl.textContent = "YOU ARE LATE!";
        timerEl.style.color = "#dc2626";
        timerEl.style.fontWeight = "bold";
      }
    }
  }, 1000);

  const handleAction = async (action) => {
    clearInterval(interval);
    box.remove();
    try {
      await API.enquiries.create({
        leadId: data.leadId,
        agentName: data.agentName,
        leadName: data.leadName,
        leadPhone: data.leadPhone,
        area: data.area,
        packageName: data.packageName,
        actionTaken: action
      });
      if (activeView === "submittedEnquiriesView") renderSubmittedEnquiries();
    } catch (e) {
      toast("Error saving enquiry: " + e.message, "error");
    }
  };

  document.getElementById(`btn-submit-${data.leadId}`).addEventListener("click", () => handleAction("Submit"));
  document.getElementById(`btn-pending-${data.leadId}`).addEventListener("click", () => handleAction("Pending"));
  document.getElementById(`btn-alreadysubmit-${data.leadId}`).addEventListener("click", () => handleAction("Already Submit"));
}

async function renderSubmittedEnquiries() {
  const tbody = document.getElementById("submittedEnquiriesTable");
  if (!tbody) return;
  try {
    const savedEnquiries = await API.enquiries.list();
    if (savedEnquiries.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted)">No submitted enquiries yet</td></tr>`;
      return;
    }

    tbody.innerHTML = savedEnquiries.map(enq => {
      const action = enq.action_taken || "—";
      let actionHtml = `<strong>${escapeHtml(action)}</strong>`;
      if (action === "Submit") {
        actionHtml = `<span style="background-color: #2f8a5d; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; display: inline-block;">${escapeHtml(action)}</span>`;
      } else if (action === "Pending") {
        actionHtml = `<span style="background-color: #d97706; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; display: inline-block;">${escapeHtml(action)}</span>`;
      } else if (action === "Already Submit") {
        actionHtml = `<span style="background-color: #6366f1; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; display: inline-block;">${escapeHtml(action)}</span>`;
      }

      return `
        <tr>
          <td>${formatDate(enq.created_at)}</td>
          <td>${escapeHtml(normalizePhoneDisplay(enq.lead_phone))}</td>
          <td>${escapeHtml(enq.lead_name || "—")}</td>
          <td>${escapeHtml(enq.area || "—")}</td>
          <td>${escapeHtml(enq.package_name || "—")}</td>
          <td>${escapeHtml(enq.agent_name || "—")}</td>
          <td>${actionHtml}</td>
        </tr>
      `;
    }).join("");
  } catch (e) {
    console.error("Failed to load enquiries:", e);
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger)">Failed to load submitted enquiries</td></tr>`;
  }
}

window.ViewControllers.submittedEnquiriesView = {
  init() {
    document.getElementById("clearSubmittedEnquiriesBtn")?.addEventListener("click", async () => {
      if (!confirm("Are you sure you want to clear the submitted enquiries list?")) return;
      try {
        await API.enquiries.clearAll();
        renderSubmittedEnquiries();
        toast("Enquiries cleared", "success");
      } catch (e) {
        toast("Error clearing enquiries: " + e.message, "error");
      }
    });
  },
  render() {
    renderSubmittedEnquiries();
  }
};
