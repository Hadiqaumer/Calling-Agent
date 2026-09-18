const { query } = require('./server/db/postgres');

async function cleanDb() {
  try {
    console.log("Starting DB cleanup...");
    
    // Delete leads older than today. 
    // This will cascade and delete old attempts as well because of ON DELETE CASCADE on attempts.lead_id.
    const resLeads = await query("DELETE FROM leads WHERE DATE(created_at) < CURRENT_DATE");
    console.log(`Deleted ${resLeads.rowCount} old leads and their associated attempts.`);
    
    // Also delete old audit_logs
    const resAudit = await query("DELETE FROM audit_logs WHERE DATE(created_at) < CURRENT_DATE");
    console.log(`Deleted ${resAudit.rowCount} old audit logs.`);

    // Delete old security alerts
    const resAlerts = await query("DELETE FROM security_alerts WHERE DATE(created_at) < CURRENT_DATE");
    console.log(`Deleted ${resAlerts.rowCount} old security alerts.`);

    console.log("DB cleanup complete.");
    process.exit(0);
  } catch (err) {
    console.error("Error cleaning DB:", err);
    process.exit(1);
  }
}

cleanDb();
