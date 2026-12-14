const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../public/devices/deviceCards");
const { deviceMembership, sortDevicesForDisplay } = require("../public/devices/deviceModel");

// A small DOM fixture keeps these interaction tests independent of a browser or controller.
class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.listeners = new Map();
    this.dataset = {};
    this.style = { props: {}, setProperty(name, value) { this.props[name] = value; } };
    this.className = "";
    this.classList = {
      add: (name) => this.classList.toggle(name, true),
      toggle: (name, enabled) => {
        const classes = new Set(this.className.split(" ").filter(Boolean));
        if (enabled) classes.add(name); else classes.delete(name);
        this.className = [...classes].join(" ");
      },
    };
  }
  set textContent(value) { this.textAssignments = (this.textAssignments || 0) + 1; this.text = String(value); this.children = []; }
  get textContent() { return (this.text || "") + this.children.map((child) => child.textContent).join(""); }
  get childElementCount() { return this.children.length; }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  insertBefore(node, before) {
    if (node.parent) node.remove();
    const index = before ? this.children.indexOf(before) : -1;
    node.parent = this;
    if (index < 0) this.children.push(node); else this.children.splice(index, 0, node);
  }
  replaceChildren(...nodes) { this.children = []; this.text = ""; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); this.parent = null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, fn) { this.listeners.set(name, fn); }
  dispatch(name) { this.listeners.get(name)?.({ target: this }); }
  querySelectorAll(tag) { return descendants(this).filter((node) => node.tagName === tag); }
}

function descendants(node) { return node.children.flatMap((child) => [child, ...descendants(child)]); }
function byClass(container, name) { return descendants(container).filter((node) => node.className.split(" ").includes(name)); }
function flush() { return new Promise((resolve) => setImmediate(resolve)); }

function setup(t, initialDevices, onWrite, demo = false, initialReadAt, options = {}) {
  const previousDocument = globalThis.document;
  const previousModel = globalThis.IoTDeviceModel;
  let devices = initialDevices;
  let readAt = initialReadAt;
  const pageListeners = {};
  globalThis.document = {
    createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag), activeElement: null,
    documentElement: { dataset: options.app ? { app: "mobile" } : {} },
    addEventListener(type, listener) { (pageListeners[type] ||= []).push(listener); },
    removeEventListener(type, listener) { pageListeners[type] = (pageListeners[type] || []).filter((entry) => entry !== listener); },
  };
  // Moje postavke changes the view with this event (shared/mySettings.js).
  const cardView = (view) => { for (const listener of pageListeners["iot-cardviewchange"] || []) listener({ detail: { view } }); };
  // Devices are supplied ready-made; which card sits inside which is the real rule.
  globalThis.IoTDeviceModel = options.model || { buildDevices: () => devices, deviceMembership, sortDevicesForDisplay };
  const container = new Element("section");
  const view = create({ container, onWrite, onSettings: options.onSettings, onSelectionMode: options.onSelectionMode, onMove: options.onMove, onRefresh: options.onRefresh, onFloors: options.onFloors,
    readOnly: options.readOnly, controlDeviceKeys: options.controlDeviceKeys, searchToggleSlot: options.searchToggleSlot });
  const update = (next = devices, nextReadAt = readAt, overrides = {}) => { devices = next; readAt = nextReadAt; view.update({ status: "connected", demo, readAt, settingsEnabled: options.settingsEnabled, floors: options.floors, roomDetails: options.roomDetails, ...overrides }); };
  update();
  t.after(() => { view.destroy(); globalThis.document = previousDocument; globalThis.IoTDeviceModel = previousModel; });
  return { container, update, view, cardView };
}

function point(role, value, options = {}) {
  return {
    id: `01/ES/Device/Values/${role}`, role, value, state: 0, updatedAt: "before",
    controlAvailable: true, writeAllowed: true, liveControlAvailable: true,
    control: { min: 0, max: 100, step: 1, rangeConfirmed: true }, unit: "%", ...options,
  };
}

function device(type, roles) {
  return { key: `ES/${type}`, label: "Test device", type, roles, primary: Object.values(roles), diagnostics: [], other: [], support: [] };
}

test("a scoped user sees device controls only on the assigned control cards", async t => {
  const command = point("brightnessSet", 40);
  const controlled = device("light", { brightnessSet: command });
  const readOnly = { ...device("light", { brightnessSet: point("brightnessSet", 30) }), key: "ES/other-light" };
  const calls = [];
  const { container } = setup(t, [controlled, readOnly], async body => { calls.push(body); }, false, undefined, {
    readOnly: true, controlDeviceKeys: new Set([controlled.key]),
  });
  assert.equal(byClass(container, "dc-metric-value").length, 2);
  const [slider] = byClass(container, "dc-range");
  assert.equal(byClass(container, "dc-range").length, 1);
  assert.equal(slider.disabled, false);
  slider.value = "65";
  slider.dispatch("change");
  await flush();
  assert.deepEqual(calls, [{ widgetId: command.id, value: 65 }]);
});

test("live slider previews without a write, sends once on change, and separates accepted target from actual feedback", async (t) => {
  let finish;
  const calls = [];
  const set = point("brightnessSet", 40);
  const feedback = point("brightnessStatus", 11, { control: null });
  const light = device("light", { brightnessSet: set, brightnessStatus: feedback });
  const { container, update } = setup(t, [light], (command) => { calls.push(command); return new Promise((resolve) => { finish = resolve; }); });
  const input = byClass(container, "dc-range")[0];
  const toggle = byClass(container, "dc-toggle")[0];
  input.value = "67";
  input.dispatch("input");
  assert.equal(calls.length, 0);
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "11 %");
  input.dispatch("change");
  assert.deepEqual(calls, [{ widgetId: set.id, value: 67 }]);
  assert.equal(input.disabled, true);
  assert.equal(toggle.disabled, true);
  input.dispatch("change");
  toggle.dispatch("click");
  assert.equal(calls.length, 1);
  finish();
  await flush();
  assert.match(byClass(container, "dc-command-status")[0].textContent, /prihvaćena.*Čekam novo očitanje/);
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "11 %");
  update([device("light", { brightnessSet: { ...set, value: 67, updatedAt: "after" }, brightnessStatus: { ...feedback, value: 12 } })]);
  assert.match(byClass(container, "dc-command-status")[0].textContent, /potvrđena je novim očitanjem/);
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "12 %");
  assert.equal(byClass(container, "dc-reset")[0].hidden, true);
});

test("a failed live command is visible and is never retried by refresh", async (t) => {
  let calls = 0;
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container, update } = setup(t, [light], async () => { calls++; throw new Error("Kontroler nije dostupan."); });
  const input = byClass(container, "dc-range")[0];
  document.activeElement = input;
  input.value = "67";
  input.dispatch("change");
  await flush();
  assert.equal(calls, 1);
  assert.match(byClass(container, "dc-command-status")[0].textContent, /Slanje nije potvrđeno: Kontroler nije dostupan/);
  assert.equal(byClass(container, "dc-range")[0].value, "40");
  assert.equal(document.activeElement, input);
  update();
  await flush();
  assert.equal(calls, 1);
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "40 %");
});

test("a no-op command is confirmed by a fresh successful sync even when updatedAt stays unchanged", async (t) => {
  let finish;
  const calls = [];
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container, update } = setup(t, [light], (command) => { calls.push(command); return new Promise((resolve) => { finish = resolve; }); }, false, "initial-read");
  const input = byClass(container, "dc-range")[0];
  input.value = "40";
  input.dispatch("change");
  update([light], "read-during-write");
  finish();
  await flush();
  const status = byClass(container, "dc-command-status")[0];
  assert.match(status.textContent, /Čekam novo očitanje/);
  update([light], "read-during-write");
  assert.match(status.textContent, /Čekam novo očitanje/);
  update([light], "read-after-acceptance");
  assert.match(status.textContent, /potvrđena je novim očitanjem/);
  assert.equal(byClass(container, "dc-draft-line")[0].hidden, true);
  assert.deepEqual(calls, [{ widgetId: light.roles.brightnessSet.id, value: 40 }]);
});

test("a rejected command restores the focused select without blurring or retrying", async (t) => {
  let calls = 0;
  const power = point("power", 0, { unit: "", control: { options: [{ value: 0, label: "Off" }, { value: 1, label: "On" }] } });
  const { container, update } = setup(t, [device("climate", { power })], async () => { calls++; throw new Error("Upis odbijen."); });
  const select = byClass(container, "dc-select")[0];
  document.activeElement = select;
  select.value = "1";
  select.dispatch("change");
  await flush();
  assert.equal(select.value, "0");
  assert.equal(document.activeElement, select);
  assert.match(byClass(container, "dc-command-status")[0].textContent, /Upis odbijen/);
  update();
  assert.equal(calls, 1);
});

test("live controls respect local permission and server health", (t) => {
  const calls = [];
  const forbidden = point("brightnessSet", 40, { writeAllowed: false });
  const light = device("light", { brightnessSet: forbidden });
  const { container, update } = setup(t, [light], (command) => { calls.push(command); });
  assert.equal(byClass(container, "dc-toggle")[0].disabled, true);
  byClass(container, "dc-toggle")[0].dispatch("click");
  update([device("light", { brightnessSet: { ...forbidden, writeAllowed: true, state: 2 } })]);
  assert.equal(byClass(container, "dc-toggle")[0].disabled, true);
  byClass(container, "dc-toggle")[0].dispatch("click");
  assert.deepEqual(calls, []);
});

test("blind position and slat sliders display percentages and send percentage commands unchanged", async (t) => {
  const calls = [];
  const positionSet = point("positionSet", 36, {
    id: "01/ES/Device/Values/BlndPos", unit: "%",
    control: { kind: "range", min: 0, max: 100, step: 1, rangeConfirmed: true },
  });
  const slatSet = { ...positionSet, id: "01/ES/Device/Values/BlndSlt", role: "slatSet" };
  const { container } = setup(t, [device("blind", { positionSet, slatSet })], async (command) => { calls.push(command); });
  const [input, slatInput] = byClass(container, "dc-range");
  assert.equal(input.min, "0");
  assert.equal(input.max, "100");
  assert.equal(input.step, "1");
  assert.equal(byClass(container, "dc-control-output")[0].textContent, "36 %");
  assert.equal(byClass(container, "dc-control-label")[1].textContent, "Kut lamela");
  assert.equal(byClass(container, "dc-control-hint")[0].textContent, "Raspon 0–100 %");
  input.value = "37";
  input.dispatch("input");
  assert.equal(calls.length, 0);
  assert.equal(byClass(container, "dc-control-output")[0].textContent, "37 %");
  input.dispatch("change");
  await flush();
  assert.equal(slatInput.min, "0");
  assert.equal(slatInput.max, "100");
  assert.equal(slatInput.step, "1");
  slatInput.value = "42";
  slatInput.dispatch("input");
  assert.equal(calls.length, 1);
  assert.equal(byClass(container, "dc-control-output")[1].textContent, "42 %");
  slatInput.dispatch("change");
  await flush();
  assert.deepEqual(calls, [{ widgetId: positionSet.id, value: 37 }, { widgetId: slatSet.id, value: 42 }]);
});

test("demo controls remain local even when a real write callback is provided", async (t) => {
  const calls = [];
  const light = device("light", { brightnessSet: point("brightnessSet", 40, { writeAllowed: false, liveControlAvailable: false }) });
  const { container } = setup(t, [light], (command) => { calls.push(command); }, true);
  const input = byClass(container, "dc-range")[0];
  input.value = "67";
  input.dispatch("input");
  input.dispatch("change");
  byClass(container, "dc-toggle")[0].dispatch("click");
  await flush();
  assert.deepEqual(calls, []);
  assert.equal(byClass(container, "dc-reset")[0].hidden, false);
  assert.match(byClass(container, "dc-simulation-badge")[0].textContent, /Simulacija/);
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "40 %");
});

test("live enum selection sends the confirmed value and canonical source ID", async (t) => {
  const calls = [];
  const power = point("power", 0, { sourceId: "01/ES/Device/Points/OnOffMd", unit: "", control: { options: [{ value: 0, label: "Off" }, { value: 1, label: "On" }] } });
  const { container } = setup(t, [device("climate", { power })], async (command) => { calls.push(command); });
  const select = byClass(container, "dc-select")[0];
  select.value = "arbitrary";
  select.dispatch("change");
  assert.equal(calls.length, 0);
  select.value = "1";
  select.dispatch("change");
  await flush();
  assert.deepEqual(calls, [{ widgetId: power.sourceId, value: 1 }]);
});

test("temperature stepper respects confirmed bounds and retains fractional Kelvin values", async (t) => {
  const calls = [];
  const setpoint = point("setpoint", 35, { unit: "°C", control: { min: 5, max: 35, step: .5 } });
  const { container, update } = setup(t, [device("climate", { setpoint })], async (command) => { calls.push(command); });
  assert.equal(byClass(container, "dc-step-button")[1].disabled, true);
  byClass(container, "dc-step-button")[1].dispatch("click");
  assert.equal(calls.length, 0);
  update([device("climate", { setpoint: { ...setpoint, value: 298.15, unit: "K", control: { min: 278.15, max: 308.15, step: .5 } } })]);
  byClass(container, "dc-step-button")[1].dispatch("click");
  await flush();
  assert.equal(calls[0].value, 298.65);
});

