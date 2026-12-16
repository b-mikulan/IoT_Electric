const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { buildDevices, normalizePoint, validateDeviceCommand, sortDevicesForDisplay } = require("../public/devices/deviceModel");

const rp = (controller) => `03AS001/[BACnet Interface]/IP Network/${controller}`;
const zone = `${rp("RP32")}/Application/Zones/Z312`;
const light = `${zone}/L3307`;
const ac = `${rp("RP31")}/IO Resources/Modbus/AC309`;
const blind = `${rp("RP31")}/Application/Items/B301`;
const point = (owner, name, extra = {}) => ({ id: `01/${owner}/Values/${name}`, value: 0, state: 0, writable: true, visible: true, ...extra });
const metadata = (id, extra = {}) => ({ [id]: { id, writeable: 1, ...extra } });

test("room rules rename automatic rooms, suppress deleted rooms and preserve explicit device assignments", () => {
  const widgets = [point(light, "LtVal"), point(ac, "RmTmp"), point(blind, "BlndPos")];
  const roomByZone = { [light]: "Old room", [ac]: "Deleted", [blind]: "Deleted" };
  const roomRules = [{ from: "OLD ROOM", to: "New room" }, { from: "Deleted", to: "" }];
  const devices = buildDevices(widgets, { roomByZone, roomRules, deviceSettings: [{ key: blind, room: "Manual room" }] });
  assert.equal(devices.find((d) => d.key === light).room.label, "New room");
  assert.equal(devices.find((d) => d.key === light).automaticRoom.label, "New room");
  assert.equal(devices.find((d) => d.key === ac).room, null);
  assert.equal(devices.find((d) => d.key === blind).automaticRoom, null);
  assert.equal(devices.find((d) => d.key === blind).room.label, "Manual room");
});

test("keeps commands, feedback and diagnostics in one device without treating every writeable value as a control", () => {
  const values = [point(light, "LtPct"), point(light, "LtVal"), point(light, "LtFlt"), point(light, "LtCol", { value: "#42B4E6" }), point(light, "AnythingElse")];
  const [device] = buildDevices(values);
  assert.equal(device.type, "light");
  assert.equal(device.primary.length, 2);
  assert.equal(device.diagnostics.length, 1);
  assert.equal(device.other.length, 2);
  assert.equal(device.roles.brightnessSet.writeAllowed, true);
  assert.equal(device.roles.brightnessStatus.writeAllowed, false);
  assert.equal(device.roles.lightFault.writeAllowed, false);
  assert.equal(device.roles.presentationColor.controlAvailable, false);
  assert.equal(device.other.find((entry) => entry.role === "unknown").writeAllowed, false);
});

test("merges only references whose complete source ID is actually present", () => {
  const source = point(light, "LtPct");
  const alias = { ...source, id: `11/${light}/Values/LtPct/Value`, label: "Plan-L3307.LtPct.Value" };
  const property = { ...source, id: `11/${light}/Values/LtPct/Reliability` };
  const unresolved = { ...source, id: `11/${light}/Values/OtherPct/Value` };
  const [device] = buildDevices([source, alias, property, unresolved]);
  assert.equal(device.primary.length, 1);
  assert.equal(device.pointsCount, 4);
  assert.deepEqual(device.aliases, [{ sourceId: source.id, aliasId: alias.id }]);
  assert.equal(device.roles.brightnessSet.auxiliary[0].id, property.id);
  assert.equal(device.support[0].sourceId, source.id);
  assert.equal(device.support[0].writeAllowed, false);
  assert.equal(device.other[0].id, unresolved.id);
});

test("does not group equal room or device names across controllers without explicit full-path evidence", () => {
  const sensor31 = `${rp("RP31")}/Application/Zones/Z312/S3201`;
  const sensor32 = `${zone}/S3201`;
  const values = [point(sensor31, "LtLvl", { unit: "lx" }), point(sensor32, "LtLvl", { unit: "lx" }), point(ac, "RmTmp", { unit: "°C" }), point(light, "LtPct")];
  const unassigned = buildDevices(values);
  assert.equal(unassigned.length, 4);
  assert.ok(unassigned.every((device) => device.room === null));
  const assigned = buildDevices(values, { roomByZone: { [zone]: "Kitchen" } });
  assert.deepEqual(assigned.find((device) => device.key === light).room, { label: "Kitchen", source: zone });
  assert.equal(assigned.find((device) => device.key === sensor31).room, null);
  assert.equal(assigned.find((device) => device.key === ac).room, null);
});

test("server permissions, state, read errors and dashboard permissions separately govern capabilities", () => {
  const widget = point(light, "LtPct");
  assert.equal(normalizePoint({ ...widget, writable: false }, { writeable: 1 }).controlAvailable, true);
  assert.equal(normalizePoint({ ...widget, writable: false }, { writeable: 1 }).writeAllowed, false);
  assert.equal(normalizePoint(widget, { writeable: 0 }).controlAvailable, false);
  for (const state of [null, undefined, "", 1, 2, 3, 4, "invalid"]) {
    assert.equal(normalizePoint({ ...widget, state }, { writeable: 1 }).controlAvailable, false);
  }
  assert.match(normalizePoint({ ...widget, state: 2 }, { writeable: 1 }).disabledReason, /Forced/);
  assert.equal(normalizePoint({ ...widget, error: "Offline" }, { writeable: 1 }).controlAvailable, false);
  assert.equal(normalizePoint({ ...widget, value: "bad" }, { writeable: 1 }).controlAvailable, false);
  assert.equal(normalizePoint(widget, { writeable: 1, unit: "W" }).controlAvailable, false);
});

