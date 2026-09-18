const express = require("express");
const http = require("http");
const https = require("https");
const path = require("path");
const fs = require("fs");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");

const config = require("./config");
const { runMigrations } = require("./db/migrations");
const { seed } = require("./db/seed");
const { scheduleBackups } = require("./utils/backup");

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
const { checkIpWhitelist } = require("./middleware/auth");
const { sendEodReport, sendMissedEodReportIfNeeded } = require("./utils/email");
const cron = require("node-cron");

const app = express();
let server;

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "cdn.socket.io", "cdn.jsdelivr.net"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'", "ws:", "wss:"],
      upgradeInsecureRequests: null
    }
  }
}));
app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(morgan(config.env === "production" ? "combined" : "dev"));

// Rate limiting - per user (JWT) so multiple agents behind same IP don't block each other
function getRateLimitKey(req) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) {
    try {
      const payload = JSON.parse(Buffer.from(auth.split(".")[1], "base64").toString());
      if (payload && payload.userId) return `user-${payload.userId}`;
    } catch {}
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

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), env: config.env });
});

// Static files - no cache for JS/CSS/HTML so updates are always picked up
app.use(express.static(path.join(__dirname, "../public"), {
  etag: false,
  lastModified: false,
  setHeaders(res, filePath) {
    if (filePath.endsWith(".js") || filePath.endsWith(".css") || filePath.endsWith(".html")) {
      res.setHeader("Cache-Control", "no-store");
    }
  }
}));

// SPA fallback
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/index.html"));
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: config.env === "production" ? "Internal server error" : err.message });
});

async function start() {
  await runMigrations();
  await seed();
  scheduleBackups();

  // Schedule EOD email report
  if (config.email.enabled) {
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

  const io = new Server(server, { cors: { origin: "*" } });
  app.set("io", io);

  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);
    socket.on("disconnect", () => console.log("Client disconnected:", socket.id));
  });

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`LeadGuard Server running at http${config.https.enabled ? 's' : ''}://localhost:${config.port}/`);
    console.log(`Health check: http://localhost:${config.port}/health`);
  });
}

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("SIGTERM received, shutting down gracefully...");
  server.close(() => {
    console.log("Server closed.");
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  console.log("SIGINT received, shutting down gracefully...");
  server.close(() => {
    console.log("Server closed.");
    process.exit(0);
  });
});

start().catch(err => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