test("device settings open with the latest model without issuing a controller command", (t) => {
  const writes = [];
  const settings = [];
  const initial = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container, update } = setup(t, [initial], (command) => writes.push(command), false, undefined, {
    onSettings: (current) => settings.push(current), settingsEnabled: true,
  });
  const button = byClass(container, "dc-settings-button")[0];
  assert.equal(button.hidden, false);
  assert.equal(button.attributes["aria-label"], "Postavke uređaja Test device");
  assert.equal(button.attributes["aria-haspopup"], "dialog");
  button.dispatch("click");
  assert.equal(settings[0], initial);

  const changed = { ...initial, label: "Kitchen light", roles: { brightnessSet: point("brightnessSet", 70, { state: 2, writeAllowed: false }) } };
  update([changed], undefined, { status: "offline" });
  assert.equal(button.attributes["aria-label"], "Postavke uređaja Kitchen light");
  assert.equal(button.hidden, false);
  assert.notEqual(button.disabled, true);
  button.dispatch("click");
  assert.equal(settings[1], changed);
  assert.deepEqual(writes, []);
});

test("device settings are hidden and inert when editing is unavailable", (t) => {
  const settings = [];
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container, update } = setup(t, [light], undefined, false, undefined, { onSettings: (current) => settings.push(current) });
  const button = byClass(container, "dc-settings-button")[0];
  assert.equal(button.hidden, true);
  button.dispatch("click");
  assert.deepEqual(settings, []);
  update([light], undefined, { settingsEnabled: true });
  assert.equal(button.hidden, false);
  update([light], undefined, { settingsEnabled: false });
  assert.equal(button.hidden, true);
  button.dispatch("click");
  assert.deepEqual(settings, []);
});

test("device settings remain hidden without a settings callback", (t) => {
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container } = setup(t, [light], undefined, false, undefined, { settingsEnabled: true });
  const button = byClass(container, "dc-settings-button")[0];
  assert.equal(button.hidden, true);
  button.dispatch("click");
});

test("persisted card title, room and device-local metrics update without changing the controlled point", async (t) => {
  const model = require("../public/devices/deviceModel");
  const owner = "ES/Room/L1";
  const set = { id: `01/${owner}/Values/LtPct`, value: 40, state: 0, writable: true };
  const feedback = { id: `01/${owner}/Values/LtVal`, value: 11, state: 0 };
  const temperature = { id: `01/${owner}/Values/RmTmp`, value: 24.1, state: 0, unit: "°C" };
  const outside = { ...temperature, id: "01/ES/Other/Values/RmTmp" };
  const writes = [];
  const { container, update, view } = setup(t, [], async (command) => writes.push(command), false, "first", { model });
  const state = {
    widgets: [set, feedback, temperature, outside], metadataById: { [set.id]: { writeable: 1 } }, roomByZone: { "ES/Room": "Kitchen" },
    deviceSettings: [{ key: owner, label: "Dining light", room: "Dining room", primaryPointId: temperature.id, secondaryPointIds: [feedback.id] }],
  };
  update([], "first", state);
  assert.equal(byClass(container, "dc-card-title")[0].textContent, "Dining light");
  assert.equal(byClass(container, "dc-room")[0].textContent, "Dining room");
  const main = byClass(container, "dc-metric-main")[0];
  assert.equal(byClass(main, "dc-metric-value")[0].textContent, "24,1 °C");
  assert.equal(byClass(main, "dc-metric-label")[0].textContent, "Temperatura");
  assert.equal(byClass(container, "dc-metric-value")[1].textContent, "11 %");
  const search = byClass(container, "dc-search")[0];
  search.value = "dining";
  search.dispatch("input");
  assert.equal(byClass(container, "dc-card")[0].hidden, false);
  assert.equal(byClass(container, "dc-card").length, 1);
  const slider = byClass(container, "dc-range")[0];
  slider.value = "67";
  slider.dispatch("change");
  await flush();
  assert.deepEqual(writes, [{ widgetId: set.id, value: 67 }]);
  assert.equal(view.getDevices()[0].key, owner);
  assert.equal(view.getDevices()[0].metrics.primary.id, temperature.id);
  search.value = "";
  search.dispatch("input");

  update([], "second", { ...state, deviceSettings: [{ key: owner, room: "Bedroom", primaryPointId: null, secondaryPointIds: [] }] });
  assert.equal(byClass(container, "dc-card-title")[0].textContent, "L1");
  assert.equal(byClass(container, "dc-room")[0].textContent, "Bedroom");
  assert.equal(byClass(byClass(container, "dc-card")[0], "dc-metric-value").length, 1);
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "11 %");
  const roomNames = byClass(container, "dc-room-toggle-name").map((entry) => entry.textContent);
  assert.equal(roomNames.includes("Dining room"), false);
  assert.equal(roomNames.includes("Bedroom"), true);
});

test("a missing chosen metric displays an unavailable placeholder instead of owner feedback", (t) => {
  const model = require("../public/devices/deviceModel");
  const owner = "ES/Room/L1";
  const { container, update } = setup(t, [], undefined, false, undefined, { model });
  const widgets = [
    { id: `01/${owner}/Values/LtPct`, value: 40, state: 0 },
    { id: `01/${owner}/Values/LtVal`, value: 11, state: 0 },
  ];
  update([], undefined, { widgets, deviceSettings: [{ key: owner, primaryPointId: `01/${owner}/Values/Deleted`, secondaryPointIds: [] }] });
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "—");
  assert.equal(byClass(container, "dc-metric-label")[0].textContent, "Odabrano očitanje nije dostupno");
  assert.equal(byClass(container, "dc-metric-value")[0].title, "Nedostupno");
  assert.equal(byClass(container, "dc-metric")[0].className.includes("dc-reading-warning"), true);
  assert.equal(byClass(container, "dc-range").length, 1);
});

test("primary display units update between automatic, literal and unitless without altering secondary units or controls", async (t) => {
  const model = require("../public/devices/deviceModel");
  const owner = "ES/Room/Group1";
  const set = { id: `01/${owner}/Values/GrpPct`, value: 80, state: 0, writable: true, unit: "None" };
  const secondary = { id: `01/${owner}/Values/RmCO2`, value: 580, state: 0, unit: "ppm" };
  const writes = [];
  const { container, update } = setup(t, [], async (command) => writes.push(command), false, undefined, { model });
  const state = { widgets: [set, secondary], metadataById: { [set.id]: { writeable: 1 } } };
  for (const [primaryUnit, expected] of [[null, "80 %"], ["", "80"], [" custom ", "80 custom"], [null, "80 %"]]) {
    update([], undefined, { ...state, deviceSettings: [{ key: owner, primaryUnit, secondaryPointIds: [secondary.id] }] });
    assert.equal(byClass(container, "dc-metric-value")[0].textContent, expected);
    assert.equal(byClass(container, "dc-metric-value")[1].textContent, "580 ppm");
    assert.equal(byClass(container, "dc-range")[0].min, "0");
    assert.equal(byClass(container, "dc-range")[0].max, "100");
    assert.equal(byClass(container, "dc-control-output")[0].textContent, "80 %");
  }
  assert.deepEqual(writes, []);
  update([], undefined, { ...state, deviceSettings: [{ key: owner, primaryUnit: "arbitrary label", secondaryPointIds: [secondary.id] }] });
  const slider = byClass(container, "dc-range")[0];
  slider.value = "55";
  slider.dispatch("change");
  await flush();
  assert.deepEqual(writes, [{ widgetId: set.id, value: 55 }]);
});

test("an explicit humidity display unit remains literal instead of applying the automatic RH abbreviation", (t) => {
  const model = require("../public/devices/deviceModel");
  const owner = "ES/Room/Sensor1";
  const humidity = { id: `01/${owner}/Values/RmRh`, value: 52, state: 0, unit: "%RH" };
  const { container, update } = setup(t, [], undefined, false, undefined, { model });
  for (const [primaryUnit, expected] of [[null, "52 %"], ["%RH", "52 %RH"], ["", "52"]]) {
    update([], undefined, { widgets: [humidity], deviceSettings: [{ key: owner, primaryPointId: humidity.id, primaryUnit }] });
    assert.equal(byClass(container, "dc-metric-value")[0].textContent, expected);
  }
});

test("device search narrows the list and survives reading updates", (t) => {
  const light = { ...device("light", { brightnessStatus: point("brightnessStatus", 20) }), label: "Svjetlo Čajna", room: { label: "Kitchen" } };
  const climate = { ...device("climate", { temperature: point("temperature", 22) }), key: "AS/Modbus/ACX01", label: "ACX01", room: { label: "Kitchen" } };
  const sensor = { ...device("sensor", { temperature: point("temperature", 21) }), label: "Outside" };
  const { container, update } = setup(t, [light, climate, sensor]);
  const search = byClass(container, "dc-search")[0];
  const visible = () => byClass(container, "dc-card").filter((card) => !card.hidden);
  search.value = "cajna";
  search.dispatch("input");
  assert.equal(visible().length, 1);
  assert.equal(byClass(visible()[0], "dc-card-title")[0].textContent, light.label);
  search.value = "modbus";
  search.dispatch("input");
  assert.equal(visible().length, 1);
  search.value = "nothing like this";
  search.dispatch("input");
  assert.equal(visible().length, 0);
  assert.equal(byClass(container, "dc-empty")[0].hidden, false);
  search.value = "modbus";
  search.dispatch("input");
  update([light, { ...climate, label: "ACX01 updated" }, sensor]);
  assert.equal(visible().length, 1);
  assert.equal(search.value, "modbus");
  assert.match(byClass(container, "dc-summary")[0].textContent, /1 od 3/);
  search.value = "";
  search.dispatch("input");
  assert.equal(visible().length, 3);
  assert.ok(byClass(container, "dc-room-toggle-name").some((name) => name.textContent === "Kitchen"));
});

test("bulk selection follows shown cards, survives refreshes and filters, and passes exact keys to the move dialog", (t) => {
  const light = { ...device("light", {}), room: { label: "Kitchen" } };
  const climate = { ...device("climate", {}), room: { label: "Office" } };
  const moves = [];
  const { container, update, view } = setup(t, [light, climate], undefined, false, undefined, {
    onMove: (devices) => moves.push(devices.map((entry) => entry.key)),
  });
  const state = { roomEditingEnabled: true, rooms: ["Empty room"] };
  update([light, climate], undefined, state);
  view.setSelectionMode(true);
  const search = byClass(container, "dc-search")[0];
  search.value = "Office";
  search.dispatch("input");
  byClass(container, "dc-select-shown")[0].dispatch("click");
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 1");
  search.value = "";
  search.dispatch("input");
  const checkbox = byClass(container, "dc-device-checkbox")[0];
  checkbox.checked = true;
  checkbox.dispatch("change");
  update([light, climate], undefined, state);
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 2");
  byClass(container, "dc-move-selection")[0].dispatch("click");
  assert.deepEqual(moves, [[climate.key, light.key]]);
  search.value = "no such device";
  search.dispatch("input");
  assert.equal(byClass(container, "dc-card").filter((card) => !card.hidden).length, 0);
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 2");
  update([climate], undefined, state);
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 1");
  view.clearSelection("Premješteno uređaja: 1.");
  assert.equal(byClass(container, "dc-selection-actions")[0].hidden, true);
  assert.equal(byClass(container, "dc-management-status")[0].textContent, "Premješteno uređaja: 1.");
});

function buildingDevices(count = 73) {
  return Array.from({ length: count }, (_, index) => ({
    ...device("sensor", { temperature: point("temperature", index, { unit: "°C" }) }),
    key: `AS/Sensor${String(index).padStart(3, "0")}`,
    label: `Sensor ${String(index).padStart(3, "0")}`,
    room: { label: index % 2 ? "Office" : "Kitchen" },
  }));
}

test("progressive cards mount 24 at a time and retain the loaded slice and fresh readings on updates", (t) => {
  const devices = buildingDevices();
  const { container, update, view } = setup(t, devices);
  assert.equal(view.getDevices().length, 73);
  assert.equal(byClass(container, "dc-card").length, 24);
  const more = byClass(container, "dc-load-button")[0];
  more.dispatch("click");
  assert.equal(byClass(container, "dc-card").length, 48);
  const originalFirstCard = byClass(container, "dc-card")[0];
  const next = devices.map((entry, index) => index === 40 ? { ...entry, roles: { temperature: point("temperature", 99, { unit: "°C" }) } } : entry);
  update(next);
  assert.equal(byClass(container, "dc-card").length, 48);
  assert.equal(byClass(container, "dc-card")[0], originalFirstCard);
  // Cards follow room order: Kitchen (even sensors) first, so sensor 40 is the 21st card.
  assert.equal(byClass(byClass(container, "dc-card")[20], "dc-metric-value")[0].textContent, "99 °C");
  more.dispatch("click");
  more.dispatch("click");
  assert.equal(byClass(container, "dc-card").length, 73);
  assert.equal(byClass(container, "dc-load-more")[0].hidden, true);
});

test("search reaches unloaded cards and reset filters restore the first batch with current values", (t) => {
  const devices = buildingDevices();
  const { container, update } = setup(t, devices);
  const search = byClass(container, "dc-search")[0];
  search.value = "sensor072";
  search.dispatch("input");
  assert.equal(byClass(container, "dc-card").length, 1);
  assert.equal(byClass(container, "dc-card-title")[0].textContent, "Sensor 072");
  update(devices.map((entry, index) => index === 0 ? { ...entry, label: "Fresh label" } : entry));
  search.value = "";
  search.dispatch("input");
  assert.equal(byClass(container, "dc-card").length, 24);
  assert.equal(byClass(container, "dc-card-title")[0].textContent, "Fresh label");
  assert.equal(byClass(container, "dc-load-count")[0].textContent, "Prikazane kartice: 24 od 73");
});

