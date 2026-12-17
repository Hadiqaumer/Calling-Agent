function initSocket() {
  if (typeof io === "undefined") {
    console.warn("Socket.io not loaded");
    return;
  }
  socket = io({ auth: { token: getToken() } });
  socket.on("connect", () => {
    const dot = document.querySelector("#connectionStatus");
    if (dot) { dot.className = "status-dot online"; dot.title = "Connected"; }
  });
  socket.on("disconnect", () => {
    const dot = document.querySelector("#connectionStatus");
    if (dot) { dot.className = "status-dot offline"; dot.title = "Disconnected"; }
  });
  socket.on("status_updated", async (data) => {
    if (data.status === "interested") {
      if (activeView === "leadsView" && typeof loadLeads === "function") loadLeads(1);

      const isManager = ["super_admin", "manager", "team_leader"].includes(currentUser?.role);
      if (isManager) {
        await loadScriptOnce("/js/modules/submitted-enquiries.js?v=6");
        if (typeof showEnquiryPopup === "function") showEnquiryPopup(data);
      }
    }
    if (data.userId === currentUser?.id && typeof refreshCallbackReminders === "function") {
      refreshCallbackReminders();
    }
    if (activeView === "followupsView" && typeof refreshFollowUps === "function") {
      refreshFollowUps();
    }
  });
  socket.on("announcements_changed", () => {
    window.LGAnnouncements?.refresh();
  });
  socket.on("callback_overdue_alert", (alert) => {
    if (!["super_admin", "manager", "team_leader", "hr"].includes(currentUser?.role)) return;
    toast(alert.message, "warning");
    if (activeView === "securityView" && typeof loadSecurity === "function") loadSecurity();
  });
  socket.on("agent_pause_alert", (alert) => {
    if (!["super_admin", "manager", "team_leader", "hr"].includes(currentUser?.role)) return;
    toast(alert.message, "warning");
  });
  socket.on("duplicate_access_requested", (request) => {
    const isApprover = ["super_admin", "manager", "team_leader", "hr"].includes(currentUser?.role);
    if (!isApprover) return;
    if (currentUser.role !== "super_admin" && currentUser.role !== "hr" &&
        request.branchId !== currentUser.branch_id) return;
    toast(`${request.requesterName} requested permission to call a duplicate lead`, "warning");
    window.dispatchEvent(new Event("duplicate-access-requested"));
  });
  socket.on("duplicate_access_decision", (decision) => {
    if (decision.userId !== currentUser?.id) return;
    toast(
      decision.status === "approved"
        ? `${decision.reviewerName} approved the duplicate lead call. Retry Get Next Call.`
        : `${decision.reviewerName} rejected the duplicate lead call request.`,
      decision.status === "approved" ? "success" : "warning"
    );
    if (typeof handleDuplicateAccessDecision === "function") handleDuplicateAccessDecision(decision);
  });
  socket.on("leads_imported", () => {
    if (activeView === "dataView" && typeof loadData === "function") loadData(dataPage);
  });
  if (typeof initCalls === "function") initCalls(socket);
}
