const { query } = require("./postgres");

const migrations = [
  {
    id: 1,
    name: "create_users_table",
    sql: `CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(50) NOT NULL CHECK(role IN ('super_admin','manager','team_leader','agent','auditor')),
      active BOOLEAN DEFAULT true,
      totp_secret VARCHAR(255),
      totp_enabled BOOLEAN DEFAULT false,
      last_login_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 2,
    name: "create_campaigns_table",
    sql: `CREATE TABLE IF NOT EXISTS campaigns (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(255) NOT NULL,
      status VARCHAR(50) DEFAULT 'active' CHECK(status IN ('active','paused','archived')),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 3,
    name: "create_leads_table",
    sql: `CREATE TABLE IF NOT EXISTS leads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      phone VARCHAR(50) NOT NULL,
      name VARCHAR(255),
      city VARCHAR(100),
      source VARCHAR(100) DEFAULT 'manual',
      campaign_id UUID REFERENCES campaigns(id) ON DELETE SET NULL,
      status VARCHAR(50) DEFAULT 'new' CHECK(status IN ('new','locked','retry_scheduled','callback_scheduled','in_progress','converted','closed','do_not_call','invalid','interested')),
      assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
      locked_by UUID REFERENCES users(id) ON DELETE SET NULL,
      locked_until TIMESTAMP,
      visible_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      attempts INTEGER DEFAULT 0,
      revealed BOOLEAN DEFAULT false,
      last_note TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 4,
    name: "create_attempts_table",
    sql: `CREATE TABLE IF NOT EXISTS attempts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(50) NOT NULL,
      note TEXT,
      callback_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 5,
    name: "create_audit_logs_table",
    sql: `CREATE TABLE IF NOT EXISTS audit_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      action VARCHAR(100) NOT NULL,
      lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
      detail TEXT,
      ip_address INET,
      user_agent TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 6,
    name: "create_security_alerts_table",
    sql: `CREATE TABLE IF NOT EXISTS security_alerts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      severity VARCHAR(50) NOT NULL CHECK(severity IN ('info','warning','danger')),
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      message TEXT NOT NULL,
      status VARCHAR(50) DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      resolved_at TIMESTAMP
    )`
  },
  {
    id: 7,
    name: "create_ip_whitelist_table",
    sql: `CREATE TABLE IF NOT EXISTS ip_whitelist (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ip_address INET NOT NULL,
      description VARCHAR(255),
      active BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 8,
    name: "create_settings_table",
    sql: `CREATE TABLE IF NOT EXISTS settings (
      key VARCHAR(100) PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 9,
    name: "create_sessions_table",
    sql: `CREATE TABLE IF NOT EXISTS sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash VARCHAR(255) NOT NULL,
      ip_address INET,
      user_agent TEXT,
      last_active_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      expires_at TIMESTAMP NOT NULL,
      revoked BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 10,
    name: "create_indexes",
    sql: `CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
      CREATE INDEX IF NOT EXISTS idx_leads_locked_by ON leads(locked_by);
      CREATE INDEX IF NOT EXISTS idx_leads_visible_at ON leads(visible_at);
      CREATE INDEX IF NOT EXISTS idx_leads_campaign ON leads(campaign_id);
      CREATE INDEX IF NOT EXISTS idx_leads_assigned ON leads(assigned_to);
      CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id);
      CREATE INDEX IF NOT EXISTS idx_attempts_lead ON attempts(lead_id);
      CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
      CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_alerts_status ON security_alerts(status);
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash)`
  },
  {
    id: 11,
    name: "add_call_timing_to_attempts",
    sql: `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS call_start_at TIMESTAMP;
      ALTER TABLE attempts ADD COLUMN IF NOT EXISTS call_duration_seconds INTEGER DEFAULT 0;
      CREATE INDEX IF NOT EXISTS idx_attempts_start ON attempts(call_start_at)`
  },
  {
    id: 12,
    name: "add_lead_call_start",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS call_start_at TIMESTAMP;
      CREATE INDEX IF NOT EXISTS idx_leads_call_start ON leads(call_start_at)`
  },
  {
    id: 13,
    name: "create_branches_table",
    sql: `CREATE TABLE IF NOT EXISTS branches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(255) NOT NULL,
      location VARCHAR(255),
      active BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 14,
    name: "add_branch_id_to_users",
    sql: `ALTER TABLE users ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_users_branch ON users(branch_id)`
  },
  {
    id: 15,
    name: "add_branch_id_to_leads",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_leads_branch ON leads(branch_id)`
  },
  {
    id: 16,
    name: "add_branch_id_to_campaigns",
    sql: `ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_campaigns_branch ON campaigns(branch_id)`
  },
  {
    id: 17,
    name: "normalize_phone_plus_signs",
    sql: `UPDATE leads
      SET phone = CASE
        WHEN phone LIKE '+%' THEN '+' || regexp_replace(substring(phone from 2), '[^0-9]', '', 'g')
        ELSE regexp_replace(phone, '[^0-9]', '', 'g')
      END
      WHERE phone ~ '[^0-9+]' OR position('+' in substring(phone from 2)) > 0`
  },
  {
    id: 18,
    name: "add_interested_status_to_leads",
    sql: `ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_status_check;
      ALTER TABLE leads ADD CONSTRAINT leads_status_check CHECK(status IN ('new','locked','retry_scheduled','callback_scheduled','in_progress','converted','closed','do_not_call','invalid','interested'));`
  },
  {
    id: 19,
    name: "add_area_and_already_package_to_leads",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS area VARCHAR(255);
      ALTER TABLE leads ADD COLUMN IF NOT EXISTS already_package VARCHAR(50);`
  },
  {
    id: 20,
    name: "create_locations_table",
    sql: `CREATE TABLE IF NOT EXISTS locations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ga_id VARCHAR(100),
      building VARCHAR(255),
      area_type VARCHAR(100),
      zone_name VARCHAR(255),
      retail_4_regions VARCHAR(255),
      retail_16_areas VARCHAR(255),
      latitude DECIMAL(10, 8),
      longitude DECIMAL(11, 8),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_locations_zone ON locations(zone_name);`
  },
  {
    id: 21,
    name: "add_zone_name_to_leads",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS zone_name VARCHAR(255);
          CREATE INDEX IF NOT EXISTS idx_leads_zone ON leads(zone_name);`
  },
  {
    id: 22,
    name: "add_package_to_locations",
    sql: `ALTER TABLE locations ADD COLUMN IF NOT EXISTS package VARCHAR(50);
          ALTER TABLE locations ADD COLUMN IF NOT EXISTS residential_units VARCHAR(100);
          CREATE INDEX IF NOT EXISTS idx_locations_package ON locations(package);
          CREATE INDEX IF NOT EXISTS idx_locations_building ON locations(building);
          CREATE INDEX IF NOT EXISTS idx_locations_ga_id ON locations(ga_id);`
  },
  {
    id: 23,
    name: "add_packages_detail_to_leads",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS packages_detail VARCHAR(255);`
  },
  {
    id: 24,
    name: "add_package_name_to_leads",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS package_name VARCHAR(255);`
  }
];

async function runMigrations() {
  await query(`CREATE TABLE IF NOT EXISTS migrations (
    id INTEGER PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);

  for (const migration of migrations) {
    const { rows } = await query("SELECT id FROM migrations WHERE id = $1", [migration.id]);
    if (rows.length === 0) {
      console.log(`Running migration ${migration.id}: ${migration.name}`);
      await query(migration.sql);
      await query("INSERT INTO migrations (id, name) VALUES ($1, $2)", [migration.id, migration.name]);
    }
  }
  console.log("Migrations complete.");
}

module.exports = { runMigrations };
