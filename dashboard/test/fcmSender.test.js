const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FcmSender } = require("../lib/push/fcmSender");

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});
const credentials = { project_id: "p1", client_email: "svc@p1.iam.gserviceaccount.com", private_key: privateKey };
const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const msg = { title: "T", body: "B", path: "/trends.html#alarmi" };

function makeSender(fcmResponses) {
  const calls = [];
  const queue = [...fcmResponses];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("oauth2.googleapis.com")) return json(200, { access_token: `at${calls.length}`, expires_in: 3600 });
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return next;
  };
  return { sender: new FcmSender({ credentials, fetchImpl }), calls };
}
const fcmCalls = (calls) => calls.filter((c) => c.url.includes("fcm.googleapis.com"));
const tokenCalls = (calls) => calls.filter((c) => c.url.includes("oauth2.googleapis.com"));

test("signs a verifiable JWT", async () => {
  const { sender, calls } = makeSender([json(200, {})]);
  await sender.send("tok", msg);
  const [tc] = tokenCalls(calls);
  assert.equal(tc.init.headers["Content-Type"], "application/x-www-form-urlencoded");
  const params = new URLSearchParams(tc.init.body);
  assert.equal(params.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const [h, c, s] = params.get("assertion").split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "RS256", typ: "JWT" });
  const claims = JSON.parse(Buffer.from(c, "base64url"));
  assert.equal(claims.iss, credentials.client_email);
  assert.equal(claims.scope, "https://www.googleapis.com/auth/firebase.messaging");
  assert.equal(claims.aud, "https://oauth2.googleapis.com/token");
  assert.equal(claims.exp, claims.iat + 3600);
  const verify = crypto.createVerify("RSA-SHA256").update(`${h}.${c}`);
  assert.ok(verify.verify(publicKey, Buffer.from(s, "base64url")));
});

test("caches the access token, also across concurrent sends", async () => {
  const { sender, calls } = makeSender([json(200, {})]);
  await Promise.all([sender.send("a", msg), sender.send("b", msg)]);
  await sender.send("c", msg);
  assert.equal(tokenCalls(calls).length, 1);
  assert.equal(fcmCalls(calls).length, 3);
});

test("message shape", async () => {
  const { sender, calls } = makeSender([json(200, {})]);
  assert.deepEqual(await sender.send("tok", msg), { ok: true });
  const [fc] = fcmCalls(calls);
  assert.ok(fc.url.includes("projects/p1/messages:send"));
  assert.match(fc.init.headers.Authorization, /^Bearer at/);
  assert.deepEqual(JSON.parse(fc.init.body), {
    message: {
      token: "tok",
      notification: { title: "T", body: "B" },
      data: { path: "/trends.html#alarmi" },
      android: { priority: "HIGH", notification: { channel_id: "alarms" } }
    }
  });
});

test("invalid token is reported", async () => {
  const notFound = makeSender([json(404, {})]);
  assert.deepEqual(await notFound.sender.send("t", msg), { ok: false, invalidToken: true, retry: false });
  const unreg = makeSender([json(400, { error: { details: [{ errorCode: "UNREGISTERED" }] } })]);
  assert.deepEqual(await unreg.sender.send("t", msg), { ok: false, invalidToken: true, retry: false });
});

test("INVALID_ARGUMENT removes the token only when it concerns the token", async () => {
  const rejected = { ok: false, invalidToken: false, retry: false };
  const invalid = { ok: false, invalidToken: true, retry: false };
  const fieldViolation = { "@type": "type.googleapis.com/google.rpc.BadRequest", fieldViolations: [{ field: "message.token", description: "Invalid" }] };
  for (const [body, expected] of [
    [{ error: { status: "INVALID_ARGUMENT", message: "Bad", details: [{ errorCode: "INVALID_ARGUMENT" }, fieldViolation] } }, invalid],
    [{ error: { status: "INVALID_ARGUMENT", message: "The registration token is not a valid FCM registration token", details: [{ errorCode: "INVALID_ARGUMENT" }] } }, invalid],
    [{ error: { status: "INVALID_ARGUMENT", message: "Request contains an invalid argument.", details: [{ errorCode: "INVALID_ARGUMENT" }] } }, rejected],
    [{ error: { details: [{ fieldViolations: [{ field: "message.notification.body" }] }] } }, rejected],
    [null, rejected],
  ]) {
    const { sender } = makeSender([json(400, body)]);
    assert.deepEqual(await sender.send("t", msg), expected, JSON.stringify(body));
  }
  const notJson = makeSender([{ status: 400, ok: false, json: async () => { throw new SyntaxError("bad json"); } }]);
  assert.deepEqual(await notJson.sender.send("t", msg), rejected);
});

