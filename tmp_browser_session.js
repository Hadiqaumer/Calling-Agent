const jwt = require("jsonwebtoken");
const { query } = require("./server/db/postgres");
const config = require("./server/config");
const { hashToken } = require("./server/utils/security");

async function main() {
  const { rows } = await query(
    "SELECT id, role FROM users WHERE email = 'admin@leadguard.com' AND active = true LIMIT 1"
  );
  if (!rows.length) throw new Error("Admin user not found");
  const token = jwt.sign({ userId: rows[0].id }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn
  });
  const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
  await query(
    `INSERT INTO sessions (user_id, token_hash, ip_address, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [rows[0].id, hashToken(token), "127.0.0.1", expiresAt]
  );
  console.log(JSON.stringify({ token, user: rows[0] }));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
