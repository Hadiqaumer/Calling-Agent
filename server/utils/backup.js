const { exec } = require("child_process");
const fs = require("fs");
const path = require("path");
const cron = require("node-cron");
const config = require("../config");

const BACKUP_DIR = path.resolve(config.backup.dir);

function ensureDir() {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function backup() {
  if (!config.backup.enabled) return;
  ensureDir();

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `leadguard-backup-${timestamp}.sql`;
  const filepath = path.join(BACKUP_DIR, filename);

  const cmd = `pg_dump -h ${config.db.host} -p ${config.db.port} -U ${config.db.user} -d ${config.db.database || config.db.name} -f "${filepath}"`;

  exec(cmd, { env: { ...process.env, PGPASSWORD: config.db.password } }, (err, stdout, stderr) => {
    if (err) {
      console.error("Backup failed:", err);
      return;
    }
    console.log(`Backup created: ${filepath}`);
    cleanupOldBackups();
  });
}

function cleanupOldBackups() {
  const files = fs.readdirSync(BACKUP_DIR)
    .filter(f => f.startsWith("leadguard-backup-") && f.endsWith(".sql"))
    .map(f => ({ name: f, time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime() }))
    .sort((a, b) => b.time - a.time);

  const maxAge = config.backup.retentionDays * 24 * 60 * 60 * 1000;
  const now = Date.now();

  for (const file of files) {
    if (now - file.time > maxAge) {
      fs.unlinkSync(path.join(BACKUP_DIR, file.name));
      console.log(`Deleted old backup: ${file.name}`);
    }
  }
}

function scheduleBackups() {
  if (!config.backup.enabled) return;
  console.log(`Scheduling backups every ${config.backup.intervalHours} hours`);
  cron.schedule(`0 */${config.backup.intervalHours} * * *`, backup);
}

module.exports = { backup, scheduleBackups };