test("retryable errors", async () => {
  for (const r of [json(503, {}), json(429, {}), new Error("net")]) {
    const { sender } = makeSender([r]);
    assert.deepEqual(await sender.send("t", msg), { ok: false, invalidToken: false, retry: true });
  }
});

test("401 refreshes the token once, then gives up without retry", async () => {
  const { sender, calls } = makeSender([json(401, {})]);
  assert.deepEqual(await sender.send("t", msg), { ok: false, invalidToken: false, retry: false });
  assert.equal(tokenCalls(calls).length, 2);
  assert.equal(fcmCalls(calls).length, 2);
  const ok = makeSender([json(401, {}), json(200, {})]);
  assert.deepEqual(await ok.sender.send("t", msg), { ok: true });
});

test("token endpoint failure is retryable and not cached", async () => {
  let n = 0;
  const fetchImpl = async (url) => {
    if (url.includes("oauth2")) return ++n === 1 ? json(500, {}) : json(200, { access_token: "x", expires_in: 3600 });
    return json(200, {});
  };
  const sender = new FcmSender({ credentials, fetchImpl });
  assert.deepEqual(await sender.send("t", msg), { ok: false, invalidToken: false, retry: true });
  assert.deepEqual(await sender.send("t", msg), { ok: true });
});

test("missing fields fail without leaking the key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fcm-"));
  const file = path.join(dir, "sa.json");
  fs.writeFileSync(file, JSON.stringify({ project_id: "p1", private_key: privateKey }));
  assert.throws(() => FcmSender.fromFile(file), (e) => !e.message.includes("BEGIN PRIVATE KEY") && /client_email/.test(e.message));
  assert.throws(() => FcmSender.fromFile(path.join(dir, "nope.json")), (e) => !e.message.includes("BEGIN PRIVATE KEY"));
  fs.writeFileSync(file, JSON.stringify({ ...credentials, private_key: "not-a-real-key" }));
  assert.throws(() => FcmSender.fromFile(file), (e) => /private_key/.test(e.message) && !e.message.includes("not-a-real-key"));
  fs.writeFileSync(file, JSON.stringify(credentials));
  assert.ok(FcmSender.fromFile(file) instanceof FcmSender);
  fs.rmSync(dir, { recursive: true });
});

const hang = (init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));

test("hung token request times out, is retryable and is not reused", async () => {
  let tokenCallCount = 0;
  const fetchImpl = async (url, init) => {
    if (url.includes("oauth2")) return ++tokenCallCount === 1 ? hang(init) : json(200, { access_token: "x", expires_in: 3600 });
    return json(200, {});
  };
  const sender = new FcmSender({ credentials, fetchImpl, timeoutMs: 20 });
  assert.deepEqual(await sender.send("t", msg), { ok: false, invalidToken: false, retry: true });
  assert.deepEqual(await sender.send("t", msg), { ok: true });
  assert.equal(tokenCallCount, 2);
});

test("hung FCM request times out and is retryable", async () => {
  const fetchImpl = async (url, init) =>
    url.includes("oauth2") ? json(200, { access_token: "x", expires_in: 3600 }) : hang(init);
  const sender = new FcmSender({ credentials, fetchImpl, timeoutMs: 20 });
  assert.deepEqual(await sender.send("t", msg), { ok: false, invalidToken: false, retry: true });
});

test("the server address the phone registered with travels in the message data", async () => {
  const { sender, calls } = makeSender([json(200, {})]);
  await sender.send("tok", { ...msg, origin: "https://iot.example:3001" });
  assert.deepEqual(JSON.parse(fcmCalls(calls)[0].init.body).message.data, { path: "/trends.html#alarmi", origin: "https://iot.example:3001" });
});
