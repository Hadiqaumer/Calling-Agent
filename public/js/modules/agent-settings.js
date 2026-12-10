function renderAgentProfileSettings() {
  document.querySelector("#agentProfileName").value = currentUser?.name || "";
  document.querySelector("#agentProfileEmail").value = currentUser?.email || "";
}

function renderAgentPreferences() {
  document.querySelector("#agentPreferenceTheme").value = userPreferences.theme;
  document.querySelector("#agentPreferenceSound").checked = userPreferences.notificationSound;
  document.querySelector("#agentPreferenceLanding").value = userPreferences.dashboardLanding;
}

window.ViewControllers.settingsView = {
  init() {
    renderAgentProfileSettings();
    renderAgentPreferences();

    document.querySelector("#agentProfileForm").addEventListener("submit", async event => {
      event.preventDefault();
      const name = document.querySelector("#agentProfileName").value.trim();
      const email = document.querySelector("#agentProfileEmail").value.trim();
      try {
        const result = await API.auth.updateProfile({ name, email });
        currentUser = { ...currentUser, ...result.user };
        localStorage.setItem("leadguard_user", JSON.stringify(currentUser));
        document.querySelector("#sessionUser").textContent = currentUser.name;
        toast("Profile updated", "success");
      } catch (error) {
        toast(`Could not update profile: ${error.message}`, "error");
      }
    });

    document.querySelector("#agentPasswordForm").addEventListener("submit", async event => {
      event.preventDefault();
      const currentPassword = document.querySelector("#agentCurrentPassword").value;
      const newPassword = document.querySelector("#agentNewPassword").value;
      try {
        await API.auth.changePassword(currentPassword, newPassword);
        document.querySelector("#agentPasswordForm").reset();
        toast("Password changed. Signing you out for security.", "success");
        setTimeout(logout, 1800);
      } catch (error) {
        toast(`Could not change password: ${error.message}`, "error");
      }
    });

    document.querySelector("#agentPreferencesForm").addEventListener("submit", async event => {
      event.preventDefault();
      const preferences = {
        theme: document.querySelector("#agentPreferenceTheme").value,
        notificationSound: document.querySelector("#agentPreferenceSound").checked,
        dashboardLanding: document.querySelector("#agentPreferenceLanding").value
      };
      try {
        const savedPreferences = await API.auth.updatePreferences(preferences);
        applyUserPreferences(savedPreferences);
        renderAgentPreferences();
        toast("Preferences saved", "success");
      } catch (error) {
        toast(`Could not save preferences: ${error.message}`, "error");
      }
    });
  }
};
