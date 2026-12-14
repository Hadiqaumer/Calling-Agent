// Simulated in-app calls: Team Calls se kisi ko bhi Call karo — samnay
// walay ko ringing popup aata hai, Answer par timer chal jata hai, aur jo
// pehle End/Decline kare call khatam. Asal audio nahi hai; har call
// history mein save hoti hai (answered / missed / declined).
let activeCall = null;
let callDirectoryUsers = [];
let callsSocketBound = false;
let callButtonsBound = false;
let callTimerInt = null;
let ringToneInt = null;
let ringAudioCtx = null;

const CALL_ROLE_LABELS = {
  super_admin: "Admin",
  manager: "Manager",
  team_leader: "Team Leader",
  hr: "HR",
  agent: "Agent",
  auditor: "Auditor"
};

function callRoleLabel(role) {
  return CALL_ROLE_LABELS[role] || role || "";
}

function formatCallDuration(totalSeconds) {
  const value = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mm = String(Math.floor(value / 60)).padStart(2, "0");
  const ss = String(value % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function startRingTone() {
  stopRingTone();
  try {
    ringAudioCtx = ringAudioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      if (!ringAudioCtx) return;
      const osc = ringAudioCtx.createOscillator();
      const gain = ringAudioCtx.createGain();
      osc.frequency.value = 880;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.0001, ringAudioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, ringAudioCtx.currentTime + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, ringAudioCtx.currentTime + 0.5);
      osc.connect(gain).connect(ringAudioCtx.destination);
      osc.start();
      osc.stop(ringAudioCtx.currentTime + 0.55);
    };
    beep();
    ringToneInt = setInterval(beep, 2200);
  } catch {
    // Ring sound optional hai (browser autoplay policy isay rok sakti hai).
  }
}

function stopRingTone() {
  if (ringToneInt) clearInterval(ringToneInt);
  ringToneInt = null;
}

function stopCallTimer() {
  if (callTimerInt) clearInterval(callTimerInt);
  callTimerInt = null;
}

function showCallOverlay() {
  const overlay = document.querySelector("#callOverlay");
  if (overlay) overlay.hidden = false;
}

function hideCallOverlay() {
  const overlay = document.querySelector("#callOverlay");
  if (overlay) overlay.hidden = true;
}

function updateCallTimerText() {
  const el = document.querySelector("#callTimer");
  if (!el || !activeCall) return;
  const from = activeCall.phase === "ongoing" && activeCall.answeredAt
    ? activeCall.answeredAt
    : activeCall.startedAt;
  el.textContent = formatCallDuration((Date.now() - new Date(from).getTime()) / 1000);
}

function startCallTimer() {
  stopCallTimer();
  updateCallTimerText();
  callTimerInt = setInterval(updateCallTimerText, 500);
}

function renderCallOverlay() {
  if (!activeCall) return;
  const label = document.querySelector("#callStateLabel");
  const nameEl = document.querySelector("#callPeerName");
  const meta = document.querySelector("#callPeerMeta");
  const acceptBtn = document.querySelector("#callAcceptBtn");
  const declineBtn = document.querySelector("#callDeclineBtn");
  const endBtn = document.querySelector("#callEndBtn");
  const peer = activeCall.peer || {};
  const incoming = activeCall.direction === "incoming";
  const showIncomingActions = incoming && activeCall.phase === "ringing";
  if (nameEl) nameEl.textContent = peer.name || "Team member";
  if (meta) meta.textContent = callRoleLabel(peer.role);
  if (label) {
    label.textContent = activeCall.phase === "ongoing"
      ? "Connected"
      : incoming ? "Incoming call…" : "Calling…";
  }
  if (acceptBtn) acceptBtn.hidden = !showIncomingActions;
  if (declineBtn) declineBtn.hidden = !showIncomingActions;
  if (endBtn) endBtn.hidden = showIncomingActions;
  updateCallTimerText();
}

function clearActiveCall() {
  stopCallTimer();
  stopRingTone();
  activeCall = null;
  hideCallOverlay();
}

function getCallSocket() {
  try { return typeof socket !== "undefined" && socket ? socket : null; }
  catch { return null; }
}

function startOutgoingCall(userId) {
  if (activeCall) {
    toast("You are already in a call", "warning");
    return;
  }
  const s = getCallSocket();
  if (!s) {
    toast("Real-time connection nahi hai — page reload karke dobara try karein", "error");
    return;
  }
  const user = callDirectoryUsers.find(item => item.id === userId);
  closeCallDirectory();
  activeCall = {
    callId: null,
    direction: "outgoing",
    peer: user || { id: userId },
    phase: "ringing",
    startedAt: new Date(),
    answeredAt: null
  };
  renderCallOverlay();
  showCallOverlay();
  startCallTimer();
  s.emit("call:start", { toUserId: userId });
}

