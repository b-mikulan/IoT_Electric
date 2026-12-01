const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const shell = require("../www/shell");

const www = path.join(__dirname, "..", "www");

test("početni ekran nudi dashboard, Bluetooth, NFC i postavke tim redom", () => {
  assert.deepEqual(shell.modules.map(m => m.id), ["dashboard", "ble", "nfc", "settings"]);
});

test("svaki modul osim dashboarda vodi na postojeću stranicu", () => {
  for (const module of shell.modules) {
    const href = shell.moduleHref(module);
    if (module.id === "dashboard") {
      assert.equal(href, "", "dashboard se otvara iz koda, na spremljenom serveru");
      continue;
    }
    const file = href.split("?")[0];
    assert.ok(fs.existsSync(path.join(www, file)), `${module.id} → ${href}`);
  }
});

test("Bluetooth i NFC su zasad privremeni moduli", () => {
  assert.equal(shell.moduleHref(shell.findModule("ble")), "module.html?id=ble");
  assert.equal(shell.moduleHref(shell.findModule("nfc")), "module.html?id=nfc");
  assert.equal(shell.findModule("nepostoji"), null);
});

test("hostOf prikazuje host s portom", () => {
  assert.equal(shell.hostOf("http://192.168.1.60:3201"), "192.168.1.60:3201");
  assert.equal(shell.hostOf("https://bms.firma.hr"), "bms.firma.hr");
});

test("checkServer vraća prazan tekst kad server odgovori 200", async () => {
  const calls = [];
  globalThis.Capacitor = { Plugins: { CapacitorHttp: { get: async options => { calls.push(options.url); return { status: 200, data: { status: "ok", source: "live" } }; } } } };
  try {
    assert.equal(await shell.checkServer("https://bms.firma.hr"), "");
    assert.deepEqual(calls, ["https://bms.firma.hr/health"]);
    globalThis.Capacitor.Plugins.CapacitorHttp.get = async () => ({ status: 200, data: { status: "ok" } });
    assert.match(await shell.checkServer("http://bms.firma.hr:3000"), /middleware/);
    globalThis.Capacitor.Plugins.CapacitorHttp.get = async () => ({ status: 503 });
    assert.match(await shell.checkServer("https://bms.firma.hr"), /HTTP 503/);
    globalThis.Capacitor.Plugins.CapacitorHttp.get = async () => { throw new Error("timeout"); };
    assert.match(await shell.checkServer("https://bms.firma.hr"), /timeout/);
  } finally {
    delete globalThis.Capacitor;
  }
});

test("stranice aplikacije vraćaju na početni ekran", () => {
  for (const page of ["connect.html", "module.html", "settings.html", "offline.html"]) {
    const html = fs.readFileSync(path.join(www, page), "utf8");
    assert.match(html, /<a class="app-back" href="index.html">← Početna<\/a>/, page);
  }
});
