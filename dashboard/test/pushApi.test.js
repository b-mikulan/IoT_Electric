const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createRuntime } = require("../server");

// A stand-in middleware so no test reaches a real controller.
async function fakeMiddleware(t) {
  const calls = [];
  const state = { typesFail: false };
  const server = http.createServer((request, response) => {
    calls.push(request.url);
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/alarm-event-types" && state.typesFail) { response.statusCode = 500; return response.end("{}"); }
    if (request.url === "/api/alarm-event-types") return response.end(JSON.stringify({ GetAlarmEventTypesTypes: { Type: ["Alarm", "Kvar"] } }));
    response.statusCode = 404;
    return response.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, state };
}

async function startDashboard(t, env = {}) {
  const middleware = await fakeMiddleware(t);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dashboard-push-api-"));
  const runtime = createRuntime({
    WIDGETS_JSON: "[]", DASHBOARD_USERS_FILE: path.join(directory, "users.json"),
    DASHBOARD_ADMIN_USER: "admin", DASHBOARD_ADMIN_PASSWORD: "test-admin",
    DASHBOARD_LOGIN_USER: "operator", DASHBOARD_LOGIN_PASSWORD: "test-operator",
    MIDDLEWARE_URL: middleware.url, MIDDLEWARE_USER: "iot-electric", MIDDLEWARE_PASSWORD: "secret",
    DEMO_MODE: "false", ...env,
  }, { databaseFile: path.join(directory, "dashboard.sqlite") });
  const server = runtime.app.listen(0, "127.0.0.1");
  t.after(async () => {
    runtime.poller.stop();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    runtime.database.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const request = (url, options = {}) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { redirect: "manual", ...options });
  const login = async (username, password) => {
    const response = await request("/login", { method: "POST", body: new URLSearchParams({ username, password }) });
    assert.equal(response.status, 303);
    return { cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  // No Sec-Fetch-Site header: the shape of a native app request.
  const post = (url, body, auth) => request(url, {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const get = async (url, auth) => {
    const response = await request(url, { headers: auth });
    assert.equal(response.status, 200, url);
    return response.json();
  };
  const register = async (auth, token, label = "Telefon") => {
    const response = await post("/api/push/devices", { token, label, notificationsAllowed: true }, auth);
    assert.equal(response.status, 200);
    return (await response.json()).id;
  };
  return { request, login, post, get, register, middleware, runtime };
}

test("push device registration without Sec-Fetch-Site never returns the token", async t => {
  const { login, post, get, register } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  const token = "fcm-token-" + "x".repeat(200);
  const id = await register(operator, token, "Pixel");
  assert.match(id, /^[0-9a-f]{16}$/);

  const response = await post("/api/push/devices", { token: "", label: "x", notificationsAllowed: true }, operator);
  assert.equal(response.status, 400);
  assert.equal((await post("/api/push/devices", { token: "t".repeat(4097), label: "x", notificationsAllowed: true }, operator)).status, 400);
  assert.equal((await post("/api/push/devices", { token: "t", label: "x".repeat(129), notificationsAllowed: true }, operator)).status, 400);
  assert.equal((await post("/api/push/devices", { token: "t", label: "x", notificationsAllowed: "yes" }, operator)).status, 400);

  const settings = await get("/api/push/settings", operator);
  assert.equal(settings.configured, false);
  assert.deepEqual(settings.filter, { enabled: false, types: [], maxPriority: null, notifyNormal: false });
  assert.deepEqual(settings.types, ["Alarm", "Kvar"]);
  assert.equal(settings.devices.length, 1);
  assert.equal(settings.devices[0].id, id);
  assert.equal(settings.devices[0].label, "Pixel");
  assert.equal(Object.hasOwn(settings.devices[0], "token"), false);
  assert.doesNotMatch(JSON.stringify(settings), /fcm-token-/);
});

test("push settings validation rejects invalid filters and stores valid ones", async t => {
  const { login, post, get, middleware } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  const valid = { enabled: true, types: ["Alarm"], maxPriority: 500, notifyNormal: true };

  assert.deepEqual((await get("/api/push/settings", operator)).types, ["Alarm", "Kvar"]);
  await get("/api/push/settings", operator);
  assert.equal(middleware.calls.filter(url => url === "/api/alarm-event-types").length, 1, "types are cached");

  for (const body of [
    { ...valid, maxPriority: 1001 }, { ...valid, maxPriority: -1 }, { ...valid, maxPriority: 1.5 },
    { ...valid, types: ["Nema"] }, { ...valid, types: "Alarm" }, { ...valid, types: Array(101).fill("Alarm") },
    { ...valid, enabled: "true" }, { ...valid, notifyNormal: 1 },
  ]) assert.equal((await post("/api/push/settings", body, operator)).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal((await get("/api/push/settings", operator)).filter.enabled, false);

  const saved = await post("/api/push/settings", valid, operator);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { filter: valid });
  assert.deepEqual((await get("/api/push/settings", operator)).filter, valid);
  const all = { ...valid, types: [], maxPriority: null };
  assert.equal((await post("/api/push/settings", all, operator)).status, 200);
  assert.deepEqual((await get("/api/push/settings", operator)).filter, all);
});

test("unknown alarm types are not cached and do not restrict the filter", async t => {
  const { login, post, get, middleware } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  middleware.state.typesFail = true;
  assert.deepEqual((await get("/api/push/settings", operator)).types, []);
  const types = Array.from({ length: 100 }, (_, index) => `${index}`.padEnd(128, "č"));
  const largest = { enabled: true, types, maxPriority: null, notifyNormal: false };
  assert.equal((await post("/api/push/settings", largest, operator)).status, 200);

  middleware.state.typesFail = false;
  assert.deepEqual((await get("/api/push/settings", operator)).types, ["Alarm", "Kvar"]);
  assert.equal((await post("/api/push/settings", { ...largest, types: ["Nema"] }, operator)).status, 400);
});

test("a saved alarm type the controller no longer reports can still be saved", async t => {
  const { login, post, get, middleware } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  middleware.state.typesFail = true;
  await get("/api/push/settings", operator);
  const stale = { enabled: true, types: ["Dizalica topline"], maxPriority: null, notifyNormal: false };
  assert.equal((await post("/api/push/settings", stale, operator)).status, 200);

  middleware.state.typesFail = false;
  assert.deepEqual((await get("/api/push/settings", operator)).types, ["Alarm", "Kvar"]);
  const off = { ...stale, enabled: false, types: ["Dizalica topline", "Alarm"] };
  assert.equal((await post("/api/push/settings", off, operator)).status, 200);
  assert.deepEqual((await get("/api/push/settings", operator)).filter, off);
  assert.equal((await post("/api/push/settings", { ...off, types: ["Nema"] }, operator)).status, 400);
  const admin = await login("admin", "test-admin");
  assert.equal((await post("/api/push/settings", stale, admin)).status, 400, "only the user's own saved types are accepted");
});

test("logout removes only that session's phone", async t => {
  const { request, login, get, register } = await startDashboard(t);
  const admin = await login("admin", "test-admin");
  const first = await login("operator", "test-operator");
  const second = await login("operator", "test-operator");
  await register(first, "token-first");
  const kept = await register(second, "token-second");

  const logout = await request("/logout", { method: "POST", headers: first });
  assert.equal(logout.status, 303);
  assert.deepEqual((await get("/api/push/settings", second)).devices.map(device => device.id), [kept]);
  assert.equal((await get("/api/admin/push/devices", admin)).devices.length, 1);
});

test("admin revoke removes phones, admin save keeps them", async t => {
  const { request, login, post, get, register } = await startDashboard(t);
  const admin = await login("admin", "test-admin");
  const operator = await login("operator", "test-operator");
  await register(operator, "token-operator");
  const adminPhone = await register(admin, "token-admin");
  const filter = { enabled: true, types: ["Kvar"], maxPriority: 20, notifyNormal: true };
  await get("/api/push/settings", operator);
  assert.equal((await post("/api/push/settings", filter, operator)).status, 200);
  const devices = async () => (await get("/api/admin/push/devices", admin)).devices;
  assert.equal((await request("/api/admin/push/devices", { headers: operator })).status, 403);

  const saved = await post("/api/admin/users", { previousUsername: "operator", username: "operator", password: "", roomIds: null }, admin);
  assert.equal(saved.status, 200);
  assert.deepEqual((await devices()).map(device => device.username).sort(), ["admin", "operator"]);

  const revoked = await post("/api/admin/users/revoke", { username: "operator" }, admin);
  assert.equal(revoked.status, 200);
  assert.deepEqual((await devices()).map(device => device.id), [adminPhone]);

  const again = await login("operator", "test-operator");
  assert.deepEqual((await get("/api/push/settings", again)).filter, filter, "revoke keeps the filter");
  await register(again, "token-operator-2");
  assert.equal((await post("/api/admin/users/delete", { username: "operator" }, admin)).status, 204);
  assert.deepEqual((await devices()).map(device => device.id), [adminPhone]);
});

test("deleting an account fails as a whole when its phones cannot be removed", async t => {
  const { login, post, get, register, runtime } = await startDashboard(t);
  const admin = await login("admin", "test-admin");
  const operator = await login("operator", "test-operator");
  const phone = await register(operator, "token-operator");
  const removeUser = runtime.push.store.removeUser;
  runtime.push.store.removeUser = () => { throw new Error("fixture failure"); };
  assert.equal((await post("/api/admin/users/delete", { username: "operator" }, admin)).status, 500);
  runtime.push.store.removeUser = removeUser;
  assert.deepEqual((await get("/api/admin/push/devices", admin)).devices.map(device => device.id), [phone]);
  assert.ok((await get("/api/admin/users", admin)).users.some(user => user.username === "operator"), "the account stays");
  assert.equal((await post("/api/admin/users/delete", { username: "operator" }, admin)).status, 204);
  assert.deepEqual((await get("/api/admin/push/devices", admin)).devices, []);
});

test("rename moves phones", async t => {
  const { login, post, get, register } = await startDashboard(t);
  const admin = await login("admin", "test-admin");
  const operator = await login("operator", "test-operator");
  const id = await register(operator, "token-operator");
  const filter = { enabled: true, types: [], maxPriority: null, notifyNormal: false };
  assert.equal((await post("/api/push/settings", filter, operator)).status, 200);

  const renamed = await post("/api/admin/users", { previousUsername: "operator", username: "dispecer", password: "", roomIds: null }, admin);
  assert.equal(renamed.status, 200);
  assert.deepEqual((await get("/api/admin/push/devices", admin)).devices.map(device => [device.id, device.username]), [[id, "dispecer"]]);
  const renamedUser = await login("dispecer", "test-operator");
  assert.deepEqual((await get("/api/push/settings", renamedUser)).filter, filter);
});

test("push routes stay available during a catalog scan", async t => {
  const { request, login, post, get, runtime } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  Object.defineProperty(runtime.buildingScan, "busy", { value: true, configurable: true });
  assert.equal((await post("/api/alarms/query", {}, operator)).status, 409, "the scan gate still holds controller work");
  assert.equal((await post("/api/push/devices", { token: "t-scan", label: "x", notificationsAllowed: true }, operator)).status, 200);
  const filter = { enabled: true, types: [], maxPriority: null, notifyNormal: false };
  assert.equal((await post("/api/push/settings", filter, operator)).status, 200);
  const settings = await get("/api/push/settings", operator);
  assert.deepEqual(settings.types, []);
  assert.equal(settings.devices.length, 1);
  assert.equal((await request("/api/push/test", { method: "POST", headers: { ...operator, "Content-Type": "application/json" }, body: "{}" })).status, 503);
});

test("admin push routes stay available during a catalog scan", async t => {
  const { login, post, get, runtime } = await startDashboard(t);
  const admin = await login("admin", "test-admin");
  Object.defineProperty(runtime.buildingScan, "busy", { value: true, configurable: true });
  assert.equal((await post("/api/alarms/query", {}, admin)).status, 409, "the scan gate still holds controller work");
  assert.deepEqual((await get("/api/admin/push/devices", admin)).filters, {});
  const filter = { enabled: true, types: [], maxPriority: null, notifyNormal: false };
  assert.equal((await post("/api/admin/push/settings", { username: "operator", ...filter }, admin)).status, 200);
  assert.equal((await post("/api/admin/push/test", { username: "operator" }, admin)).status, 503);
});

test("user cannot remove another user's phone", async t => {
  const { login, post, get, register } = await startDashboard(t);
  const admin = await login("admin", "test-admin");
  const operator = await login("operator", "test-operator");
  const adminPhone = await register(admin, "token-admin");
  const operatorPhone = await register(operator, "token-operator");
  const devices = async () => (await get("/api/admin/push/devices", admin)).devices.map(device => device.id).sort();

  const denied = await post("/api/push/devices/remove", { id: adminPhone }, operator);
  assert.equal(denied.status, 404);
  assert.deepEqual(await devices(), [adminPhone, operatorPhone].sort());

  const own = await post("/api/push/devices/remove", { id: operatorPhone }, operator);
  assert.equal(own.status, 200);
  assert.deepEqual(await own.json(), { removed: true });
  const operatorAgain = await register(operator, "token-operator-2");
  assert.equal((await post("/api/push/devices/remove", { id: operatorAgain }, admin)).status, 200);
  assert.deepEqual(await devices(), [adminPhone]);
  assert.equal((await post("/api/push/devices/remove", { id: operatorAgain }, admin)).status, 404);
});

test("push routes answer 503 when FCM is not configured", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  const { login, post, get, runtime } = await startDashboard(t, { DASHBOARD_FCM_CREDENTIALS_FILE: path.join(os.tmpdir(), "missing-fcm-key.json") });
  assert.equal(runtime.push.configured, false);
  assert.equal(runtime.push.watcher, undefined);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /Alarm push notifications are off/);
  const operator = await login("operator", "test-operator");
  const test503 = await post("/api/push/test", {}, operator);
  assert.equal(test503.status, 503);
  assert.equal((await test503.json()).code, "PUSH_NOT_CONFIGURED");
  const filter = { enabled: true, types: [], maxPriority: 10, notifyNormal: false };
  assert.equal((await post("/api/push/settings", filter, operator)).status, 200);
  assert.deepEqual((await get("/api/push/settings", operator)).filter, filter);
});

test("push routes answer 503 without a push store in demo mode", async t => {
  const { request, login, post } = await startDashboard(t, { DEMO_MODE: "true" });
  const operator = await login("operator", "test-operator");
  for (const response of [
    await request("/api/push/settings", { headers: operator }),
    await post("/api/push/devices", { token: "t", label: "x", notificationsAllowed: true }, operator),
  ]) {
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "PUSH_NOT_CONFIGURED");
  }
});

test("configured push builds the alarm watcher but createRuntime starts no timers", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dashboard-push-key-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const keyFile = path.join(directory, "fcm.json");
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  await fs.writeFile(keyFile, JSON.stringify({ project_id: "test", client_email: "test@example.invalid", private_key: privateKey }));
  const { runtime } = await startDashboard(t, { DASHBOARD_FCM_CREDENTIALS_FILE: keyFile, DASHBOARD_PUSH_ALARM_INTERVAL_MS: "20000" });
  assert.equal(runtime.push.configured, true);
  assert.equal(runtime.push.watcher.intervalMs, 20000);
  assert.equal(runtime.push.watcher.stopped, true);
  assert.equal(runtime.push.watcher.controllerWork, runtime.app.locals.controllerWork);
  assert.equal(runtime.push.watcher.isActive(), false);
});

test("admin test route sends to the named user when push is configured", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dashboard-push-key-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const keyFile = path.join(directory, "fcm.json");
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  await fs.writeFile(keyFile, JSON.stringify({ project_id: "test", client_email: "test@example.invalid", private_key: privateKey }));
  const { runtime, login, post } = await startDashboard(t, { DASHBOARD_FCM_CREDENTIALS_FILE: keyFile });
  const sendTest = t.mock.method(runtime.push.dispatcher, "sendTest", async () => ({ sent: 1, total: 1 }));
  const admin = await login("admin", "test-admin");
  const response = await post("/api/admin/push/test", { username: "operator" }, admin);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: 1, total: 1 });
  assert.deepEqual(sendTest.mock.calls.map(call => call.arguments), [["operator"]]);
});