test("uses described mode and fan options and never makes a status point a mode control", () => {
  const mode = point(ac, "SysMdCtrl", { value: 4 });
  const status = point(ac, "SysMdSts", { value: 1 });
  const fan = point(ac, "FanSpd", { value: 0 });
  const descriptors = {
    ...metadata(mode.id, { description: "System mode control: 0=Heat, 1=Cool, 2=Fan, 3=Dry, 4=Auto" }),
    ...metadata(status.id, { description: "System mode status: 0=Heat, 1=Cool, 2=Fan, 3=Dry, 4=Auto(Heat), 5=Auto(Cool)" }),
    ...metadata(fan.id, { description: "Fan speed: 0=Auto, 1=High, 2=Med, 3=Low" }),
  };
  const [device] = buildDevices([mode, status, fan], { metadataById: descriptors });
  assert.equal(device.type, "climate");
  assert.equal(device.roles.modeSet.control.options.at(-1).label, "Auto");
  assert.equal(device.roles.modeStatus.metadata.enumValues.at(-1).label, "Auto(Cool)");
  assert.equal(device.roles.modeStatus.controlAvailable, false);
  assert.equal(device.roles.fanSpeed.control.options[1].label, "High");
  assert.equal(normalizePoint(mode).controlAvailable, false);
});

test("requires temperature units and uses confirmed blind and slat scales without scaling feedback", () => {
  const setpoint = point(ac, "EffSpt", { value: 23.5 });
  assert.equal(normalizePoint(setpoint).controlAvailable, false);
  assert.equal(normalizePoint(setpoint, { writeable: 1, unit: "°C" }).controlAvailable, true);
  const values = [point(blind, "BlndPos"), point(blind, "BlndVal", { value: 0.36 }), point(blind, "BlndSlt"), point(blind, "BlndAng", { value: 18, unit: "°" }), point(blind, "BlndBtnUp")];
  const [device] = buildDevices(values);
  assert.equal(device.type, "blind");
  assert.deepEqual(device.roles.positionSet.control, { kind: "range", min: 0, max: 100, step: 1, rangeConfirmed: true, rangeSource: "user-confirmed" });
  assert.equal(device.roles.positionStatus.value, 0.36);
  assert.equal(device.roles.positionStatus.writeAllowed, false);
  assert.deepEqual(device.roles.slatSet.control, device.roles.positionSet.control);
  assert.equal(device.roles.slatStatus.value, 18);
  assert.equal(device.roles.slatStatus.unit, "°");
  assert.equal(device.roles.buttonUp.writeAllowed, false);
});

test("blind and slat commands display percentages without changing raw values or their metadata units", () => {
  for (const name of ["BlndPos", "BlndSlt"]) {
    for (const unit of ["", "none", "%"]) {
      const normalized = normalizePoint(point(blind, name, { value: 36.5 }), { writeable: 1, unit });
      assert.equal(normalized.value, 36.5);
      assert.equal(normalized.unit, "%");
      assert.equal(normalized.metadata.unit, unit);
    }
  }
});

test("cleans display-only unit markers while retaining the server unit in metadata", () => {
  const normalized = normalizePoint(point(ac, "SysMdSts", { value: 1, unit: "none" }));
  assert.equal(normalized.unit, "");
  assert.equal(normalized.metadata.unit, "none");
  const measured = normalizePoint(point(ac, "RmTmp", { value: 22, unit: "°C" }));
  assert.equal(measured.unit, "°C");
});

test("unknown ppm readings identify concentration without inventing a CO2 sensor or a command", () => {
  assert.equal(normalizePoint(point(ac, "constructor")).role, "unknown");
  const unknown = point(ac, "UnspecifiedGas", { value: 5, unit: "ppm" });
  const co2 = point(ac, "RmCO2", { value: 500, unit: "ppm" });
  assert.equal(normalizePoint(unknown).role, "concentration");
  assert.equal(normalizePoint(unknown).writeAllowed, false);
  assert.equal(normalizePoint(co2).role, "co2");
  assert.equal(buildDevices([unknown])[0].type, "sensor");
  const outsideFunctionFolder = { id: `01/${ac}/Documentation/LtPct`, value: 40, state: 0, writable: true };
  assert.equal(normalizePoint(outsideFunctionFolder).role, "unknown");
  assert.equal(normalizePoint(outsideFunctionFolder).controlAvailable, false);
});

test("respects hidden devices and can retain a visible reference without restoring its hidden source widget", () => {
  const source = point(light, "LtPct", { visible: false });
  assert.deepEqual(buildDevices([source]), []);
  const alias = { ...source, id: `11/${light}/Values/LtPct/Value`, visible: true, writable: false };
  const [device] = buildDevices([source, alias]);
  assert.equal(device.pointsCount, 1);
  assert.equal(device.primary[0].id, alias.id);
  assert.equal(device.primary[0].sourceId, source.id);
  assert.equal(device.primary[0].writeAllowed, false);
});