function bindCallButtons() {
  if (callButtonsBound) return;
  callButtonsBound = true;
  document.querySelector("#callsBtn")?.addEventListener("click", openCallDirectory);
  document.querySelector("#callDirectoryClose")?.addEventListener("click", closeCallDirectory);
  document.querySelector("#callDirectoryOverlay")?.addEventListener("click", event => {
    if (event.target.id === "callDirectoryOverlay") closeCallDirectory();
  });
  document.querySelector("#callDirectorySearch")?.addEventListener("input", renderCallDirectory);
  document.querySelector("#callDirectoryList")?.addEventListener("click", event => {
    const btn = event.target.closest("[data-call-user]");
    if (!btn || btn.disabled) return;
    startOutgoingCall(btn.dataset.callUser);
  });
  document.querySelector("#callAcceptBtn")?.addEventListener("click", () => {
    if (!activeCall) return;
    getCallSocket()?.emit("call:accept", { callId: activeCall.callId });
    stopRingTone();
  });
  document.querySelector("#callDeclineBtn")?.addEventListener("click", () => {
    if (!activeCall) return;
    getCallSocket()?.emit("call:decline", { callId: activeCall.callId });
    stopRingTone();
    stopCallTimer();
    hideCallOverlay();
  });
  document.querySelector("#callEndBtn")?.addEventListener("click", () => {
    if (!activeCall) return;
    getCallSocket()?.emit("call:end", { callId: activeCall.callId });
    stopRingTone();
    stopCallTimer();
    hideCallOverlay();
  });
}

function initCalls(s) {
  bindCallButtons();
  if (!s || callsSocketBound) return;
  callsSocketBound = true;

  s.on("call:incoming", ({ callId, from }) => {
    if (activeCall) return;
    closeCallDirectory();
    activeCall = {
      callId,
      direction: "incoming",
      peer: from,
      phase: "ringing",
      startedAt: new Date(),
      answeredAt: null
    };
    renderCallOverlay();
    showCallOverlay();
    startCallTimer();
    startRingTone();
  });

  s.on("call:ringing", ({ callId, to }) => {
    closeCallDirectory();
    if (!activeCall) {
      activeCall = { callId, direction: "outgoing", peer: to, phase: "ringing", startedAt: new Date(), answeredAt: null };
    } else {
      activeCall.callId = callId;
      activeCall.peer = to;
    }
    renderCallOverlay();
    showCallOverlay();
    startCallTimer();
  });

  s.on("call:answered", ({ callId, answeredAt, caller, callee }) => {
    if (!activeCall) {
      const meId = currentUser?.id;
      const outgoing = caller && caller.id === meId;
      activeCall = {
        callId,
        direction: outgoing ? "outgoing" : "incoming",
        peer: outgoing ? callee : caller,
        phase: "ongoing",
        startedAt: new Date(),
        answeredAt
      };
    } else {
      activeCall.phase = "ongoing";
      activeCall.answeredAt = answeredAt;
    }
    stopRingTone();
    renderCallOverlay();
    showCallOverlay();
    startCallTimer();
  });

  s.on("call:ended", ({ status, durationSeconds }) => {
    const was = activeCall;
    const peerName = was?.peer?.name || "Team member";
    clearActiveCall();
    if (status === "answered") {
      toast(`Call ended · ${formatCallDuration(durationSeconds)}`, "success");
    } else if (status === "declined") {
      toast(was?.direction === "outgoing" ? `${peerName} declined your call` : "Call declined", "warning");
    } else {
      toast(
        was?.direction === "outgoing"
          ? `No answer from ${peerName} (missed call)`
          : `Missed call from ${peerName}`,
        "warning"
      );
    }
    if (!document.querySelector("#callDirectoryOverlay")?.hidden) loadCallHistory();
  });

  s.on("call:error", ({ message }) => {
    clearActiveCall();
    toast(message || "Call failed", "error");
  });

  s.on("call:presence", ({ userId, online }) => updateCallPresence(userId, online));
}

function closeCallDirectory() {
  const overlay = document.querySelector("#callDirectoryOverlay");
  if (overlay) overlay.hidden = true;
}

