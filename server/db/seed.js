const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { query } = require("./postgres");
const config = require("../config");

async function seed() {
  const { rows: userCount } = await query("SELECT COUNT(*) as count FROM users");
  const { rows: campaignCount } = await query("SELECT COUNT(*) as count FROM campaigns");

  if (parseInt(userCount[0].count) > 0 && parseInt(campaignCount[0].count) > 0) {
    console.log("Database already seeded.");
    return;
  }

  // Seed default branch
  const { rows: branchCount } = await query("SELECT COUNT(*) as count FROM branches");
  let defaultBranchId = null;
  if (parseInt(branchCount[0].count) === 0) {
    const branchRes = await query(
      "INSERT INTO branches (name, location) VALUES ($1, $2) RETURNING id",
      ["Main Branch", "Head Office"]
    );
    defaultBranchId = branchRes.rows[0].id;
    console.log("Seeded default branch.");
  } else {
    // Branch already exists: use the first one so seeded users are not left without a branch.
    const { rows: existing } = await query("SELECT id FROM branches ORDER BY created_at NULLS LAST, id LIMIT 1");
    defaultBranchId = existing[0]?.id || null;
  }

  // Seed users if missing
  if (parseInt(userCount[0].count) === 0) {
    const defaultUsers = [
      { name: "Sohail Admin", email: "admin@leadguard.com", role: "super_admin", password: "admin123" },
      { name: "Sales Manager", email: "manager@leadguard.com", role: "manager", password: "manager123" },
      { name: "Team Leader", email: "leader@leadguard.com", role: "team_leader", password: "leader123" },
      { name: "Agent 1", email: "agent1@leadguard.com", role: "agent", password: "agent123" },
      { name: "Agent 2", email: "agent2@leadguard.com", role: "agent", password: "agent123" },
      { name: "Agent 3", email: "agent3@leadguard.com", role: "agent", password: "agent123" },
      { name: "Agent 4", email: "agent4@leadguard.com", role: "agent", password: "agent123" },
      { name: "Agent 5", email: "agent5@leadguard.com", role: "agent", password: "agent123" },
      { name: "Agent 6", email: "agent6@leadguard.com", role: "agent", password: "agent123" },
      { name: "Compliance Auditor", email: "auditor@leadguard.com", role: "auditor", password: "auditor123" }
    ];

    // In production never use well-known passwords: generate a random one per
    // account and print it ONCE in the server log. Change them after first login.
    const isProd = config.env === "production";
    const generated = [];

    for (const u of defaultUsers) {
      if (isProd) {
        if (u.role === "super_admin" && process.env.ADMIN_PASSWORD) {
          u.password = process.env.ADMIN_PASSWORD;
        } else {
          u.password = crypto.randomBytes(9).toString("base64url");
          generated.push(`${u.email}  ${u.password}`);
        }
      }
      const hash = await bcrypt.hash(u.password, config.bcrypt.rounds);
      await query(
        "INSERT INTO users (name, email, password_hash, role, branch_id) VALUES ($1, $2, $3, $4, $5)",
        [u.name, u.email.toLowerCase(), hash, u.role, defaultBranchId]
      );
    }
    console.log("Seeded default users.");

    if (isProd) {
      console.log("=== INITIAL PASSWORDS (shown once, change after first login) ===");
      generated.forEach(l => console.log(l));
      console.log("================================================================");
    }
  }

  // Seed campaign + leads if missing
  if (parseInt(campaignCount[0].count) === 0) {
    const campaignRes = await query(
      "INSERT INTO campaigns (name, status) VALUES ($1, $2) RETURNING id",
      ["Demo Campaign", "active"]
    );
    const campaignId = campaignRes.rows[0].id;
    console.log("Seeded demo campaign.");

    const demoLeads = [
      { phone: "+971501001001", name: "Demo Client 1", city: "Dubai" },
      { phone: "+971501001002", name: "Demo Client 2", city: "Sharjah" },
      { phone: "+971501001003", name: "Demo Client 3", city: "Abu Dhabi" },
      { phone: "+971501001004", name: "Demo Client 4", city: "Dubai" },
      { phone: "+971501001005", name: "Demo Client 5", city: "Ajman" }
    ];

    for (const l of demoLeads) {
      await query(
        "INSERT INTO leads (phone, name, city, campaign_id, source, status) VALUES ($1, $2, $3, $4, $5, $6)",
        [l.phone, l.name, l.city, campaignId, "manual", "new"]
      );
    }
    console.log("Seeded demo leads.");
  }

  // Seed settings
  await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", ["maxRevealsPerHour", "80"]);
  await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", ["watermark", "true"]);
  await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", ["allowCopyButton", "true"]);
  console.log("Seeded default settings.");
}

module.exports = { seed };