test("bulk selection includes all filtered devices before scrolling and preserves unloaded selections", (t) => {
  const devices = buildingDevices(642);
  const moves = [];
  const { container, update, view } = setup(t, devices, undefined, false, undefined, { onMove: (entries) => moves.push(entries.map((entry) => entry.key)) });
  update(devices, undefined, { roomEditingEnabled: true });
  view.setSelectionMode(true);
  byClass(container, "dc-select-shown")[0].dispatch("click");
  assert.equal(byClass(container, "dc-card").length, 24);
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 642");
  byClass(container, "dc-load-button")[0].dispatch("click");
  assert.equal(byClass(container, "dc-device-checkbox").every((checkbox) => checkbox.checked), true);
  const search = byClass(container, "dc-search")[0];
  search.value = "sensor641";
  search.dispatch("input");
  assert.equal(byClass(container, "dc-device-checkbox")[0].checked, true);
  byClass(container, "dc-move-selection")[0].dispatch("click");
  assert.deepEqual([...moves[0]].sort(), devices.map((entry) => entry.key).sort());
  update(devices.slice(1), undefined, { roomEditingEnabled: true });
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 641");
});

test("scroll observer loads the next batch and disconnects when the view is destroyed", (t) => {
  const previousObserver = globalThis.IntersectionObserver;
  let callback;
  let target;
  let disconnected = false;
  globalThis.IntersectionObserver = class {
    constructor(handler, options) { callback = handler; assert.match(options.rootMargin, /500px/); }
    observe(node) { target = node; }
    disconnect() { disconnected = true; }
  };
  t.after(() => { globalThis.IntersectionObserver = previousObserver; });
  const { container, view } = setup(t, buildingDevices());
  assert.equal(target, byClass(container, "dc-load-more")[0]);
  callback([{ isIntersecting: false }]);
  assert.equal(byClass(container, "dc-card").length, 24);
  callback([{ isIntersecting: true }]);
  assert.equal(byClass(container, "dc-card").length, 48);
  view.destroy();
  assert.equal(disconnected, true);
  callback([{ isIntersecting: true }]);
  assert.equal(byClass(container, "dc-card").length, 0);
});

function sensorWidgets(count = 30) {
  return Array.from({ length: count }, (_, index) => ({ id: `01/ES/Application/Items/Sensor${index}/Values/RmTmp`, value: 20, state: 0, unit: "°C", updatedAt: "initial" }));
}

test("a card refresh reads its own stable key, stays usable offline and never writes or resets a draft", async t => {
  let finish;
  const calls = [], writes = [];
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container, update } = setup(t, [light], command => writes.push(command), false, undefined, {
    onRefresh: target => { calls.push(target); return new Promise(resolve => { finish = resolve; }); },
  });
  const slider = byClass(container, "dc-range")[0];
  slider.value = "62"; slider.dispatch("input");
  update([light], undefined, { status: "offline" });
  const button = byClass(container, "dc-refresh-device")[0];
  assert.equal(button.disabled, undefined);
  button.dispatch("click"); button.dispatch("click");
  assert.deepEqual(calls, [{ scope: "device", id: light.key }]);
  assert.equal(button.disabled, true);
  assert.equal(button.attributes["aria-busy"], "true");
  assert.equal(byClass(container, "dc-range")[0], slider);
  assert.equal(slider.value, "62");
  finish({ readAt: "2026-11-06T12:00:00Z", pointCount: 2, errorCount: 0 }); await flush();
  assert.equal(button.disabled, false);
  assert.match(byClass(container, "dc-refresh-status").at(-1).textContent, /osvježeno.*2 pointova/);
  assert.deepEqual(writes, []);
});

test("heading refreshes keep their own target, and their status stays while searching", async t => {
  let finish;
  const calls = [];
  const devices = [
    { ...device("sensor", {}), key: "ES/A", label: "A", room: { id: "k1", label: "Kitchen", floorId: "f1" } },
    { ...device("sensor", {}), key: "ES/B", label: "B", room: { id: "office", label: "Office", floorId: "f1" } },
    { ...device("sensor", {}), key: "ES/C", label: "C", room: { id: "k2", label: "Kitchen", floorId: "f2" } },
  ];
  const { container } = setup(t, devices, undefined, false, undefined, {
    floors: [{ id: "f1", name: "1. kat A" }, { id: "f2", name: "1. kat B" }],
    onRefresh: target => { calls.push(target); return new Promise(resolve => { finish = resolve; }); },
  });
  const kitchens = byClass(container, "dc-grid-heading-room").filter(node => node.textContent === "Kitchen");
  assert.equal(kitchens.length, 2, "rooms with the same name keep separate headings");
  byClass(kitchens[1], "dc-heading-refresh")[0].dispatch("click");
  assert.deepEqual(calls[0], { scope: "room", id: "k2" });
  const search = byClass(container, "dc-search")[0]; search.value = "no results"; search.dispatch("input");
  assert.match(byClass(container, "dc-scope-status")[0].textContent, /Kitchen: čekam/, "the status stays while the heading is hidden");
  finish({ readAt: "2026-11-06T12:00:00Z", pointCount: 1, errorCount: 0 }); await flush();
  assert.match(byClass(container, "dc-scope-status")[0].textContent, /Kitchen: osvježeno/);
  search.value = ""; search.dispatch("input");
  byClass(byClass(container, "dc-grid-heading-floor").find(node => node.textContent === "1. kat A"), "dc-heading-refresh")[0].dispatch("click");
  assert.deepEqual(calls[1], { scope: "floor", id: "f1" });
  finish({ readAt: "2026-11-06T12:00:01Z", pointCount: 1, errorCount: 1 }); await flush();
  assert.match(byClass(container, "dc-scope-status")[0].textContent, /1\. kat A: .*1 bez očitanja/);
  assert.equal(byClass(container, "dc-scope-status")[0].className.includes("dc-refresh-error"), true);
});

test("a failed card refresh shows a retryable local error", async t => {
  const { container } = setup(t, [device("sensor", {})], undefined, false, undefined, {
    onRefresh: async () => { throw new Error("EWS nedostupan"); },
  });
  const button = byClass(container, "dc-refresh-device")[0];
  button.dispatch("click"); await flush();
  assert.equal(button.disabled, false);
  assert.match(byClass(container, "dc-refresh-status").at(-1).textContent, /nije uspjelo.*EWS nedostupan/);
});

test("the floor list names each floor once, known floors first, and every floor can be reached", t => {
  const devices = Array.from({ length: 52 }, (_, index) => ({
    ...device("sensor", {}), key: `ES/S${index}`, label: `S${index}`,
    room: { id: `r${index}`, label: index < 39 ? `Room ${index % 13}` : `Room · ZX${index}`, floorId: index < 39 ? `floor:${Math.floor(index / 13) + 1}` : null },
  }));
  const lists = [];
  const { view } = setup(t, devices, undefined, false, undefined, { floors: [1, 2, 3].map(n => ({ id: `floor:${n}`, name: `${n}. kat` })), onFloors: floors => lists.push(floors) });
  assert.deepEqual(lists.at(-1), [
    { key: "floor:1", label: "1. kat", count: 13 }, { key: "floor:2", label: "2. kat", count: 13 },
    { key: "floor:3", label: "3. kat", count: 13 }, { key: "unknown", label: "Kat nije određen", count: 13 },
  ]);
  for (const { key } of lists.at(-1)) assert.equal(view.jumpToFloor(key), true, key);
});

test("level zero, unknown floors and devices without a room each get a heading; an empty floor gets none", t => {
  const devices = [
    { ...device("sensor", {}), key: "ES/Level0", room: { label: "Guard room", floorId: "floor:0" } },
    { ...device("sensor", {}), key: "ES/Floor3", room: { label: "Kitchen", floorId: "floor:3" } },
    { ...device("sensor", {}), key: "ES/Unknown", room: { label: "Office 301 · ZX11" } },
    { ...device("sensor", {}), key: "ES/Unassigned" },
  ];
  const lists = [];
  const { container, update } = setup(t, devices, undefined, false, undefined, { onFloors: floors => lists.push(floors) });
  update(devices, undefined, { floors: [0, 2, 3].map(n => ({ id: `floor:${n}`, name: `${n}. kat` })), roomDetails: [{ id: "empty", name: "Empty room", floorId: "floor:2" }] });
  assert.deepEqual(gridSequence(container), ["F:0. kat", "R:Guard room", "ES/Level0", "F:3. kat", "R:Kitchen", "ES/Floor3",
    "F:Kat nije određen", "R:Office 301 · ZX11", "ES/Unknown", "F:Bez prostorije", "ES/Unassigned"]);
  assert.deepEqual(lists.at(-1).map(floor => floor.key), ["floor:0", "floor:3", "unknown", "unassigned"]);
});


test("incremental readings keep heading identity, and a removed floor drops its heading and list entry", t => {
  const model = require("../public/devices/deviceModel");
  const first = { id: "01/ES/Zones/Z101/S1/Values/RmTmp", value: 20, state: 0, unit: "°C" };
  const second = { id: "01/ES/Zones/Z201/S2/Values/RmTmp", value: 21, state: 0, unit: "°C" };
  const lists = [];
  const { container, update, view } = setup(t, [], undefined, false, "first", { model, onFloors: floors => lists.push(floors) });
  const options = { widgets: [first, second], roomByZone: { "ES/Zones/Z101": "Kitchen1", "ES/Zones/Z201": "Kitchen2" }, floors: [1, 2].map(n => ({ id: `floor:${n}`, name: `${n}. kat` })), roomDetails: [1, 2].map(n => ({ id: `Kitchen${n}`, name: "Kitchen", floorId: `floor:${n}` })) };
  update([], "first", options);
  const heading = byClass(container, "dc-grid-heading-floor").find(node => node.textContent === "2. kat");
  const reports = lists.length;
  assert.deepEqual(view.updateValues({ widgets: [{ id: second.id, value: 24 }], readAt: "second" }), { changedDevices: 1, updatedCards: 1 });
  assert.equal(byClass(container, "dc-grid-heading-floor").find(node => node.textContent === "2. kat"), heading);
  assert.equal(lists.length, reports, "a reading does not resend the floor list");
  update([], "third", { ...options, widgets: [first], floors: options.floors.slice(0, 1), roomDetails: options.roomDetails.slice(0, 1) });
  assert.equal(byClass(container, "dc-grid-heading-floor").some(node => node.textContent === "2. kat"), false);
  assert.deepEqual(lists.at(-1).map(floor => floor.key), ["floor:1"]);
  assert.equal(view.jumpToFloor("floor:2"), false);
  assert.equal(byClass(container, "dc-card")[0].dataset.deviceKey, "ES/Zones/Z101/S1");
});

test("incremental values touch only the changed visible card and skip filtering and unchanged syncs", (t) => {
  const widgets = sensorWidgets();
  const { container, view, update } = setup(t, [], undefined, false, "initial", { model: require("../public/devices/deviceModel") });
  update([], "initial", { widgets });
  const cards = byClass(container, "dc-card");
  const untouched = byClass(cards[0], "dc-metric-value")[0];
  const assignments = untouched.textAssignments;
  const result = view.updateValues({ widgets: [{ id: widgets[1].id, value: 25 }], readAt: "second" });
  assert.deepEqual(result, { changedDevices: 1, updatedCards: 1 });
  assert.equal(byClass(cards[1], "dc-metric-value")[0].textContent, "25 °C");
  assert.equal(untouched.textAssignments, assignments);
  const titleAssignments = byClass(cards[1], "dc-card-title")[0].textAssignments;
  const summary = byClass(container, "dc-summary")[0];
  const summaryAssignments = summary.textAssignments;
  assert.deepEqual(view.updateValues({ readAt: "third" }), { changedDevices: 0, updatedCards: 0 });
  assert.equal(byClass(cards[1], "dc-card-title")[0].textAssignments, titleAssignments);
  assert.equal(summary.textAssignments, summaryAssignments);
});

test("unloaded card readings stay current without mounting cards or losing bulk selections", (t) => {
  const widgets = sensorWidgets();
  const { container, view, update } = setup(t, [], undefined, false, "initial", { model: require("../public/devices/deviceModel"), onMove() {} });
  update([], "initial", { widgets, roomEditingEnabled: true });
  view.setSelectionMode(true);
  byClass(container, "dc-select-shown")[0].dispatch("click");
  assert.deepEqual(view.updateValues({ widgets: [{ id: widgets[29].id, value: 77 }], readAt: "second" }), { changedDevices: 1, updatedCards: 0 });
  assert.equal(byClass(container, "dc-card").length, 24);
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 30");
  byClass(container, "dc-load-button")[0].dispatch("click");
  const last = byClass(container, "dc-card")[29];
  assert.equal(byClass(last, "dc-metric-value")[0].textContent, "77 °C");
  assert.equal(byClass(last, "dc-device-checkbox")[0].checked, true);
});

