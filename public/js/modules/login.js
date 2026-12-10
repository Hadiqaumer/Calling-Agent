function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[c]);
}

function showLoginToast(message, type = "info", duration = 3500) {
  const container = document.querySelector("#loginToastContainer");
  container.innerHTML = "";
  const el = document.createElement("div");
  el.className = `login-toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.transition = "opacity 0.4s ease";
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 450);
  }, duration);
}

let tempToken = null;

async function doLogin() {
  const email = document.querySelector("#loginEmail").value.trim();
  const password = document.querySelector("#loginPassword").value;
  const errorEl = document.querySelector("#loginError");
  errorEl.textContent = "";
  const btn = document.querySelector("#loginBtn");
  btn.disabled = true;
  btn.textContent = "Signing in...";

  try {
    const data = await API.auth.login(email, password);
    if (data.requires2FA) {
      tempToken = data.tempToken;
      document.querySelector("#step1").style.display = "none";
      document.querySelector("#step2").style.display = "block";
      document.querySelector("#login2FACode").focus();
      showLoginToast("Enter your 2FA code", "info");
    } else {
      showLoginToast("Login successful! Redirecting...", "success", 1500);
      setTimeout(() => saveAndRedirect(data.token, data.user), 800);
    }
  } catch (e) {
    showLoginToast("Your password is incorrect. Please try again.", "error");
    btn.disabled = false;
    btn.textContent = "Sign In";
  }
}

async function do2FAVerify() {
  const code = document.querySelector("#login2FACode").value.trim();
  const errorEl = document.querySelector("#loginError");
  errorEl.textContent = "";

  try {
    const data = await API.auth.login2FA(tempToken, code);
    showLoginToast("Login successful! Redirecting...", "success", 1500);
    setTimeout(() => saveAndRedirect(data.token, data.user), 800);
  } catch (e) {
    showLoginToast(e.message || "Invalid 2FA code", "error");
  }
}

function saveAndRedirect(token, user) {
  localStorage.setItem("leadguard_token", token);
  localStorage.setItem("leadguard_user", JSON.stringify(user));
  window.location.href = "/";
}

document.querySelector("#loginBtn").addEventListener("click", doLogin);
document.querySelector("#loginPassword").addEventListener("keypress", e => {
  if (e.key === "Enter") doLogin();
});

const eyeOpenSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#555" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const eyeClosedSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#555" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

document.querySelector("#toggleLoginPass").addEventListener("click", () => {
  const input = document.querySelector("#loginPassword");
  const icon = document.querySelector("#eyeIconLogin");
  if (input.type === "password") {
    input.type = "text";
    icon.innerHTML = eyeClosedSvg;
  } else {
    input.type = "password";
    icon.innerHTML = eyeOpenSvg;
  }
});

document.querySelector("#login2FABtn").addEventListener("click", do2FAVerify);
document.querySelector("#login2FACode").addEventListener("keypress", e => {
  if (e.key === "Enter") do2FAVerify();
});

document.querySelector("#backBtn").addEventListener("click", () => {
  document.querySelector("#step1").style.display = "block";
  document.querySelector("#step2").style.display = "none";
  tempToken = null;
});

document.querySelector("#forgotLink").addEventListener("click", e => {
  e.preventDefault();
  document.querySelector("#step1").style.display = "none";
  document.querySelector("#step3").style.display = "block";
  document.querySelector("#forgotEmail").focus();
});

document.querySelector("#forgotBackBtn").addEventListener("click", () => {
  document.querySelector("#step1").style.display = "block";
  document.querySelector("#step3").style.display = "none";
  document.querySelector("#loginError").textContent = "";
});

document.querySelector("#forgotBtn").addEventListener("click", async () => {
  const email = document.querySelector("#forgotEmail").value.trim();
  const errorEl = document.querySelector("#loginError");
  errorEl.textContent = "";
  try {
    const data = await API.auth.forgotPassword(email);
    errorEl.style.color = "var(--primary-dark)";
    errorEl.innerHTML = `Temporary password: <strong>${escapeHtml(data.tempPassword)}</strong><br>Login and change it immediately.`;
  } catch (e) {
    errorEl.style.color = "var(--danger)";
    errorEl.textContent = e.message;
  }
});