test("a visible Value reference inherits hidden source descriptions without inheriting its state or permissions", () => {
  const source = point(ac, "FanSpd", { visible: false, value: 3 });
  const alias = { ...source, id: `11/${ac}/Values/FanSpd/Value`, visible: true, value: 0 };
  const descriptions = {
    ...metadata(source.id, { description: "Fan speed: 0=Auto, 1=High, 2=Med, 3=Low" }),
    ...metadata(alias.id, { description: "Value" }),
  };
  const [device] = buildDevices([source, alias], { metadataById: descriptions });
  assert.deepEqual(device.roles.fanSpeed.control.options.map((option) => option.label), ["Auto", "High", "Med", "Low"]);
  assert.equal(device.roles.fanSpeed.id, alias.id);
  assert.equal(device.roles.fanSpeed.value, 0);
  assert.equal(device.roles.fanSpeed.controlAvailable, true);
  const [forced] = buildDevices([source, { ...alias, state: 2 }], { metadataById: descriptions });
  assert.equal(forced.roles.fanSpeed.controlAvailable, false);
  const [readonly] = buildDevices([source, alias], {
    metadataById: { ...descriptions, [alias.id]: { ...descriptions[alias.id], writeable: 0 } },
  });
  assert.equal(readonly.roles.fanSpeed.controlAvailable, false);
  const [failed] = buildDevices([source, { ...alias, error: "Read failed" }], { metadataById: descriptions });
  assert.equal(failed.roles.fanSpeed.controlAvailable, false);
  const [widgetDescription] = buildDevices([
    { ...source, description: descriptions[source.id].description }, { ...alias, description: "Value" },
  ]);
  assert.equal(widgetDescription.roles.fanSpeed.control.options.length, 4);
  const [sourceOptions] = buildDevices([source, alias], {
    metadataById: {
      [source.id]: { writeable: 1, enumValues: [{ value: 0, label: "Auto" }, { value: 1, label: "High" }] },
      [alias.id]: { writeable: 1, description: "Value", enumValues: [] },
    },
  });
  assert.equal(sourceOptions.roles.fanSpeed.control.options[1].label, "High");
});

test("groups the observed 55 functions, 34 Value references and 63 auxiliary properties into ten owners", () => {
  // The Oct 9 controller shape is kept compact here, independent of ignored
  // raw responses or credentials. IDs preserve real folders and source types.
  const widgets = [];
  const add = (owner, names, folder = "Values") => {
    const added = names.map((name) => ({ ...point(owner, name), id: `01/${owner}/${folder}/${name}` }));
    widgets.push(...added);
    return added;
  };
  const alias = (values) => widgets.push(...values.map((value) => ({ ...value, id: `11/${value.id.slice(3)}/Value` })));
  const auxiliary = (path, names) => widgets.push(...names.map((name) => ({ id: `11/${path}/${name}`, value: 0, state: 0, writable: true })));
  const logged = (owner, names) => names.forEach((name) => auxiliary(`${owner}/Logs/Trend Logs/${name}`, ["TotalRecordCount"]));
  const trio = (values) => values.forEach((value) => auxiliary(value.id.slice(3), ["OutOfService", "Reliability"]));
  add("03AS001/Zones/Z312", ["OccSts", "LtVal", "LtLvl"]);
  add(blind, ["BlndBtnUp", "BlndBtnDn"], "Points");
  add(blind, ["BlndAng", "BlndVal", "BlndSts", "BlndPos", "BlndSlt"]);
  const group = `${zone}/G3308`;
  const groupPoints = [...add(group, ["GrpPct"], "Points"), ...add(group, ["OccSts"])];
  alias(groupPoints); trio(groupPoints);
  groupPoints.forEach((value) => auxiliary(value.id.slice(3), ["ActiveCommandPriority"]));
  logged(group, ["GrpPct", "OccSts"]);
  for (const name of ["L3307", "L3309", "L3322", "L3325"]) {
    const owner = `${zone}/${name}`;
    const points = add(owner, ["LtPct", "EcgFlt", "LtFlt", "LtCol", "LtVal", "DevSta"]);
    alias(points.filter((value) => !value.id.endsWith("/DevSta")));
    auxiliary(`${owner}/Values/LtPct`, ["ActiveCommandPriority"]);
    auxiliary(`${owner}/Values/LtVal`, ["OutOfService", "Reliability"]);
    logged(owner, ["LtVal"]);
    auxiliary(`${owner}/Alarms/DevSta`, ["EventState"]);
  }
  const sensor = `${rp("RP31")}/Application/Zones/Z312/S3201`;
  const sensorPoints = add(sensor, ["DevSta", "LtLvl", "OccSts", "DevErr", "DevCol"]);
  alias(sensorPoints.filter((value) => /\/(LtLvl|DevErr|DevCol)$/.test(value.id)));
  auxiliary(`${sensor}/Values/LtLvl`, ["ActiveCommandPriority", "OutOfService", "Reliability"]);
  logged(sensor, ["LtLvl"]);
  auxiliary(`${sensor}/Alarms/DevSta`, ["EventState"]);
  add(`${zone}/S3201`, ["OccSts", "LtLvl"], "External Bindings");
  add(ac, ["ScrnCol"]);
  add(ac, ["IduSts", "RmCO2"], "Points/Input Registers");
  const acPoints = [
    ...add(ac, ["FilAlm"], "Points/Coils"),
    ...add(ac, ["IduAlm", "RmRh", "RmTmp"], "Points/Input Registers"),
    ...add(ac, ["EffSpt", "FanSpd", "OnOffMd", "SysMdSts", "SysMdCtrl"], "Points/Holding Registers"),
  ];
  alias(acPoints);
  trio(acPoints.filter((value) => !value.id.endsWith("/SysMdCtrl")));
  acPoints.filter((value) => /\/(EffSpt|FanSpd|OnOffMd|SysMdSts)$/.test(value.id)).forEach((value) => auxiliary(value.id.slice(3), ["ActiveCommandPriority"]));
  logged(ac, ["EffSpt", "FanSpd", "OnOffMd", "RmRh", "RmTmp", "SysMdSts"]);
  auxiliary(ac, ["DeviceProductCode", "DeviceProductRevision", "DeviceVendorName", "Status"]);

  assert.equal(widgets.filter((value) => value.id.startsWith("01/")).length, 55);
  assert.equal(widgets.length, 152);
  const devices = buildDevices(widgets);
  assert.equal(devices.length, 10);
  assert.equal(devices.reduce((sum, device) => sum + device.pointsCount, 0), 152);
  assert.equal(devices.reduce((sum, device) => sum + device.aliases.length, 0), 34);
  assert.equal(devices.reduce((sum, device) => sum + device.support.length, 0), 63);
  assert.equal(devices.reduce((sum, device) => sum + device.primary.length + device.diagnostics.length + device.other.length - device.support.length, 0), 55);
  assert.equal(devices.filter((device) => device.type === "light").length, 4);
  assert.equal(devices.filter((device) => device.type === "sensor").length, 2);
  assert.equal(devices.filter((device) => device.type === "zone").length, 1);
  assert.ok(devices.flatMap((device) => device.support).every((value) => !value.writeAllowed));
});

