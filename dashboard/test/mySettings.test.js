"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Objects made inside vm belong to another realm; compare their plain shape.
const plain = (value) => JSON.parse(JSON.stringify(value));
const script = fs.readFileSync(path.join(__dirname, "../public/shared/mySettings.js"), "utf8");

class Element {
  constructor(props = {}) {
    Object.assign(this, { hidden: false, attributes: {}, listeners: {}, dataset: {} }, props);
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  dispatch(type, event = {}) { for (const listener of this.listeners[type] || []) listener({ target: this, ...event }); }
}

function load({ app = false, stored = null, storageThrows = false, push = "visible" } = {}) {
  const store = new Map(stored ? [["iotElectric.dashboard.cardView", stored]] : []);
  const events = [];
  const document = { activeElement: null, readyState: "complete" };
  const open = new Element({ focus() { document.activeElement = open; } });
  const views = ["cards", "tiles"].map((view) => new Element({ dataset: { cardView: view } }));
  const close = new Element();
  const dialog = new Element({
    opened: 0,
    showModal() { this.opened++; },
    close() { this.dispatch("close"); },
    querySelectorAll: (selector) => (selector === "[data-card-view]" ? views : []),
    querySelector: (selector) => (selector === "[data-my-settings-close]" ? close : null),
  });
  const ids = {
    "my-settings-open": open,
    "my-settings-dialog": dialog,
    "my-settings-theme-section": new Element(),
    "my-settings-view-section": new Element(),
    "my-settings-push-section": new Element(),
    ...(push === "none" ? {} : { "push-open": new Element({ hidden: push === "hidden" }) }),
  };
  Object.assign(document, {
    documentElement: { dataset: app ? { app: "mobile" } : {} },
    getElementById: (id) => ids[id] ?? null,
    addEventListener() {},
    dispatchEvent: (event) => { events.push(event); return true; },
  });
  const localStorage = {
    getItem(key) { if (storageThrows) throw new Error("blocked"); return store.get(key) ?? null; },
    setItem(key, value) { if (storageThrows) throw new Error("blocked"); store.set(key, value); },
  };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  const window = {};
  vm.runInNewContext(script, { window, document, localStorage, CustomEvent });
  const pressed = () => views.filter((button) => button.attributes["aria-pressed"] === "true").map((button) => button.dataset.cardView);
  return { api: window.IoTMySettings, ids, dialog, open, close, views, store, events, document, pressed };
}

test("the entry opens the dialog and closing returns focus to it", () => {
  const { open, dialog, close, document } = load();
  open.dispatch("click");
  assert.equal(dialog.opened, 1);
  close.dispatch("click");
  assert.equal(document.activeElement, open);
});

test("the view buttons show the stored choice and change it without reloading", () => {
  const { open, views, store, events, pressed } = load({ stored: "tiles" });
  open.dispatch("click");
  assert.deepEqual(pressed(), ["tiles"]);
  views[0].dispatch("click");
  assert.equal(store.get("iotElectric.dashboard.cardView"), "cards");
  assert.deepEqual(plain(events.map((event) => [event.type, event.detail])), [["iot-cardviewchange", { view: "cards" }]]);
  assert.deepEqual(pressed(), ["cards"]);
});

test("without a stored view the app defaults to tiles and the web to cards", () => {
  assert.equal(load({ app: true }).api.readCardView(), "tiles");
  assert.equal(load().api.readCardView(), "cards");
  assert.equal(load({ app: true, stored: "cards" }).api.readCardView(), "cards");
});

test("the theme section is hidden in the app", () => {
  const app = load({ app: true });
  app.open.dispatch("click");
  assert.equal(app.ids["my-settings-theme-section"].hidden, true);
  const web = load();
  web.open.dispatch("click");
  assert.equal(web.ids["my-settings-theme-section"].hidden, false);
});

test("the notifications section follows the push entry", () => {
  for (const [push, hidden] of [["none", true], ["hidden", true], ["visible", false]]) {
    const page = load({ push });
    page.open.dispatch("click");
    assert.equal(page.ids["my-settings-push-section"].hidden, hidden, push);
  }
});

test("blocked storage still switches the view for this page", () => {
  const { open, views, events, pressed } = load({ storageThrows: true });
  open.dispatch("click");
  assert.deepEqual(pressed(), ["cards"]);
  views[1].dispatch("click");
  assert.deepEqual(plain(events.map((event) => event.detail)), [{ view: "tiles" }]);
  assert.deepEqual(pressed(), ["tiles"]);
});

test("the dialog shows a view chosen in another tab after this page chose one", () => {
  const page = load({ stored: "cards" });
  page.api.setCardView("tiles");
  page.store.set("iotElectric.dashboard.cardView", "cards");
  page.open.dispatch("click");
  assert.deepEqual(plain(page.pressed()), ["cards"]);
});
