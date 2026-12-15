const crypto = require("crypto");
const { query } = require("../db/postgres");
const { hasPermission } = require("./permissions");

// Simulated in-app calls (no real audio): one user presses Call, the other
// gets a ringing popup. Answering starts a timer screen; whoever ends first
// (or a timeout / decline) closes the call. Every finished call is logged
// as answered (connected), declined, or missed — like a missed-call list.
const onlineUsers = new Map(); // userId -> Set<socketId>
const activeCalls = new Map(); // callId -> call
const userCall = new Map(); // userId -> callId
const RING_TIMEOUT_MS = 45000;

function getOnlineUserIds() {
  return [...onlineUsers.keys()];
}

function publicUser(user) {
  return user ? { id: user.id, name: user.name || "", role: user.role || "" } : null;
}

async function fetchUser(userId) {
  const { rows } = await query(
    "SELECT id, name, role, permissions FROM users WHERE id = $1 AND active = true",
    [userId]
  );
  return rows[0] || null;
}

async function endCall(io, callId, reason) {
  const call = activeCalls.get(callId);
  if (!call) return;
  activeCalls.delete(callId);
  userCall.delete(call.callerId);
  userCall.delete(call.calleeId);
  if (call.ringTimer) clearTimeout(call.ringTimer);

  const now = new Date();
  let status;
  if (reason === "declined") status = "declined";
  else if (call.answeredAt) status = "answered";
  else status = "missed";
  const durationSeconds = call.answeredAt
    ? Math.max(0, Math.floor((now - call.answeredAt) / 1000))
    : 0;

  try {
    await query(
      `INSERT INTO call_logs (caller_id, callee_id, status, started_at, answered_at, ended_at, duration_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [call.callerId, call.calleeId, status, call.startedAt, call.answeredAt || null, now, durationSeconds]
    );
  } catch (error) {
    console.error("Call log insert failed:", error.message);
  }

  const payload = { callId, status, durationSeconds, endedBy: reason };
  io.to(`user:${call.callerId}`).emit("call:ended", payload);
  io.to(`user:${call.calleeId}`).emit("call:ended", payload);
}

function registerCallSocket(io, socket) {
  const user = socket.data.user;
  if (!user?.id) return;

  socket.join(`user:${user.id}`);
  if (!onlineUsers.has(user.id)) onlineUsers.set(user.id, new Set());
  const wasOnline = onlineUsers.get(user.id).size > 0;
  onlineUsers.get(user.id).add(socket.id);
  if (!wasOnline) io.emit("call:presence", { userId: user.id, online: true });

  socket.on("call:start", async ({ toUserId } = {}) => {
    try {
      if (!toUserId || toUserId === user.id) {
        return socket.emit("call:error", { message: "You cannot call yourself" });
      }
      if (userCall.has(user.id)) {
        return socket.emit("call:error", { message: "You are already in a call" });
      }
      const target = await fetchUser(toUserId);
      if (!target) return socket.emit("call:error", { message: "User not found" });
      const freshCaller = await fetchUser(user.id);
      if (!freshCaller || !hasPermission(freshCaller, "make_calls")) {
        return socket.emit("call:error", { message: "Aap ko calls ki permission nahi hai" });
      }
      if (!hasPermission(target, "make_calls")) {
        return socket.emit("call:error", { message: `${target.name || "User"} ko calls ki permission nahi hai` });
      }
      if (!onlineUsers.has(toUserId)) {
        return socket.emit("call:error", { message: `${target.name || "User"} is offline` });
      }
      if (userCall.has(toUserId)) {
        return socket.emit("call:error", { message: `${target.name || "User"} is busy in another call` });
      }

      const caller = (await fetchUser(user.id)) || user;
      const callId = crypto.randomUUID();
      const call = {
        id: callId,
        callerId: user.id,
        calleeId: toUserId,
        caller: publicUser(caller),
        callee: publicUser(target),
        startedAt: new Date(),
        answeredAt: null,
        ringTimer: null
      };
      activeCalls.set(callId, call);
      userCall.set(user.id, callId);
      userCall.set(toUserId, callId);

      io.to(`user:${user.id}`).emit("call:ringing", { callId, to: call.callee });
      io.to(`user:${toUserId}`).emit("call:incoming", { callId, from: call.caller });

      call.ringTimer = setTimeout(() => endCall(io, callId, "timeout"), RING_TIMEOUT_MS);
    } catch (error) {
      console.error("call:start failed:", error);
      socket.emit("call:error", { message: "Could not start the call" });
    }
  });

  socket.on("call:accept", ({ callId } = {}) => {
    const call = activeCalls.get(callId);
    if (!call || call.calleeId !== user.id || call.answeredAt) return;
    call.answeredAt = new Date();
    if (call.ringTimer) {
      clearTimeout(call.ringTimer);
      call.ringTimer = null;
    }
    const payload = { callId, answeredAt: call.answeredAt, caller: call.caller, callee: call.callee };
    io.to(`user:${call.callerId}`).emit("call:answered", payload);
    io.to(`user:${call.calleeId}`).emit("call:answered", payload);
  });

  socket.on("call:decline", ({ callId } = {}) => {
    const call = activeCalls.get(callId);
    if (!call || call.calleeId !== user.id) return;
    endCall(io, callId, "declined");
  });

  socket.on("call:end", ({ callId } = {}) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    if (user.id !== call.callerId && user.id !== call.calleeId) return;
    endCall(io, callId, user.id === call.callerId ? "caller-ended" : "callee-ended");
  });

  socket.on("disconnect", () => {
    const sockets = onlineUsers.get(user.id);
    if (sockets) {
      sockets.delete(socket.id);
      if (!sockets.size) {
        onlineUsers.delete(user.id);
        io.emit("call:presence", { userId: user.id, online: false });
      }
    }
    const callId = userCall.get(user.id);
    if (callId) endCall(io, callId, "disconnected");
  });
}

module.exports = { registerCallSocket, getOnlineUserIds };