test("browser and server use the same pure model and do not mutate snapshots", () => {
  const context = vm.createContext({ IoTI18n: require("../public/shared/i18n") });
  vm.runInContext(fs.readFileSync(require.resolve("../public/devices/widgetGrouping"), "utf8"), context);
  vm.runInContext(fs.readFileSync(require.resolve("../public/devices/deviceModel"), "utf8"), context);
  const values = [point(light, "LtPct"), point(light, "LtVal")];
  const original = JSON.stringify(values);
  assert.deepEqual(JSON.parse(JSON.stringify(context.IoTDeviceModel.buildDevices(values))), buildDevices(values));
  assert.equal(JSON.stringify(values), original);
});

test("real controls require explicit server permission and reject aliases and ambiguous roles", () => {
  const source = point(light, "LtPct");
  assert.equal(normalizePoint(source).liveControlAvailable, false);
  assert.equal(normalizePoint(source, { writeable: 1 }).liveControlAvailable, true);
  const alias = { ...source, id: `11/${light}/Values/LtPct/Value` };
  assert.equal(normalizePoint(alias, { writeable: 1 }).liveControlAvailable, false);
  const duplicate = { ...source, id: `01/${light}/Points/GrpPct` };
  const [device] = buildDevices([source, duplicate], {
    metadataById: { ...metadata(source.id), ...metadata(duplicate.id) },
  });
  assert.equal(device.roles.brightnessSet.roleAmbiguous, true);
  assert.equal(validateDeviceCommand(device.roles.brightnessSet, 20).allowed, false);
});

test("blind and slat commands accept percentage bounds and fractional percentages unchanged while preserving write protections", () => {
  for (const name of ["BlndPos", "BlndSlt"]) {
    const source = point(blind, name, { value: 36 });
    const position = normalizePoint(source, { writeable: 1, unit: "" });
    assert.equal(position.liveControlAvailable, true);
    assert.deepEqual(position.control, { kind: "range", min: 0, max: 100, step: 1, rangeConfirmed: true, rangeSource: "user-confirmed" });
    for (const value of [0, 36, 100, 36.5]) {
      assert.deepEqual(validateDeviceCommand(position, value), { allowed: true, value });
    }
    for (const value of [-0.01, 100.01, "36", null, true, {}, NaN, Infinity]) {
      assert.equal(validateDeviceCommand(position, value).allowed, false);
    }
    for (const blocked of [
      normalizePoint({ ...source, state: 2 }, { writeable: 1 }),
      normalizePoint(source, { writeable: 0 }),
      normalizePoint({ ...source, writable: false }, { writeable: 1 }),
      normalizePoint({ ...source, id: `11/${blind}/Values/${name}/Value` }, { writeable: 1 }),
    ]) {
      assert.equal(validateDeviceCommand(blocked, 36).allowed, false);
    }
  }
});

