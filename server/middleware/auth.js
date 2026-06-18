const jwt = require("jsonwebtoken");
const config = require("../config");
const { query } = require("../db/postgres");
const { getClientIp, isIpAllowed, hashToken } = require("../utils/security");

function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const token = authHeader.slice(7);

  try {
    const decoded = jwt.verify(token, config.jwt.secret);

    // Check session in database (revoked? expired?)
    const tokenHash = hashToken(token);
    query(
      `SELECT s.*, u.id as uid, u.name, u.email, u.role, u.active, u.totp_enabled, u.branch_id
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

      // Update last active
      query("UPDATE sessions SET last_active_at = NOW() WHERE id = $1", [session.id]);

      req.user = {
        id: session.uid,
        name: session.name,
        email: session.email,
        role: session.role,
        totpEnabled: session.totp_enabled,
        branch_id: session.branch_id
      };
      req.sessionId = session.id;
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

module.exports = { authenticate, requireRole, checkIpWhitelist };
