const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../static/app.js"), "utf8");

class Element {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.textContent = "";
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener() {}
  hasChildNodes() { return this.children.length > 0; }
  get text() { return [this.textContent, ...this.children.map(n => n.text)].join(" "); }
}

function load() {
  const document = { querySelector: () => new Element(), createElement: () => new Element() };
  const page = { document, window: new Element(), fetch: () => new Promise(() => {}) };
  vm.runInNewContext(script, page);
  return page;
}

test("limited view combines server availability with include and exclude tag filters", () => {
  const page = load();
  vm.runInContext('limited = true; statuses.add("ok"); filters.set(7, "has"); filters.set(8, "not")', page);
  const flat = { online: true, tags: [7] };
  assert.equal(page.matches(flat), true);
  assert.equal(page.matches({ ...flat, tags: [7, 8] }), false);
  assert.equal(page.matches({ ...flat, tags: [] }), false);
  assert.equal(page.matches({ ...flat, online: false }), false);
  assert.equal(page.matches({ ...flat, online: null }), false);
  vm.runInContext("statuses.clear(); filters.clear()", page);
  assert.equal(page.matches({ ...flat, online: null }), true);
  assert.equal(page.rowStatus({ online: false }), "offline");
  assert.equal(page.rowStatus({ online: null }), undefined);
  vm.runInContext("limited = false", page);
  assert.equal(page.rowStatus({ last: { status: "degraded" } }), "degraded");
});

test("offline details date the saved snapshot and distinguish identical device names", () => {
  const page = load();
  const parts = page.overviewParts({
    checks: [{ status: "offline", finished_at: "2026-01-03T10:00:00Z" }],
    overview_at: "2025-12-29T10:00:00Z",
    overview: {
      system: { upSince: "2024-06-05T05:10:00+02:00" },
      automations: { enabled: 0, lastDayErrors: 3, lastHourErrors: 1 },
      problems: ["12345678-a", "87654321-b"].map(id => ({ id, name: "RTC", message: "offline" })),
    },
  });
  assert.match(parts[0].text, /2025/);
  assert.ok(parts.some(p => p.className === "stale"));
  const text = parts.map(p => p.text).join(" ");
  assert.match(text, /2024/);
  const table = parts.find(p => p.className === "problems");
  const [first, second] = table.children[1].children;
  assert.equal(first.children[0].text, "RTC 12345678");
  assert.equal(second.children[0].text, "RTC 87654321");
  assert.equal(first.children[0].children[0].title, "12345678-a");
  assert.match(text, /3 1 u satu prije pregleda/);
  assert.doesNotMatch(text, /undefined|Invalid Date/);
});

test("details ignore late responses, defer history and keep the toggle on refresh", async () => {
  const page = load();
  const overview = new Element(), button = new Element(), history = new Element();
  const box = new Element();
  box.querySelector = s => ({ ".overview": overview, ".history-btn": button, ".check-history": history })[s];
  const render = id => page.renderDetails({ id: 1, last: { id } }, box);
  let release, tables = 0;
  page.historyTable = () => { tables++; return new Element(); };
  page.api = () => new Promise(resolve => { release = resolve; });
  const old = render(1);
  page.api = async () => ({ checks: [{ status: "empty" }], overview: null });
  await render(2);
  release({ checks: [{ status: "ok" }], overview: { system: { version: "obsolete" } } });
  await old;
  assert.doesNotMatch(overview.text, /obsolete/);
  assert.equal(tables, 0);
  button.onclick();
  assert.equal(tables, 1);
  await render(2);
  assert.equal(tables, 1);
  await render(3);
  assert.equal(tables, 2);
  assert.equal(button["aria-expanded"], "true");
  assert.equal(history.hidden, false);
  button.onclick();
  assert.equal(history.hidden, true);
});

test("activity separates enabled totals, runs and errors, preserving zeroes", () => {
  const page = load();
  const table = page.activityTable({
    automations: { enabled: 9, total: 13, lastDayRuns: 20, lastDayErrors: 0 },
    scenes: { enabled: 0, total: 21, lastDayRuns: 0, lastDayErrors: 2 },
  });
  const [a, s] = table.children[1].children;
  assert.equal(a.text.trim(), "Automatizacije 9 / 13 20 0");
  assert.equal(s.text.trim(), "Scene 0 / 21 0 2");
  assert.equal(a.children[2].dataset.label, "Pokretanja");
  assert.equal(s.children[3].className, "bad");
  assert.notEqual(a.children[3].className, "bad");
});

test("problem rows localize known messages, preserve others and count omitted problems", () => {
  const page = load();
  const parts = page.overviewParts({ checks: [{ status: "degraded" }], overview: {
    problems: [
      { name: "RTC", area: "devices", severity: "error", message: "device is offline (knx)" },
      { name: "Test", area: "other", severity: "warning", message: "Custom message" },
    ],
    moreProblems: 3,
  } });
  const [first, second] = parts.find(p => p.className === "problems").children[1].children;
  assert.match(first.text, /RTC Uređaji Uređaj je izvan mreže \(KNX\).*Greška/);
  assert.match(second.text, /Test other Custom message.*Upozorenje/);
  assert.match(parts.map(p => p.text).join(" "), /Problemi 5.*izvan popisa: 3/);
  assert.equal(page.offlineSummary(["RTC", "Test", "RTC"]), "RTC × 2, Test");
});
