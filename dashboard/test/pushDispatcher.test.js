const test = require("node:test");
const assert = require("node:assert/strict");
const { PushDispatcher, matchesFilter, formatMessage } = require("../lib/push/pushDispatcher");

const silent = { log() {}, warn() {}, error() {} };
const alarm = (id, over = {}) => ({ id, source: "L2300", message: "Lamp failure", type: "Lighting", priority: 4, ...over });
const raised = (id, over) => ({ kind: "raised", alarm: alarm(id, over) });
const normal = (id, over) => ({ kind: "normal", alarm: alarm(id, over) });
const ALL = { enabled: true, types: [], maxPriority: null, notifyNormal: false };

function setup({ filter = ALL, tokens = ["t1"], results = [] } = {}) {
  let t = 1000000;
  const sent = [];
  const removed = [];
  const store = {
    filter,
    tokens,
    subscribers: () => (store.filter ? [{ username: "ana", filter: store.filter }] : []),
    getFilter: () => store.filter ?? { ...ALL, enabled: false },
    origins: {},
    tokensFor: () => store.tokens,
    originFor: (username, token) => (store.tokens.includes(token) ? store.origins[token] ?? "" : null),
    removeToken: token => removed.push(token),
  };
  const sender = {
    async send(token, message) {
      sent.push({ token, message });
      return results.shift() || { ok: true };
    },
  };
  const d = new PushDispatcher({ store, sender, now: () => t, log: silent });
  return { d, sent, removed, store, advance: ms => { t += ms; } };
}

test("dispatch filter by type and priority", () => {
  const f = { types: ["Lighting"], maxPriority: 9, notifyNormal: false };
  assert.equal(matchesFilter(f, raised("a")), true);
  assert.equal(matchesFilter(f, raised("a", { priority: 100 })), false);
  assert.equal(matchesFilter(f, raised("a", { type: "System", priority: 2 })), false);
  assert.equal(matchesFilter({ types: [], maxPriority: null }, raised("a", { type: "X", priority: "900" })), true);
});

test("dispatch normal only with notifyNormal", () => {
  assert.equal(matchesFilter({ types: [], maxPriority: null, notifyNormal: false }, normal("a")), false);
  assert.equal(matchesFilter({ types: [], maxPriority: null, notifyNormal: true }, normal("a")), true);
});

test("dispatch flapping alarm queues one raised and one normal", () => {
  const { d } = setup({ filter: { ...ALL, notifyNormal: true } });
  d.handle([raised("a"), normal("a"), raised("a")]);
  assert.deepEqual(d.users.get("ana").queue.map(e => e.kind), ["raised", "normal"]);
});

test("dispatch one message per user per minute", async () => {
  const { d, sent, advance } = setup();
  d.handle([raised("a")]);
  await d.flush();
  d.handle([raised("b")]);
  await d.flush();
  assert.equal(sent.length, 1);
  advance(60000);
  await d.flush();
  assert.equal(sent.length, 2);
});

test("dispatch summary above three", () => {
  const evs = [raised("a"), raised("b", { priority: 2, message: "Urgent" }), raised("c"), raised("d")];
  const m = formatMessage(evs);
  assert.equal(m.title, "4 nova alarma");
  assert.equal(m.body, "Alarm: Lighting (P2): Urgent — L2300");
  assert.equal(formatMessage([...evs, raised("e")]).title, "5 novih alarma");
  assert.equal(formatMessage(Array.from({ length: 21 }, (_, i) => raised(`x${i}`))).title, "21 novi alarm");
  assert.equal(formatMessage(Array.from({ length: 12 }, (_, i) => raised(`x${i}`))).title, "12 novih alarma");
});

test("dispatch message text", () => {
  const m = formatMessage([raised("a")]);
  assert.equal(m.title, "Alarm: Lighting (P4)");
  assert.equal(m.body, "Lamp failure — L2300");
  assert.equal(m.path, "/trends.html#alarmi");
  assert.equal(formatMessage([normal("a")]).title, "Normalizirano: Lighting");
  assert.equal(formatMessage([raised("a", { message: "x".repeat(5000) })]).body.length, 1000);
});

