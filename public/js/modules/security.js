function render2FAStatus() {
  const enabled = currentUser?.totpEnabled;
  document.querySelector("#twoFAStatus").textContent = enabled
    ? "2FA is currently ENABLED for your account."
    : "2FA is currently DISABLED. Enable for extra security.";
  document.querySelector("#setup2FABtn").style.display = enabled ? "none" : "";
  document.querySelector("#disable2FABtn").style.display = enabled ? "" : "none";
}

async function loadSecurity() {
  try {
    const [alerts, logs, settingsData] = await Promise.all([
      API.alerts.list({}),
      API.audit.list({ limit: 80 }),
      API.settings.get().catch(() => ({}))
    ]);

    policy.maxRevealsPerHour = settingsData.maxRevealsPerHour ? parseInt(settingsData.maxRevealsPerHour) : 80;
    policy.allowCopyButton = settingsData.allowCopyButton === "true";

    document.querySelector("#maxRevealLimit").value = policy.maxRevealsPerHour;
    document.querySelector("#copyToggle").checked = policy.allowCopyButton;

    const box = document.querySelector("#securityAlerts");
    if (!alerts.length) {
      box.innerHTML = "<p class='result-text'>No security alerts yet.</p>";
    } else {
      box.innerHTML = alerts.map(a => `
        <div class="alert ${a.severity === "danger" ? "danger" : a.severity === "info" ? "info" : ""}">
          <strong>${escapeHtml(a.severity.toUpperCase())}</strong>
          <p>${escapeHtml(a.message)}</p>
          <small>${formatDate(a.created_at)} | ${escapeHtml(a.user_name || "System")}</small>
        </div>
      `).join("");
    }

    document.querySelector("#auditTable").innerHTML = logs.map(l => `
      <tr>
        <td>${formatDate(l.created_at)}</td>
        <td>${escapeHtml(l.user_name || "System")}</td>
        <td>${escapeHtml(l.action)}</td>
        <td>${l.lead_phone ? escapeHtml(maskPhone(l.lead_phone)) : ""}</td>
        <td>${escapeHtml(l.detail || "")}</td>
      </tr>
    `).join("");

    render2FAStatus();
  } catch (e) {
    toast(e.message, "error");
  }
}

window.ViewControllers.securityView = {
  init() {
    document.querySelector("#savePolicyBtn")?.addEventListener("click", async () => {
      policy.maxRevealsPerHour = Number(document.querySelector("#maxRevealLimit").value || 80);
      policy.allowCopyButton = document.querySelector("#copyToggle").checked;
      try {
        await API.settings.update({
          maxRevealsPerHour: policy.maxRevealsPerHour,
          allowCopyButton: policy.allowCopyButton
        });
        toast("Policy saved", "success");
      } catch (e) {
        toast(e.message, "error");
      }
    });

    document.querySelector("#setup2FABtn")?.addEventListener("click", async () => {
      try {
        const data = await API.auth.setup2FA();
        document.querySelector("#twoFAQR").src = data.qrCode;
        document.querySelector("#twoFASecret").textContent = data.secret;
        document.querySelector("#twoFASetupArea").style.display = "block";
      } catch (e) {
        toast(e.message, "error");
      }
    });

    document.querySelector("#enable2FABtn")?.addEventListener("click", async () => {
      const code = document.querySelector("#twoFAVerifyCode").value.trim();
      if (!code) return toast("Enter verification code", "warning");
      try {
        await API.auth.enable2FA(code);
        document.querySelector("#twoFASetupArea").style.display = "none";
        currentUser.totpEnabled = true;
        render2FAStatus();
        toast("2FA enabled successfully", "success");
      } catch (e) {
        toast(e.message, "error");
      }
    });

    document.querySelector("#disable2FABtn")?.addEventListener("click", async () => {
      if (!confirm("Disable 2FA? Your account will be less secure.")) return;
      try {
        await API.auth.disable2FA();
        currentUser.totpEnabled = false;
        render2FAStatus();
        toast("2FA disabled", "success");
      } catch (e) {
        toast(e.message, "error");
      }
    });
  },
  render() {
    loadSecurity();
  }
};
