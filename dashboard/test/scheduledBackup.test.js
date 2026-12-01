const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { DashboardDatabase } = require("../lib/storage/dashboardDatabase");
const { writeBackup, startScheduledBackups } = require("../lib/storage/scheduledBackup");

test("scheduled backups write readable copies and keep only the newest ones", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-scheduled-"));
  const database = new DashboardDatabase(path.join(directory, "dashboard.sqlite"));
  t.after(() => { database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const backups = path.join(directory, "backups");
  fs.mkdirSync(backups);
  fs.writeFileSync(path.join(backups, "notes.txt"), "keep me");
  for (let day = 1; day <= 4; day += 1) await writeBackup(database, backups, 2, new Date(Date.UTC(2026, 0, day)));
  const files = fs.readdirSync(backups).sort();
  assert.deepEqual(files, ["dashboard-2026-01-03-00-00-00.sqlite", "dashboard-2026-01-04-00-00-00.sqlite", "notes.txt"]);
  const copy = new DatabaseSync(path.join(backups, files[1]), { readOnly: true });
  assert.equal(copy.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  copy.close();
});

test("scheduled backups are off without a directory and reject an invalid count", () => {
  assert.equal(typeof startScheduledBackups({}, {}), "function");
  assert.throws(() => startScheduledBackups({}, { DASHBOARD_BACKUP_DIR: "x", DASHBOARD_BACKUP_KEEP: "0" }), /DASHBOARD_BACKUP_KEEP/);
});
