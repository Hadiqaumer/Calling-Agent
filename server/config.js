require("dotenv").config();

const env = process.env.NODE_ENV || "development";
const isProd = env === "production";

// Never run production with a guessable JWT secret.
if (isProd && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  throw new Error("JWT_SECRET must be set to a random value of at least 32 characters in production.");
}

module.exports = {
  env,
  port: parseInt(process.env.PORT) || 8765,
  db: process.env.DATABASE_URL ? {
    connectionString: process.env.DATABASE_URL,
    // Set DB_SSL_REJECT_UNAUTHORIZED=true once your provider's CA is trusted.
    ssl: isProd ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === "true" } : false
  } : {
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT) || 5432,
    database: process.env.DB_NAME || "leadguard",
    user: process.env.DB_USER || "postgres",
    password: process.env.DB_PASSWORD || "postgres"
  },
  jwt: {
    secret: process.env.JWT_SECRET || "dev-only-insecure-secret-do-not-use-in-production",
    expiresIn: "8h"
  },
  bcrypt: {
    rounds: parseInt(process.env.BCRYPT_ROUNDS) || 12
  },
  session: {
    timeoutMinutes: parseInt(process.env.SESSION_TIMEOUT_MINUTES) || 30,
    idleTimeoutMinutes: parseInt(process.env.IDLE_TIMEOUT_MINUTES) || 15
  },
  totp: {
    issuer: process.env.TOTP_ISSUER || "LeadGuard",
    service: process.env.TOTP_SERVICE || "CallCenter"
  },
  cors: {
    // Comma-separated list of allowed origins. Empty = same-origin only.
    origins: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(",").map(s => s.trim()).filter(Boolean) : []
  },
  ips: {
    allowed: process.env.ALLOWED_IPS ? process.env.ALLOWED_IPS.split(",").map(s => s.trim()) : []
  },
  https: {
    enabled: process.env.HTTPS_ENABLED === "true",
    keyPath: process.env.HTTPS_KEY_PATH || "./certs/server.key",
    certPath: process.env.HTTPS_CERT_PATH || "./certs/server.crt"
  },
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: parseInt(process.env.RATE_LIMIT_MAX) || 300
  },
  backup: {
    enabled: process.env.BACKUP_ENABLED === "true",
    intervalHours: parseInt(process.env.BACKUP_INTERVAL_HOURS) || 24,
    retentionDays: parseInt(process.env.BACKUP_RETENTION_DAYS) || 7,
    dir: process.env.BACKUP_DIR || "./backups"
  },
  email: {
    enabled: process.env.EMAIL_ENABLED === "true",
    smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
    smtpPort: parseInt(process.env.SMTP_PORT) || 587,
    smtpUser: process.env.SMTP_USER || "",
    smtpPass: process.env.SMTP_PASS || "",
    fromName: process.env.EMAIL_FROM_NAME || "LeadGuard Reports",
    fromAddress: process.env.EMAIL_FROM_ADDRESS || process.env.SMTP_USER || "noreply@leadguard.com",
    ownerEmail: process.env.OWNER_EMAIL || "",
    eodCron: process.env.EMAIL_EOD_CRON || "55 18 * * *",
    timezone: process.env.EMAIL_TIMEZONE || process.env.TZ || "Asia/Karachi"
  }
};