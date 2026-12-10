const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { query } = require("./server/db/postgres");
const config = require("./server/config");
const { getClientIp, hashToken } = require("./server/utils/security");

async function main() {
  console.time("query");
  const { rows } = await query(
    "SELECT * FROM users WHERE email = $1 AND active = true",
    ["admin@leadguard.com"]
  );
  console.timeEnd("query");
  console.log("found", rows.length);
  const user = rows[0];

  console.time("compare");
  const match = await bcrypt.compare("admin123", user.password_hash);
  console.timeEnd("compare");
  console.log("match", match);

  const token = jwt.sign(
    { userId: user.id, role: user.role },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn }
  );
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + 8);
  const ip = "127.0.0.1";
  console.time("session");
  await query(
    `INSERT INTO sessions (user_id, token_hash, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [user.id, hashToken(token), ip, "debug", expiresAt]
  );
  console.timeEnd("session");
  console.log("session ok", token.slice(0, 20));
  process.exit(0);
}

main().catch(error => {
  console.error("DEBUG ERROR", error);
  process.exit(1);
});