test("real command validation enforces numeric bounds and controller enum options without coercing arbitrary values", () => {
  const brightness = normalizePoint(point(light, "LtPct"), { writeable: 1 });
  for (const value of [-1, 101, NaN, Infinity, "50", null, {}, true]) {
    assert.equal(validateDeviceCommand(brightness, value).allowed, false);
  }
  assert.deepEqual(validateDeviceCommand(brightness, 50), { allowed: true, value: 50 });
  const mode = normalizePoint(point(ac, "SysMdCtrl", { value: 1 }), {
    writeable: 1, enumValues: [{ value: 0, label: "Heat" }, { value: 1, label: "Cool" }],
  });
  assert.deepEqual(validateDeviceCommand(mode, "0"), { allowed: true, value: 0 });
  assert.equal(validateDeviceCommand(mode, 2).allowed, false);
  assert.equal(validateDeviceCommand({ ...mode, state: 2, liveControlAvailable: false }, 0).allowed, false);
  for (const [unit, min, max] of [["°C", 5, 35], ["°F", 41, 95], ["K", 278.15, 308.15]]) {
    const target = normalizePoint(point(ac, "EffSpt", { value: (min + max) / 2 }), { writeable: 1, unit });
    assert.equal(target.control.rangeSource, "dashboard-policy");
    assert.equal(validateDeviceCommand(target, min).allowed, true);
    assert.equal(validateDeviceCommand(target, max).allowed, true);
    assert.equal(validateDeviceCommand(target, min - 0.5).allowed, false);
    assert.equal(validateDeviceCommand(target, max + 0.5).allowed, false);
  }
});

test("device metrics preserve automatic card defaults and expose their source IDs without granting writes", () => {
  const values = [
    point(light, "LtPct"), point(light, "LtVal", { value: 14 }),
    point(blind, "BlndPos"), point(blind, "BlndVal", { value: 50 }), point(blind, "BlndSlt"),
    point(ac, "RmTmp", { value: 24.1, unit: "°C" }), point(ac, "RmRh", { value: 52, unit: "%RH" }),
    point(ac, "RmCO2", { value: 580, unit: "ppm" }), point(ac, "SysMdSts"), point(ac, "EffSpt", { value: 22, unit: "°C" }),
  ];
  const devices = buildDevices(values);
  const climate = devices.find((device) => device.key === ac);
  assert.equal(climate.metrics.primary.id, point(ac, "RmTmp").id);
  assert.deepEqual(climate.defaultMetrics, {
    primaryPointId: climate.roles.temperature.id,
    secondaryPointIds: [climate.roles.humidity.id, climate.roles.co2.id, climate.roles.modeStatus.id],
  });
  assert.deepEqual(climate.metrics.secondary.map((metric) => metric.role), ["humidity", "co2", "modeStatus"]);
  assert.equal(climate.metrics.primary.command, false);
  assert.equal(climate.metrics.primary.control, null);
  assert.equal(climate.metrics.primary.writeAllowed, false);
  assert.equal(climate.roles.setpoint.command, true);
  assert.equal(devices.find((device) => device.key === light).metrics.primary.role, "brightnessStatus");
  assert.equal(devices.find((device) => device.key === blind).metrics.primary.role, "positionStatus");
  assert.equal(devices.find((device) => device.key === blind).roles.slatSet.label, "Zadani kut lamela");
});

test("legacy foreign primary readings fall back to the device's own metric without moving controls or owners", () => {
  const brightness = point(light, "LtPct", { value: 17 });
  const temperature = point(ac, "RmTmp", { value: 24.1, unit: "°C" });
  const values = [brightness, point(light, "LtVal", { value: 14 }), temperature];
  const options = {
    metadataById: metadata(brightness.id), roomByZone: { [zone]: "Kitchen" },
    deviceSettings: [{ key: light, label: "Dining light", room: "Dining room", primaryPointId: temperature.id, secondaryPointIds: [brightness.id] }],
  };
  const original = JSON.stringify([values, options]);
  const [device] = buildDevices(values, options);
  assert.equal(device.key, light);
  assert.equal(device.label, "Dining light");
  assert.equal(device.automaticLabel, "L3307");
  assert.deepEqual(device.automaticRoom, { label: "Kitchen", source: zone });
  assert.equal(device.room.label, "Dining room");
  assert.equal(device.metrics.primary.id, point(light, "LtVal").id);
  assert.equal(device.metrics.primary.value, 14);
  assert.equal(device.metrics.secondary[0].id, brightness.id);
  assert.equal(device.metrics.secondary[0].value, 17);
  assert.equal(device.metrics.secondary[0].unit, "%");
  assert.equal(device.metrics.secondary[0].command, false);
  assert.equal(device.metrics.secondary[0].liveControlAvailable, false);
  assert.equal(validateDeviceCommand(device.metrics.secondary[0], 40).allowed, false);
  assert.equal(device.roles.brightnessSet.id, brightness.id);
  assert.equal(device.roles.brightnessSet.command, true);
  assert.equal(device.roles.brightnessSet.liveControlAvailable, true);
  assert.equal(device.roles.temperature, undefined);
  assert.equal(device.type, "light");
  assert.equal(JSON.stringify([values, options]), original);
});

