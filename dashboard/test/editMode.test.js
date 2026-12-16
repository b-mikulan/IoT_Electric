"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../public/dashboard/editMode.js"), "utf8");

class Element {
  constructor(props = {}) { Object.assign(this, { hidden: true, textContent: "", attributes: {}, listeners: {} }, props); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  click() { for (const listener of this.listeners.click || []) listener({ target: this }); }
}

function load(availability = { rooms: true, visibility: true }) {
  const window = {};
  vm.runInNewContext(script, { IoTI18n: require("../public/shared/i18n"), window });
  const toggle = new Element({ textContent: "Uredi raspored" });
  const bar = new Element();
  const opened = [];
  let ended = 0;
  const tools = Object.keys(availability).map((name) => ({ name, button: new Element(), available: () => availability[name], open: () => opened.push(name) }));
  const mode = window.IoTEditMode.create({ toggle, bar, tools, onEnd: () => ended++ });
  mode.refresh();
  const tool = (name) => tools.find((entry) => entry.name === name).button;
  return { mode, toggle, bar, tool, opened, availability, ended: () => ended };
}

test("the toggle is hidden when no tool is available and shown otherwise", () => {
  assert.equal(load({ rooms: false, visibility: false }).toggle.hidden, true);
  const page = load({ rooms: true, visibility: false });
  assert.equal(page.toggle.hidden, false);
  assert.equal(page.tool("rooms").hidden, false);
  assert.equal(page.tool("visibility").hidden, true);
});

test("turning edit mode on shows the bar and turns the toggle into Gotovo", () => {
  const { toggle, bar, mode } = load();
  toggle.click();
  assert.equal(bar.hidden, false);
  assert.equal(toggle.textContent, "Gotovo");
  assert.equal(toggle.attributes["aria-pressed"], "true");
  assert.equal(mode.active(), true);
  toggle.click();
  assert.equal(bar.hidden, true);
  assert.equal(toggle.textContent, "Uredi raspored");
  assert.equal(toggle.attributes["aria-pressed"], "false");
  assert.equal(mode.active(), false);
});

test("ending edit mode calls onEnd once", () => {
  const page = load();
  page.toggle.click();
  page.toggle.click();
  assert.equal(page.ended(), 1);
  page.mode.end();
  assert.equal(page.ended(), 1, "ending again while off changes nothing");
});

test("a tool that becomes unavailable hides, and losing the last tool ends edit mode", () => {
  const page = load();
  page.toggle.click();
  page.availability.rooms = false;
  page.mode.refresh();
  assert.equal(page.tool("rooms").hidden, true);
  assert.equal(page.mode.active(), true);
  page.availability.visibility = false;
  page.mode.refresh();
  assert.equal(page.mode.active(), false);
  assert.equal(page.bar.hidden, true);
  assert.equal(page.toggle.hidden, true);
  assert.equal(page.ended(), 1);
});

test("a tool opens its dialog, and focus goes back to it, else to the toggle", () => {
  const page = load();
  assert.equal(page.mode.focusTarget(), page.toggle);
  page.toggle.click();
  page.tool("visibility").click();
  assert.deepEqual(page.opened, ["visibility"]);
  assert.equal(page.mode.focusTarget(), page.tool("visibility"));
  page.toggle.click();
  assert.equal(page.mode.focusTarget(), page.toggle);
  assert.equal(load({ rooms: false }).mode.focusTarget(), null);
});