test("a no-op command receives readback on an unchanged incremental sync and status changes still disable controls", async (t) => {
  const set = { id: "01/ES/Application/Items/Light/Values/LtPct", value: 40, state: 0, writable: true, updatedAt: "same" };
  const calls = [];
  const { container, view, update } = setup(t, [], async (command) => calls.push(command), false, "initial", { model: require("../public/devices/deviceModel") });
  update([], "initial", { widgets: [set], metadataById: { [set.id]: { writeable: 1 } } });
  const input = byClass(container, "dc-range")[0];
  input.value = "40";
  input.dispatch("change");
  await flush();
  assert.match(byClass(container, "dc-command-status")[0].textContent, /Čekam novo očitanje/);
  assert.deepEqual(view.updateValues({ readAt: "second" }), { changedDevices: 0, updatedCards: 1 });
  assert.match(byClass(container, "dc-command-status")[0].textContent, /potvrđena je novim očitanjem/);
  assert.deepEqual(view.updateValues({ readAt: "third" }), { changedDevices: 0, updatedCards: 0 });
  const model = view.getDevices()[0];
  view.updateValues({ status: "offline" });
  assert.equal(input.disabled, true);
  view.updateValues({ status: "connected" });
  assert.equal(input.disabled, false);
  assert.equal(view.getDevices()[0], model);
  assert.equal(calls.length, 1);
});

test("a filtered-out command confirms from a fresh sync and shows its current result when revealed", async (t) => {
  const set = { id: "01/ES/Application/Items/Light/Values/LtPct", value: 40, state: 0, writable: true, updatedAt: "same" };
  let calls = 0;
  const { container, view, update } = setup(t, [], async () => calls++, false, "initial", { model: require("../public/devices/deviceModel") });
  update([], "initial", { widgets: [set, ...sensorWidgets(1)], metadataById: { [set.id]: { writeable: 1 } } });
  const input = byClass(container, "dc-range")[0];
  input.value = "40";
  input.dispatch("change");
  await flush();
  const search = byClass(container, "dc-search")[0];
  search.value = "Sensor0";
  search.dispatch("input");
  assert.equal(byClass(container, "dc-range").length, 0);
  assert.deepEqual(view.updateValues({ readAt: "second" }), { changedDevices: 0, updatedCards: 0 });
  search.value = "Light";
  search.dispatch("input");
  assert.match(byClass(container, "dc-command-status")[0].textContent, /potvrđena je novim očitanjem/);
  assert.equal(calls, 1);
});

test("a changed read that contradicts a no-op target cannot confirm that command", async (t) => {
  const set = { id: "01/ES/Application/Items/Light/Values/LtPct", value: 40, state: 0, writable: true, updatedAt: "initial" };
  const { container, view, update } = setup(t, [], async () => {}, false, "initial", { model: require("../public/devices/deviceModel") });
  update([], "initial", { widgets: [set], metadataById: { [set.id]: { writeable: 1 } } });
  const input = byClass(container, "dc-range")[0];
  input.value = "40";
  input.dispatch("change");
  await flush();
  view.updateValues({ widgets: [{ id: set.id, value: 41, updatedAt: "second" }], readAt: "second" });
  view.updateValues({ readAt: "second" });
  assert.match(byClass(container, "dc-command-status")[0].textContent, /Čekam novo očitanje/);
  view.updateValues({ widgets: [{ id: set.id, value: 40, updatedAt: "third" }], readAt: "third" });
  assert.match(byClass(container, "dc-command-status")[0].textContent, /potvrđena je novim očitanjem/);
});

test("only the command's own fresh point can confirm a partial read, including a no-op command", async t => {
  const a = { id: "01/ES/Application/Items/LightA/Values/LtPct", value: 40, state: 0, writable: true, updatedAt: "initial", readAt: "first" };
  const b = { ...a, id: "01/ES/Application/Items/LightB/Values/LtPct" };
  const { container, view, update } = setup(t, [], async () => {}, false, "full-first", { model: require("../public/devices/deviceModel") });
  update([], "full-first", { widgets: [a, b], metadataById: { [a.id]: { writeable: 1 }, [b.id]: { writeable: 1 } } });
  const input = byClass(container, "dc-range")[0]; input.value = "40"; input.dispatch("change"); await flush();
  view.updateValues({ widgets: [{ id: b.id, readAt: "other-room" }] });
  assert.match(byClass(container, "dc-command-status")[0].textContent, /Čekam novo očitanje/);
  view.updateValues({ widgets: [{ id: a.id, readAt: "own-room" }] });
  assert.match(byClass(container, "dc-command-status")[0].textContent, /potvrđena je novim očitanjem/);
});

test("light group cards hold their listed lights in a closed disclosure and release them when the group is filtered out", (t) => {
  const group = { ...device("lightGroup", { brightnessSet: point("brightnessSet", 50) }), key: "ES/GRP", label: "Grupa hodnik" };
  const member = { ...device("light", { brightnessSet: point("brightnessSet", 20, { id: "01/ES/L1/Values/LtPct" }) }), key: "ES/L1", label: "Svjetlo 1" };
  const loose = { ...device("light", { brightnessSet: point("brightnessSet", 30, { id: "01/ES/L2/Values/LtPct" }) }), key: "ES/L2", label: "Svjetlo 2" };
  const calls = [];
  const { container, update } = setup(t, [group, member, loose], async (body) => { calls.push(body); });
  const settings = { deviceSettings: [{ key: group.key, lightMembers: [member.key, "ES/absent"] }] };
  update(undefined, undefined, settings);
  const grid = byClass(container, "dc-grid")[0];
  const keys = (node) => node.children.map((child) => child.dataset.deviceKey);
  assert.deepEqual(keys(grid), [group.key, loose.key]);
  const panel = byClass(container, "dc-group-members")[0];
  assert.equal(panel.open, undefined);
  assert.equal(panel.hidden, false);
  assert.equal(panel.children[0].textContent, "Svjetla u grupi (1)");
  assert.deepEqual(keys(byClass(panel, "dc-group-member-list")[0]), [member.key]);
  assert.equal(byClass(container, "dc-load-count")[0].textContent, "Prikazane kartice: 2 od 2");

  // The nested light keeps its own controls and command identity.
  const nestedNode = byClass(panel, "dc-group-member-list")[0].children[0];
  const slider = byClass(nestedNode, "dc-range")[0];
  slider.value = "70";
  slider.dispatch("change");
  assert.deepEqual(calls, [{ widgetId: member.roles.brightnessSet.id, value: 70 }]);

  // Open state and node identity survive a settings refresh.
  panel.open = true;
  update(undefined, undefined, settings);
  assert.equal(byClass(container, "dc-group-members")[0], panel);
  assert.equal(panel.open, true);
  assert.equal(byClass(panel, "dc-group-member-list")[0].children[0], nestedNode);

  // A search that leaves the group out shows the light on its own, captioned with its group.
  const search = byClass(container, "dc-search")[0];
  search.value = "svjetlo";
  search.dispatch("input");
  assert.deepEqual(keys(grid), [member.key, loose.key]);
  assert.equal(byClass(nestedNode, "dc-group-note")[0].textContent, "U grupi: Grupa hodnik");

  // A text search lists matching lights flat instead of hiding them in a closed group.
  search.value = "svjetlo 1";
  search.dispatch("input");
  assert.deepEqual(keys(grid), [member.key]);
  search.value = "";
  search.dispatch("input");

  // Removing membership returns the light to the main list.
  update(undefined, undefined, { deviceSettings: [] });
  assert.deepEqual(keys(grid), [group.key, member.key, loose.key]);
  assert.equal(panel.hidden, true);
  assert.equal(byClass(nestedNode, "dc-group-note")[0].hidden, true);
});

test("a light listed in a group opens its extra actions on request and stays open across updates", (t) => {
  const group = { ...device("lightGroup", { brightnessSet: point("brightnessSet", 50) }), key: "ES/GRP", label: "Grupa hodnik" };
  const member = { ...device("light", { brightnessSet: point("brightnessSet", 20, { id: "01/ES/L1/Values/LtPct" }) }), key: "ES/L1", label: "Svjetlo 1" };
  const { container, update } = setup(t, [group, member], async () => {});
  const settings = { deviceSettings: [{ key: group.key, lightMembers: [member.key] }] };
  update(undefined, undefined, settings);
  const row = byClass(container, "dc-group-member-list")[0].children[0];
  const expand = byClass(row, "dc-member-expand")[0];
  assert.ok(expand, "the listed light has no control for its extra actions");
  const isOpen = () => row.className.split(" ").includes("dc-member-open");
  assert.equal(isOpen(), false);
  assert.equal(expand.attributes["aria-expanded"], "false");
  assert.equal(expand.attributes["aria-label"], "Više o uređaju Svjetlo 1");

  expand.dispatch("click");
  assert.equal(isOpen(), true);
  assert.equal(expand.attributes["aria-expanded"], "true");

  // New readings must not close what the user opened.
  update([group, { ...member, roles: { brightnessSet: point("brightnessSet", 45, { id: "01/ES/L1/Values/LtPct" }) } }], undefined, settings);
  assert.equal(isOpen(), true);
  assert.equal(expand.attributes["aria-expanded"], "true");

  expand.dispatch("click");
  assert.equal(isOpen(), false);
  assert.equal(expand.attributes["aria-expanded"], "false");
});

test("a light listed by two groups shows a full row in each and shares its command state", async (t) => {
  const roomA = { id: "rA", label: "Ured A", floorId: "f1" }, roomB = { id: "rB", label: "Ured B", floorId: "f1" };
  const groupA = { ...device("lightGroup", { brightnessSet: point("brightnessSet", 50, { id: "01/ES/GA/Values/LtPct" }) }), key: "ES/GA", label: "Grupa A", room: roomA };
  const groupB = { ...device("lightGroup", { brightnessSet: point("brightnessSet", 50, { id: "01/ES/GB/Values/LtPct" }) }), key: "ES/GB", label: "Grupa B", room: roomB };
  const light = { ...device("light", { brightnessSet: point("brightnessSet", 20, { id: "01/ES/L1/Values/LtPct" }) }), key: "ES/L1", label: "Svjetlo 1", room: roomB };
  const calls = [];
  let finishWrite;
  const { container, update, view } = setup(t, [groupA, groupB, light], (body) => { calls.push(body); return new Promise((resolve) => { finishWrite = resolve; }); },
    false, undefined, { floors: [{ id: "f1", name: "1. kat" }], onMove: () => {} });
  const settings = { roomEditingEnabled: true, deviceSettings: [{ key: groupA.key, lightMembers: [light.key] }, { key: groupB.key, lightMembers: [light.key, "ES/absent"] }] };
  update(undefined, undefined, settings);
  const grid = byClass(container, "dc-grid")[0];
  const cardOf = (key) => grid.children.find((node) => node.dataset.deviceKey === key);
  const panelOf = (key) => byClass(cardOf(key), "dc-group-members")[0];
  const rowsOf = (key) => byClass(panelOf(key), "dc-group-member-list")[0].children;
  assert.deepEqual(gridCardKeys(container), [groupA.key, groupB.key]);
  assert.deepEqual(rowsOf(groupA.key).map((node) => node.dataset.deviceKey), [light.key]);
  assert.deepEqual(rowsOf(groupB.key).map((node) => node.dataset.deviceKey), [light.key]);
  const rowA = rowsOf(groupA.key)[0], rowB = rowsOf(groupB.key)[0];
  assert.notEqual(rowA, rowB);
  assert.equal(panelOf(groupA.key).children[0].textContent, "Svjetla u grupi (1)");
  assert.equal(panelOf(groupB.key).children[0].textContent, "Svjetla u grupi (1)");

  // A command from one row is visible in both while it is pending.
  const slider = byClass(rowB, "dc-range")[0];
  slider.value = "70";
  slider.dispatch("change");
  assert.deepEqual(calls, [{ widgetId: light.roles.brightnessSet.id, value: 70 }]);
  assert.equal(byClass(rowA, "dc-command-status")[0].hidden, false);
  assert.equal(byClass(rowB, "dc-command-status")[0].hidden, false);
  finishWrite();
  await flush();
  assert.match(byClass(rowA, "dc-command-status")[0].textContent, /prihvaćena/);
  assert.match(byClass(rowB, "dc-command-status")[0].textContent, /prihvaćena/);

  // Open state belongs to the row.
  byClass(rowA, "dc-member-expand")[0].dispatch("click");
  assert.equal(rowA.className.split(" ").includes("dc-member-open"), true);
  assert.equal(rowB.className.split(" ").includes("dc-member-open"), false);

  // Selection is per device: ticking one row ticks the other, and the light counts once.
  view.setSelectionMode(true);
  const checkboxA = byClass(rowA, "dc-device-checkbox")[0];
  checkboxA.checked = true;
  checkboxA.dispatch("change");
  const search = byClass(container, "dc-search")[0];
  search.dispatch("input");
  assert.equal(byClass(rowB, "dc-device-checkbox")[0].checked, true);
  assert.equal(rowB.className.split(" ").includes("dc-card-selected"), true);
  assert.equal(byClass(container, "dc-select-shown")[0].textContent, "Odaberi sve rezultate (3)");
  byClass(container, "dc-select-shown")[0].dispatch("click");
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 3");
  view.setSelectionMode(false);

  // With both groups left out by a search, the light stands alone once and names both groups.
  search.value = "svjetlo";
  search.dispatch("input");
  assert.deepEqual(gridCardKeys(container), [light.key]);
  assert.equal(cardOf(light.key), rowA);
  assert.equal(rowB.hidden, true);
  assert.equal(byClass(rowA, "dc-group-note")[0].textContent, "U grupama: Grupa A, Grupa B");
  search.value = "";
  search.dispatch("input");
  assert.equal(byClass(rowA, "dc-group-note")[0].hidden, true);
  assert.equal(byClass(rowB, "dc-group-note")[0].hidden, true);

  // Removing the light from Grupa B removes only that row.
  update(undefined, undefined, { ...settings, deviceSettings: [settings.deviceSettings[0], { key: groupB.key, lightMembers: [] }] });
  assert.deepEqual(gridCardKeys(container), [groupA.key, groupB.key]);
  assert.equal(panelOf(groupB.key).hidden, true);
  assert.equal(rowsOf(groupA.key)[0], rowA);
  assert.equal(rowB.parent, null);

  // Removing it from the first group instead leaves exactly one row, in the second group.
  update(undefined, undefined, { ...settings, deviceSettings: [{ key: groupA.key, lightMembers: [] }, settings.deviceSettings[1]] });
  assert.deepEqual(gridCardKeys(container), [groupA.key, groupB.key]);
  assert.equal(panelOf(groupA.key).hidden, true);
  assert.equal(panelOf(groupB.key).hidden, false);
  assert.deepEqual(rowsOf(groupB.key).map((node) => node.dataset.deviceKey), [light.key]);
  assert.equal(byClass(grid, "dc-card").filter((node) => node.dataset.deviceKey === light.key).length, 1);

  // Saved order names the groups; display order places the light's own card. An absent group adds nothing.
  update(undefined, undefined, { ...settings, deviceSettings: [{ key: "ES/gone", lightMembers: [light.key] }, settings.deviceSettings[1], settings.deviceSettings[0]] });
  assert.equal(rowsOf(groupA.key)[0], rowA);
  assert.deepEqual(rowsOf(groupB.key).map((node) => node.dataset.deviceKey), [light.key]);
  search.value = "svjetlo";
  search.dispatch("input");
  assert.equal(byClass(rowA, "dc-group-note")[0].textContent, "U grupama: Grupa B, Grupa A");
});