test("metric choices keep visible alias observations distinct from their deduplicated native source", () => {
  const source = point(ac, "FanSpd", { value: 3 });
  const alias = { ...source, id: `11/${ac}/Values/FanSpd/Value`, value: 0, state: 2, error: "Alias read failed" };
  const target = point(light, "LtPct");
  const [climate, targetDevice] = buildDevices([source, alias, target], {
    metadataById: { ...metadata(source.id, { description: "Fan speed: 0=Auto, 1=High, 2=Med, 3=Low" }), ...metadata(alias.id, { description: "Value" }) },
    deviceSettings: [{ key: light, primaryPointId: alias.id }, { key: ac, primaryPointId: alias.id, secondaryPointIds: [source.id] }],
  });
  assert.equal(climate.roles.fanSpeed.id, source.id);
  assert.equal(climate.roles.fanSpeed.value, 3);
  assert.equal(targetDevice.metrics.primary.id, target.id);
  assert.equal(climate.metrics.primary.id, alias.id);
  assert.equal(climate.metrics.primary.value, 0);
  assert.equal(climate.metrics.primary.state, 2);
  assert.equal(climate.metrics.primary.error, "Alias read failed");
  assert.equal(climate.metrics.primary.metadata.enumValues[0].label, "Auto");
  assert.equal(climate.metrics.primary.liveControlAvailable, false);
  assert.equal(climate.metrics.secondary[0].id, source.id);
  assert.equal(climate.metrics.secondary[0].value, 3);
});

test("secondary metrics exclude saved foreign owners even when names or custom raw groups match", () => {
  const own = point(ac, "RmRh", { value: 52, unit: "%RH" });
  const temperature = point(ac, "RmTmp", { value: 24, unit: "°C" });
  const otherController = point(ac.replace("RP31", "RP99"), "RmRh", { group: ac, value: 80 });
  const otherDevice = point(light, "LtVal", { group: ac, value: 15 });
  const foreignAlias = { ...otherController, id: `11/${ac.replace("RP31", "RP99")}/Values/RmRh/Value` };
  const settings = [{ key: ac, primaryPointId: otherDevice.id, secondaryPointIds: [otherController.id, own.id, foreignAlias.id] }];
  const original = JSON.stringify(settings);
  const device = buildDevices([temperature, own, otherController, otherDevice, foreignAlias], { deviceSettings: settings })
    .find((entry) => entry.key === ac);
  assert.equal(device.metrics.primary.id, temperature.id);
  assert.deepEqual(device.metrics.secondary.map((metric) => metric.id), [own.id]);
  assert.equal(JSON.stringify(settings), original);
});

test("missing and hidden metric references stay unavailable and null overrides restore automatic choices", () => {
  const brightness = point(light, "LtPct");
  const feedback = point(light, "LtVal", { value: 14 });
  const hidden = point(light, "RmTmp", { visible: false, unit: "°C", value: 24.1 });
  const missingOwn = point(light, "RemovedReading").id;
  const values = [brightness, feedback, hidden];
  const options = { roomByZone: { [zone]: "Kitchen" } };
  const [unavailable] = buildDevices(values, { ...options, deviceSettings: [{
    key: light, room: "", primaryPointId: hidden.id, secondaryPointIds: [missingOwn, "01/deleted-point", hidden.id],
  }] });
  assert.equal(unavailable.room, null);
  assert.equal(unavailable.metrics.primary.id, hidden.id);
  assert.equal(unavailable.metrics.primary.missing, true);
  assert.equal(unavailable.metrics.primary.value, null);
  assert.equal(unavailable.metrics.primary.liveControlAvailable, false);
  assert.equal(unavailable.metrics.secondary.length, 1);
  assert.equal(unavailable.metrics.secondary[0].id, missingOwn);
  assert.equal(unavailable.metrics.secondary[0].missing, true);
  const [emptySecondary] = buildDevices(values, { ...options, deviceSettings: [{ key: light, secondaryPointIds: [] }] });
  assert.deepEqual(emptySecondary.metrics.secondary, []);
  const [automatic] = buildDevices(values, { ...options, deviceSettings: [{ key: light, label: null, room: null, primaryPointId: null, secondaryPointIds: null }] });
  assert.equal(automatic.label, automatic.automaticLabel);
  assert.equal(automatic.room.label, "Kitchen");
  assert.equal(automatic.metrics.primary.id, feedback.id);
  assert.equal(automatic.metrics.primary.value, 14);
  assert.equal(automatic.metrics.primary.metricLabel, "Očitana svjetlina");
});

test("a custom primary reading is excluded from automatic secondary readings", () => {
  const temperature = point(ac, "RmTmp", { value: 24, unit: "°C" });
  const humidity = point(ac, "RmRh", { value: 52, unit: "%RH" });
  const co2 = point(ac, "RmCO2", { value: 580, unit: "ppm" });
  const [device] = buildDevices([temperature, humidity, co2], {
    deviceSettings: [{ key: ac, primaryPointId: humidity.id, secondaryPointIds: null }],
  });
  assert.equal(device.metrics.primary.id, humidity.id);
  assert.deepEqual(device.metrics.secondary.map((metric) => metric.id), [co2.id]);
});

