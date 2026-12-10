const base = "http://localhost:8765";

async function request(path, options = {}) {
  const response = await fetch(base + path, options);
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data };
}

async function main() {
  const login = await request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@leadguard.com", password: "admin123" })
  });
  if (!login.data.token) throw new Error("Login failed");
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${login.data.token}`
  };

  const created = await request("/api/offers", {
    method: "POST",
    headers,
    body: JSON.stringify({
      building: "ignored-for-zone",
      zone_name: "DUBAI_AL SATWA",
      location_category: "TAWN",
      offer_name: "TEMP ZONE TEST OFFER",
      price: 99,
      discount_details: "TEMP 50% off",
      active: true,
      zone_level: true
    })
  });
  console.log("CREATE", created.status, JSON.stringify(created.data));

  const lookup = await request(
    "/api/offers/serviceability?address=" + encodeURIComponent("151 Residence Jumeira Gardens"),
    { headers }
  );
  const match = lookup.data.matches?.[0];
  console.log("LOOKUP_OFFERS", JSON.stringify(match?.offers));

  if (created.data.id) {
    const deleted = await request(`/api/offers/${created.data.id}`, {
      method: "DELETE",
      headers
    });
    console.log("CLEANUP", deleted.status, JSON.stringify(deleted.data));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
