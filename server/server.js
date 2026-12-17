const express = require("express");
const http = require("http");
const https = require("https");
const path = require("path");
const fs = require("fs");
const zlib = require("zlib");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");

const config = require("./config");
const { runMigrations } = require("./db/migrations");
const { query } = require("./db/postgres");
const { seed } = require("./db/seed");
const { scheduleBackups } = require("./utils/backup");
const { hashToken } = require("./utils/security");

const authRoutes = require("./routes/auth");
const userRoutes = require("./routes/users");
const campaignRoutes = require("./routes/campaigns");
const leadRoutes = require("./routes/leads");
const attemptRoutes = require("./routes/attempts");
const auditRoutes = require("./routes/audit");
const alertRoutes = require("./routes/alerts");
const dashboardRoutes = require("./routes/dashboard");
const exportRoutes = require("./routes/export");
const settingsRoutes = require("./routes/settings");
const ipWhitelistRoutes = require("./routes/ip-whitelist");
const reportRoutes = require("./routes/reports");
const branchRoutes = require("./routes/branches");
const areaRoutes = require("./routes/areas");
const enquiriesRoutes = require("./routes/enquiries");
const feedCategoryRoutes = require("./routes/feed-categories");
const offerRoutes = require("./routes/offers");
const callRoutes = require("./routes/calls");
const { registerCallSocket } = require("./utils/calls");
const agentPauseRoutes = require("./routes/agent-pauses");
const personalNotesRoutes = require("./routes/personal-notes");
const personalRemindersRoutes = require("./routes/personal-reminders");
const scriptRoutes = require("./routes/scripts");
const announcementRoutes = require("./routes/announcements");
const { checkIpWhitelist } = require("./middleware/auth");
const { sendEodReport, sendMissedEodReportIfNeeded } = require("./utils/email");
const { notifyOverdueCallbacks } = require("./utils/callbacks");
const cron = require("node-cron");

const app = express();
let server;

const isServerless = Boolean(process.env.VERCEL);
let initPromise = null;
function ensureInitialized() {
  if (!initPromise) {
    initPromise = (async () => {
      await runMigrations();
      await seed();
    })().catch(err => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "cdn.socket.io", "cdn.jsdelivr.net", "https://unpkg.com"],
      scriptSrcAttr: ["'none'"],      styleSrc: ["'self'", "'unsafe-inline'", "https://unpkg.com"],
      imgSrc: ["'self'", "data:", "blob:", "https://api.maptiler.com"],
      connectSrc: ["'self'", "ws:", "wss:", "https://api.maptiler.com"],
      upgradeInsecureRequests: null
    }
  }
}));
// Parse API request bodies before any routes read req.body (login, JSON forms, etc.).
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(cors({
  origin: config.cors.origins.length ? config.cors.origins : false
}));
// Lightweight gzip compression for JSON responses >= 1KB
app.use((req, res, next) => {
  const origJson = res.json.bind(res);
  res.json = (body) => {
    const accept = req.headers["accept-encoding"] || "";
    if (!accept.includes("gzip")) return origJson(body);
    const json = JSON.stringify(body);
    if (typeof json !== "string" || json.length < 1024) return origJson(body);
    zlib.gzip(json, { level: 1 }, (err, compressed) => {
      if (err || res.headersSent) return origJson(body);
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.send(compressed);
    });
    return res;
  };
  next();
});

// Rate limiting - per user (JWT) so multiple agents behind same IP don't block each other
function getRateLimitKey(req) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) {
    try {
      // Verify the signature: an unsigned/forged token must not pick its own bucket.
      // Verify the signature: an unsigned/forged token must not pick its own bucket.
      const payload = jwt.verify(auth.slice(7), config.jwt.secret);    } catch {}
  }
  return req.ip;
}

const limiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  keyGenerator: getRateLimitKey,
  message: { error: "Too many requests, please try again later." }
});
app.use(limiter);

// Stricter limit for auth (per-IP, but generous for call-center teams behind same network)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { error: "Too many login attempts. Please try again later." }
});
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/forgot-password", authLimiter);
app.use("/api", checkIpWhitelist);

