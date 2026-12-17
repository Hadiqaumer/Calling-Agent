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
  },
  {
    id: 25,
    name: "create_submitted_enquiries_table",
    sql: `CREATE TABLE IF NOT EXISTS submitted_enquiries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
      agent_name VARCHAR(255),
      lead_name VARCHAR(255),
      lead_phone VARCHAR(100),
      area VARCHAR(255),
      package_name VARCHAR(255),
      action_taken VARCHAR(100),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 26,
    name: "track_overdue_callback_notifications",
    sql: `CREATE TABLE IF NOT EXISTS callback_overdue_notifications (
      attempt_id UUID PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
  },
  {
    id: 27,
    name: "add_performance_indexes",
    sql: `CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
      CREATE INDEX IF NOT EXISTS idx_leads_updated_at ON leads(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_leads_status_visible ON leads(status, visible_at);
      CREATE INDEX IF NOT EXISTS idx_attempts_lead_created ON attempts(lead_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_attempts_status ON attempts(status);`
  },
  {
    id: 28,
    name: "add_hr_role",
    sql: `ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
      ALTER TABLE users ADD CONSTRAINT users_role_check
        CHECK(role IN ('super_admin','manager','team_leader','agent','auditor','hr'));`
  },
  {
    id: 29,
    name: "create_location_offer_catalog",
    sql: `CREATE TABLE IF NOT EXISTS location_offers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        location_key TEXT NOT NULL,
        building VARCHAR(255) NOT NULL,
        zone_name VARCHAR(255) NOT NULL DEFAULT '',
        location_category VARCHAR(50) NOT NULL DEFAULT '',
        offer_name VARCHAR(255) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        price NUMERIC(10, 2),
        discount_details VARCHAR(255) NOT NULL DEFAULT '',
        valid_from DATE,
        valid_to DATE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CHECK (price IS NULL OR price >= 0),
        CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_location_offers_area_name
        ON location_offers(location_key, LOWER(offer_name));
      CREATE INDEX IF NOT EXISTS idx_location_offers_active
        ON location_offers(location_key, active);
      ALTER TABLE leads ADD COLUMN IF NOT EXISTS location_category VARCHAR(50);
      ALTER TABLE leads ADD COLUMN IF NOT EXISTS offer_id UUID
        REFERENCES location_offers(id) ON DELETE SET NULL;`
  },
  {
    id: 30,
    name: "create_agent_pauses",
    sql: `CREATE TABLE IF NOT EXISTS agent_pauses (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason VARCHAR(50) NOT NULL
          CHECK (reason IN ('break','meal','prayer','meeting','technical_issue','personal','other')),
        reason_detail VARCHAR(500),
        paused_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        resumed_at TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_pauses_one_active
        ON agent_pauses(user_id) WHERE resumed_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_agent_pauses_started
        ON agent_pauses(paused_at DESC);`
  },
  {
    id: 31,
    name: "create_personal_notes",
    sql: `CREATE TABLE IF NOT EXISTS personal_notes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL CHECK (char_length(BTRIM(content)) BETWEEN 1 AND 5000),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_personal_notes_user_created
      ON personal_notes(user_id, created_at DESC);`
  },
  {
    id: 32,
    name: "add_email_to_leads",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS email VARCHAR(254);`
  },
  {
    id: 33,
    name: "create_personal_reminders",
    sql: `CREATE TABLE IF NOT EXISTS personal_reminders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(200) NOT NULL CHECK (char_length(BTRIM(title)) BETWEEN 1 AND 200),
      description TEXT NOT NULL DEFAULT '',
      remind_at TIMESTAMPTZ NOT NULL,
      next_popup_at TIMESTAMPTZ NOT NULL,
      done_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_personal_reminders_due
      ON personal_reminders(user_id, next_popup_at) WHERE done_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_personal_reminders_user_schedule
      ON personal_reminders(user_id, remind_at DESC);`
  },
  {
    id: 34,
    name: "create_lead_documents",
    sql: `CREATE TABLE IF NOT EXISTS lead_documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      uploaded_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      original_name VARCHAR(255) NOT NULL,
      content_type VARCHAR(255) NOT NULL DEFAULT 'application/octet-stream',
      file_size BIGINT NOT NULL CHECK (file_size >= 0),
      file_data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_lead_documents_lead_created
      ON lead_documents(lead_id, created_at DESC);`
  },
  {
    id: 35,
    name: "add_interest_tags_and_offer_history",
    sql: `ALTER TABLE leads ADD COLUMN IF NOT EXISTS interest_tag VARCHAR(40);
    ALTER TABLE attempts ADD COLUMN IF NOT EXISTS interest_tag VARCHAR(40);
    ALTER TABLE attempts ADD COLUMN IF NOT EXISTS offer_name VARCHAR(255);
    ALTER TABLE attempts ADD COLUMN IF NOT EXISTS offer_price NUMERIC(10, 2);
    ALTER TABLE attempts ADD COLUMN IF NOT EXISTS offer_discount VARCHAR(255);
    CREATE INDEX IF NOT EXISTS idx_leads_interest_tag ON leads(interest_tag);`
  },
  {
    id: 36,
    name: "create_lead_access_requests",
    sql: `CREATE TABLE IF NOT EXISTS lead_access_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      current_owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'denied')),
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      decision_note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_access_requests_one_pending
      ON lead_access_requests(lead_id) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS idx_lead_access_requests_pending_created
      ON lead_access_requests(created_at DESC) WHERE status = 'pending';`
  },
  {
    id: 37,
    name: "preserve_user_deletion_with_lead_access_requests",
    sql: `ALTER TABLE lead_access_requests
      ALTER COLUMN current_owner_id DROP NOT NULL;`
  },
  {
    id: 38,
    name: "extend_lead_access_requests_for_duplicates",
    sql: `ALTER TABLE lead_access_requests
      ADD COLUMN IF NOT EXISTS duplicate_lead_id UUID REFERENCES leads(id) ON DELETE CASCADE;
    ALTER TABLE lead_access_requests
      ADD COLUMN IF NOT EXISTS permission_used_at TIMESTAMPTZ;
    ALTER TABLE lead_access_requests
      ALTER COLUMN current_owner_id DROP NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_lead_access_duplicate_pending
      ON lead_access_requests(duplicate_lead_id, created_at DESC)
      WHERE status = 'pending';`
  },
  {
    id: 39,
    name: "create_user_preferences",
    sql: `CREATE TABLE IF NOT EXISTS user_preferences (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    theme VARCHAR(10) NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
    notification_sound BOOLEAN NOT NULL DEFAULT false,
    dashboard_landing VARCHAR(20) NOT NULL DEFAULT 'dashboard'
      CHECK (dashboard_landing IN ('dashboard', 'agentDesk')),
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`
  },
  {
    id: 40,
    name: "index_normalized_location_import_keys",
    sql: `CREATE INDEX IF NOT EXISTS idx_locations_import_normalized_key
      ON locations (
        LOWER(BTRIM(COALESCE(building, ''))),
        LOWER(BTRIM(COALESCE(zone_name, ''))),
        LOWER(BTRIM(COALESCE(package, '')))
      );`
  },
  {
    id: 41,
    name: "extend_location_catalog_metadata",
    sql: `ALTER TABLE locations ADD COLUMN IF NOT EXISTS emirate VARCHAR(100);
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS zone_id VARCHAR(50);
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS taawun_project_code VARCHAR(100);
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS taawun_project_name VARCHAR(255);
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS zone_type VARCHAR(100);
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS sub_zone VARCHAR(255);
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS pis_area VARCHAR(255);
      CREATE INDEX IF NOT EXISTS idx_locations_emirate ON locations(emirate);
      CREATE INDEX IF NOT EXISTS idx_locations_zone_id ON locations(zone_id);`
  },
  {
    id: 42,
    name: "create_package_discount_catalogs",
    sql: `CREATE TABLE IF NOT EXISTS catalog_packages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        package_code VARCHAR(100),
        package_name VARCHAR(255) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        price NUMERIC(10, 2),
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (price IS NULL OR price >= 0)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_packages_code
        ON catalog_packages(LOWER(BTRIM(package_code)))
        WHERE package_code IS NOT NULL AND BTRIM(package_code) <> '';
      CREATE INDEX IF NOT EXISTS idx_catalog_packages_name
        ON catalog_packages(LOWER(BTRIM(package_name)));
      CREATE TABLE IF NOT EXISTS catalog_discounts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        discount_code VARCHAR(100),
        discount_name VARCHAR(255) NOT NULL,
        discount_details VARCHAR(255) NOT NULL DEFAULT '',
        valid_from DATE,
        valid_to DATE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_discounts_code
        ON catalog_discounts(LOWER(BTRIM(discount_code)))
        WHERE discount_code IS NOT NULL AND BTRIM(discount_code) <> '';
      CREATE INDEX IF NOT EXISTS idx_catalog_discounts_name
        ON catalog_discounts(LOWER(BTRIM(discount_name)));
      CREATE TABLE IF NOT EXISTS package_discount_links (
        package_id UUID NOT NULL REFERENCES catalog_packages(id) ON DELETE CASCADE,
        discount_id UUID NOT NULL REFERENCES catalog_discounts(id) ON DELETE CASCADE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (package_id, discount_id)
      );
      ALTER TABLE location_offers
        ADD COLUMN IF NOT EXISTS location_id UUID REFERENCES locations(id) ON DELETE SET NULL;
      ALTER TABLE location_offers
        ADD COLUMN IF NOT EXISTS package_id UUID REFERENCES catalog_packages(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_location_offers_location_id ON location_offers(location_id);
      CREATE INDEX IF NOT EXISTS idx_location_offers_package_id ON location_offers(package_id);
      CREATE TABLE IF NOT EXISTS location_offer_discounts (
        offer_id UUID NOT NULL REFERENCES location_offers(id) ON DELETE CASCADE,
        discount_id UUID NOT NULL REFERENCES catalog_discounts(id) ON DELETE CASCADE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (offer_id, discount_id)
      );
      CREATE INDEX IF NOT EXISTS idx_location_offer_discounts_discount
        ON location_offer_discounts(discount_id);`
  },
  {
    id: 43,
    name: "add_indexes_for_offer_packages_performance",
    sql: `CREATE INDEX IF NOT EXISTS idx_locations_building_zone_category ON locations(building, zone_name, package);
          CREATE INDEX IF NOT EXISTS idx_location_offers_building_zone_category ON location_offers(building, zone_name, location_category);
          CREATE INDEX IF NOT EXISTS idx_location_offers_building ON location_offers(building);`
  },
  {
    id: 44,
    name: "create_feed_categories_table",
    sql: `CREATE TABLE IF NOT EXISTS feed_categories (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(255) NOT NULL UNIQUE,
      description TEXT,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_feed_categories_name ON feed_categories(name);
    CREATE INDEX IF NOT EXISTS idx_feed_categories_created_by ON feed_categories(created_by);`
  },
  {
    id: 45,
    name: "create_location_package_availability_and_discount_links",
    sql: `CREATE TABLE IF NOT EXISTS location_packages (
        location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        package_id UUID NOT NULL REFERENCES catalog_packages(id) ON DELETE CASCADE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (location_id, package_id)
      );
      CREATE INDEX IF NOT EXISTS idx_location_packages_package ON location_packages(package_id);
      CREATE TABLE IF NOT EXISTS location_package_discounts (
        location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        package_id UUID NOT NULL REFERENCES catalog_packages(id) ON DELETE CASCADE,
        discount_id UUID NOT NULL REFERENCES catalog_discounts(id) ON DELETE CASCADE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (location_id, package_id, discount_id)
      );
      CREATE INDEX IF NOT EXISTS idx_location_package_discounts_package ON location_package_discounts(package_id);
      CREATE INDEX IF NOT EXISTS idx_location_package_discounts_discount ON location_package_discounts(discount_id);
      INSERT INTO location_packages (location_id, package_id)
      SELECT DISTINCT location_id, package_id FROM location_offers
      WHERE location_id IS NOT NULL AND package_id IS NOT NULL
      ON CONFLICT DO NOTHING;
      INSERT INTO location_package_discounts (location_id, package_id, discount_id)
      SELECT DISTINCT lo.location_id, lo.package_id, lod.discount_id
      FROM location_offers lo
      JOIN location_offer_discounts lod ON lod.offer_id = lo.id
      WHERE lo.location_id IS NOT NULL AND lo.package_id IS NOT NULL
      ON CONFLICT DO NOTHING;`
  },
  {
    id: 46,
    name: "location_offer_integrity",
    // Single source of truth for location <-> package <-> offer/discount links.
    // 1) offers always point to a real location (location_id), and the legacy text
    //    columns (building, zone_name, location_category, location_key) are derived
    //    from `locations`, so they can never go stale.
    // 2) a discount can only be attached to a (location, package) pair that exists.
    // 3) location_offers_effective: offer price wins, otherwise the package price.
    sql: `
      CREATE OR REPLACE FUNCTION lg_norm(v TEXT) RETURNS TEXT AS $fn$
        SELECT LOWER(REGEXP_REPLACE(COALESCE(v, ''), '^\\s+|\\s+$', '', 'g'))
      $fn$ LANGUAGE sql IMMUTABLE;

      CREATE OR REPLACE FUNCTION lg_location_key(b TEXT, z TEXT, c TEXT) RETURNS TEXT AS $fn$
        SELECT '[' || to_json(lg_norm(b))::text || ',' || to_json(lg_norm(z))::text || ',' || to_json(lg_norm(c))::text || ']'
      $fn$ LANGUAGE sql IMMUTABLE;

      -- Backfill: link text-only offers to a location when the match is unique.
      UPDATE location_offers lo
         SET location_id = m.loc_id
        FROM (
          SELECT o.id AS offer_id, MIN(l.id::text)::uuid AS loc_id, COUNT(*) AS n
            FROM location_offers o
            JOIN locations l
              ON lg_norm(l.building) = lg_norm(o.building)
             AND lg_norm(l.zone_name) = lg_norm(o.zone_name)
             AND lg_norm(l.package) = lg_norm(o.location_category)
           WHERE o.location_id IS NULL AND lg_norm(o.building) <> ''
           GROUP BY o.id
        ) m
       WHERE m.offer_id = lo.id AND m.n = 1;

      CREATE OR REPLACE FUNCTION lg_sync_offer_location() RETURNS trigger AS $fn$
      DECLARE
        v_ids UUID[];
        v_loc RECORD;
      BEGIN
        IF NEW.location_id IS NULL AND lg_norm(NEW.building) <> '' THEN
          SELECT ARRAY_AGG(id) INTO v_ids FROM locations
           WHERE lg_norm(building) = lg_norm(NEW.building)
             AND lg_norm(zone_name) = lg_norm(NEW.zone_name)
             AND lg_norm(package) = lg_norm(NEW.location_category);
          IF v_ids IS NOT NULL AND ARRAY_LENGTH(v_ids, 1) = 1 THEN
            NEW.location_id := v_ids[1];
          END IF;
        END IF;

        IF NEW.location_id IS NOT NULL THEN
          SELECT building, zone_name, package INTO v_loc FROM locations WHERE id = NEW.location_id;
          IF FOUND THEN
            NEW.building := COALESCE(v_loc.building, '');
            NEW.zone_name := COALESCE(v_loc.zone_name, '');
            NEW.location_category := COALESCE(v_loc.package, '');
            NEW.location_key := lg_location_key(NEW.building, NEW.zone_name, NEW.location_category);
          END IF;
        END IF;
        RETURN NEW;
      END
      $fn$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_location_offers_sync ON location_offers;
      CREATE TRIGGER trg_location_offers_sync
        BEFORE INSERT OR UPDATE OF location_id, building, zone_name, location_category ON location_offers
        FOR EACH ROW EXECUTE FUNCTION lg_sync_offer_location();

      -- Normalise already-linked legacy offers through the trigger. A row whose
      -- normalised key would collide with another offer is skipped, never fatal.
      DO $do$
      DECLARE r RECORD;
      BEGIN
        FOR r IN SELECT id FROM location_offers WHERE location_id IS NOT NULL LOOP
          BEGIN
            UPDATE location_offers SET location_id = location_id WHERE id = r.id;
          EXCEPTION WHEN unique_violation THEN
            RAISE NOTICE 'offer % skipped: normalised key already exists', r.id;
          END;
        END LOOP;
      END
      $do$;

      -- When a location is renamed/edited, refresh every offer attached to it.
      CREATE OR REPLACE FUNCTION lg_propagate_location_change() RETURNS trigger AS $fn$
      BEGIN
        IF NEW.building IS DISTINCT FROM OLD.building
           OR NEW.zone_name IS DISTINCT FROM OLD.zone_name
           OR NEW.package IS DISTINCT FROM OLD.package THEN
          UPDATE location_offers SET location_id = NEW.id WHERE location_id = NEW.id;
        END IF;
        RETURN NEW;
      END
      $fn$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_locations_propagate ON locations;
      CREATE TRIGGER trg_locations_propagate
        AFTER UPDATE OF building, zone_name, package ON locations
        FOR EACH ROW EXECUTE FUNCTION lg_propagate_location_change();

      -- A discount may only exist for a (location, package) pair that exists.
      INSERT INTO location_packages (location_id, package_id)
      SELECT DISTINCT location_id, package_id FROM location_package_discounts
      ON CONFLICT DO NOTHING;
      ALTER TABLE location_package_discounts
        DROP CONSTRAINT IF EXISTS fk_lpd_location_package;
      ALTER TABLE location_package_discounts
        ADD CONSTRAINT fk_lpd_location_package
        FOREIGN KEY (location_id, package_id)
        REFERENCES location_packages(location_id, package_id) ON DELETE CASCADE;

      -- One place to read the final price: offer price overrides package price.
      CREATE OR REPLACE VIEW location_offers_effective AS
      SELECT lo.*, p.package_name, p.price AS package_price,
             COALESCE(lo.price, p.price) AS effective_price
        FROM location_offers lo
        LEFT JOIN catalog_packages p ON p.id = lo.package_id;`
  },
  {
    id: 47,
    name: "location_offer_catalog_and_address_fields",
    sql: `ALTER TABLE locations ADD COLUMN IF NOT EXISTS full_address TEXT NOT NULL DEFAULT '';
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS country VARCHAR(100) NOT NULL DEFAULT '';
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS postal_code VARCHAR(30) NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS catalog_offers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        offer_code VARCHAR(100),
        offer_name VARCHAR(255) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        valid_from DATE,
        valid_to DATE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_offers_code
        ON catalog_offers(LOWER(BTRIM(offer_code)))
        WHERE offer_code IS NOT NULL AND BTRIM(offer_code) <> '';
      CREATE INDEX IF NOT EXISTS idx_catalog_offers_name
        ON catalog_offers(LOWER(BTRIM(offer_name)));
      ALTER TABLE location_offers
        ADD COLUMN IF NOT EXISTS catalog_offer_id UUID REFERENCES catalog_offers(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_location_offers_catalog_offer_id
        ON location_offers(catalog_offer_id);`
  },
  {
    id: 48,
    name: "location_catalog_active_status",
    sql: `ALTER TABLE locations ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
      CREATE INDEX IF NOT EXISTS idx_locations_active ON locations(active);`
  },
  {
    id: 49,
    name: "expand_location_address_and_identity_fields",
    sql: `ALTER TABLE locations ADD COLUMN IF NOT EXISTS area_name VARCHAR(255) NOT NULL DEFAULT '';
      ALTER TABLE locations ADD COLUMN IF NOT EXISTS cid VARCHAR(100) NOT NULL DEFAULT '';
      CREATE INDEX IF NOT EXISTS idx_locations_area_name ON locations(LOWER(BTRIM(area_name)));
      CREATE INDEX IF NOT EXISTS idx_locations_cid ON locations(LOWER(BTRIM(cid)));`
  },
  {
    id: 50,
    name: "unify_location_zone_and_area_type",
    sql: `UPDATE locations
             SET zone_type = COALESCE(NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), ''), ''),
                 area_type = COALESCE(NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), ''), '');`
  },
  {
    id: 51,
    name: "unify_location_category_and_type_fields",
    sql: `UPDATE locations
             SET package = COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), '')),
                 zone_type = COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), '')),
                 area_type = COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), ''));`
  },
  {
    id: 52,
    name: "expand_package_catalog_fields_and_location_scope",
    sql: `ALTER TABLE catalog_packages ADD COLUMN IF NOT EXISTS zone_categories TEXT[] NOT NULL DEFAULT '{}';
      ALTER TABLE catalog_packages ADD COLUMN IF NOT EXISTS company_names TEXT[] NOT NULL DEFAULT '{}';
      ALTER TABLE catalog_packages ADD COLUMN IF NOT EXISTS internet_type VARCHAR(100) NOT NULL DEFAULT '';
      ALTER TABLE catalog_packages ADD COLUMN IF NOT EXISTS building_mode VARCHAR(20) NOT NULL DEFAULT 'all';
      UPDATE catalog_packages p
         SET zone_categories = COALESCE((
               SELECT ARRAY_AGG(DISTINCT l.package::text ORDER BY l.package::text)
                 FROM location_packages lp JOIN locations l ON l.id = lp.location_id
                WHERE lp.package_id = p.id AND NULLIF(BTRIM(l.package), '') IS NOT NULL
             ), '{}'::text[]),
             building_mode = CASE WHEN EXISTS (
               SELECT 1 FROM location_packages lp WHERE lp.package_id = p.id
             ) THEN 'selected' ELSE 'all' END;`
  },
  {
    id: 53,
    name: "add_offer_zone_company_package_fields",
    sql: `ALTER TABLE catalog_offers ADD COLUMN IF NOT EXISTS zone_type VARCHAR(255) NOT NULL DEFAULT '';
      ALTER TABLE catalog_offers ADD COLUMN IF NOT EXISTS company_name VARCHAR(255) NOT NULL DEFAULT '';
      ALTER TABLE catalog_offers ADD COLUMN IF NOT EXISTS package_id UUID REFERENCES catalog_packages(id) ON DELETE SET NULL;
      ALTER TABLE catalog_discounts ADD COLUMN IF NOT EXISTS zone_type VARCHAR(255) NOT NULL DEFAULT '';
      ALTER TABLE catalog_discounts ADD COLUMN IF NOT EXISTS company_name VARCHAR(255) NOT NULL DEFAULT '';
      ALTER TABLE catalog_discounts ADD COLUMN IF NOT EXISTS package_id UUID REFERENCES catalog_packages(id) ON DELETE SET NULL;
      ALTER TABLE catalog_discounts ALTER COLUMN discount_details TYPE TEXT;
      CREATE INDEX IF NOT EXISTS idx_catalog_offers_package_id ON catalog_offers(package_id);
      CREATE INDEX IF NOT EXISTS idx_catalog_discounts_package_id ON catalog_discounts(package_id);`
  },
  {
    id: 54,
    name: "create_call_logs",
    sql: `CREATE TABLE IF NOT EXISTS call_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      callee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL CHECK (status IN ('answered', 'missed', 'declined')),
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      answered_at TIMESTAMPTZ,
      ended_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      duration_seconds INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_call_logs_caller ON call_logs(caller_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_call_logs_callee ON call_logs(callee_id, started_at DESC);`
  },
  {
    id: 55,
    name: "create_call_scripts_table",
    sql: `CREATE TABLE IF NOT EXISTS call_scripts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title VARCHAR(255) NOT NULL,
      content TEXT NOT NULL CHECK (char_length(BTRIM(content)) BETWEEN 1 AND 10000),
      category VARCHAR(100) NOT NULL DEFAULT 'general',
      active BOOLEAN NOT NULL DEFAULT true,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_call_scripts_active ON call_scripts(active);
    CREATE INDEX IF NOT EXISTS idx_call_scripts_category ON call_scripts(category);
    CREATE INDEX IF NOT EXISTS idx_call_scripts_created_by ON call_scripts(created_by);`
  },
  {
    id: 56,
    name: "add_user_permissions",
    sql: `ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;`
  },
  {
    id: 57,
    name: "speed_indexes",
    sql: `CREATE EXTENSION IF NOT EXISTS pg_trgm;
    CREATE INDEX IF NOT EXISTS idx_locations_building_trgm ON locations USING gin (building gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_locations_zone_name_trgm ON locations USING gin (zone_name gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_locations_full_address_trgm ON locations USING gin (full_address gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_locations_package_trgm ON locations USING gin (package gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_locations_emirate_trgm ON locations USING gin (emirate gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_locations_area_name_trgm ON locations USING gin (area_name gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_locations_search_trgm ON locations USING gin ((COALESCE(building::text, '') || ' ' || COALESCE(full_address::text, '') || ' ' || COALESCE(area_name::text, '') || ' ' || COALESCE(zone_name::text, '') || ' ' || COALESCE(sub_zone::text, '') || ' ' || COALESCE(zone_type::text, '') || ' ' || COALESCE(area_type::text, '') || ' ' || COALESCE(package::text, '') || ' ' || COALESCE(emirate::text, '') || ' ' || COALESCE(country::text, '') || ' ' || COALESCE(postal_code::text, '') || ' ' || COALESCE(ga_id::text, '') || ' ' || COALESCE(cid::text, '') || ' ' || COALESCE(zone_id::text, '') || ' ' || COALESCE(retail_4_regions::text, '') || ' ' || COALESCE(retail_16_areas::text, '')) gin_trgm_ops);`
  },
  {
    id: 58,
    name: "attempts_user_created_indexes",
    sql: `CREATE INDEX IF NOT EXISTS idx_attempts_user_created ON attempts (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_attempts_created ON attempts (created_at DESC);`
  },
  {
    id: 59,
    name: "create_announcements",
    sql: `CREATE TABLE IF NOT EXISTS announcements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title VARCHAR(160) NOT NULL,
      message TEXT NOT NULL CHECK (char_length(BTRIM(message)) BETWEEN 1 AND 2000),
      priority VARCHAR(20) NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','important','urgent')),
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ NOT NULL,
      branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
      active BOOLEAN NOT NULL DEFAULT true,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (ends_at > starts_at)
    );
    CREATE INDEX IF NOT EXISTS idx_announcements_window ON announcements (starts_at, ends_at) WHERE active;
    CREATE INDEX IF NOT EXISTS idx_announcements_branch ON announcements (branch_id);
    CREATE TABLE IF NOT EXISTS announcement_reads (
      announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (announcement_id, user_id)
    );`
  },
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
