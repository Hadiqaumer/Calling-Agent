let activeView = "agentDashboardView";
let userPreferences = { theme: "light", notificationSound: false, dashboardLanding: "dashboard" };
let currentLead = null;
let socket = null;
let leadsPage = 1;
let leadsTotal = 0;
let dataPage = 1;
let policy = { maxRevealsPerHour: 80, allowCopyButton: true };
let callTimerInterval = null;
let callTimerSeconds = 0;
let latePopupShown = false;
let cooldownInterval = null;
let cooldownSeconds = 0;
let lastResponseData = null;
let lastAgentDetailData = null;
let lastDncrData = null;
let lastDailySheetData = null;
let lastMyReportData = null;
let dncPopupShownForLeadId = null;
let branchesCache = [];
let customSettingsCache = null;

window.ViewControllers = {};
window.ModalActionHandlers = {};

function applyUserPreferences(preferences) {
  userPreferences = {
    theme: preferences?.theme === "dark" ? "dark" : "light",
    notificationSound: preferences?.notificationSound === true,
    dashboardLanding: preferences?.dashboardLanding === "agentDesk" ? "agentDesk" : "dashboard"
  };
  document.documentElement.dataset.theme = userPreferences.theme;
}