test("dispatch two events list both lines; tie prefers raised", () => {
  const m = formatMessage([raised("a"), normal("b", { type: "Heating", message: "Back", source: "H1" })]);
  assert.equal(m.title, "Alarm: Lighting (P4)");
  assert.equal(m.body, "Alarm: Lighting (P4): Lamp failure — L2300\nNormalizirano: Heating: Back — H1");
  const tie = formatMessage([normal("n"), raised("r", { type: "Heating" })]);
  assert.equal(tie.title, "Alarm: Heating (P4)");
});

test("a new alarm outranks a more urgent return to normal in the headline", () => {
  const m = formatMessage([normal("n", { priority: 1 }), raised("r", { type: "Heating", priority: 40 }), raised("s", { priority: 120 })]);
  assert.equal(m.title, "Alarm: Heating (P40)");
  assert.equal(m.body, [
    "Alarm: Heating (P40): Lamp failure — L2300",
    "Alarm: Lighting (P120): Lamp failure — L2300",
    "Normalizirano: Lighting: Lamp failure — L2300",
  ].join("\n"));
});

test("dispatch invalid token is removed", async () => {
  const { d, sent, removed } = setup({ tokens: ["t1", "t2"], results: [{ ok: false, invalidToken: true, retry: false }] });
  d.handle([raised("a")]);
  await d.flush();
  assert.deepEqual(removed, ["t1"]);
  assert.deepEqual(sent.map(s => s.token), ["t1", "t2"]);
});

test("dispatch retry once then drop", async () => {
  const fail = { ok: false, invalidToken: false, retry: true };
  const { d, sent, advance } = setup({ tokens: ["t1", "t2"], results: [fail, { ok: true }, fail] });
  d.handle([raised("a")]);
  await d.flush();
  advance(60000);
  await d.flush();
  assert.deepEqual(sent.map(s => s.token), ["t1", "t2", "t1"]); // retry only the failed token
  advance(60000);
  await d.flush();
  assert.equal(sent.length, 3);
});

test("dispatch non-retryable failure is dropped; sendTest bypasses throttling", async () => {
  const { d, sent, advance } = setup({ results: [{ ok: false, invalidToken: false, retry: false }] });
  d.handle([raised("a")]);
  await d.flush();
  advance(60000);
  await d.flush();
  assert.equal(sent.length, 1);
  assert.deepEqual(await d.sendTest("ana"), { sent: 1, total: 1 });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].message.title, "Probna obavijest");
  assert.equal(sent[1].message.body, "Obavijesti s ovog servera stižu na ovaj telefon.");
});

test("sendTest counts only successful sends and logs each failure without the token", async () => {
  const { d } = setup({ tokens: ["secret-a", "secret-b", "secret-c", "secret-d"], results: [
    { ok: true }, { ok: false, invalidToken: true, retry: false }, { ok: false, invalidToken: false, retry: true },
    { ok: false, invalidToken: false, retry: false },
  ] });
  const warnings = [];
  d.log = { warn: message => warnings.push(message), error: message => warnings.push(message) };
  assert.deepEqual(await d.sendTest("ana"), { sent: 1, total: 4 });
  assert.equal(warnings.length, 3);
  assert.ok(warnings.every(message => typeof message === "string" && !message.includes("secret")), warnings.join(" | "));
});

test("sendTest counts a throwing sender as not sent", async () => {
  const { d } = setup();
  d.sender = { send: async () => { throw new Error("boom secret-token"); } };
  const warnings = [];
  d.log = { warn: message => warnings.push(message) };
  assert.deepEqual(await d.sendTest("ana"), { sent: 0, total: 1 });
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /secret/);
});

test("dispatch concurrent flush does not double-send", async () => {
  const { d, sent } = setup();
  d.handle([raised("a")]);
  await Promise.all([d.flush(), d.flush()]);
  assert.equal(sent.length, 1);
});

test("summary title counts raised and normal events separately", () => {
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(`x${i}`));
  const titles = n => formatMessage(many(n, normal)).title;
  assert.equal(titles(4), "4 alarma vraćena u normalu");
  assert.equal(titles(5), "5 alarma vraćeno u normalu");
  assert.equal(titles(12), "12 alarma vraćeno u normalu");
  assert.equal(titles(21), "21 alarm vraćen u normalu");
  assert.equal(titles(22), "22 alarma vraćena u normalu");
  const mixed = formatMessage([...many(3, raised), normal("n1", { priority: 1, message: "Back" }), normal("n2")]);
  assert.equal(mixed.title, "3 nova alarma, 2 u normalu");
  assert.equal(mixed.body, "Alarm: Lighting (P4): Lamp failure — L2300");
  assert.equal(formatMessage([...many(4, raised), normal("n")]).title, "4 nova alarma, 1 u normalu");
});

test("flush drops a queue when the user stopped subscribing", async () => {
  const { d, sent, store } = setup();
  d.handle([raised("a")]);
  store.filter = null;
  await d.flush();
  assert.equal(sent.length, 0);
  store.filter = ALL;
  await d.flush();
  assert.equal(sent.length, 0, "the dropped queue is not sent later");
});

test("retry only goes to phones still registered and stops after unsubscribing", async () => {
  const fail = { ok: false, invalidToken: false, retry: true };
  const { d, sent, store, advance } = setup({ tokens: ["t1", "t2"], results: [fail, fail] });
  d.handle([raised("a")]);
  await d.flush();
  store.tokens = ["t2", "t3"];
  advance(60000);
  await d.flush();
  assert.deepEqual(sent.map(s => s.token), ["t1", "t2", "t2"]);

  const second = setup({ results: [fail] });
  second.d.handle([raised("a")]);
  await second.d.flush();
  second.store.filter = { ...ALL, enabled: false };
  second.advance(60000);
  await second.d.flush();
  assert.equal(second.sent.length, 1);
});

test("a phone removed while an earlier phone is being sent to gets nothing", async () => {
  const { d, sent, store } = setup({ tokens: ["t1", "t2"] });
  const send = d.sender.send;
  d.sender.send = async (token, message) => {
    store.tokens = ["t1"]; // the admin removes t2 during this send
    return send(token, message);
  };
  d.handle([raised("a")]);
  await d.flush();
  assert.deepEqual(sent.map(s => s.token), ["t1"]);
});

test("queued and retried events follow the filter saved after they were queued", async () => {
  const fail = { ok: false, invalidToken: false, retry: true };
  const { d, sent, store, advance } = setup({ results: [fail] });
  d.handle([raised("a"), raised("b", { type: "HVAC" })]);
  store.filter = { ...ALL, types: ["HVAC"] };
  await d.flush();
  assert.deepEqual(sent.map(s => s.message.title), ["Alarm: HVAC (P4)"]);

  store.filter = { ...ALL, types: ["Lighting"] };
  advance(60000);
  await d.flush();
  assert.equal(sent.length, 1, "the retry no longer matches and is dropped");
  d.handle([raised("c")]);
  await d.flush();
  assert.equal(sent.length, 2, "an emptied batch does not use up the user's minute");
});

test("each phone's message names the server it registered with", async () => {
  const { d, sent, store } = setup({ tokens: ["t1", "t2"] });
  store.origins = { t1: "https://a.example" };
  d.handle([raised("a")]);
  await d.flush();
  assert.deepEqual(sent.map(s => [s.token, s.message.origin]), [["t1", "https://a.example"], ["t2", undefined]]);
});

test("a user who turns notifications off while another user is being sent to gets nothing", async () => {
  const filters = { ana: ALL, ivo: ALL };
  const sent = [];
  const store = {
    subscribers: () => Object.entries(filters).filter(([, f]) => f.enabled).map(([username, filter]) => ({ username, filter })),
    getFilter: username => filters[username],
    tokensFor: username => [`${username}-phone`],
    originFor: () => "",
    removeToken() {},
  };
  const sender = {
    async send(token) {
      sent.push(token);
      if (token === "ana-phone") filters.ivo = { ...ALL, enabled: false };
      return { ok: true };
    },
  };
  const d = new PushDispatcher({ store, sender, now: () => 1000000, log: silent });
  d.handle([raised("a")]);
  await d.flush();
  assert.deepEqual(sent, ["ana-phone"]);
});
