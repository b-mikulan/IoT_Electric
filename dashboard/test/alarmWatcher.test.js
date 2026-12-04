const test = require("node:test");
const assert = require("node:assert/strict");
const { AlarmWatcher } = require("../lib/push/alarmWatcher");

const silent = { warn() {}, error() {}, info() {}, log() {} };
const row = (id, state) => ({ id, sourceId: "s", source: "S", message: "m", priority: 1, state, type: "T" });
const page = (rows, extra = {}) => ({ rows, moreDataAvailable: false, moreDataRef: null, needsRefresh: false, lastUpdate: "u1", ...extra });

function setup({ baseline = [], controllerWork, isActive } = {}) {
  const events = [];
  const calls = { query: [], updates: [] };
  const next = { query: [page(baseline)], updates: [] };
  const telemetry = {
    async query(kind, args) { calls.query.push(args); return next.query.shift(); },
    async alarmUpdates(args) { calls.updates.push(args); return next.updates.shift(); }
  };
  const w = new AlarmWatcher({ telemetry, controllerWork, isActive, log: silent, onEvents: e => events.push(...e) });
  return { w, events, next, calls };
}

test("baseline sends nothing", async () => {
  const { w, events } = setup({ baseline: Array.from({ length: 25 }, (_, i) => row(`a${i}`, 1)) });
  await w.tick();
  assert.equal(events.length, 0);
});

test("new active alarm is raised", async () => {
  const { w, events, next } = setup();
  await w.tick();
  next.updates.push(page([row("n", 1)], { lastUpdate: "u2" }));
  await w.tick();
  assert.deepEqual(events.map(e => e.kind), ["raised"]);
  assert.equal(events[0].alarm.id, "n");
});

test("return to normal", async () => {
  const { w, events, next, calls } = setup({ baseline: [row("a", 1)] });
  await w.tick();
  next.updates.push(page([row("a", "3")], { lastUpdate: "u2" }));
  await w.tick();
  assert.deepEqual(events.map(e => e.kind), ["normal"]);
  assert.equal(calls.updates[0].lastUpdate, "u1");
});

test("acknowledged state is only remembered", async () => {
  const { w, events, next } = setup({ baseline: [row("a", 1)] });
  await w.tick();
  next.updates.push(page([row("a", 2)]));
  await w.tick();
  assert.equal(events.length, 0);
  next.updates.push(page([row("a", 1)]));
  await w.tick();
  assert.deepEqual(events.map(e => e.kind), ["raised"]);
});

test("rebaseline sends nothing", async () => {
  const { w, events, next } = setup({ baseline: [row("a", 3)] });
  await w.tick();
  next.updates.push(page([], { needsRefresh: true }));
  await w.tick();
  next.query.push(page([row("a", 1)]));
  await w.tick();
  assert.equal(events.length, 0);
});

test("reads all pages", async () => {
  const { w, events, next, calls } = setup();
  await w.tick();
  next.updates.push(page([row("a", 1)], { moreDataAvailable: true, moreDataRef: "r" }));
  next.updates.push(page([row("b", 1)], { lastUpdate: "u3" }));
  await w.tick();
  assert.equal(calls.updates.length, 2);
  assert.equal(calls.updates[1].moreDataRef, "r");
  assert.equal(events.length, 2);
  next.updates.push(page([]));
  await w.tick();
  assert.equal(calls.updates[2].lastUpdate, "u3");
});

test("skips while inactive and rebaselines after", async () => {
  let active = false;
  const { w, events, next, calls } = setup({ isActive: () => active });
  await w.tick();
  assert.equal(calls.query.length, 0);
  active = true;
  await w.tick();
  assert.equal(calls.query.length, 1);
  active = false;
  await w.tick();
  active = true;
  next.query.push(page([row("x", 1)]));
  await w.tick();
  assert.equal(calls.query.length, 2);
  assert.equal(events.length, 0);
});

test("controller error keeps watching", async () => {
  let fail = true;
  const { w, events, next, calls } = setup({ controllerWork: fn => { if (fail) throw new Error("scan"); return fn(); } });
  await w.tick();
  fail = false;
  await w.tick();
  assert.equal(calls.query.length, 1);
  assert.equal(events.length, 0);
});

test("catalog scan pauses watching without losing alarm state", async () => {
  let scanning = false;
  const warnings = [];
  const scanError = Object.assign(new Error("scan"), { code: "CATALOG_SCAN_ACTIVE" });
  const { w, events, next, calls } = setup({ controllerWork: fn => { if (scanning) throw scanError; return fn(); } });
  w.log = { warn: message => warnings.push(message) };
  await w.tick();
  scanning = true;
  await w.tick();
  await w.tick();
  assert.equal(warnings.length, 1, "one warning per scan");
  scanning = false;
  next.updates.push(page([row("n", 1)], { lastUpdate: "u2" }));
  await w.tick();
  assert.equal(calls.query.length, 1, "no rebaseline after the scan");
  assert.deepEqual(events.map(e => [e.kind, e.alarm.id]), [["raised", "n"]]);
  assert.equal(calls.updates[0].lastUpdate, "u1");
});

test("stop clears timer", async () => {
  const { w, calls } = setup();
  w.start();
  w.stop();
  assert.equal(w.timer, null);
  assert.equal(calls.query.length, 0);
});
