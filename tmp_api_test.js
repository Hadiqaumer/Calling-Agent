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
  if (login.status !== 200 || !login.data.token) {
    console.log("LOGIN_FAILED", login.status, login.data);
    return;
  }
  const headers = { Authorization: `Bearer ${login.data.token}` };
  const checks = [
    ["short", "/api/offers/serviceability?address=a"],
    ["not_available", "/api/offers/serviceability?address=zzzz-no-such-place"],
    ["building", "/api/offers/serviceability?address=" + encodeURIComponent("151 Residence Jumeira Gardens")],
    ["zone", "/api/offers/serviceability?address=" + encodeURIComponent("DUBAI_AL SATWA")],
    ["areas", "/api/areas/serviceability?address=" + encodeURIComponent("151 Residence Jumeira Gardens")]
  ];
  for (const [name, path] of checks) {
    const result = await request(path, { headers });
    console.log(`\n=== ${name} (${result.status}) ===`);
    console.log(JSON.stringify(result.data, null, 2).slice(0, 4000));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