test("a restart drops the phones and filters of accounts that no longer exist", async t => {
  const middleware = await fakeMiddleware(t);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dashboard-push-prune-"));
  let second;
  t.after(() => { second?.database.close(); return fs.rm(directory, { recursive: true, force: true }); });
  const start = admin => createRuntime({
    WIDGETS_JSON: "[]", DASHBOARD_USERS_FILE: path.join(directory, "users.json"),
    DASHBOARD_ADMIN_USER: admin, DASHBOARD_ADMIN_PASSWORD: "test-admin",
    DASHBOARD_LOGIN_USER: "operator", DASHBOARD_LOGIN_PASSWORD: "test-operator",
    MIDDLEWARE_URL: middleware.url, MIDDLEWARE_USER: "iot-electric", MIDDLEWARE_PASSWORD: "secret", DEMO_MODE: "false",
  }, { databaseFile: path.join(directory, "dashboard.sqlite") });
  const filter = { enabled: true, types: [], maxPriority: null, notifyNormal: false };

  const first = start("admin");
  for (const username of ["admin", "operator"]) {
    first.push.store.registerDevice({ token: `token-${username}`, username });
    first.push.store.saveFilter(username, filter);
  }
  first.push.store.saveFilter("chief", filter); // the next admin, a filter without a phone
  first.database.close();

  second = start("chief");
  assert.deepEqual(second.push.store.listDevices().map(device => device.username), ["operator"]);
  assert.deepEqual(second.push.store.subscribers().map(s => s.username), ["operator"]);
  assert.equal(second.push.store.getFilter("admin").enabled, false);
  assert.equal(second.push.store.getFilter("chief").enabled, true);
});

test("an unusable FCM key leaves push unconfigured", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dashboard-push-key-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const keyFile = path.join(directory, "fcm.json");
  await fs.writeFile(keyFile, JSON.stringify({ project_id: "test", client_email: "test@example.invalid", private_key: "not-a-real-key" }));
  const { runtime } = await startDashboard(t, { DASHBOARD_FCM_CREDENTIALS_FILE: keyFile });
  assert.equal(runtime.push.configured, false);
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(warn.mock.calls[0].arguments[0], /not-a-real-key/);
});

test("admin reads and saves another user's push filter", async t => {
  const { login, post, get, register } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  const admin = await login("admin", "test-admin");
  await register(operator, "tok-op", "Pixel");
  const list = await get("/api/admin/push/devices", admin);
  assert.deepEqual(list.types, ["Alarm", "Kvar"]);
  assert.equal(list.configured, false);
  assert.deepEqual(list.filters, { operator: { enabled: false, types: [], maxPriority: null, notifyNormal: false } });
  const filter = { enabled: true, types: ["Kvar"], maxPriority: 50, notifyNormal: true };
  const saved = await post("/api/admin/push/settings", { username: "operator", ...filter }, admin);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { filter });
  assert.deepEqual((await get("/api/push/settings", operator)).filter, filter, "the user sees the admin's change");
  assert.equal((await post("/api/admin/push/settings", { username: "operator", ...filter, maxPriority: 1001 }, admin)).status, 400);
  const gone = await post("/api/admin/push/settings", { username: "nema", ...filter }, admin);
  assert.equal(gone.status, 404);
  assert.equal((await gone.json()).error, "Korisnik više ne postoji.");
});

