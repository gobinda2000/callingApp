const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: "*" },
});

const users = new Map(); // userId -> Set(socketId)
const calls = new Map(); // callId -> { a, b, state }

function makeCallId() {
  return Math.random().toString(36).slice(2) + "-" + Date.now();
}

io.on("connection", socket => {
  const rawId = socket.handshake.query.userId || `anon-${socket.id}`;
  const userId = String(rawId).trim(); // { changed code }
  const set = users.get(userId) || new Set();
  set.add(socket.id);
  users.set(userId, set);

  console.log(`✅ ${userId} connected (Socket ID: ${socket.id})`);
  console.log(`📊 Active users: ${Array.from(users.keys()).join(", ") || "None"}`);
  io.emit("users", Array.from(users.keys())); // { changed code }

  socket.on("get-users", () => {
    socket.emit("users", Array.from(users.keys())); // { changed code }
  });

  socket.on("call-user", ({ from, to, callId }) => {
    const a = String(from || "").trim();
    const b = String(to || "").trim();
    if (!a || !b) {
      socket.emit("call-error", { message: "Missing caller or callee ID" });
      return;
    }
    if (a === b) {
      socket.emit("call-error", { message: "Cannot call yourself" });
      return;
    }

    const targetSockets = users.get(b);
    if (!targetSockets || targetSockets.size === 0) {
      console.log(`❌ User ${b} NOT FOUND!`);
      socket.emit("call-error", { message: `User ${b} not online` });
      return;
    }

    const id = callId || makeCallId();
    calls.set(id, { a, b, state: "ringing" });
    console.log(`📞 Call: ${a} → ${b} (callId=${id})`);
    for (const sid of targetSockets) {
      io.to(sid).emit("incoming-call", { from: a, callId: id });
    }
  });

  socket.on("accept-call", ({ callId }) => {
    const c = calls.get(callId);
    if (!c) return;
    c.state = "active";
    const callerSockets = users.get(c.a) || new Set();
    for (const sid of callerSockets) {
      io.to(sid).emit("call-accepted", { callId });
    }
  });

  socket.on("reject-call", ({ callId }) => {
    const c = calls.get(callId);
    if (!c) return;
    const callerSockets = users.get(c.a) || new Set();
    for (const sid of callerSockets) {
      io.to(sid).emit("call-rejected", { callId });
    }
    calls.delete(callId);
  });

  socket.on("end-call", ({ callId }) => {
    const c = calls.get(callId);
    if (!c) return;
    const aSockets = users.get(c.a) || new Set();
    const bSockets = users.get(c.b) || new Set();
    for (const sid of [...aSockets, ...bSockets]) {
      io.to(sid).emit("call-ended", { callId });
    }
    calls.delete(callId);
  });

  socket.on("webrtc-signal", ({ callId, signal }) => {
    const c = calls.get(callId);
    if (!c) {
      console.warn(`❌ Unknown callId for signal: ${callId}`);
      return;
    }
    // ignore stale/self-call records
    if (c.a === c.b) {
      console.warn(`❌ Self-call record detected for ${callId}. Deleting.`);
      calls.delete(callId);
      return;
    }
    const fromUser = String(socket.handshake.query.userId).trim();
    const targetUser = fromUser === c.a ? c.b : c.a;
    const targetSockets = users.get(targetUser) || new Set();
    if (targetSockets.size === 0) {
      console.warn(`❌ Target user ${targetUser} not found for signal`);
      return;
    }
    console.log(`🔄 WebRTC signal for call ${callId}: ${fromUser} → ${targetUser}`);
    for (const sid of targetSockets) {
      io.to(sid).emit("webrtc-signal", { callId, signal });
    }
  });

  socket.on("disconnect", () => {
    console.log(`❌ ${userId} disconnected`);
    const set = users.get(userId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) users.delete(userId);
    }
    console.log(`📊 Active users: ${Array.from(users.keys()).join(", ") || "None"}`);
    io.emit("users", Array.from(users.keys())); // { changed code }
  });
});

server.listen(3001, () => {
  console.log("Server running on port 3001");
});
