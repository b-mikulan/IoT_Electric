"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { stub } = require("./fixtures/domStub");

const script = fs.readFileSync(path.join(__dirname, "../public/trends/trends.js"), "utf8");

function loadPage(hash) {
  const requests = [];
  const listeners = {};
  const location = { hash };
  const window = { addEventListener: (type, listener) => { (listeners[type] ||= []).push(listener); } };
  const fetch = (url) => { requests.push(url); return new Promise(() => {}); };
  const DataTable = stub();
  vm.runInNewContext(script, {
    IoTI18n: require("../public/shared/i18n"), window, location, fetch, DataTable, document: stub(), matchMedia: () => stub(), Chart: stub(), Intl, Date, AbortSignal, JSON, Set, Map, Number, String,
  });
  return { requests, location, fire: (type) => (listeners[type] || []).forEach((listener) => listener()) };
}

test("opening the page at #alarmi fetches the alarms", () => {
  assert.ok(loadPage("#alarmi").requests.includes("/api/alarms/query"));
});

test("choosing Alarmi on the open trends page fetches the alarms", () => {
  const page = loadPage("");
  assert.equal(page.requests.includes("/api/alarms/query"), false);
  page.location.hash = "#alarmi";
  page.fire("hashchange");
  assert.ok(page.requests.includes("/api/alarms/query"));
});