test("primary display unit overrides affect only the display clone and retain automatic fallbacks and controller semantics", () => {
  const height = point(blind, "BlndPos", { value: 50, unit: "None" });
  const actual = point(blind, "BlndVal", { value: 50.581, unit: "None" });
  const slats = point(blind, "BlndSlt", { value: 50 });
  const angle = point(blind, "BlndAng", { value: 49 });
  const options = { metadataById: { ...metadata(height.id), ...metadata(slats.id) } };
  const values = [height, actual, slats, angle];
  const original = JSON.stringify([values, options]);
  const [automatic] = buildDevices(values, options);
  assert.equal(automatic.primaryAutomaticUnit, "%");
  assert.equal(automatic.metrics.primary.unit, "%");
  assert.equal(automatic.metrics.primary.unitOverridden, undefined);
  for (const [supplied, expected] of [["  degrees  ", "degrees"], ["", ""], [null, "%"]]) {
    const [custom] = buildDevices(values, { ...options, deviceSettings: [{ key: blind, primaryUnit: supplied, secondaryPointIds: [angle.id] }] });
    assert.equal(custom.metrics.primary.unit, expected);
    assert.equal(custom.metrics.primary.unitOverridden, supplied === null ? undefined : true);
    assert.equal(custom.primaryAutomaticUnit, "%");
    assert.equal(custom.metrics.primary.value, 50.581);
    assert.equal(custom.metrics.primary.metadata.unit, "None");
    assert.equal(custom.metrics.secondary[0].unit, "");
    assert.equal(custom.metrics.secondary[0].unitOverridden, undefined);
    assert.deepEqual(custom.roles, automatic.roles);
    assert.deepEqual(validateDeviceCommand(custom.roles.positionSet, 50), { allowed: true, value: 50 });
    assert.equal(validateDeviceCommand(custom.metrics.primary, 50).allowed, false);
  }
  assert.equal(JSON.stringify([values, options]), original);
  const [group] = buildDevices([point(light, "GrpPct", { value: 80 })]);
  assert.equal(group.primaryAutomaticUnit, "%");
  assert.equal(group.metrics.primary.unit, "%");
  const [humidity] = buildDevices([point(ac, "RmRh", { value: 52, unit: "%RH" })], {
    deviceSettings: [{ key: ac, primaryPointId: point(ac, "RmRh").id, primaryUnit: "%RH" }],
  });
  assert.equal(humidity.primaryAutomaticUnit, "%");
  assert.equal(humidity.metrics.primary.unit, "%RH");
  assert.equal(humidity.roles.humidity.unit, "%RH");
});

const { automaticZoneMembers } = require("../public/devices/deviceModel");
const zoneCard = (key, room) => ({ key, type: "zone", room: room ? { id: room, label: room } : null });
const sensorCard = (key, room) => ({ key, type: "sensor", room: room ? { id: room, label: room } : null });
const pairs = (devices) => Object.fromEntries(automaticZoneMembers(devices));

