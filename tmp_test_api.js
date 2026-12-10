const { query } = require("./server/db/postgres");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const config = require("./server/config");

async function main() {
  // Login as admin
  const { rows } = await query("SELECT id, email, password_hash, role, branch_id FROM users WHERE email = $1", ["admin@leadguard.com"]);
  const user = rows[0];
  const match = await bcrypt.compare("admin123", user.password_hash);
  console.log("Login match:", match);
  
  if (match) {
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, branch_id: user.branch_id },
      config.jwt.secret,
      { expiresIn: "30m" }
    );
    console.log("Token:", token);
    
    // Test API call
    const res = await fetch("http://localhost:8766/api/feed-categories", {
      headers: { Authorization: `Bearer ${token}` }
    });
    console.log("Status:", res.status);
    const data = await res.json();
    console.log("Response:", data);
  }
  
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });