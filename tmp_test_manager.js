async function main() {
  // Login as manager
  const res = await fetch("http://localhost:8766/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "tasmiya12@gmail.com", password: "manager123" })
  });
  const data = await res.json();
  console.log("Manager login status:", res.status);
  const token = data.token;
  
  // Try to create category (should work - manager has permission)
  const res2 = await fetch("http://localhost:8766/api/feed-categories", {
    method: "POST",
    headers: { 
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ 
      name: "Manager Category", 
      description: "Created by manager",
      color: "#f59e0b"
    })
  });
  console.log("Manager create status:", res2.status);
  const category = await res2.json();
  console.log("Manager create:", category);
  
  // Try to delete (should fail - only super_admin can delete)
  if (category.id) {
    const res3 = await fetch(`http://localhost:8766/api/feed-categories/${category.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });
    console.log("Manager delete status:", res3.status);
    console.log("Manager delete:", await res3.json());
  }
  
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });