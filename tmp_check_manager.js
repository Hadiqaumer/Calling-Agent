const bcrypt = require("bcryptjs");
const { query } = require("./server/db/postgres");

async function main() {
  const { rows } = await query("SELECT email, password_hash FROM users WHERE email = $1", ["manager@leadguard.com"]);
  const match = await bcrypt.compare("manager123", rows[0].password_hash);
  console.log("match", match);
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });