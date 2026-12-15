const jwt = require("jsonwebtoken");
const config = require("../config");
const { query } = require("../db/postgres");
const { getClientIp, isIpAllowed, hashToken } = require("../utils/security");
const { hasPermission, effectivePermissions, normalizePermissions } = require("../utils/permissions");

const SESSION_CACHE_TTL_MS = 15 * 1000;
const LAST_ACTIVE_THROTTLE_MS = 60 * 1000;
const MAX_CACHE_SIZE = 500;
const sessionCache = new Map();

function invalidateSessionCache(tokenHash) {
  if (tokenHash) sessionCache.delete(tokenHash);
}

function clearUserSessionCache(userId) {
  for (const [key, entry] of sessionCache.entries()) {
    if (entry.user.id === userId) sessionCache.delete(key);
  }
}

function touchSessionLastActive(sessionId, cachedEntry) {
  const now = Date.now();
  if (cachedEntry && now - cachedEntry.lastActiveUpdatedAt < LAST_ACTIVE_THROTTLE_MS) return;
  if (cachedEntry) cachedEntry.lastActiveUpdatedAt = now;
  query("UPDATE sessions SET last_active_at = NOW() WHERE id = $1", [sessionId]).catch(() => {});
}

function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const token = authHeader.slice(7);

  try {
    jwt.verify(token, config.jwt.secret);

    const tokenHash = hashToken(token);
    const cached = sessionCache.get(tokenHash);
    if (cached && cached.cacheExpiresAt > Date.now()) {
      if (cached.sessionExpiresAt <= Date.now()) {
        sessionCache.delete(tokenHash);
      } else {
        touchSessionLastActive(cached.sessionId, cached);
        req.user = cached.user;
        req.sessionId = cached.sessionId;
        req.tokenHash = tokenHash;
        return next();
      }
    }

    query(
      `SELECT s.*, u.id as uid, u.name, u.email, u.role, u.active, u.totp_enabled, u.branch_id, u.permissions
       FROM sessions s
       JOIN users u ON s.user_id = u.id
       WHERE s.token_hash = $1 AND s.revoked = false AND s.expires_at > NOW()`,
      [tokenHash]
    ).then(({ rows }) => {
      if (rows.length === 0) {
        return res.status(401).json({ error: "Session expired or revoked" });
      }

      const session = rows[0];
      if (!session.active) {
        return res.status(401).json({ error: "Account disabled" });
      }

      const user = {
        id: session.uid,
        name: session.name,
        email: session.email,
        role: session.role,
        totpEnabled: session.totp_enabled,
        branch_id: session.branch_id,
        permissions: normalizePermissions(session.permissions)
      };
      user.effectivePermissions = effectivePermissions(user);

      if (sessionCache.size >= MAX_CACHE_SIZE) {
        sessionCache.delete(sessionCache.keys().next().value);
      }

      const entry = {
        user,
        sessionId: session.id,
        sessionExpiresAt: new Date(session.expires_at).getTime(),
        cacheExpiresAt: Date.now() + SESSION_CACHE_TTL_MS,
        lastActiveUpdatedAt: 0
      };
      sessionCache.set(tokenHash, entry);
      touchSessionLastActive(session.id, entry);

      req.user = user;
      req.sessionId = session.id;
      req.tokenHash = tokenHash;
      next();
    }).catch(err => {
      console.error("Auth DB error:", err);
      return res.status(500).json({ error: "Auth check failed" });
    });
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
}

async function checkIpWhitelist(req, res, next) {
  try {
    const ip = getClientIp(req);
    const allowed = await isIpAllowed(ip);
    if (!allowed) {
      return res.status(403).json({ error: "Access denied from this IP address" });
    }
    next();
  } catch (err) {
    console.error("IP whitelist check failed:", err);
    res.status(500).json({ error: "IP whitelist check failed" });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    next();
  };
}

function requirePermission(key) {
  return (req, res, next) => {
    if (!hasPermission(req.user, key)) {
      return res.status(403).json({ error: `Permission denied: ${key}` });
    }
    next();
  };
}

module.exports = {
  authenticate,
  requireRole,
  requirePermission,
  checkIpWhitelist,
  invalidateSessionCache,
  clearUserSessionCache
};
