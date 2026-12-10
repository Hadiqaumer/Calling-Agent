const bcrypt = require("bcryptjs");
const { query } = require("./server/db/postgres");
const config = require("./server/config");

async function main() {
  console.time("db");
  const { rows } = await query("SELECT email, password_hash FROM users WHERE email = $1", ["admin@leadguard.com"]);
  console.timeEnd("db");
  console.log("user", rows[0]?.email, rows[0]?.password_hash?.slice(0, 7), rows[0]?.password_hash?.length);
  console.time("compare");
  const match = await bcrypt.compare("admin123", rows[0].password_hash);
  console.timeEnd("compare");
  console.log("match", match);
  console.time("hash");
  await bcrypt.hash("test", config.bcrypt.rounds);
  console.timeEnd("hash");
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });
