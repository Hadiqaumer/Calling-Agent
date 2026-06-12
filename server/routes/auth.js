const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const speakeasy = require("speakeasy");
const QRCode = require("qrcode");
const crypto = require("crypto");
const config = require("../config");
const { query } = require("../db/postgres");
const { validatePassword, getClientIp, hashToken } = require("../utils/security");
const { authenticate } = require("../middleware/auth");
const router = express.Router();

// Step 1: Email + Password
router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: "Email and password required" });

  try {
    const { rows } = await query(
      "SELECT * FROM users WHERE email = $1 AND active = true",
      [email.toLowerCase().trim()]
    );

    if (rows.length === 0) return res.status(401).json({ error: "Invalid credentials" });
    const user = rows[0];

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: "Invalid credentials" });

    // If 2FA enabled, return temp token
    if (user.totp_enabled) {
      const tempToken = jwt.sign(
        { userId: user.id, step: "2fa_pending" },
        config.jwt.secret,
        { expiresIn: "5m" }
      );
      return res.json({ requires2FA: true, tempToken });
    }

    // Normal login
    const token = await createSession(user, req);
    await query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [user.id]);

    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, totpEnabled: false, branch_id: user.branch_id }
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Login failed" });
  }
});

// Step 2: Verify 2FA
router.post("/login/2fa", async (req, res) => {
  const { tempToken, code } = req.body;
  if (!tempToken || !code) return res.status(400).json({ error: "Token and code required" });

  try {
    const decoded = jwt.verify(tempToken, config.jwt.secret);
    if (decoded.step !== "2fa_pending") throw new Error("Invalid token");

    const { rows } = await query("SELECT * FROM users WHERE id = $1 AND active = true", [decoded.userId]);
    if (rows.length === 0) return res.status(401).json({ error: "User not found" });
    const user = rows[0];

    const verified = speakeasy.totp.verify({
      secret: user.totp_secret,
      encoding: "base32",
      token: code,
      window: 2
    });

    if (!verified) return res.status(401).json({ error: "Invalid 2FA code" });

    const token = await createSession(user, req);
    await query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [user.id]);

    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, totpEnabled: true, branch_id: user.branch_id }
    });
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
});

// Setup 2FA
router.post("/2fa/setup", authenticate, async (req, res) => {
  try {
    const secret = speakeasy.generateSecret({
      name: `${config.totp.issuer}:${req.user.email}`,
      issuer: config.totp.issuer
    });

    await query("UPDATE users SET totp_secret = $1 WHERE id = $2", [secret.base32, req.user.id]);

    const qrUrl = speakeasy.otpauthURL({
      secret: secret.base32,
      label: req.user.email,
      issuer: config.totp.issuer,
      encoding: "base32"
    });

    const qrDataUrl = await QRCode.toDataURL(qrUrl);

    res.json({
      secret: secret.base32,
      qrCode: qrDataUrl
    });
  } catch (err) {
    console.error("2FA setup error:", err);
    res.status(500).json({ error: "2FA setup failed" });
  }
});

// Enable 2FA (verify first code)
router.post("/2fa/enable", authenticate, async (req, res) => {
  const { code } = req.body;
  try {
    const { rows } = await query("SELECT totp_secret FROM users WHERE id = $1", [req.user.id]);
    if (rows.length === 0 || !rows[0].totp_secret) {
      return res.status(400).json({ error: "Setup 2FA first" });
    }

    const verified = speakeasy.totp.verify({
      secret: rows[0].totp_secret,
      encoding: "base32",
      token: code,
      window: 2
    });

    if (!verified) return res.status(400).json({ error: "Invalid code" });

    await query("UPDATE users SET totp_enabled = true WHERE id = $1", [req.user.id]);
    res.json({ enabled: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to enable 2FA" });
  }
});

// Disable 2FA
router.post("/2fa/disable", authenticate, async (req, res) => {
  try {
    await query("UPDATE users SET totp_enabled = false, totp_secret = NULL WHERE id = $1", [req.user.id]);
    res.json({ disabled: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to disable 2FA" });
  }
});

// Logout
router.post("/logout", authenticate, async (req, res) => {
  try {
    await query("UPDATE sessions SET revoked = true WHERE id = $1", [req.sessionId]);
    res.json({ loggedOut: true });
  } catch {
    res.status(500).json({ error: "Logout failed" });
  }
});

// Me
router.get("/me", authenticate, (req, res) => {
  res.json({ user: req.user });
});

// Forgot password
router.post("/forgot-password", async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: "Email required" });

  try {
    const { rows } = await query("SELECT * FROM users WHERE email = $1 AND active = true", [email.toLowerCase().trim()]);
    if (rows.length === 0) return res.status(404).json({ error: "Account not found" });

    const tempPassword = crypto.randomBytes(6).toString("hex"); // 12 chars
    const hash = await bcrypt.hash(tempPassword, config.bcrypt.rounds);
    await query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, rows[0].id]);

    res.json({ success: true, tempPassword, message: "Use this temporary password to login and change it immediately." });
  } catch (err) {
    console.error("Forgot password error:", err);
    res.status(500).json({ error: "Failed to reset password" });
  }
});

// Change password
router.post("/change-password", authenticate, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: "Both passwords required" });

  const errors = validatePassword(newPassword);
  if (errors.length > 0) return res.status(400).json({ error: errors.join(", ") });

  try {
    const { rows } = await query("SELECT password_hash FROM users WHERE id = $1", [req.user.id]);
    const match = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!match) return res.status(401).json({ error: "Current password incorrect" });

    const hash = await bcrypt.hash(newPassword, config.bcrypt.rounds);
    await query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, req.user.id]);

    // Revoke all other sessions
    await query("UPDATE sessions SET revoked = true WHERE user_id = $1 AND id != $2", [req.user.id, req.sessionId]);

    res.json({ success: true });
  } catch {
    res.status(500).json({ error: "Password change failed" });
  }
});

async function createSession(user, req) {
  const token = jwt.sign(
    { userId: user.id, role: user.role },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn }
  );

  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + 8);

  await query(
    `INSERT INTO sessions (user_id, token_hash, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [user.id, hashToken(token), getClientIp(req), req.headers["user-agent"] || "", expiresAt]
  );

  return token;
}

module.exports = router;
