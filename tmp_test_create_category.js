async function main() {
  // Login via API
  const res = await fetch("http://localhost:8766/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@leadguard.com", password: "admin123" })
  });
  const data = await res.json();
  const token = data.token;
  
  // Create a category
  const res2 = await fetch("http://localhost:8766/api/feed-categories", {
    method: "POST",
    headers: { 
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ 
      name: "Test Category", 
      description: "A test category",
      color: "#3b82f6"
    })
  });
  console.log("Create status:", res2.status);
  const data2 = await res2.json();
  console.log("Create response:", data2);
  
  // List categories
  const res3 = await fetch("http://localhost:8766/api/feed-categories", {
    headers: { Authorization: `Bearer ${token}` }
  });
  console.log("List status:", res3.status);
  const data3 = await res3.json();
  console.log("List response:", data3);
  
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });