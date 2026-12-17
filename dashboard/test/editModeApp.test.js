"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const grouping = require("../public/devices/widgetGrouping");
const deviceModel = require("../public/devices/deviceModel");

// Boots the real app.js and editMode.js against a fake DOM to check the
// "Uredi raspored" wiring: which tools show, selection, and deep-link focus.
class Element {
  constructor(tag = "div") {
    Object.assign(this, { tagName: tag.toUpperCase(), children: [], listeners: new Map(), attributes: {}, dataset: {}, value: "", hidden: false, disabled: false, checked: false, open: false, textContent: "", className: "", elements: [] });
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  get options() { return this.children; }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  dispatch(name) { return this.listeners.get(name)?.({ target: this, preventDefault() {} }); }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); return child; }
  add(child) { this.append(child); }
  replaceChildren(...children) { this.children = [...children]; }
  set innerHTML(value) { if (value === "") this.replaceChildren(); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  toggleAttribute(name, enabled) { if (enabled) this.attributes[name] = ""; else delete this.attributes[name]; }
  setCustomValidity() {}
  reportValidity() { return true; }
  reset() {}
  focus() { this.focused = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const response = (payload) => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(payload)) });

async function boot(config, hash = "") {
  const nodes = new Map();
  const node = (selector) => { if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); };
  const selection = [];
  const view = {
    update() {}, updateValues() {}, getDevices: () => [], clearSelection() {},
    setSelectionMode(on) { selection.push(on); view.callbacks.onSelectionMode?.(on); },
  };
  const context = vm.createContext({
    console: { error() {}, warn() {}, info() {} },
    navigator: { onLine: true },
    location: { hash, replace() {} },
    addEventListener() {},
    document: { querySelector: node, createElement: (tag) => new Element(tag) },
    IoTI18n: require("../public/shared/i18n"), IoTWidgetGrouping: grouping, IoTDeviceModel: deviceModel,
    IoTDeviceCards: { create: (options) => { view.callbacks = options; return view; } },
    Option: function Option(label, value) { const option = new Element("option"); option.textContent = label; option.value = value; return option; },
    EventSource: class { constructor() { this.readyState = 1; } addEventListener() {} },
    fetch(url) {
      if (url === "/api/config") return Promise.resolve(response({ widgets: [], intervalMs: 15000, deviceSettings: [], ...config }));
      if (url === "/api/devices/metadata") return Promise.resolve(response({ metadataById: {}, roomByZone: {} }));
      return Promise.resolve(response({ devices: [], enabled: config.deviceSettingsEnabled === true }));
    },
    requestAnimationFrame: (callback) => callback(),
    setTimeout: () => 0, clearTimeout: () => {},
  });
  context.window = context;
  for (const file of ["editMode.js", "app.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/dashboard", file), "utf8"), context);
  await flush(); await flush();
  return { node, selection };
}

test("the edit bar shows only the tools the configuration allows", async () => {
  const { node } = await boot({ deviceSettingsEnabled: true, widgetEditingEnabled: false, discoveryEnabled: true });
  assert.equal(node("#layout-edit").hidden, false);
  assert.deepEqual(["#edit-rooms", "#edit-select", "#edit-visibility", "#edit-discovery", "#edit-settings"].map((id) => node(id).hidden), [false, false, true, false, true]);
  node("#edit-rooms").dispatch("click");
  assert.equal(node("#rooms-dialog").open, true);
});

test("a read-only view gets no edit mode", async () => {
  const { node } = await boot({ readOnly: true, deviceSettingsEnabled: true, widgetEditingEnabled: true, discoveryEnabled: true });
  assert.equal(node("#layout-edit").listeners.has("click"), false);
});

test("selection follows the edit bar and ends with edit mode", async () => {
  const { node, selection } = await boot({ deviceSettingsEnabled: true });
  node("#layout-edit").dispatch("click");
  node("#edit-select").dispatch("click");
  assert.equal(node("#edit-select").textContent, "Završi odabir");
  assert.equal(node("#edit-select").attributes["aria-pressed"], "true");
  node("#layout-edit").dispatch("click");
  assert.deepEqual(selection, [true, false]);
  assert.equal(node("#edit-select").textContent, "Odaberi uređaje");
  assert.equal(node("#edit-select").attributes["aria-pressed"], "false");
});

for (const [hash, dialog, config] of [["#rooms", "#rooms-dialog", { deviceSettingsEnabled: true }], ["#visibility", "#visibility-dialog", { widgetEditingEnabled: true }], ["#discovery", "#discovery-dialog", { discoveryEnabled: true }]]) {
  test(`the ${hash} link opens its dialog and closing it returns focus to Uredi raspored`, async () => {
    const { node } = await boot(config, hash);
    assert.equal(node(dialog).open, true);
    node(dialog).close();
    node(dialog).dispatch("close");
    assert.equal(node("#layout-edit").focused, true);
  });
}
