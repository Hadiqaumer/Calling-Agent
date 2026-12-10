const { query } = require("./server/db/postgres");
const bcrypt = require("bcryptjs");

async function main() {
  const { rows } = await query("SELECT email, password_hash FROM users WHERE role = 'manager'");
  for (const user of rows) {
    const match123 = await bcrypt.compare("manager123", user.password_hash);
    const match1234 = await bcrypt.compare("manager1234", user.password_hash);
    console.log(`User: ${user.email}, manager123: ${match123}, manager1234: ${match1234}`);
  }
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });