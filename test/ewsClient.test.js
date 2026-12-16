const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createApp } = require("../middleware/app");
const { createEwsClient, parseGetValuesResponse, parseOperationResponse, parseSetValuesResponse } = require("../middleware/ewsClient");

const challenge = { "www-authenticate": 'Digest realm="ews", nonce="abc", qop="auth"' };
const valuesXml = (value) => `<Envelope><Body><GetValuesResponse><GetValuesItems><ValueItem>
  <Id>01/a</Id><State>0</State><Value>${value}</Value></ValueItem></GetValuesItems></GetValuesResponse></Body></Envelope>`;
const client = (extra = {}) => createEwsClient({ serviceUrl: "http://ews.invalid/x", username: "u", password: "p", ...extra });

test("text values that only look numeric stay text", () => {
  const read = (value) => parseGetValuesResponse(valuesXml(value)).values[0].value;
  assert.deepEqual(["0012", "0x1F", "1e3", "21.5", "7"].map(read), ["0012", "0x1F", "1e3", 21.5, 7]);
});

test("a decimal with more digits than JavaScript prints is still a number", () => {
  const read = (value) => parseGetValuesResponse(valuesXml(value)).values[0].value;
  assert.deepEqual(["17.052787780761719", "-0.10000000149011612", "12345678901234567890"].map(read),
    [17.052787780761719, -0.10000000149011612, "12345678901234567890"]);
  const items = parseOperationResponse(valuesXml("50.001762390136719").replaceAll("GetValues", "GetItems"), "GetItemsResponse");
  assert.equal(items.GetItemsItems.ValueItem.Value, 50.001762390136719);
});

test("a decimal too large for an exact number stays text", () => {
  const read = (value) => parseGetValuesResponse(valuesXml(value)).values[0].value;
  const large = ["9007199254740993.0", "12345678901234567890.12", `${"9".repeat(400)}.5`];
  assert.deepEqual(large.map(read), large);
  const lostFraction = ["9007199254740991.1", "4503599627370496.5", "0.99999999999999999"];
  assert.deepEqual(lostFraction.map(read), lostFraction);
  assert.deepEqual(["21.0", "-0.50", "4503599627370495.5"].map(read), [21, -0.5, 4503599627370495.5]);
});

test("a non-SOAP error reply is reported by its HTTP status", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("<html>Unauthorized</html>", { status: 401, headers: challenge }));
  await assert.rejects(client().getValues(["a"]), (error) => error.status === 401 && /EWS request failed: 401/.test(error.message));
});

test("request fields cannot add XML to the SOAP body", async (t) => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    bodies.push(options.body);
    return new Response("", { status: 500 });
  });
  await assert.rejects(client().getAlarmEvents({ priorityFrom: "1</PriorityFrom><Injected/>", metadata: 'x" evil="1' }));
  assert.ok(!bodies[0].includes("<Injected/>") && !bodies[0].includes("evil="));
  assert.ok(bodies[0].includes('metadata="false"'));
});

test("the digest challenge is reused with a rising counter and renewed on 401", async (t) => {
  const seen = [];
  let expire = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const header = options.headers.Authorization || "";
    seen.push(/nc=(\w+)/.exec(header)?.[1] ?? null);
    if (!header || expire) { expire = false; return new Response("", { status: 401, headers: challenge }); }
    return new Response(valuesXml("1"));
  });
  const ews = client();
  await ews.getValues(["a"]);
  await ews.getValues(["a"]);
  expire = true;
  await ews.getValues(["a"]);
  assert.deepEqual(seen, [null, "00000001", "00000002", "00000003", "00000001"]);
});

// Like the real controller: a login (nc=1) starts a session, every later request
// needs that session's newest cookie, and using a nonce before its login ends voids it.
function mockController(t, { loginMs = 0 } = {}) {
  const requests = [];
  const sessions = new Map();
  let serial = 0;
  t.mock.method(globalThis, "fetch", async (url, { headers }) => {
    const [, nonce] = /nonce="(\w+)"/.exec(headers.Authorization) || [];
    const request = { nonce, cookie: headers.Cookie };
    requests.push(request);
    const login = /nc=00000001/.test(headers.Authorization);
    if (login) await new Promise((resolve) => setTimeout(resolve, loginMs));
    const valid = nonce && sessions.has(nonce) && (login || sessions.get(nonce) === headers.Cookie);
    serial += 1;
    if (!valid) {
      sessions.delete(nonce);
      sessions.set(`n${serial}`, null);
      request.status = 401;
      return new Response("", { status: 401, headers: {
        "www-authenticate": `Digest realm="ews", nonce="n${serial}", qop="auth"`, "set-cookie": "CSPCID=; path=/; secure; HttpOnly" } });
    }
    sessions.set(nonce, `CSPCID=c${serial}`);
    request.status = 200;
    return new Response(valuesXml("1"), { headers: { "set-cookie": `CSPCID=c${serial}; path=/; secure; HttpOnly` } });
  });
  return { requests, endSessions: () => sessions.clear() };
}

test("the controller's session cookie is returned, so only the first call logs in", async (t) => {
  const controller = mockController(t);
  const ews = client();
  for (let call = 0; call < 3; call += 1) await ews.getValues(["a"]);
  assert.deepEqual(controller.requests.map((request) => request.status), [401, 200, 200, 200]);
});

test("an ended controller session logs in again without the old cookie", async (t) => {
  const controller = mockController(t);
  const ews = client();
  await ews.getValues(["a"]);
  controller.endSessions();
  await ews.getValues(["a"]);
  await ews.getValues(["a"]);
  assert.deepEqual(controller.requests.map((request) => request.status), [401, 200, 401, 200, 200]);
  assert.equal(controller.requests[2].cookie, "CSPCID=c2");
  assert.equal(controller.requests[3].cookie, "CSPCID=");
});

test("a login in progress is not shared with a parallel call", async (t) => {
  mockController(t, { loginMs: 30 });
  const ews = client();
  const first = ews.getValues(["a"]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const results = await Promise.all([first, ews.getValues(["a"])]);
  assert.deepEqual(results.map((result) => result.values[0].value), [1, 1]);
});

test("a slow controller call ends with 504, and stops when the REST client leaves", async (t) => {
  const keepAlive = setInterval(() => {}, 1000); // mocked fetch does not hold the event loop
  t.after(() => clearInterval(keepAlive));
  const aborted = [];
  let calls = 0;
  t.mock.method(globalThis, "fetch", (url, options) => new Promise((resolve, reject) => {
    calls += 1;
    options.signal.addEventListener("abort", () => { aborted.push(url); reject(options.signal.reason); });
  }));
  await assert.rejects(client({ requestTimeoutMs: 20 }).getValues(["a"]), (error) => error.status === 504);

  const app = createApp({ ews: client(), middlewareAuth: (req, res, next) => next(), swaggerDocument: {} });
  const server = app.listen(0);
  t.after(() => server.close());
  const request = http.request({ port: server.address().port, path: "/api/values/read", method: "POST",
    headers: { "Content-Type": "application/json" } });
  request.on("error", () => {});
  request.end(JSON.stringify({ ids: ["a"] }));
  while (calls < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  request.destroy();
  while (aborted.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
});

test("a POST without a body is a 400, not a 500", async (t) => {
  const app = createApp({ ews: {}, middlewareAuth: (req, res, next) => next(), swaggerDocument: {} });
  const server = app.listen(0);
  t.after(() => server.close());
  for (const path of ["/api/values/read", "/api/items/read", "/api/enums/read", "/api/history/query", "/api/subscriptions"]) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: "POST" });
    assert.equal(response.status, 400, path);
  }
});

test("SetValues success accepts both xs:boolean spellings", () => {
  const ok = (value) => parseSetValuesResponse(`<Envelope><Body><SetValuesResponse><SetValuesResults><Result>
    <Id>01/a</Id><Success>${value}</Success></Result></SetValuesResults></SetValuesResponse></Body></Envelope>`).results[0].success;
  assert.deepEqual(["true", "1", "false", "0"].map(ok), [true, true, false, false]);
});