test("a sensor joins the one zone card that carries its zone code on the same server", () => {
  assert.deepEqual(pairs([
    zoneCard("ES/Zones/Z1"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor A"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor B"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z2/Sensor C"),
    sensorCard("OTHER/Net/IP Network/RP1/Application/Zones/Z1/Sensor D"),
    sensorCard("ES/Net/IP Network/RP1/IO Resources/Bus/Module/Sensor E"),
    { key: "ES/Net/IP Network/RP1/Application/Zones/Z1/Light", type: "light", room: null },
  ]), {
    "ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor A": "ES/Zones/Z1",
    "ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor B": "ES/Zones/Z1",
  });
});

test("a zone code shared by several zone cards pairs no sensor", () => {
  assert.deepEqual(pairs([
    zoneCard("ES/Zones/Z1"),
    zoneCard("ES/Net/IP Network/RP1/Application/Zones/Z1"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor A"),
  ]), {});
});

test("a zone code used under several controllers pairs only sensors whose room is the zone's room", () => {
  assert.deepEqual(pairs([
    zoneCard("ES/Zones/Z1", "office"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor A", "office"),
    sensorCard("ES/Net/IP Network/RP2/Application/Zones/Z1/Sensor B", "office"),
    sensorCard("ES/Net/IP Network/RP2/Application/Zones/Z1/Sensor C"),
    zoneCard("ES/Zones/Z2"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z2/Sensor D", "hall"),
    sensorCard("ES/Net/IP Network/RP2/Application/Zones/Z2/Sensor E", "hall"),
  ]), {
    "ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor A": "ES/Zones/Z1",
    "ES/Net/IP Network/RP2/Application/Zones/Z1/Sensor B": "ES/Zones/Z1",
  });
});

test("a sensor whose room differs from the zone's room is never paired", () => {
  assert.deepEqual(pairs([
    zoneCard("ES/Zones/Z1", "office"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor A", "hall"),
    sensorCard("ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor B"),
  ]), { "ES/Net/IP Network/RP1/Application/Zones/Z1/Sensor B": "ES/Zones/Z1" });
});

const { deviceMembership } = require("../public/devices/deviceModel");
const shownInside = (devices, settings) => Object.fromEntries(deviceMembership(devices, settings));

test("saved lists place lights in their group and sensors in their zone, ignoring entries of the wrong kind", () => {
  const devices = [
    { key: "GRP", type: "lightGroup" }, { key: "GRP2", type: "lightGroup" }, { key: "L1", type: "light" }, { key: "L2", type: "light" },
    zoneCard("ES/Zones/Z1"), sensorCard("ES/Other/S1"),
  ];
  assert.deepEqual(shownInside(devices, [
    { key: "GRP", lightMembers: ["L1", "ES/Other/S1", "gone"] },
    { key: "GRP2", lightMembers: ["L1", "L2"] },
    { key: "ES/Zones/Z1", sensorMembers: ["ES/Other/S1", "L2"] },
    { key: "L2", lightMembers: ["L1"], sensorMembers: ["ES/Other/S1"] },
  ]), { L1: ["GRP", "GRP2"], L2: ["GRP2"], "ES/Other/S1": ["ES/Zones/Z1"] });
});

test("a sensor listed by two zones stays in the first one only", () => {
  const devices = [zoneCard("ES/Zones/Z1"), zoneCard("ES/Zones/Z2"), sensorCard("S1")];
  assert.deepEqual(shownInside(devices, [
    { key: "ES/Zones/Z1", sensorMembers: ["S1"] },
    { key: "ES/Zones/Z2", sensorMembers: ["S1"] },
  ]), { S1: ["ES/Zones/Z1"] });
});

test("a zone without a saved list shows its automatically paired sensors; a saved list, even an empty one, replaces them", () => {
  const first = "ES/Net/IP Network/RP1/Application/Zones/Z1/S1", second = "ES/Net/IP Network/RP1/Application/Zones/Z1/S2";
  const devices = [zoneCard("ES/Zones/Z1"), sensorCard(first), sensorCard(second)];
  assert.deepEqual(shownInside(devices, []), { [first]: ["ES/Zones/Z1"], [second]: ["ES/Zones/Z1"] });
  assert.deepEqual(shownInside(devices, [{ key: "ES/Zones/Z1", label: "Ured" }]), { [first]: ["ES/Zones/Z1"], [second]: ["ES/Zones/Z1"] });
  assert.deepEqual(shownInside(devices, [{ key: "ES/Zones/Z1", sensorMembers: [second] }]), { [second]: ["ES/Zones/Z1"] });
  assert.deepEqual(shownInside(devices, [{ key: "ES/Zones/Z1", sensorMembers: [] }]), {});
});

test("a sensor an administrator listed in one zone is not paired automatically with another", () => {
  const moved = "ES/Net/IP Network/RP1/Application/Zones/Z1/S1", stays = "ES/Net/IP Network/RP1/Application/Zones/Z1/S2";
  const devices = [zoneCard("ES/Zones/Z1"), zoneCard("ES/Zones/Z2"), sensorCard(moved), sensorCard(stays)];
  assert.deepEqual(shownInside(devices, [{ key: "ES/Zones/Z2", sensorMembers: [moved] }]), { [moved]: ["ES/Zones/Z2"], [stays]: ["ES/Zones/Z1"] });
});

const displayDevice = (key, type, label, room) => ({ key, type, label, room });
const displayFloors = [{ id: "f2", name: "2. kat" }, { id: "f1", name: "1. kat" }];

test("display order is saved floor order, then room name, then device type, then label", () => {
  const input = [
    displayDevice("k1", "climate", "Klima", { id: "r10", label: "Ured 10", floorId: "f1" }),
    displayDevice("k2", "light", "Svjetlo", { id: "r2", label: "Ured 2", floorId: "f1" }),
    displayDevice("k3", "zone", "Zona", { id: "r2", label: "Ured 2", floorId: "f1" }),
    displayDevice("k4", "blind", "Roleta B", { id: "r2", label: "Ured 2", floorId: "f1" }),
    displayDevice("k5", "blind", "Roleta A", { id: "r2", label: "Ured 2", floorId: "f1" }),
    displayDevice("k6", "sensor", "Senzor", { id: "r9", label: "Hodnik", floorId: "f2" }),
    displayDevice("k7", "lightGroup", "Grupa", { id: "r2", label: "Ured 2", floorId: "f1" }),
  ];
  const snapshot = input.map((device) => device.key);
  assert.deepEqual(sortDevicesForDisplay(input, displayFloors).map((device) => device.key), ["k6", "k3", "k7", "k2", "k5", "k4", "k1"]);
  assert.deepEqual(input.map((device) => device.key), snapshot, "input is not mutated");
});

test("unknown floors follow known floors, devices without a room come last, unknown types rank as generic", () => {
  const input = [
    displayDevice("none", "light", "A", undefined),
    displayDevice("unknownFloor", "light", "A", { id: "x", label: "A", floorId: "f9" }),
    displayDevice("nullFloor", "light", "A", { id: "y", label: "B", floorId: null }),
    displayDevice("known", "light", "A", { id: "z", label: "Z", floorId: "f1" }),
    displayDevice("odd", "pump", "A", { id: "z", label: "Z", floorId: "f1" }),
    displayDevice("generic", "generic", "B", { id: "z", label: "Z", floorId: "f1" }),
  ];
  assert.deepEqual(sortDevicesForDisplay(input, displayFloors).map((device) => device.key), ["known", "odd", "generic", "unknownFloor", "nullFloor", "none"]);
});

test("equally named rooms on one floor stay separate, ordered by room id", () => {
  const input = [
    displayDevice("b1", "light", "1", { id: "kitchen-b", label: "Kuhinja", floorId: "f1" }),
    displayDevice("a1", "light", "1", { id: "kitchen-a", label: "Kuhinja", floorId: "f1" }),
    displayDevice("b0", "zone", "0", { id: "kitchen-b", label: "Kuhinja", floorId: "f1" }),
  ];
  assert.deepEqual(sortDevicesForDisplay(input, displayFloors).map((device) => device.key), ["a1", "b0", "b1"]);
});
