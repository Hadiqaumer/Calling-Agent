const crypto = require("crypto");
const { query } = require("../db/postgres");

function validatePassword(password) {
  const errors = [];
  if (password.length < 8) errors.push("At least 8 characters");
  if (!/[A-Z]/.test(password)) errors.push("At least one uppercase letter");
  if (!/[a-z]/.test(password)) errors.push("At least one lowercase letter");
  if (!/[0-9]/.test(password)) errors.push("At least one number");
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) errors.push("At least one special character");
  return errors;
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress;
}

const IP_CACHE_TTL_MS = 30 * 1000;
let ipCache = { ips: null, expiresAt: 0 };

function invalidateIpCache() {
  ipCache = { ips: null, expiresAt: 0 };
}

async function isIpAllowed(ip) {
  const envIps = process.env.ALLOWED_IPS;
  if (!envIps || envIps.trim() === "") return true;
  const allowed = envIps.split(",").map(s => s.trim());
  if (allowed.includes(ip)) return true;

  if (!ipCache.ips || ipCache.expiresAt <= Date.now()) {
    const { rows } = await query("SELECT ip_address FROM ip_whitelist WHERE active = true");
    ipCache = { ips: rows.map(r => r.ip_address), expiresAt: Date.now() + IP_CACHE_TTL_MS };
  }
  if (ipCache.ips.length === 0) return true;
  return ipCache.ips.includes(ip);
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

module.exports = { validatePassword, getClientIp, isIpAllowed, invalidateIpCache, hashToken };
