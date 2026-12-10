const { query } = require("./server/db/postgres");
const bcrypt = require("bcryptjs");

async function main() {
  // Login via API
  const res = await fetch("http://localhost:8766/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@leadguard.com", password: "admin123" })
  });
  console.log("Login status:", res.status);
  const data = await res.json();
  console.log("Login response:", data);
  
  if (data.token) {
    // Test feed-categories API
    const res2 = await fetch("http://localhost:8766/api/feed-categories", {
      headers: { Authorization: `Bearer ${data.token}` }
    });
    console.log("Feed-categories status:", res2.status);
    const data2 = await res2.json();
    console.log("Feed-categories response:", data2);
  }
  
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });