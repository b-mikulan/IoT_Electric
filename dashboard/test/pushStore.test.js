const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { DashboardDatabase } = require("../lib/storage/dashboardDatabase");
const { PushStore, deviceId, sessionHash } = require("../lib/push/pushStore");

function open(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "push-store-"));
  const database = new DashboardDatabase(path.join(dir, "dashboard.sqlite"));
  t.after(() => { database.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { database, store: new PushStore(database), dir };
}
const reg = (store, token, username, session, now = 1000) =>
  store.registerDevice({ token, username, sessionHash: sessionHash(session), label: "Phone", notificationsAllowed: true, now });

test("register upserts by token and keeps registered_at", t => {
  const { store } = open(t);
  const { id } = reg(store, "tok", "ana", "s1", 1000);
  assert.equal(id, deviceId("tok"));
  assert.equal(id.length, 16);
  store.registerDevice({ token: "tok", username: "ana", sessionHash: sessionHash("s2"), label: "New", notificationsAllowed: false, now: 5000 });
  const [device, ...rest] = store.listDevices("ana");
  assert.equal(rest.length, 0);
  assert.equal(device.label, "New");
  assert.equal(device.notificationsAllowed, false);
  assert.equal(device.registeredAt, new Date(1000).toISOString());
  assert.equal(device.lastSeenAt, new Date(5000).toISOString());
  assert.deepEqual(store.tokensFor("ana"), ["tok"]);
});

test("a user keeps at most 10 phones, dropping the least recently seen", t => {
  const { store } = open(t);
  for (let i = 0; i < 10; i += 1) reg(store, `t${i}`, "ana", `s${i}`, 1000 + i);
  reg(store, "bob1", "bob", "b", 1);
  reg(store, "t0", "ana", "s0", 2000); // seen again: now the newest
  reg(store, "t10", "ana", "s10", 3000);
  assert.deepEqual(store.tokensFor("ana").sort(), ["t0", "t10", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"]);
  assert.deepEqual(store.tokensFor("bob"), ["bob1"]);
  // Ties on last-seen never evict the phone that is registering.
  for (let i = 11; i < 14; i += 1) reg(store, `t${i}`, "ana", `s${i}`, 1);
  assert.equal(store.tokensFor("ana").length, 10);
  assert.ok(store.tokensFor("ana").includes("t13"));
});

test("removeSession only removes that session", t => {
  const { store } = open(t);
  reg(store, "t1", "ana", "s1");
  reg(store, "t2", "ana", "s2");
  assert.equal(store.removeSession(sessionHash("s1")), 1);
  assert.deepEqual(store.tokensFor("ana"), ["t2"]);
});

test("removeDevice honours username; removeToken removes", t => {
  const { store } = open(t);
  const { id } = reg(store, "t1", "ana", "s1");
  assert.equal(store.removeDevice(id, "bob"), false);
  assert.equal(store.removeDevice(id, "ana"), true);
  reg(store, "t2", "ana", "s1");
  store.removeToken("t2");
  assert.equal(store.listDevices().length, 0);
});

test("renameUser moves devices and filter", t => {
  const { store } = open(t);
  reg(store, "t1", "ana", "s1");
  store.saveFilter("ana", { enabled: true, types: ["A"], maxPriority: 5, notifyNormal: true });
  store.renameUser("ana", "ani");
  assert.deepEqual(store.tokensFor("ani"), ["t1"]);
  assert.equal(store.tokensFor("ana").length, 0);
  assert.deepEqual(store.getFilter("ani"), { enabled: true, types: ["A"], maxPriority: 5, notifyNormal: true });
  assert.equal(store.getFilter("ana").enabled, false);
});

test("removeUser removes devices and filter", t => {
  const { store } = open(t);
  reg(store, "t1", "ana", "s1");
  store.saveFilter("ana", { enabled: true, types: [], maxPriority: null, notifyNormal: false });
  store.removeUser("ana");
  assert.equal(store.listDevices().length, 0);
  assert.deepEqual(store.getFilter("ana"), { enabled: false, types: [], maxPriority: null, notifyNormal: false });
});

test("removeDevicesOf removes only that user's devices and keeps the filter", t => {
  const { store } = open(t);
  const on = { enabled: true, types: [], maxPriority: null, notifyNormal: false };
  reg(store, "t1", "ana", "s1");
  reg(store, "t2", "bob", "s2");
  store.saveFilter("ana", on);
  store.removeDevicesOf("ana");
  assert.deepEqual(store.listDevices().map(device => device.username), ["bob"]);
  assert.deepEqual(store.getFilter("ana"), on);
});

test("subscribers lists only enabled users with devices", t => {
  const { store } = open(t);
  const on = { enabled: true, types: [], maxPriority: 10, notifyNormal: false };
  reg(store, "t1", "ana", "s1");
  reg(store, "t2", "bob", "s2");
  store.saveFilter("ana", on);
  store.saveFilter("cy", on);
  assert.deepEqual(store.subscribers(), [{ username: "ana", filter: on }]);
});

test("saving users keeps push rows", t => {
  const { database, store } = open(t);
  reg(store, "t1", "ana", "s1");
  store.saveFilter("ana", { enabled: true, types: [], maxPriority: null, notifyNormal: false });
  database.saveUsers([{ username: "ana", passwordHash: "x", roomIds: null, writeRoomIds: [] }]);
  assert.equal(store.listDevices().length, 1);
  assert.equal(store.getFilter("ana").enabled, true);
});

test("migrates a version 4 database", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "push-store-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "dashboard.sqlite");
  const schema = fs.readFileSync(path.join(__dirname, "../lib/storage/dashboardSchema.sql"), "utf8");
  const v4 = schema.slice(0, schema.indexOf("CREATE TABLE dashboard_push")).replace("user_version = 6", "user_version = 4");
  const raw = new DatabaseSync(file);
  raw.exec(v4);
  raw.close();
  const database = new DashboardDatabase(file);
  new PushStore(database).registerDevice({ token: "t", username: "ana", sessionHash: null, label: "", notificationsAllowed: true, now: 1 });
  database.close();
  const check = new DatabaseSync(file);
  assert.equal(check.prepare("PRAGMA user_version").get().user_version, 6);
  check.close();
});

test("migrates a version 5 database and keeps its phones", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "push-store-"));
  let database;
  t.after(() => { database?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const file = path.join(dir, "dashboard.sqlite");
  const schema = fs.readFileSync(path.join(__dirname, "../lib/storage/dashboardSchema.sql"), "utf8");
  const v5 = schema.replace("user_version = 6", "user_version = 5").replace(/,\r?\n\s*origin TEXT[^\r\n]*/, "");
  const raw = new DatabaseSync(file);
  raw.exec(v5);
  raw.prepare("INSERT INTO dashboard_push_devices (token, username, label, registered_at, last_seen_at) VALUES ('old', 'ana', '', 'x', 'x')").run();
  raw.close();
  database = new DashboardDatabase(file);
  const store = new PushStore(database);
  assert.equal(store.originFor("ana", "old"), "");
  store.registerDevice({ token: "new", username: "ana", origin: "https://iot.example" });
  assert.equal(store.originFor("ana", "new"), "https://iot.example");
  assert.equal(store.originFor("ivo", "new"), null);
});