app.use(async (req, res, next) => {
  if (req.path.startsWith("/api")) {
    try {
      await ensureInitialized();
    } catch (err) {
      console.error("Database initialization failed:", err);
      return next(err);
    }
  }
  next();
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/campaigns", campaignRoutes);
app.use("/api/leads", leadRoutes);
app.use("/api/attempts", attemptRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/alerts", alertRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/export", exportRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/ip-whitelist", ipWhitelistRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/branches", branchRoutes);
app.use("/api/areas", areaRoutes);
app.use("/api/offers", offerRoutes);
app.use("/api/agent-pauses", agentPauseRoutes);
app.use("/api/personal-notes", personalNotesRoutes);
app.use("/api/personal-reminders", personalRemindersRoutes);
app.use("/api/scripts", scriptRoutes);
app.use("/api/announcements", announcementRoutes);
app.use("/api/enquiries", enquiriesRoutes);
app.use("/api/feed-categories", feedCategoryRoutes);
app.use("/api/calls", callRoutes);

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), env: config.env });
});

// Static files - ETag + short revalidated cache for fast repeat loads (?v= handles updates)
app.use(express.static(path.join(__dirname, "../public"), {
  etag: true,
  lastModified: true,
  setHeaders(res, filePath) {
    if (filePath.endsWith(".html")) {
      // HTML hamesha revalidate ho taake naya layout/code fauran dikhe
      res.setHeader("Cache-Control", "no-cache");
    } else if (filePath.endsWith(".js") || filePath.endsWith(".css")) {
      res.setHeader("Cache-Control", "public, max-age=300, must-revalidate");
    }
  }
}));

// SPA fallback
app.get("*", (req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "../public/index.html"));
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: config.env === "production" ? "Internal server error" : err.message });
});

async function start() {
  await ensureInitialized();
  if (!isServerless) scheduleBackups();

  // Schedule EOD email report
  if (!isServerless && config.email.enabled) {
    cron.schedule(config.email.eodCron, () => {
      console.log("[Cron] Running daily sheet email...");
      sendEodReport();
    }, {
      timezone: config.email.timezone
    });
    console.log(`[Cron] Daily sheet email scheduled: ${config.email.eodCron} (${config.email.timezone}) to ${config.email.ownerEmail}`);
    await sendMissedEodReportIfNeeded();
  }

  if (config.https.enabled && fs.existsSync(config.https.keyPath) && fs.existsSync(config.https.certPath)) {
    const key = fs.readFileSync(config.https.keyPath);
    const cert = fs.readFileSync(config.https.certPath);
    server = https.createServer({ key, cert }, app);
    console.log("HTTPS enabled.");
  } else {
    server = http.createServer(app);
  }

  const io = new Server(server, { cors: { origin: config.cors.origins.length ? config.cors.origins : false } });
    app.set("io", io);

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || !token) {
      return next(new Error("Unauthorized"));
    }

    try {
      jwt.verify(token, config.jwt.secret);
    } catch {
      return next(new Error("Unauthorized"));
    }

    try {
      const { rows } = await query(
        `SELECT u.id, u.role, u.name
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.revoked = false
           AND s.expires_at > NOW() AND u.active = true`,
        [hashToken(token)]
      );
      if (!rows.length) return next(new Error("Unauthorized"));
      socket.data.user = rows[0];
      next();
    } catch (error) {
      console.error("Socket authentication failed:", error);
      next(new Error("Socket authentication failed"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(`role:${socket.data.user.role}`);
    registerCallSocket(io, socket);
    console.log("Client connected:", socket.id);
    socket.on("disconnect", () => console.log("Client disconnected:", socket.id));
  });

  const checkOverdueCallbacks = () => notifyOverdueCallbacks(io).catch((err) => {
    console.error("Overdue callback notification check failed:", err);
  });
  checkOverdueCallbacks();
  cron.schedule("* * * * *", checkOverdueCallbacks);

  // Let Node bind dual-stack when IPv6 is available so localhost (::1) and
  // IPv4 clients/tunnel agents can both reach the app.
  server.listen(config.port, () => {
    console.log(`LeadGuard Server running at http${config.https.enabled ? 's' : ''}://localhost:${config.port}/`);
    console.log(`Health check: http://localhost:${config.port}/health`);
  });
}

// Graceful shutdown
process.on("SIGTERM", () => {
  if (!server) return;
  console.log("SIGTERM received, shutting down gracefully...");
  server.close(() => {
    console.log("Server closed.");
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  if (!server) return;
  console.log("SIGINT received, shutting down gracefully...");
  server.close(() => {
    console.log("Server closed.");
    process.exit(0);
  });
});

module.exports = app;

if (require.main === module) {
  start().catch(err => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