async function openCallDirectory() {
  const overlay = document.querySelector("#callDirectoryOverlay");
  if (overlay) overlay.hidden = false;
  await loadCallDirectory();
  loadCallHistory();
}

async function loadCallDirectory() {
  const wrap = document.querySelector("#callDirectoryList");
  if (!wrap) return;
  try {
    callDirectoryUsers = await API.calls.directory();
    renderCallDirectory();
  } catch (error) {
    wrap.innerHTML = `<p class="result-text">${escapeHtml(error.message)}</p>`;
  }
}

function renderCallDirectory() {
  const wrap = document.querySelector("#callDirectoryList");
  if (!wrap) return;
  const term = (document.querySelector("#callDirectorySearch")?.value || "").trim().toLowerCase();
  const users = callDirectoryUsers.filter(user =>
    !term || `${user.name} ${callRoleLabel(user.role)} ${user.role || ""}`.toLowerCase().includes(term));
  if (!users.length) {
    wrap.innerHTML = '<p class="result-text">No team members found.</p>';
    return;
  }
  const onlineHint = callDirectoryUsers.some(user => user.online)
    ? ""
    : '<p class="result-text">Koi user online nahi hai — call karne ke liye jis user ko call karna hai uska app login + tab open hona zaroori hai.</p>';
  wrap.innerHTML = onlineHint + users.map(user => `
    <div class="call-user-row" data-call-row="${escapeHtml(user.id)}">
      <span class="call-user-avatar">${escapeHtml((user.name || "?").trim().charAt(0).toUpperCase())}</span>
      <span class="status-dot ${user.online ? "online" : "offline"}" data-presence-dot></span>
      <span class="call-user-meta"><strong>${escapeHtml(user.name || "Unnamed")}</strong><span class="result-text">${escapeHtml(callRoleLabel(user.role))}${user.online ? "" : " · Offline"}</span></span>
      <button type="button" data-call-user="${escapeHtml(user.id)}" ${user.online ? "" : "disabled"}>${user.online ? "📞 Call" : "Offline"}</button>
    </div>`).join("");
}

function updateCallPresence(userId, online) {
  const user = callDirectoryUsers.find(item => item.id === userId);
  if (user) user.online = online;
  const row = document.querySelector(`[data-call-row="${userId}"]`);
  if (!row) return;
  const dot = row.querySelector("[data-presence-dot]");
  if (dot) dot.className = `status-dot ${online ? "online" : "offline"}`;
  const meta = row.querySelector(".call-user-meta .result-text");
  if (meta) meta.textContent = meta.textContent.replace(/\s*· Offline$/, "") + (online ? "" : " · Offline");
  const btn = row.querySelector("[data-call-user]");
  if (btn) {
    btn.disabled = !online;
    btn.textContent = online ? "📞 Call" : "Offline";
  }
}

async function loadCallHistory() {
  const wrap = document.querySelector("#callHistoryList");
  if (!wrap) return;
  try {
    const rows = await API.calls.history();
    if (!rows.length) {
      wrap.innerHTML = '<p class="result-text">Abhi tak koi call nahi.</p>';
      return;
    }
    const meId = currentUser?.id;
    wrap.innerHTML = rows.map(row => {
      const outgoing = row.caller_id === meId;
      const peerName = outgoing ? row.callee_name : row.caller_name;
      const when = row.started_at ? new Date(row.started_at).toLocaleString() : "";
      const statusLabel = row.status === "answered" ? "Connected" : row.status === "declined" ? "Declined" : "Missed";
      return `<div class="call-user-row">
        <span aria-hidden="true">${outgoing ? "↗" : "↙"}</span>
        <span class="call-user-meta"><strong>${escapeHtml(peerName || "Team member")}</strong><span class="result-text">${escapeHtml(when)}${row.status === "answered" ? ` · ${formatCallDuration(row.duration_seconds)}` : ""}</span></span>
        <span class="call-status-chip ${escapeHtml(row.status)}">${statusLabel}</span>
      </div>`;
    }).join("");
  } catch (error) {
    wrap.innerHTML = `<p class="result-text">${escapeHtml(error.message)}</p>`;
  }
}

// Buttons socket ke baghair bhi bind ho jayein (CDN fail ho to bhi
// directory khule), aur socket milte hi listeners attach ho jayein.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => initCalls(getCallSocket()));
} else {
  initCalls(getCallSocket());
}
setInterval(() => {
  const s = getCallSocket();
  if (s && !callsSocketBound) initCalls(s);
}, 3000);
