async function main() {
  // Login via API
  const res = await fetch("http://localhost:8766/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@leadguard.com", password: "admin123" })
  });
  const data = await res.json();
  const token = data.token;
  
  // Create a category to update
  const res2 = await fetch("http://localhost:8766/api/feed-categories", {
    method: "POST",
    headers: { 
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ 
      name: "Category to Update", 
      description: "Will be updated",
      color: "#ef4444"
    })
  });
  const category = await res2.json();
  console.log("Created:", category);
  
  // Update the category
  const res3 = await fetch(`http://localhost:8766/api/feed-categories/${category.id}`, {
    method: "PUT",
    headers: { 
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ 
      name: "Updated Category Name",
      description: "Updated description",
      color: "#22c55e"
    })
  });
  console.log("Update status:", res3.status);
  const updated = await res3.json();
  console.log("Updated:", updated);
  
  // Delete the category
  const res4 = await fetch(`http://localhost:8766/api/feed-categories/${category.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` }
  });
  console.log("Delete status:", res4.status);
  const deleted = await res4.json();
  console.log("Deleted:", deleted);
  
  // Verify it's gone
  const res5 = await fetch("http://localhost:8766/api/feed-categories", {
    headers: { Authorization: `Bearer ${token}` }
  });
  console.log("Final list:", await res5.json());
  
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });