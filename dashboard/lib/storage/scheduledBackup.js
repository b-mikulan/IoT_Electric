const fs = require("node:fs");
const path = require("node:path");

const DAY_MS = 24 * 60 * 60 * 1000;
const NAME = /^dashboard-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.sqlite$/;

// Writes a consistent copy of the database into `directory`, then keeps the newest `keep` copies.
async function writeBackup(database, directory, keep, now = new Date()) {
  fs.mkdirSync(directory, { recursive: true });
  const name = `dashboard-${now.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.sqlite`;
  const partial = path.join(directory, `${name}.partial`);
  try {
    await database.backup(partial);
    fs.chmodSync(partial, 0o600);
    fs.renameSync(partial, path.join(directory, name));
  } finally {
    fs.rmSync(partial, { force: true });
  }
  // Timestamped names sort chronologically.
  const old = fs.readdirSync(directory).filter(file => NAME.test(file)).sort().slice(0, -keep);
  for (const file of old) fs.rmSync(path.join(directory, file), { force: true });
  return name;
}

// One copy at startup and one every 24 hours. Returns a function that stops the schedule.
function startScheduledBackups(database, env, log = console) {
  const directory = env.DASHBOARD_BACKUP_DIR?.trim();
  if (!database || !directory) return () => {};
  const keep = Number(env.DASHBOARD_BACKUP_KEEP || 14);
  if (!Number.isInteger(keep) || keep < 1 || keep > 1000) throw new Error("DASHBOARD_BACKUP_KEEP must be a whole number from 1 to 1000.");
  const run = () => writeBackup(database, directory, keep)
    .then(name => log.log(`Database backup written: ${name}`))
    .catch(error => log.error(`Database backup failed: ${error.message}`));
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { writeBackup, startScheduledBackups };
