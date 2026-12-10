"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { stub } = require("./fixtures/domStub");

const script = fs.readFileSync(path.join(__dirname, "../public/shared/dashboardSettings.js"), "utf8");

function element(props = {}) {
  const listeners = {};
  const attributes = {};
  return Object.assign({
    hidden: true, listeners, attributes,
    addEventListener(type, listener) { (listeners[type] ||= []).push(listener); },
    setAttribute(name, value) { attributes[name] = String(value); },
    click() { for (const listener of listeners.click || []) listener({ target: this }); },
  }, props);
}

// pause-bar: the page has the amber bar; admin: the admin page with its own buttons.
function load({ pauseBar = true, admin = false } = {}) {
  const opened = [];
  const dialog = stub();
  dialog.showModal = () => opened.push("settings");
  const quickLabel = { textContent: "" };
  const own = {
    "#pause-bar": pauseBar ? element() : null,
    "#pause-bar-settings": pauseBar ? element() : null,
    "#general-settings-open": admin ? element() : null,
    "#refresh-pause": admin ? element({ disabled: true, classList: { toggle() {} }, querySelector: () => quickLabel }) : null,
    "#general-settings-dialog": dialog,
  };
  const document = stub();
  document.querySelector = (selector) => (selector in own ? own[selector] : stub());
  document.querySelectorAll = () => [];
  document.body = { insertAdjacentHTML() {} };
  document.currentScript = null;
  const context = { document, window: {}, fetch: () => new Promise(() => {}), requestAnimationFrame: () => {}, globalThis: null };
  context.globalThis = context;
  vm.runInNewContext(script, context);
  const view = context.IoTDashboardSettings.create();
  return { view, own, opened };
}

test("a paused dashboard shows the pause bar and resuming hides it", () => {
  const { view, own } = load();
  view.setPolling({ paused: true });
  assert.equal(own["#pause-bar"].hidden, false);
  view.setPolling({ paused: false });
  assert.equal(own["#pause-bar"].hidden, true);
});

test("the pause bar stays hidden while a building scan runs", () => {
  const { view, own } = load();
  view.setPolling({ paused: true, catalogScan: true });
  assert.equal(own["#pause-bar"].hidden, true);
});

test("the admin page keeps its own settings and pause buttons", () => {
  const { view, own, opened } = load({ pauseBar: false, admin: true });
  view.setSettings({ settings: { intervalMs: 1000, afterWriteScope: "room", readBatchSize: 1, readBatchDelayMs: 0, timeoutMs: 1000 } });
  assert.doesNotThrow(() => view.setPolling({ paused: true }));
  assert.equal(own["#refresh-pause"].attributes["aria-pressed"], "true");
  own["#general-settings-open"].click();
  assert.deepEqual(opened, ["settings"]);
});

test("open() shows the settings dialog, also from the pause bar without sign-in", () => {
  const { view, own, opened } = load();
  view.open();
  own["#pause-bar-settings"].click();
  assert.deepEqual(opened, ["settings", "settings"]);
});