test("a rejected write shows its error on every row of a light listed by two groups", async (t) => {
  const roomA = { id: "rA", label: "Ured A", floorId: "f1" };
  const groupA = { ...device("lightGroup", { brightnessSet: point("brightnessSet", 50, { id: "01/ES/GA/Values/LtPct" }) }), key: "ES/GA", label: "Grupa A", room: roomA };
  const groupB = { ...device("lightGroup", { brightnessSet: point("brightnessSet", 50, { id: "01/ES/GB/Values/LtPct" }) }), key: "ES/GB", label: "Grupa B", room: roomA };
  const light = { ...device("light", { brightnessSet: point("brightnessSet", 20, { id: "01/ES/L1/Values/LtPct" }) }), key: "ES/L1", label: "Svjetlo 1", room: roomA };
  const { container, update } = setup(t, [groupA, groupB, light], async () => { throw new Error("Kontroler odbija naredbu"); },
    false, undefined, { floors: [{ id: "f1", name: "1. kat" }], onMove: () => {} });
  update(undefined, undefined, { roomEditingEnabled: true, deviceSettings: [{ key: groupA.key, lightMembers: [light.key] }, { key: groupB.key, lightMembers: [light.key] }] });
  const grid = byClass(container, "dc-grid")[0];
  const rowOf = (key) => byClass(grid.children.find((node) => node.dataset.deviceKey === key), "dc-group-member-list")[0].children[0];
  const rowA = rowOf(groupA.key), rowB = rowOf(groupB.key);
  assert.notEqual(rowA, rowB);
  const slider = byClass(rowA, "dc-range")[0];
  slider.value = "70";
  slider.dispatch("change");
  await flush();
  for (const row of [rowA, rowB]) {
    const status = byClass(row, "dc-command-status")[0];
    assert.equal(status.hidden, false);
    assert.match(status.textContent, /Kontroler odbija naredbu/);
  }
});

test("a zone card lists its paired sensors, and a saved or emptied list replaces the automatic choice", (t) => {
  const reading = (owner, value) => point("illuminance", value, { id: `01/${owner}/Values/LtLvl`, controlAvailable: false, writeAllowed: false, liveControlAvailable: false, control: undefined, unit: "lx" });
  const sensor = (key, label) => ({ ...device("sensor", { illuminance: reading(key, 300) }), key, label });
  const zone = { ...device("zone", { illuminance: reading("ES/Zones/Z1", 310) }), key: "ES/Zones/Z1", label: "Zona Z1" };
  const first = sensor("ES/Net/Zones/Z1/S1", "Senzor 1"), second = sensor("ES/Net/Zones/Z1/S2", "Senzor 2"), loose = sensor("ES/Net/IO/S9", "Senzor 9");
  const { container, update } = setup(t, [zone, first, second, loose], async () => {});
  const grid = byClass(container, "dc-grid")[0];
  const keys = (node) => node.children.map((child) => child.dataset.deviceKey);
  const panel = () => byClass(grid.children[0], "dc-group-members")[0];
  const listed = () => keys(byClass(panel(), "dc-group-member-list")[0]);

  // No saved list: the sensors the model pairs with the zone are inside it.
  assert.deepEqual(keys(grid), [zone.key, loose.key]);
  assert.equal(panel().children[0].textContent, "Senzori u zoni (2)");
  assert.deepEqual(listed(), [first.key, second.key]);

  // The administrator's list replaces the automatic choice and may add an unpaired sensor.
  update(undefined, undefined, { deviceSettings: [{ key: zone.key, sensorMembers: [second.key, loose.key] }] });
  assert.deepEqual(keys(grid), [zone.key, first.key]);
  assert.deepEqual(listed(), [second.key, loose.key]);

  // An emptied list means no sensors, not a return to the automatic choice.
  update(undefined, undefined, { deviceSettings: [{ key: zone.key, sensorMembers: [] }] });
  assert.deepEqual(keys(grid), [zone.key, first.key, second.key, loose.key]);
  assert.equal(panel().hidden, true);

  // With the zone left out by a search, a paired sensor stands alone and names its zone.
  update(undefined, undefined, { deviceSettings: [] });
  const search = byClass(container, "dc-search")[0];
  search.value = "senzor";
  search.dispatch("input");
  assert.deepEqual(keys(grid), [first.key, second.key, loose.key]);
  assert.equal(byClass(grid.children[0], "dc-group-note")[0].textContent, "U zoni: Zona Z1");
});

const gridCardKeys = (container) => byClass(container, "dc-grid")[0].children.filter((node) => node.dataset.deviceKey).map((node) => node.dataset.deviceKey);
const officeRoom = (id, label) => ({ id, label, floorId: "f1" });

test("cards are ordered by room and type, and a repeated update keeps that order", (t) => {
  const climate = { ...device("climate", {}), key: "ES/C", label: "Klima", room: officeRoom("r1", "Ured 1") };
  const zone = { ...device("zone", {}), key: "ES/Z", label: "Zona", room: officeRoom("r1", "Ured 1") };
  const other = { ...device("light", {}), key: "ES/L", label: "Svjetlo", room: officeRoom("r0", "Arhiva") };
  const { container, update } = setup(t, [climate, zone, other], undefined, false, undefined, { floors: [{ id: "f1", name: "1. kat" }] });
  assert.deepEqual(gridCardKeys(container), ["ES/L", "ES/Z", "ES/C"]);
  update([{ ...climate }, zone, other]);
  assert.deepEqual(gridCardKeys(container), ["ES/L", "ES/Z", "ES/C"]);
});

test("a room change delivered through updateValues moves the card, a value-only change moves nothing", (t) => {
  const climate = { ...device("climate", {}), key: "ES/C", label: "Klima", room: officeRoom("r1", "Ured 1") };
  const zone = { ...device("zone", {}), key: "ES/Z", label: "Zona", room: officeRoom("r1", "Ured 1") };
  const other = { ...device("light", {}), key: "ES/L", label: "Svjetlo", room: officeRoom("r0", "Arhiva") };
  let changed = [];
  const model = {
    createDeviceIndex: () => ({ getDevices: () => [climate, zone, other], updateValues: () => changed }),
    deviceMembership, sortDevicesForDisplay,
  };
  const { container, view } = setup(t, [], undefined, false, undefined, { model, floors: [{ id: "f1", name: "1. kat" }] });
  assert.deepEqual(gridCardKeys(container), ["ES/L", "ES/Z", "ES/C"]);
  changed = [{ ...other, label: "Svjetlo" }];
  view.updateValues({ widgets: [] });
  assert.deepEqual(gridCardKeys(container), ["ES/L", "ES/Z", "ES/C"]);
  changed = [{ ...other, room: officeRoom("r9", "Zzz") }];
  view.updateValues({ widgets: [] });
  assert.deepEqual(gridCardKeys(container), ["ES/Z", "ES/C", "ES/L"]);
});

const twoFloors = [{ id: "f1", name: "1. kat" }, { id: "f2", name: "2. kat" }];
const placed = (type, key, label, room) => ({ ...device(type, {}), key, label, room });
const gridHeadings = (container) => byClass(byClass(container, "dc-grid")[0], "dc-grid-heading")
  .map((node) => `${node.className.includes("dc-grid-heading-floor") ? "F" : "R"}:${node.textContent}`);
const gridSequence = (container) => byClass(container, "dc-grid")[0].children
  .map((node) => node.dataset.deviceKey || `${node.className.includes("dc-grid-heading-floor") ? "F" : "R"}:${node.textContent}`);

