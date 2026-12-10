const { query } = require("./server/db/postgres");
const bcrypt = require("bcryptjs");

async function main() {
  const { rows } = await query("SELECT email, password_hash FROM users WHERE email = $1", ["admin@leadguard.com"]);
  console.log("User:", rows[0]?.email);
  const match = await bcrypt.compare("admin123", rows[0].password_hash);
  console.log("admin123 match:", match);
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });