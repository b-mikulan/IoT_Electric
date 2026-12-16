const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const publicDirectory = path.join(__dirname, "../public");
const tick = () => new Promise(resolve => setImmediate(resolve));
const appAgent = "Mozilla/5.0 (Linux; Android 14) IoTElectricApp/1.0";

class Element {
  constructor(tag = "div") {
    this.tag = tag; this.children = []; this.listeners = {}; this.hidden = false; this.disabled = false;
    this.checked = false; this.value = ""; this.textContent = ""; this.attributes = {}; this.className = ""; this.classList = { toggle() {}, remove() {}, add() {} };
  }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  emit(type, props = {}) { for (const callback of this.listeners[type] || []) callback({ type, preventDefault() {}, ...props }); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { this.focused = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  all() { return this.children.flatMap(child => child instanceof Element ? [child, ...child.all()] : []); }
  text() { return [this.textContent, ...this.children.map(child => child instanceof Element ? child.text() : String(child))].join(" "); }
}

const ids = ["push-open", "push-dialog", "push-close", "push-form", "push-enabled", "push-all", "push-types", "push-priority",
  "push-normal", "push-devices", "push-test", "push-save", "push-status", "push-unconfigured"];

function pushUi({ userAgent = appAgent, settings, devices = [], fail, queue, testResult = { sent: 1, total: 2 } } = {}) {
  const nodes = new Map(ids.map(id => [id, new Element()]));
  const calls = [];
  const state = settings || { configured: true, filter: { enabled: true, types: [], maxPriority: null, notifyNormal: false }, devices, types: ["System alarm", "Lighting"] };
  const document = { getElementById: id => nodes.get(id) || null, createElement: tag => new Element(tag) };
  const fetch = async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET", headers: options.headers, body: options.body && JSON.parse(options.body) });
    if (queue && !options.method) return new Promise(resolve => queue.push(filter => resolve({ ok: true, status: 200, json: async () => ({ configured: true, filter, devices: [], types: [] }) })));
    if (fail === "hang" && !options.method) return new Promise(() => {});
    if (fail === "error" && !options.method) return { ok: false, status: 500, json: async () => ({}) };
    if (url === "/api/push/settings" && !options.method) return { ok: true, status: 200, json: async () => state };
    if (url === "/api/push/settings") return { ok: true, status: 200, json: async () => ({ filter: {} }) };
    if (url === "/api/push/test") return { ok: true, status: 200, json: async () => testResult };
    return { ok: true, status: 200, json: async () => ({ removed: true }) };
  };
  const context = vm.createContext({ IoTI18n: require("../public/shared/i18n"), document, navigator: { userAgent }, fetch, Date, Number, JSON });
  vm.runInContext(fs.readFileSync(path.join(publicDirectory, "shared/pushSettings.js"), "utf8"), context);
  return { el: id => nodes.get(`push-${id}`), calls };
}

test("push menu item only in the app", () => {
  assert.equal(pushUi().el("open").hidden, false);
  assert.equal(pushUi({ userAgent: "Mozilla/5.0 Chrome/120" }).el("open").hidden, true);
});

test("saving sends the filter shape", async () => {
  const { el, calls } = pushUi();
  el("open").emit("click");
  await tick();
  assert.equal(el("dialog").open, true);
  el("all").checked = false;
  const boxes = el("types").all().filter(node => node.tag === "input");
  assert.equal(boxes.length, 2);
  boxes.find(node => node.value === "Lighting").checked = true;
  el("priority").value = "9";
  el("normal").checked = false;
  el("enabled").checked = true;
  el("form").emit("submit");
  await tick();
  const post = calls.find(call => call.method === "POST");
  assert.equal(post.url, "/api/push/settings");
  assert.equal(post.headers["Content-Type"], "application/json");
  assert.deepEqual(post.body, { enabled: true, types: ["Lighting"], maxPriority: 9, notifyNormal: false });
});

test("all systems and an empty priority save as empty list and null", async () => {
  const { el, calls } = pushUi();
  el("open").emit("click");
  await tick();
  el("form").emit("submit");
  await tick();
  assert.deepEqual(calls.find(call => call.method === "POST").body, { enabled: true, types: [], maxPriority: null, notifyNormal: false });
});

test("save stays disabled while loading and after a failed load, and sends nothing", async () => {
  const pending = pushUi({ fail: "hang" });
  pending.el("open").emit("click");
  assert.equal(pending.el("save").disabled, true);
  pending.el("form").emit("submit");
  assert.equal(pending.calls.some(call => call.method === "POST"), false);
  const failed = pushUi({ fail: "error" });
  failed.el("open").emit("click");
  await tick();
  for (const id of ["enabled", "all", "priority", "normal", "test", "save"]) assert.equal(failed.el(id).disabled, true, id);
  failed.el("form").emit("submit");
  await tick();
  assert.equal(failed.calls.some(call => call.method === "POST"), false);
  assert.match(failed.el("status").textContent, /nije uspio/);
});

test("a superseded load is ignored even when it resolves last", async () => {
  const queue = [];
  const { el } = pushUi({ queue });
  el("open").emit("click");
  el("open").emit("click");
  const filter = priority => ({ enabled: true, types: [], maxPriority: priority, notifyNormal: false });
  queue[1](filter(5));
  await tick();
  queue[0](filter(99));
  await tick();
  assert.equal(el("priority").value, 5);
  assert.equal(el("save").disabled, false);
});

test("a successful load enables the controls", async () => {
  const { el } = pushUi();
  el("open").emit("click");
  await tick();
  for (const id of ["enabled", "all", "priority", "normal", "test", "save"]) assert.equal(el(id).disabled, false, id);
});

test("unconfigured server disables the form", async () => {
  const { el } = pushUi({ settings: { configured: false, filter: { enabled: false, types: [], maxPriority: null, notifyNormal: false }, devices: [], types: [] } });
  el("open").emit("click");
  await tick();
  assert.match(fs.readFileSync(path.join(publicDirectory, "partials/dialogs.html"), "utf8"), /id="push-unconfigured"[^>]*hidden>Push obavijesti nisu postavljene na serveru\./);
  assert.equal(el("unconfigured").hidden, false);
  for (const id of ["enabled", "all", "priority", "normal", "test", "save"]) assert.equal(el(id).disabled, true, id);
});

test("devices are listed as text, with a note when notifications are blocked, and removable", async () => {
  const { el, calls } = pushUi({ devices: [{ id: "abc", label: "<b>Moj</b>", notificationsAllowed: false, lastSeenAt: Date.now() - 2 * 3600_000 }] });
  el("open").emit("click");
  await tick();
  const row = el("devices").children[0];
  assert.match(row.text(), /<b>Moj<\/b>/);
  assert.match(row.text(), /Telefon nije dopustio obavijesti/);
  assert.match(row.text(), /prije 2 h/);
  row.all().find(node => node.tag === "button").emit("click");
  await tick();
  assert.deepEqual(calls.find(call => call.url.endsWith("/remove")).body, { id: "abc" });
});

test("the test notification reports how many phones got it", async () => {
  const { el, calls } = pushUi();
  el("open").emit("click");
  await tick();
  el("test").emit("click");
  await tick();
  assert.equal(calls.at(-1).url, "/api/push/test");
  assert.equal(el("status").textContent, "Poslano na 1 od 2 telefona.");
  for (const [testResult, message] of [
    [{ sent: 0, total: 2 }, "Poslano na 0 od 2 telefona."],
    [{ sent: 0, total: 0 }, "Probna obavijest nije poslana: nijedan telefon nije registriran."],
  ]) {
    const other = pushUi({ testResult });
    other.el("open").emit("click");
    await tick();
    other.el("test").emit("click");
    await tick();
    assert.equal(other.el("status").textContent, message);
  }
});

test("pages register the script and the sidebar entry", () => {
  // Only the main page loads pushSettings.js, so Moje postavke shows the entry only under its devices flag.
  const html = fs.readFileSync(path.join(publicDirectory, "pages/index.html"), "utf8");
  assert.match(html, /<script src="\/pushSettings\.js" defer><\/script>/);
  assert.match(html, /\{\{> sidebar devices\}\}/);
  assert.match(fs.readFileSync(path.join(publicDirectory, "partials/sidebar.html"), "utf8"), /\{\{#devices\}\}\s*<section id="my-settings-push-section"[^>]*>[\s\S]*?<button id="push-open"[\s\S]*?\{\{\/devices\}\}/);
  assert.match(fs.readFileSync(path.join(__dirname, "../lib/http/staticAssets.js"), "utf8"), /"pushSettings\.js"/);
  assert.match(fs.readFileSync(path.join(publicDirectory, "partials/dialogs.html"), "utf8"), /id="push-dialog"/);
});

function adminSystem(respond) {
  const nodes = new Map();
  const node = id => nodes.get(id) || nodes.set(id, new Element()).get(id);
  const requests = [];
  const noop = () => {};
  const context = vm.createContext({
    document: { getElementById: node, createElement: tag => new Element(tag), addEventListener: noop, dispatchEvent: noop, hidden: false },
    window: { addEventListener: noop, location: {} }, CustomEvent: class {}, EventSource: class { addEventListener() {} close() {} },
    setInterval: () => 0, clearInterval: noop, Date, Map, Promise, Number,
    IoTDashboardSettings: { create: () => ({ setSettings: noop, setPolling: noop, open: noop }) },
    IoTI18n: require("../public/shared/i18n"), IoTAdmin: { request: async (url, body) => { requests.push({ url, body }); return respond(url); } },
  });
  vm.runInContext(fs.readFileSync(path.join(publicDirectory, "admin/adminSystem.js"), "utf8"), context);
  return { node, requests };
}

test("admin lists phones per user and removes one by id", async () => {
  const devices = [{ id: "a1", username: "Ana", label: "Pixel", lastSeenAt: 0 }, { id: "a2", username: "Ana", label: "Galaxy", lastSeenAt: 0 }];
  const { node, requests } = adminSystem(url => { if (url === "/api/admin/push/devices") return { devices, configured: true, types: ["Fire"], filters: { Ana: { enabled: true, types: [], maxPriority: null, notifyNormal: false } } }; throw new Error("x"); });
  await tick();
  assert.equal(node("push").hidden, false);
  const [block] = node("admin-push-devices").children;
  assert.match(block.children[0].textContent, /Ana · telefona: 2/);
  block.all().find(item => item.tag === "button").emit("click");
  await tick();
  assert.equal(JSON.stringify(requests.find(call => call.url === "/api/push/devices/remove").body), JSON.stringify({ id: "a1" }));
});

test("admin shows no phone section when push is unavailable", async () => {
  const { node } = adminSystem(() => { throw new Error("503"); });
  await tick();
  assert.equal(node("push").hidden, true);
});

test("admin form posts the filter shape and a type box unchecks all systems", async () => {
  const devices = [{ id: "a1", username: "Ana", label: "Pixel", lastSeenAt: 0 }];
  const { node, requests } = adminSystem(url => ({ devices, configured: true, types: ["Fire"], filters: { Ana: { enabled: true, types: [], maxPriority: null, notifyNormal: true } } }));
  await tick();
  const [block] = node("admin-push-devices").children;
  const form = block.all().find(item => item.tag === "form");
  const byId = id => form.all().find(item => item.id === `admin-push-0-${id}`);
  form.emit("submit");
  await tick();
  const first = requests.find(call => call.url === "/api/admin/push/settings");
  assert.equal(JSON.stringify(first.body), JSON.stringify({ username: "Ana", enabled: true, types: [], maxPriority: null, notifyNormal: true }));
  const box = byId("type-0");
  box.checked = true;
  box.emit("change");
  assert.equal(byId("all").checked, false);
  form.emit("submit");
  await tick();
  assert.equal(JSON.stringify(requests.filter(call => call.url === "/api/admin/push/settings").at(-1).body.types), JSON.stringify(["Fire"]));
});