test("admin push routes are admin only", async t => {
  const { login, post, request } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  assert.equal((await request("/api/admin/push/devices", { headers: operator })).status, 403);
  assert.equal((await post("/api/admin/push/settings", { username: "operator", enabled: true, types: [], maxPriority: null, notifyNormal: false }, operator)).status, 403);
  assert.equal((await post("/api/admin/push/test", { username: "operator" }, operator)).status, 403);
});

test("admin save accepts the target user's stale types, not the admin's", async t => {
  const { login, post, get, middleware } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  const admin = await login("admin", "test-admin");
  middleware.state.typesFail = true;
  await get("/api/push/settings", operator);
  const base = { enabled: true, maxPriority: null, notifyNormal: false };
  assert.equal((await post("/api/push/settings", { ...base, types: ["Dizalica topline"] }, operator)).status, 200);
  assert.equal((await post("/api/push/settings", { ...base, types: ["Samo admin"] }, admin)).status, 200);

  middleware.state.typesFail = false;
  assert.deepEqual((await get("/api/push/settings", operator)).types, ["Alarm", "Kvar"]);
  const stale = await post("/api/admin/push/settings", { username: "operator", ...base, types: ["Dizalica topline", "Alarm"] }, admin);
  assert.equal(stale.status, 200);
  const adminOnly = await post("/api/admin/push/settings", { username: "operator", ...base, types: ["Samo admin"] }, admin);
  assert.equal(adminOnly.status, 400);
});

