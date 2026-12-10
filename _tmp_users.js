const bcrypt = require("bcryptjs");
const { query } = require("./server/db/postgres");

(async () => {
  const { rows } = await query(
    "SELECT email, password_hash FROM users WHERE email = $1",
    ["admin@leadguard.com"]
  );
  const hash = rows[0].password_hash;
  const ok = await bcrypt.compare("admin123", hash);
  console.log("admin_default_password_still_works:", ok);
  console.log("hash_prefix_ok:", hash.startsWith("$2"));
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
