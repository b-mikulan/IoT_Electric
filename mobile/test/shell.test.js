const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const shell = require("../www/shell");

const www = path.join(__dirname, "..", "www");
const read = name => fs.readFileSync(path.join(www, name), "utf8");

test("početni ekran nudi dashboard, Bluetooth, NFC i postavke tim redom", () => {
  assert.deepEqual(shell.modules.map(m => m.id), ["dashboard", "ble", "nfc", "settings"]);
});

test("svaki modul osim dashboarda vodi na postojeću stranicu i ima ikonu", () => {
  for (const module of shell.modules) {
    assert.match(shell.iconSvg(module.id), /<path d="/, `${module.id} ima ikonu`);
    const href = shell.moduleHref(module);
    if (module.id === "dashboard") {
      assert.equal(href, "", "dashboard se otvara iz koda, na spremljenom serveru");
      continue;
    }
    assert.ok(fs.existsSync(path.join(www, href.split("?")[0])), `${module.id} → ${href}`);
  }
});

test("Bluetooth i NFC su vidljivi i označeni kao moduli u pripremi", () => {
  const preparing = shell.modules.filter(m => m.preparing).map(m => m.id);
  assert.deepEqual(preparing, ["ble", "nfc"]);
  assert.equal(shell.moduleHref(shell.findModule("ble")), "module.html?id=ble");
  assert.equal(shell.findModule("nepostoji"), null);
  assert.match(read("home.js"), /U pripremi/);
});

test("početni ekran ne prikazuje tehničke oznake", () => {
  const home = read("home.js") + read("index.html");
  assert.doesNotMatch(home, /"web"|"modul"|PLC|⚙/);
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

test("naziv instalacije se sprema skraćen, a prazan se briše", async () => {
  const store = new Map();
  globalThis.Capacitor = { Plugins: { Preferences: {
    get: async ({ key }) => ({ value: store.get(key) ?? null }),
    set: async ({ key, value }) => { store.set(key, value); },
    remove: async ({ key }) => { store.delete(key); },
  } } };
  try {
    assert.equal(await shell.saveLabel("  Zgrada Savska 12  "), "Zgrada Savska 12");
    assert.equal(await shell.savedLabel(), "Zgrada Savska 12");
    await shell.saveLabel("   ");
    assert.equal(await shell.savedLabel(), "");
    await shell.saveLabel("x".repeat(80));
    assert.equal((await shell.savedLabel()).length, 60);
    await shell.saveServer("https://bms.firma.hr");
    await shell.saveLabel("Zgrada Savska 12");
    await shell.saveServer("https://bms.firma.hr");
    assert.equal(await shell.savedLabel(), "Zgrada Savska 12", "isti server zadržava naziv");
    await shell.saveServer("http://192.168.1.20:3001");
    assert.equal(await shell.savedLabel(), "", "drugi server ne nasljeđuje naziv stare instalacije");
    await shell.saveLabel("Zgrada Ilica 5");
    await shell.forgetServer();
    assert.equal(await shell.savedServer(), "");
    assert.equal(await shell.savedLabel(), "", "zaboravljeni server briše i naziv");
  } finally {
    delete globalThis.Capacitor;
  }
});

test("tema ide kroz nativni AppTheme plugin i prihvaća samo poznate izbore", async () => {
  const sent = [];
  globalThis.Capacitor = { Plugins: { AppTheme: { get: async () => ({ choice: "dark" }), set: async options => { sent.push(options.choice); } } } };
  try {
    assert.equal(await shell.savedTheme(), "dark");
    await shell.saveTheme("light");
    await shell.saveTheme("ljubičasta");
    assert.deepEqual(sent, ["light"]);
  } finally {
    delete globalThis.Capacitor;
  }
  assert.equal(await shell.savedTheme(), "system", "bez plugina vrijedi tema sustava");
});

test("zaboravljanje servera traži potvrdu", () => {
  assert.match(read("settings.js"), /confirm\(/);
});

test("stranice aplikacije vraćaju na početni ekran", () => {
  for (const page of ["connect.html", "module.html", "settings.html", "offline.html"]) {
    assert.match(read(page), /<a class="app-back" href="index.html" aria-label="Natrag na početnu">/, page);
  }
});

test("stranice nemaju oznake velikim slovima ni stari stylesheet", () => {
  for (const page of ["index.html", "connect.html", "module.html", "settings.html", "offline.html"]) {
    const html = read(page);
    assert.doesNotMatch(html, /class="eyebrow"/, page);
    assert.match(html, /href="shell.css"/, page);
  }
  assert.doesNotMatch(read("shell.css"), /text-transform:\s*uppercase/);
});

test("Barlow je spakiran s licencom i latin-ext slovima", () => {
  const css = read("shell.css");
  for (const weight of [500, 600, 700]) {
    for (const subset of ["latin", "latin-ext"]) {
      const file = `fonts/barlow-${subset}-${weight}-normal.woff2`;
      assert.ok(fs.existsSync(path.join(www, file)), file);
      assert.ok(css.includes(file), `shell.css učitava ${file}`);
    }
  }
  assert.ok(fs.existsSync(path.join(www, "fonts/OFL.txt")));
});