test("a floor heads each room before its cards", (t) => {
  const devices = [
    placed("climate", "ES/C10", "Klima", { id: "r10", label: "Ured 10", floorId: "f1" }),
    placed("light", "ES/L2", "Svjetlo", { id: "r2", label: "Ured 2", floorId: "f1" }),
    placed("zone", "ES/Z2", "Zona", { id: "r2", label: "Ured 2", floorId: "f1" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Ured 2", "ES/Z2", "ES/L2", "R:Ured 10", "ES/C10"]);
});

test("every floor and room gets a heading", (t) => {
  const devices = [
    placed("light", "ES/A", "A", { id: "r1", label: "Ured 1", floorId: "f1" }),
    placed("light", "ES/B", "B", { id: "r2", label: "Hodnik", floorId: "f2" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Ured 1", "ES/A", "F:2. kat", "R:Hodnik", "ES/B"]);
});

test("a room split by load more keeps a single heading", (t) => {
  const devices = [
    ...Array.from({ length: 30 }, (_, index) => placed("light", `ES/L${index}`, `Svjetlo ${index}`, { id: "big", label: "Dvorana", floorId: "f1" })),
    placed("light", "ES/X", "Svjetlo", { id: "small", label: "Ured", floorId: "f1" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridHeadings(container), ["F:1. kat", "R:Dvorana"]);
  assert.equal(byClass(container, "dc-card").length, 24);
  byClass(container, "dc-load-button")[0].dispatch("click");
  assert.deepEqual(gridHeadings(container), ["F:1. kat", "R:Dvorana", "R:Ured"]);
  assert.equal(byClass(container, "dc-card").length, 31);
  assert.equal(byClass(container, "dc-load-count")[0].textContent, "Prikazane kartice: 31 od 31");
});

test("devices without rooms produce no headings", (t) => {
  const devices = ["A", "B", "C"].map((name) => placed("light", `ES/${name}`, name, undefined));
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridHeadings(container), []);
  assert.deepEqual(gridSequence(container), ["ES/A", "ES/B", "ES/C"]);
});

test("two rooms with the same name get separate headings", (t) => {
  const devices = [
    placed("light", "ES/B1", "1", { id: "b", label: "Kuhinja", floorId: "f1" }),
    placed("light", "ES/A1", "1", { id: "a", label: "Kuhinja", floorId: "f1" }),
    placed("zone", "ES/A0", "0", { id: "a", label: "Kuhinja", floorId: "f1" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Kuhinja", "ES/A0", "ES/A1", "R:Kuhinja", "ES/B1"]);
});

test("without known floors, unassigned devices follow the rooms under their own heading", (t) => {
  const devices = [
    placed("light", "ES/N", "N", undefined),
    placed("light", "ES/A", "A", { id: "r1", label: "Ured 1" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["R:Ured 1", "ES/A", "R:Bez prostorije", "ES/N"]);
});

test("across floors, unassigned devices get a floor-level heading of their own", (t) => {
  const devices = [
    placed("light", "ES/N", "N", undefined),
    placed("light", "ES/A", "A", { id: "r1", label: "Ured 1", floorId: "f1" }),
    placed("light", "ES/B", "B", { id: "r2", label: "Hodnik", floorId: "f2" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Ured 1", "ES/A", "F:2. kat", "R:Hodnik", "ES/B", "F:Bez prostorije", "ES/N"]);
});

const COLLAPSED_ROOMS_KEY = "iotElectric.dashboard.collapsedRooms";
// Replaces browser storage for one test; `fail` simulates blocked storage.
function stubStorage(t, collapsed, { fail = false } = {}) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map(collapsed ? [[COLLAPSED_ROOMS_KEY, JSON.stringify(collapsed)]] : []);
  const storage = {
    getItem: (key) => { if (fail) throw new Error("blocked"); return data.has(key) ? data.get(key) : null; },
    setItem: (key, value) => { if (fail) throw new Error("blocked"); data.set(key, String(value)); },
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else delete globalThis.localStorage; });
  return { saved: () => JSON.parse(data.get(COLLAPSED_ROOMS_KEY) || "null") };
}
const roomToggle = (container, label) => byClass(container, "dc-room-toggle").find((button) => button.children[1].textContent === label);
const twoRooms = () => [
  placed("light", "ES/A1", "A1", { id: "r1", label: "Ured 1", floorId: "f1" }),
  placed("light", "ES/A2", "A2", { id: "r1", label: "Ured 1", floorId: "f1" }),
  placed("light", "ES/B", "B", { id: "r2", label: "Hodnik", floorId: "f1" }),
];

test("a room heading collapses its cards, shows its count and remembers the stable room key", (t) => {
  const storage = stubStorage(t);
  const { container, update } = setup(t, twoRooms(), undefined, false, undefined, { floors: twoFloors });
  const toggle = roomToggle(container, "Ured 1");
  assert.equal(toggle.tagName, "button");
  assert.equal(toggle.type, "button");
  assert.equal(toggle.attributes["aria-expanded"], "true");
  toggle.dispatch("click");
  assert.equal(toggle.attributes["aria-expanded"], "false");
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Hodnik", "ES/B", "R:Ured 12 uređaja"]);
  assert.match(toggle.attributes["aria-label"], /^Ured 1 · 2 uređaja$/);
  assert.deepEqual(storage.saved(), ["room:r1"]);
  assert.match(byClass(container, "dc-summary")[0].textContent, /2 u sklopljenim prostorijama/);
  // A full re-render (as after an SSE configuration update) keeps the room collapsed.
  update(twoRooms());
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Hodnik", "ES/B", "R:Ured 12 uređaja"]);
  toggle.dispatch("click");
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Hodnik", "ES/B", "R:Ured 1", "ES/A1", "ES/A2"]);
  assert.deepEqual(storage.saved(), []);
});

test("collapsed rooms are restored from storage by id, even after a rename", (t) => {
  stubStorage(t, ["room:r1"]);
  const renamed = twoRooms().map((entry) => entry.room.id === "r1" ? { ...entry, room: { ...entry.room, label: "Sastanci" } } : entry);
  const { container } = setup(t, renamed, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Hodnik", "ES/B", "R:Sastanci2 uređaja"]);
  assert.equal(roomToggle(container, "Sastanci").attributes["aria-expanded"], "false");
});

test("search shows matches inside collapsed rooms without changing the saved state", (t) => {
  const storage = stubStorage(t, ["room:r1"]);
  const devices = [...twoRooms(), placed("climate", "ES/K", "Klima", { id: "r1", label: "Ured 1", floorId: "f1" })];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  const search = byClass(container, "dc-search")[0];
  search.value = "A2"; search.dispatch("input");
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Ured 1", "ES/A2"]);
  search.value = "es/"; search.dispatch("input");
  assert.ok(gridSequence(container).includes("ES/A1"));
  const toggle = roomToggle(container, "Ured 1");
  assert.equal(toggle.attributes["aria-expanded"], "true");
  assert.equal(toggle.disabled, true);
  search.value = ""; search.dispatch("input");
  assert.equal(toggle.disabled, false);
  assert.deepEqual(gridSequence(container).slice(0, 2), ["F:1. kat", "R:Hodnik"]);
  assert.deepEqual(storage.saved(), ["room:r1"]);
});

test("a collapsed room does not use up the progressive display limit", (t) => {
  stubStorage(t, ["room:big"]);
  const devices = [
    ...Array.from({ length: 30 }, (_, index) => placed("light", `ES/L${index}`, `Svjetlo ${index}`, { id: "big", label: "Dvorana", floorId: "f1" })),
    placed("light", "ES/X", "Svjetlo", { id: "small", label: "Ured", floorId: "f1" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Dvorana30 uređaja", "R:Ured", "ES/X"]);
  assert.equal(byClass(container, "dc-load-more")[0].hidden, true);
  roomToggle(container, "Dvorana").dispatch("click");
  assert.equal(byClass(container, "dc-card").length, 24);
  assert.equal(byClass(container, "dc-load-more")[0].hidden, false);
});

test("a card updated while its room is collapsed shows the new state when expanded", (t) => {
  stubStorage(t);
  const { container, update } = setup(t, twoRooms(), undefined, false, undefined, { floors: twoFloors });
  roomToggle(container, "Ured 1").dispatch("click");
  update(twoRooms().map((entry) => entry.key === "ES/A1" ? { ...entry, label: "Novo ime" } : entry));
  roomToggle(container, "Ured 1").dispatch("click");
  const titles = byClass(container, "dc-card-title").map((node) => node.textContent);
  assert.ok(titles.includes("Novo ime"));
});

test("blocked storage leaves rooms expanded and toggles still work", (t) => {
  stubStorage(t, ["room:r1"], { fail: true });
  const { container } = setup(t, twoRooms(), undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Hodnik", "ES/B", "R:Ured 1", "ES/A1", "ES/A2"]);
  roomToggle(container, "Ured 1").dispatch("click");
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Hodnik", "ES/B", "R:Ured 12 uređaja"]);
});

test("a collapsed room counts the lights nested in its group card", (t) => {
  stubStorage(t, ["room:r1"]);
  const room = { id: "r1", label: "Ured 1", floorId: "f1" };
  const group = { ...placed("lightGroup", "ES/GRP", "Grupa", room), roles: { brightnessSet: point("brightnessSet", 50) } };
  const members = ["ES/L1", "ES/L2"].map((key, index) => ({ ...placed("light", key, `Svjetlo ${index}`, room), roles: { brightnessSet: point("brightnessSet", 20, { id: `01/${key}/Values/LtPct` }) } }));
  const other = placed("light", "ES/B", "B", { id: "r2", label: "Hodnik", floorId: "f1" });
  const { container, update } = setup(t, [group, ...members, other], undefined, false, undefined, { floors: twoFloors });
  update(undefined, undefined, { deviceSettings: [{ key: group.key, lightMembers: members.map((member) => member.key) }] });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Hodnik", "ES/B", "R:Ured 13 uređaja"]);
  assert.match(byClass(container, "dc-summary")[0].textContent, /^Uređaji: 4 · kartice: 1 · 3 u sklopljenim prostorijama/);
});

test("devices under the floor-level Bez prostorije heading are never collapsed", (t) => {
  stubStorage(t, ["unassigned"]);
  const devices = [
    placed("light", "ES/N", "N", undefined),
    placed("light", "ES/A", "A", { id: "r1", label: "Ured 1", floorId: "f1" }),
    placed("light", "ES/B", "B", { id: "r2", label: "Hodnik", floorId: "f2" }),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, { floors: twoFloors });
  assert.deepEqual(gridSequence(container), ["F:1. kat", "R:Ured 1", "ES/A", "F:2. kat", "R:Hodnik", "ES/B", "F:Bez prostorije", "ES/N"]);
});

const hasClass = (node, name) => node.className.split(" ").includes(name);

test("the tile quick button sends the card's light command and shows its progress", async (t) => {
  let finish;
  const calls = [];
  const set = point("brightnessSet", 40);
  const light = device("light", { brightnessSet: set });
  const { container, update } = setup(t, [light], (command) => { calls.push(command); return new Promise((resolve) => { finish = resolve; }); });
  const [quick] = byClass(container, "dc-tile-quick");
  const [state] = byClass(container, "dc-tile-state");
  const [card] = byClass(container, "dc-card");
  assert.equal(quick.hidden, false);
  assert.equal(quick.attributes["aria-pressed"], "true");
  assert.equal(state.textContent, "Uključeno · 40 %");
  assert.equal(hasClass(card, "dc-tile-on"), true);
  quick.dispatch("click");
  assert.deepEqual(calls, [{ widgetId: set.id, value: 0 }]);
  assert.equal(state.textContent, "Isključeno · šaljem…");
  assert.equal(quick.disabled, true);
  // The card's own switch is blocked by the same pending command.
  byClass(container, "dc-toggle")[0].dispatch("click");
  quick.dispatch("click");
  assert.equal(calls.length, 1);
  finish();
  await flush();
  update([device("light", { brightnessSet: { ...set, value: 0, updatedAt: "after" } })]);
  assert.equal(state.textContent, "Isključeno");
  assert.equal(hasClass(card, "dc-tile-on"), false);
});

test("a tile offers no quick action without control permission", (t) => {
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container } = setup(t, [light], async () => {}, false, undefined, { readOnly: true });
  assert.equal(byClass(container, "dc-tile-quick")[0].hidden, true);
  assert.equal(byClass(container, "dc-tile-state")[0].textContent, "Uključeno · 40 %");
});

test("tiles show the main reading, and a sheet opens only in tile view and closes when its card leaves", (t) => {
  const sensor = { ...device("sensor", { temperature: point("temperature", 21.4, { unit: "°C", control: null }) }), key: "ES/sensor", label: "Senzor sobe" };
  const climate = { ...device("climate", { temperature: point("temperature", 22, { unit: "°C", control: null }), setpoint: point("setpoint", 23, { unit: "°C" }) }), key: "ES/climate", label: "Klima" };
  const { container, cardView } = setup(t, [sensor, climate], async () => {});
  const tileFor = (label) => byClass(container, "dc-card").find((node) => byClass(node, "dc-card-title")[0].textContent === label);
  assert.equal(byClass(tileFor("Senzor sobe"), "dc-tile-value")[0].textContent, "21,4 °C");
  assert.equal(byClass(tileFor("Senzor sobe"), "dc-tile-state")[0].textContent, "Temperatura");
  assert.equal(byClass(tileFor("Klima"), "dc-tile-state")[0].textContent, "Zadano 23 °C");
  const [backdrop] = byClass(container, "dc-sheet-backdrop");
  const open = (label) => byClass(tileFor(label), "dc-tile-open")[0].dispatch("click");
  open("Klima");
  assert.equal(hasClass(tileFor("Klima"), "dc-sheet-open"), false, "card view never opens a sheet");
  cardView("tiles");
  assert.equal(hasClass(container, "dc-view-tiles"), true);
  open("Klima");
  assert.equal(hasClass(tileFor("Klima"), "dc-sheet-open"), true);
  assert.equal(tileFor("Klima").attributes.role, "dialog");
  assert.equal(backdrop.hidden, false);
  container.listeners.get("keydown")({ key: "Escape" });
  assert.equal(hasClass(tileFor("Klima"), "dc-sheet-open"), false);
  assert.equal(backdrop.hidden, true);
  open("Klima");
  const [search] = byClass(container, "dc-search");
  search.value = "Senzor";
  search.dispatch("input");
  assert.equal(hasClass(tileFor("Klima") || { className: "" }, "dc-sheet-open"), false);
  assert.equal(backdrop.hidden, true);
  cardView("cards");
  assert.equal(hasClass(container, "dc-view-tiles"), false);
});

test("an open sheet keeps its tile's place in the grid until it has closed", (t) => {
  const sensor = { ...device("sensor", { temperature: point("temperature", 21.4, { unit: "°C", control: null }) }), key: "ES/sensor", label: "Senzor sobe" };
  const climate = { ...device("climate", { temperature: point("temperature", 22, { unit: "°C", control: null }), setpoint: point("setpoint", 23, { unit: "°C" }) }), key: "ES/climate", label: "Klima" };
  const { container, update, cardView } = setup(t, [climate, sensor], async () => {});
  const [grid] = byClass(container, "dc-grid");
  const tileFor = (label) => byClass(container, "dc-card").find((node) => byClass(node, "dc-card-title")[0].textContent === label);
  cardView("tiles");
  const order = () => grid.children.map((node) => hasClass(node, "dc-tile-placeholder") ? "placeholder" : byClass(node, "dc-card-title")[0]?.textContent);
  const before = order();
  const klimaIndex = before.indexOf("Klima");
  byClass(tileFor("Klima"), "dc-tile-open")[0].dispatch("click");
  const opened = order();
  assert.equal(opened[klimaIndex], "placeholder", "the open tile's slot stays filled");
  assert.equal(opened.indexOf("Senzor sobe"), before.indexOf("Senzor sobe") + 1, "neighbouring tiles keep their places");
  const [placeholder] = byClass(grid, "dc-tile-placeholder");
  assert.equal(placeholder.attributes["aria-hidden"], "true");
  assert.equal(placeholder.textContent, "Klima");
  update();
  assert.deepEqual(order(), opened, "a full refresh while the sheet is open keeps the slot");
  container.listeners.get("keydown")({ key: "Escape" });
  assert.deepEqual(order(), before, "closing restores the tile into its own slot");
});

test("in the mobile app tiles are the default view, and a stored choice still wins", (t) => {
  const sensor = { ...device("sensor", { temperature: point("temperature", 21.4, { unit: "°C", control: null }) }), key: "ES/sensor", label: "Senzor sobe" };
  stubStorage(t);
  const app = setup(t, [sensor], async () => {}, false, undefined, { app: true });
  assert.equal(hasClass(app.container, "dc-view-tiles"), true);
  const web = setup(t, [sensor], async () => {});
  assert.equal(hasClass(web.container, "dc-view-tiles"), false, "the web dashboard keeps cards as its default");
  app.cardView("cards");
  const again = setup(t, [sensor], async () => {}, false, undefined, { app: true });
  assert.equal(hasClass(again.container, "dc-view-tiles"), false, "the app remembers that cards were chosen");
});

test("in the mobile app the search opens from a search button and resets when closed", (t) => {
  const sensor = { ...device("sensor", { temperature: point("temperature", 21.4, { unit: "°C", control: null }) }), key: "ES/sensor", label: "Senzor sobe" };
  const climate = { ...device("climate", { temperature: point("temperature", 22, { unit: "°C", control: null }) }), key: "ES/climate", label: "Klima" };
  const { container } = setup(t, [sensor, climate], async () => {}, false, undefined, { app: true });
  const [toggle] = byClass(container, "dc-search-toggle");
  const [search] = byClass(container, "dc-search");
  const cardFor = (label) => byClass(container, "dc-card").find((node) => byClass(node, "dc-card-title")[0].textContent === label);
  assert.equal(toggle.type, "button");
  assert.equal(toggle.attributes["aria-label"], "Pretraži uređaje");
  assert.equal(toggle.attributes["aria-expanded"], "false");
  assert.equal(hasClass(container, "dc-search-open"), false);
  toggle.dispatch("click");
  assert.equal(toggle.attributes["aria-expanded"], "true");
  assert.equal(hasClass(container, "dc-search-open"), true);
  search.value = "Senzor";
  search.dispatch("input");
  assert.equal(cardFor("Klima"), undefined, "the search filters the devices");
  toggle.dispatch("click");
  assert.equal(hasClass(container, "dc-search-open"), false);
  assert.equal(toggle.attributes["aria-expanded"], "false");
  assert.equal(search.value, "");
  assert.ok(cardFor("Klima"), "closing the search shows every device again");
});

test("blind tiles raise to 0 % and lower to 100 %, only with control and a confirmed range", async (t) => {
  const calls = [];
  const set = point("positionSet", 36);
  const blind = device("blind", { positionSet: set });
  const { container, update } = setup(t, [blind], async (command) => { calls.push(command); });
  const [group] = byClass(container, "dc-tile-blind");
  const [up, down] = byClass(container, "dc-tile-step");
  assert.equal(group.hidden, false);
  assert.match(up.attributes["aria-label"], /podigni \(otvori\)/);
  up.dispatch("click");
  await flush();
  assert.equal(byClass(container, "dc-tile-state")[0].textContent, "Položaj 36 % · cilj 0 %");
  update([device("blind", { positionSet: { ...set, value: 0, updatedAt: "after" } })]);
  assert.equal(byClass(container, "dc-tile-state")[0].textContent, "Položaj 0 %");
  down.dispatch("click");
  await flush();
  assert.deepEqual(calls, [{ widgetId: set.id, value: 0 }, { widgetId: set.id, value: 100 }]);
  update([device("blind", { positionSet: { ...set, control: { min: 0, max: 255, step: 1, rangeConfirmed: true } } })]);
  assert.equal(group.hidden, true);
});

test("blind tiles offer no movement without control permission", (t) => {
  const { container } = setup(t, [device("blind", { positionSet: point("positionSet", 36) })], async () => {}, false, undefined, { readOnly: true });
  assert.equal(byClass(container, "dc-tile-blind")[0].hidden, true);
});

test("sheet presets send their targets and the header chip follows the command", async (t) => {
  let finish;
  const calls = [];
  const set = point("brightnessSet", 40);
  const { container, update } = setup(t, [device("light", { brightnessSet: set })], (command) => { calls.push(command); return new Promise((resolve) => { finish = resolve; }); });
  const presets = byClass(container, "dc-preset");
  assert.deepEqual(presets.map((button) => button.textContent), ["100 %", "50 %", "25 %"]);
  const [chip] = byClass(container, "dc-sheet-chip");
  assert.equal(chip.hidden, true);
  presets[2].dispatch("click");
  assert.deepEqual(calls, [{ widgetId: set.id, value: 25 }]);
  assert.equal(chip.textContent, "Šaljem");
  assert.equal(presets[0].disabled, true);
  finish();
  await flush();
  assert.equal(chip.textContent, "Prihvaćeno");
  update([device("light", { brightnessSet: { ...set, value: 25, updatedAt: "after" } })]);
  assert.equal(chip.textContent, "Potvrđeno");
  assert.equal(chip.dataset.status, "readback");
  assert.equal(byClass(container, "dc-preset")[2].attributes["aria-pressed"], "true");
});

test("blind presets open, half-close and close only with a confirmed 0–100 % range", (t) => {
  const { container } = setup(t, [device("blind", { positionSet: point("positionSet", 36) })], async () => {});
  assert.deepEqual(byClass(container, "dc-preset").map((button) => button.textContent), ["Otvori", "Pola", "Zatvori"]);
  const unconfirmed = setup(t, [device("blind", { positionSet: point("positionSet", 36, { control: { min: 0, max: 255, step: 1, rangeConfirmed: true } }) })], async () => {});
  assert.equal(byClass(unconfirmed.container, "dc-preset").length, 0);
});

test("pulling the sheet handle down far enough closes it, a short pull springs back", (t) => {
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const { container, cardView } = setup(t, [light], async () => {});
  cardView("tiles");
  const [card] = byClass(container, "dc-card");
  const [handle] = byClass(card, "dc-sheet-handle");
  const [backdrop] = byClass(container, "dc-sheet-backdrop");
  const pull = (distance) => {
    const event = (clientY) => ({ pointerId: 7, button: 0, clientY, target: handle, currentTarget: handle });
    handle.listeners.get("pointerdown")(event(100));
    handle.listeners.get("pointermove")(event(100 + distance));
    return event(100 + distance);
  };
  byClass(card, "dc-tile-open")[0].dispatch("click");
  // A short pull springs back and keeps the sheet open.
  handle.listeners.get("pointerup")(pull(20));
  assert.equal(hasClass(card, "dc-sheet-open"), true);
  assert.equal(card.style.transform, "");
  handle.listeners.get("pointerup")(pull(220));
  assert.equal(hasClass(card, "dc-sheet-open"), false);
  assert.equal(backdrop.hidden, true);
  // Buttons in the header never start a drag.
  byClass(card, "dc-tile-open")[0].dispatch("click");
  const [closeButton] = byClass(card, "dc-sheet-close");
  const top = byClass(card, "dc-card-top")[0];
  top.listeners.get("pointerdown")({ pointerId: 8, button: 0, clientY: 100, target: { closest: () => closeButton }, currentTarget: top });
  top.listeners.get("pointermove")({ pointerId: 8, clientY: 400, target: top, currentTarget: top });
  assert.equal(card.style.transform, "");
  assert.equal(hasClass(card, "dc-sheet-open"), true);
});

test("a blind tile rounds its position while the card keeps the exact reading", (t) => {
  const { container } = setup(t, [device("blind", { positionStatus: point("positionStatus", 85.003, { control: null }), positionSet: point("positionSet", 85) })], async () => {});
  assert.equal(byClass(container, "dc-tile-state")[0].textContent, "Položaj 85 %");
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "85,003 %");
});

test("a tile carries its level: brightness for a light, closed share for a blind, none when unknown", (t) => {
  const light = { ...device("light", { brightnessSet: point("brightnessSet", 40) }), key: "ES/light", label: "Lampa" };
  const blind = { ...device("blind", { positionStatus: point("positionStatus", 30, { control: null }) }), key: "ES/blind", label: "Roleta" };
  const broken = { ...device("light", { brightnessSet: point("brightnessSet", 70, { error: true }) }), key: "ES/broken", label: "Pokvarena" };
  const { container, update } = setup(t, [light, blind, broken], async () => {}, false, undefined, { app: true });
  const cardFor = (label) => byClass(container, "dc-card").find((node) => byClass(node, "dc-card-title")[0].textContent === label);
  assert.equal(cardFor("Lampa").dataset.level, "light");
  assert.equal(cardFor("Lampa").style.props["--dc-level"], "0.4");
  assert.equal(hasClass(cardFor("Lampa"), "dc-tile-level"), true);
  assert.equal(cardFor("Roleta").dataset.level, "blind");
  assert.equal(cardFor("Roleta").style.props["--dc-level"], "0.3");
  assert.equal(hasClass(cardFor("Pokvarena"), "dc-tile-level"), false, "an errored reading draws no level");
  assert.equal(cardFor("Pokvarena").dataset.level, undefined);
  update([{ ...light, roles: { brightnessSet: point("brightnessSet", 0, { updatedAt: "after" }) } }, blind, broken]);
  assert.equal(cardFor("Lampa").style.props["--dc-level"], "0", "a light that is off is drawn empty");
  assert.equal(hasClass(cardFor("Lampa"), "dc-tile-level"), true);
});

test("a command vibrates briefly in the mobile app and never on the web", (t) => {
  const calls = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { vibrate: (ms) => { calls.push(ms); return true; } }, configurable: true, writable: true });
  t.after(() => { if (original) Object.defineProperty(globalThis, "navigator", original); else delete globalThis.navigator; });
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const web = setup(t, [light], async () => {}, true);
  byClass(web.container, "dc-tile-quick")[0].dispatch("click");
  assert.deepEqual(calls, [], "the web dashboard does not vibrate");
  const app = setup(t, [light], async () => {}, true, undefined, { app: true });
  byClass(app.container, "dc-tile-quick")[0].dispatch("click");
  assert.equal(calls.length, 1);
  assert.ok(calls[0] > 0 && calls[0] <= 20, "a short tick, not a buzz");
});

test("a sensor whose headline reading is light shows a sun, other sensors keep the sensor mark", (t) => {
  const lux = { ...device("sensor", { illuminance: point("illuminance", 222, { unit: "lx", control: null }), occupancy: point("occupancy", 0, { unit: "", control: null }) }), key: "ES/lux", label: "Senzor svjetla" };
  const room = { ...device("sensor", { illuminance: point("illuminance", 222, { unit: "lx", control: null }), temperature: point("temperature", 21, { unit: "°C", control: null }) }), key: "ES/room", label: "Senzor sobe" };
  const { container } = setup(t, [lux, room], async () => {});
  const firstPath = (label) => {
    const card = byClass(container, "dc-card").find((node) => byClass(node, "dc-card-title")[0].textContent === label);
    return byClass(card, "dc-device-icon")[0].children[0].children[0].attributes.d;
  };
  assert.match(firstPath("Senzor svjetla"), /^M15\.5 12a3\.5/);
  assert.match(firstPath("Senzor sobe"), /^M12 13v4/);
});

test("a blocked light says why on the card, names the switch and shows the live level in %", (t) => {
  const blocked = point("brightnessSet", 0, { liveControlAvailable: false, liveDisabledReason: "Server nije potvrdio da se vrijednost može postavljati." });
  const light = device("light", { brightnessSet: blocked, brightnessStatus: point("brightnessStatus", 74.4, { control: null, unit: "" }) });
  const { container } = setup(t, [light], async () => {});
  const note = byClass(container, "dc-control-note")[0];
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, "Upravljanje nije dostupno. Server nije potvrdio da se vrijednost može postavljati.");
  assert.equal(byClass(container, "dc-toggle-label")[0].textContent, "Svjetlo");
  assert.equal(byClass(container, "dc-metric-value")[0].textContent, "74,4 %");
});

test("a controllable light has no note, and the climate mode reading hides only when the select says the same", (t) => {
  const light = device("light", { brightnessSet: point("brightnessSet", 40) });
  const modes = { options: [{ value: 1, label: "Heat" }, { value: 2, label: "Cool" }], rangeConfirmed: true };
  const climate = { ...device("climate", {
    temperature: point("temperature", 22, { control: null, unit: "°C" }),
    modeStatus: point("modeStatus", 1, { control: null, unit: "", metadata: { enumValues: modes.options } }),
    modeSet: point("modeSet", 1, { control: modes, unit: "" }),
  }), key: "ES/climate" };
  const { container, update } = setup(t, [light, climate], async () => {});
  assert.equal(byClass(container, "dc-control-note")[0].hidden, true);
  const modeReading = () => byClass(container, "dc-metric-label").find((label) => label.textContent === "Način rada uređaja").parent;
  assert.equal(modeReading().hidden, true);
  // A different actual mode (for example under Auto) is information, so it stays.
  climate.roles.modeStatus = { ...climate.roles.modeStatus, value: 2 };
  update([light, climate]);
  assert.equal(modeReading().hidden, false);
});

// Sidebar navigation: search is the only filter; floors are reached by jumping to their headings.
const kitchenAndOffice = () => [
  placed("sensor", "ES/K", "Kitchen sensor", { id: "kitchen", label: "Kitchen", floorId: "k1" }),
  placed("sensor", "ES/O", "Office sensor", { id: "office", label: "Office", floorId: "k1" }),
];

test("the section offers search only", (t) => {
  const { container } = setup(t, kitchenAndOffice(), undefined, false, undefined, { floors: [{ id: "k1", name: "1. kat" }] });
  for (const name of ["dc-type-filter", "dc-room-panel", "dc-floor-filters", "dc-room-filters", "dc-scope-actions"]) assert.equal(byClass(container, name).length, 0, name);
  assert.equal(byClass(container, "dc-search").length, 1);
});

test("one floor with rooms still shows its heading and a refresh for it", (t) => {
  const calls = [];
  const { container } = setup(t, kitchenAndOffice(), undefined, false, undefined, {
    floors: [{ id: "k1", name: "1. kat" }], onRefresh: (target) => { calls.push(target); return new Promise(() => {}); },
  });
  const floorHeadings = byClass(container, "dc-grid-heading-floor");
  const roomHeadings = byClass(container, "dc-grid-heading-room");
  assert.equal(floorHeadings.length, 1);
  assert.equal(roomHeadings.length, 2);
  for (const node of [...floorHeadings, ...roomHeadings]) assert.equal(byClass(node, "dc-heading-refresh").length, 1);
  const floorRefresh = byClass(floorHeadings[0], "dc-heading-refresh")[0];
  assert.equal(floorRefresh.attributes["aria-label"], "Osvježi kat: 1. kat");
  assert.equal(floorRefresh.title, "Osvježi kat: 1. kat");
  floorRefresh.dispatch("click");
  assert.deepEqual(calls, [{ scope: "floor", id: "k1" }]);
  assert.equal(floorRefresh.disabled, true, "a running refresh is not started twice");
  const office = roomHeadings.find((node) => /Office/.test(node.textContent));
  assert.equal(byClass(office, "dc-heading-refresh")[0].attributes["aria-label"], "Osvježi prostoriju: Office");
  byClass(office, "dc-heading-refresh")[0].dispatch("click");
  assert.deepEqual(calls[1], { scope: "room", id: "office" });
  assert.match(byClass(container, "dc-scope-status")[0].textContent, /Office: čekam/);
});

test("devices without a room or floor refresh as their own scope", (t) => {
  const calls = [];
  const devices = [
    placed("sensor", "ES/A", "A", { id: "a", label: "Attic" }),
    placed("sensor", "ES/K", "K", { id: "kitchen", label: "Kitchen", floorId: "k1" }),
    placed("sensor", "ES/U", "U"),
  ];
  const { container } = setup(t, devices, undefined, false, undefined, {
    floors: [{ id: "k1", name: "1. kat" }], onRefresh: (target) => { calls.push(target); return new Promise(() => {}); },
  });
  const floorHeading = (text) => byClass(container, "dc-grid-heading-floor").find((node) => node.textContent === text);
  byClass(floorHeading("Kat nije određen"), "dc-heading-refresh")[0].dispatch("click");
  byClass(floorHeading("Bez prostorije"), "dc-heading-refresh")[0].dispatch("click");
  assert.deepEqual(calls, [{ scope: "floor", id: null }, { scope: "room", id: null }]);
});

test("an installation without floors or rooms gets no headings and no floor list", (t) => {
  const lists = [];
  const { container } = setup(t, [placed("sensor", "ES/A", "A"), placed("light", "ES/B", "B")], undefined, false, undefined, { onFloors: (floors) => lists.push(floors) });
  assert.equal(byClass(container, "dc-grid-heading").length, 0);
  assert.ok(lists.length >= 1);
  assert.ok(lists.at(-1).length <= 1);
});

test("read-only demo cards have no heading refresh", (t) => {
  const { container } = setup(t, kitchenAndOffice(), undefined, true, undefined, { floors: [{ id: "k1", name: "1. kat" }] });
  assert.ok(byClass(container, "dc-grid-heading").length > 0);
  assert.equal(byClass(container, "dc-heading-refresh").length, 0);
});

function twoFloorBuilding(ground = 6, first = 4) {
  const floorDevices = (count, floorId, room) => Array.from({ length: count }, (_, index) =>
    placed("sensor", `ES/${floorId}/${String(index).padStart(3, "0")}`, `${room} ${String(index).padStart(3, "0")}`, { id: `${floorId}-room`, label: room, floorId }));
  return [...floorDevices(ground, "p", "Hall"), ...floorDevices(first, "k1", "Office")];
}
const groundAndFirst = [{ id: "p", name: "Prizemlje" }, { id: "k1", name: "1. kat" }];

test("the floor list follows display order and counts every device", (t) => {
  const lists = [];
  const { container } = setup(t, twoFloorBuilding(6, 4), undefined, false, undefined, { floors: groundAndFirst, onFloors: (floors) => lists.push(floors) });
  assert.deepEqual(lists.at(-1), [{ key: "p", label: "Prizemlje", count: 6 }, { key: "k1", label: "1. kat", count: 4 }]);
  const before = lists.length;
  const search = byClass(container, "dc-search")[0];
  search.value = "office";
  search.dispatch("input");
  assert.equal(lists.length, before, "searching does not change the floor list");
});

test("jumping to a floor beyond the first batch shows it and focuses its heading", (t) => {
  const { container, view } = setup(t, twoFloorBuilding(30, 3), undefined, false, undefined, { floors: groundAndFirst });
  const grid = byClass(container, "dc-grid")[0];
  assert.equal(byClass(grid, "dc-grid-heading-floor").some((node) => node.textContent === "1. kat"), false, "the first floor is past the first batch");
  const focused = [];
  const scrolled = [];
  const previous = { scrollIntoView: Object.getOwnPropertyDescriptor(Object.getPrototypeOf(grid), "scrollIntoView"), focus: Object.getOwnPropertyDescriptor(Object.getPrototypeOf(grid), "focus") };
  const proto = Object.getPrototypeOf(grid);
  proto.scrollIntoView = function (options) { scrolled.push({ node: this, options }); };
  proto.focus = function (options) { focused.push({ node: this, options }); };
  t.after(() => { for (const [name, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(proto, name, descriptor); else delete proto[name]; } });
  assert.equal(view.jumpToFloor("k1"), true);
  const heading = byClass(grid, "dc-grid-heading-floor").find((node) => node.textContent === "1. kat");
  assert.ok(heading, "the floor heading is in the grid");
  assert.equal(heading.tabIndex, -1);
  assert.equal(scrolled.at(-1).node, heading);
  assert.equal(scrolled.at(-1).options.block, "start");
  assert.equal(focused.at(-1).node, heading);
  assert.deepEqual(focused.at(-1).options, { preventScroll: true });
  assert.equal(view.jumpToFloor("nowhere"), false);
});

test("jumping clears an active search first", (t) => {
  const { container, view } = setup(t, twoFloorBuilding(6, 3), undefined, false, undefined, { floors: groundAndFirst });
  const search = byClass(container, "dc-search")[0];
  search.value = "xyz";
  search.dispatch("input");
  assert.equal(byClass(container, "dc-card").filter((card) => !card.hidden).length, 0);
  assert.equal(view.jumpToFloor("k1"), true);
  assert.equal(search.value, "");
  assert.ok(byClass(byClass(container, "dc-grid")[0], "dc-grid-heading-floor").some((node) => node.textContent === "1. kat"));
  assert.match(byClass(container, "dc-sr-only")[0].textContent, /Pretraga je obrisana\./);
});

test("jumping keeps collapsed rooms collapsed", (t) => {
  stubStorage(t, ["room:k1-room"]);
  const { container, view } = setup(t, twoFloorBuilding(6, 3), undefined, false, undefined, { floors: groundAndFirst });
  assert.equal(view.jumpToFloor("k1"), true);
  const grid = byClass(container, "dc-grid")[0];
  assert.ok(byClass(grid, "dc-grid-heading-floor").some((node) => node.textContent === "1. kat"));
  const office = byClass(grid, "dc-grid-heading-room").find((node) => /Office/.test(node.textContent));
  assert.ok(office.className.split(" ").includes("dc-room-collapsed"));
  assert.equal(gridCardKeys(container).some((key) => key.startsWith("ES/k1/")), false);
});

test("the floor list offers only floors with a heading and counts nested lights where they are shown", (t) => {
  const lists = [];
  const group = { ...placed("lightGroup", "ES/GRP", "Grupa", { id: "r1", label: "Ured 1", floorId: "f1" }), roles: { brightnessSet: point("brightnessSet", 50) } };
  const upstairs = { ...placed("light", "ES/L2", "Svjetlo gore", { id: "r2", label: "Hodnik", floorId: "f2" }), roles: { brightnessSet: point("brightnessSet", 20, { id: "01/ES/L2/Values/LtPct" }) } };
  const { view, update } = setup(t, [group, upstairs], undefined, false, undefined, { floors: twoFloors, onFloors: (floors) => lists.push(floors) });
  update(undefined, undefined, { deviceSettings: [{ key: group.key, lightMembers: [upstairs.key] }] });
  assert.deepEqual(lists.at(-1), [{ key: "f1", label: "1. kat", count: 2 }]);
  for (const floor of lists.at(-1)) assert.equal(view.jumpToFloor(floor.key), true, floor.key);
});

test("an installation without rooms keeps one refresh for its devices", (t) => {
  const calls = [];
  const { container } = setup(t, [placed("sensor", "ES/A", "A"), placed("light", "ES/B", "B")], undefined, false, undefined, {
    onRefresh: (target) => { calls.push(target); return new Promise(() => {}); },
  });
  assert.deepEqual(gridHeadings(container), ["F:Bez prostorije"]);
  const refresh = byClass(container, "dc-heading-refresh")[0];
  assert.equal(refresh.attributes["aria-label"], "Osvježi prostoriju: Bez prostorije");
  refresh.dispatch("click");
  assert.deepEqual(calls, [{ scope: "room", id: null }]);
});

test("the card section has no view switch of its own", (t) => {
  const { container } = setup(t, [device("light", { brightnessSet: point("brightnessSet", 40) })], async () => {});
  assert.equal(byClass(container, "dc-view-switch").length, 0);
  assert.equal(byClass(container, "dc-view-option").length, 0);
});

test("a view change from Moje postavke switches cards and tiles", (t) => {
  const { container, cardView } = setup(t, [device("light", { brightnessSet: point("brightnessSet", 40) })], async () => {});
  cardView("tiles");
  assert.equal(hasClass(container, "dc-view-tiles"), true);
  cardView("cards");
  assert.equal(hasClass(container, "dc-view-tiles"), false);
});

test("ending selection clears the selected devices and reports it", (t) => {
  const reports = [];
  const devices = [{ ...device("light", {}), key: "ES/A", room: { label: "Kitchen" } }, { ...device("light", {}), key: "ES/B", room: { label: "Kitchen" } }];
  const { container, update, view } = setup(t, devices, undefined, false, undefined, { onMove() {}, onSelectionMode: (active) => reports.push(active) });
  update(devices, undefined, { roomEditingEnabled: true });
  view.setSelectionMode(true);
  byClass(container, "dc-select-shown")[0].dispatch("click");
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 2");
  view.setSelectionMode(false);
  assert.equal(byClass(container, "dc-selection-actions")[0].hidden, true);
  assert.ok(byClass(container, "dc-card-selection").every((box) => box.hidden));
  view.setSelectionMode(true);
  assert.equal(byClass(container, "dc-selection-count")[0].textContent, "Odabrano: 0");
  assert.deepEqual(reports, [true, false, true]);
});

test("selection cannot start where devices cannot be moved", (t) => {
  const reports = [];
  const devices = [{ ...device("light", {}), room: { label: "Kitchen" } }];
  const { container, view } = setup(t, devices, undefined, false, undefined, { onSelectionMode: (active) => reports.push(active) });
  view.setSelectionMode(true);
  assert.equal(byClass(container, "dc-selection-actions")[0].hidden, true);
  assert.deepEqual(reports, []);
});

test("the card section has no room or selection buttons of its own", (t) => {
  const devices = [{ ...device("light", {}), room: { label: "Kitchen" } }];
  const { container, update } = setup(t, devices, undefined, false, undefined, { onMove() {} });
  update(devices, undefined, { roomEditingEnabled: true });
  for (const name of ["dc-manage-rooms", "dc-select-devices", "dc-management"]) assert.equal(byClass(container, name).length, 0, name);
});

test("the device page follows a card view chosen in another browser tab", (t) => {
  const climate = { ...device("climate", { temperature: point("temperature", 22, { unit: "°C", control: null }), setpoint: point("setpoint", 23, { unit: "°C" }) }), key: "ES/climate", label: "Klima" };
  const data = new Map();
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) }, configurable: true, writable: true });
  // The browser fires "storage" on window only in the tabs that did not make the change.
  const windowListeners = {};
  const previousAdd = globalThis.addEventListener;
  const previousRemove = globalThis.removeEventListener;
  globalThis.addEventListener = (type, listener) => { (windowListeners[type] ||= []).push(listener); };
  globalThis.removeEventListener = (type, listener) => { windowListeners[type] = (windowListeners[type] || []).filter((entry) => entry !== listener); };
  t.after(() => {
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage); else delete globalThis.localStorage;
    globalThis.addEventListener = previousAdd;
    globalThis.removeEventListener = previousRemove;
  });
  const otherTab = (key, value) => {
    if (value == null) data.clear(); else data.set(key, value);
    for (const listener of windowListeners.storage || []) listener({ key: value == null ? null : key });
  };
  const { container, view } = setup(t, [climate], async () => {});
  const klima = () => byClass(container, "dc-card").find((node) => byClass(node, "dc-card-title")[0].textContent === "Klima");
  const [backdrop] = byClass(container, "dc-sheet-backdrop");

  otherTab("iotElectric.dashboard.collapsedRooms", "[]");
  assert.equal(hasClass(container, "dc-view-tiles"), false, "other keys change nothing");
  otherTab("iotElectric.dashboard.cardView", "tiles");
  assert.equal(hasClass(container, "dc-view-tiles"), true);
  byClass(klima(), "dc-tile-open")[0].dispatch("click");
  assert.equal(hasClass(klima(), "dc-sheet-open"), true);
  otherTab("iotElectric.dashboard.cardView", "cards");
  assert.equal(hasClass(container, "dc-view-tiles"), false);
  assert.equal(hasClass(klima(), "dc-sheet-open"), false, "an open sheet closes with the tiles");
  assert.equal(backdrop.hidden, true);
  otherTab("iotElectric.dashboard.cardView", "tiles");
  otherTab(null, null);
  assert.equal(hasClass(container, "dc-view-tiles"), false, "cleared storage returns to the default view");
  assert.equal(data.has("iotElectric.dashboard.cardView"), false, "following another tab does not write the choice back");

  view.destroy();
  assert.deepEqual(windowListeners.storage, [], "a destroyed view stops listening");
});

test("the search button can sit in the page header, and leaves it when the device cards go", (t) => {
  const sensor = { ...device("sensor", { temperature: point("temperature", 21.4, { unit: "°C", control: null }) }), key: "ES/sensor", label: "Senzor sobe" };
  const slot = new Element("div");
  const { container, view } = setup(t, [sensor], async () => {}, false, undefined, { app: true, searchToggleSlot: slot });
  const [toggle] = byClass(slot, "dc-search-toggle");
  assert.ok(toggle, "the button is in the header");
  assert.equal(byClass(container, "dc-search-toggle").length, 0, "and not above the devices");
  toggle.dispatch("click");
  assert.equal(hasClass(container, "dc-search-open"), true, "it still opens the search field above the devices");
  view.destroy();
  assert.equal(byClass(slot, "dc-search-toggle").length, 0);
});
