const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeServerAddress: n } = require("../www/serverAddress");

test("bez sheme dodaje https i vraća origin", () => {
  assert.deepEqual(n(" bms.firma.hr "), { ok: true, origin: "https://bms.firma.hr", insecure: false });
});

test("zadržava port i odbacuje putanju, upit i hash", () => {
  assert.deepEqual(n("https://bms.firma.hr:8443/dashboard/?x=1#a"), { ok: true, origin: "https://bms.firma.hr:8443", insecure: false });
});

test("http je dopušten ali označen", () => {
  assert.deepEqual(n("http://192.168.1.20:3001"), { ok: true, origin: "http://192.168.1.20:3001", insecure: true });
});

test("IP bez sheme dobiva https", () => {
  assert.equal(n("192.168.1.20:3001").origin, "https://192.168.1.20:3001");
});

test("odbija prazno, druge sheme i korisnika u adresi", () => {
  for (const bad of ["", "   ", "ftp://x.hr", "javascript:alert(1)", "https://admin:tajna@x.hr"]) {
    assert.equal(n(bad).ok, false, bad);
  }
});
