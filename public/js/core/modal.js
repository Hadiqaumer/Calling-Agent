function openModal(title, bodyHtml, footerHtml = "") {
  document.querySelector("#modalTitle").textContent = title;
  document.querySelector("#modalBody").innerHTML = bodyHtml;
  document.querySelector("#modalFooter").innerHTML = footerHtml;
  document.querySelector("#modalOverlay").style.display = "grid";
}

function closeModal() {
  document.querySelector("#modalOverlay").style.display = "none";
}

function registerModalAction(action, handler) {
  window.ModalActionHandlers[action] = handler;
}

document.querySelector("#modalClose")?.addEventListener("click", closeModal);
document.querySelector("#modalOverlay")?.addEventListener("click", e => {
  if (e.target === document.querySelector("#modalOverlay")) closeModal();
});

document.querySelector("#modalFooter")?.addEventListener("click", async e => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const handler = window.ModalActionHandlers[btn.dataset.action];
  if (handler) await handler(btn.dataset.id, btn);
});

registerModalAction("changePassword", async () => {
  try {
    await API.auth.changePassword(document.querySelector("#currPass").value, document.querySelector("#newPass").value);
    closeModal();
    toast("Password changed. Please login again.", "success");
    setTimeout(logout, 2000);
  } catch (err) {
    console.error("Change password error:", err);
    toast(err.message, "error");
  }
});

document.querySelector("#changePasswordBtn")?.addEventListener("click", () => {
  openModal("Change Password", `
    <label class="field" style="position:relative;"><span>Current Password</span><input type="password" id="currPass" placeholder="Current password" style="padding-right:42px;"><button type="button" id="toggleCurrPass" style="position:absolute;right:6px;top:30px;background:none;border:none;cursor:pointer;color:#555;display:flex;align-items:center;justify-content:center;width:32px;height:32px;">${EYE_OPEN}</button></label>
    <label class="field" style="position:relative;"><span>New Password</span><input type="password" id="newPass" placeholder="Min 8 chars, uppercase, number, special" style="padding-right:42px;"><button type="button" id="toggleNewPassChange" style="position:absolute;right:6px;top:30px;background:none;border:none;cursor:pointer;color:#555;display:flex;align-items:center;justify-content:center;width:32px;height:32px;">${EYE_OPEN}</button></label>
    <p style="font-size:12px;color:var(--muted)">Password must be at least 8 characters with uppercase, lowercase, number, and special character.</p>
  `, `<button class="primary" data-action="changePassword">Change</button>`);
  togglePasswordVisibility("#currPass", "#toggleCurrPass");
  togglePasswordVisibility("#newPass", "#toggleNewPassChange");
});