test("admin push test answers 503 without FCM and 404 for an unknown user", async t => {
  t.mock.method(console, "warn", () => {});
  const { login, post, get } = await startDashboard(t, { DASHBOARD_FCM_CREDENTIALS_FILE: path.join(os.tmpdir(), "missing-fcm-key.json") });
  const admin = await login("admin", "test-admin");
  const off = await post("/api/admin/push/test", { username: "operator" }, admin);
  assert.equal(off.status, 503);
  assert.equal((await off.json()).code, "PUSH_NOT_CONFIGURED");
  assert.equal((await post("/api/admin/push/test", { username: "nema" }, admin)).status, 404);
  assert.equal((await post("/api/admin/push/test", {}, admin)).status, 404);
  const filter = { enabled: true, types: [], maxPriority: 10, notifyNormal: false };
  assert.equal((await post("/api/admin/push/settings", { username: "operator", ...filter }, admin)).status, 200);
  assert.deepEqual((await get("/api/admin/push/devices", admin)).configured, false);
});

test("admin push routes answer 503 without a push store in demo mode", async t => {
  const { request, login, post } = await startDashboard(t, { DEMO_MODE: "true" });
  const admin = await login("admin", "test-admin");
  const filter = { username: "operator", enabled: true, types: [], maxPriority: null, notifyNormal: false };
  for (const response of [
    await request("/api/admin/push/devices", { headers: admin }),
    await post("/api/admin/push/settings", filter, admin),
    await post("/api/admin/push/test", { username: "operator" }, admin),
  ]) {
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "PUSH_NOT_CONFIGURED");
  }
});

test("a phone may name the server address it uses; anything else is refused", async t => {
  const { login, post, runtime } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  const device = origin => ({ token: "tok", label: "Pixel", notificationsAllowed: true, origin });
  assert.equal((await post("/api/push/devices", device("https://iot.example:3001"), operator)).status, 200);
  assert.equal(runtime.push.store.originFor("operator", "tok"), "https://iot.example:3001");
  for (const bad of ["https://iot.example/path", "javascript:alert(1)", 5, "https://" + "x".repeat(300)]) {
    assert.equal((await post("/api/push/devices", device(bad), operator)).status, 400, String(bad));
  }
  assert.equal((await post("/api/push/devices", { token: "old", label: "Pixel", notificationsAllowed: true }, operator)).status, 200);
  assert.equal(runtime.push.store.originFor("operator", "old"), "");
});
