(function () {
  "use strict";

  const { t } = typeof module !== "undefined" && module.exports
    ? require("../shared/i18n") : globalThis.IoTI18n;
  const grouping = typeof module !== "undefined" && module.exports
    ? require("./widgetGrouping") : globalThis.IoTWidgetGrouping;

  // These names are observed EBO functions, not a rule that every writeable
  // value is a user control. Unknown functions stay available for review.
  const definitions = {
    LtPct: ["brightnessSet", "primary", t("Zadana svjetlina"), true],
    GrpPct: ["brightnessSet", "primary", t("Zadana svjetlina grupe"), true],
    LtVal: ["brightnessStatus", "primary", t("Očitana razina rasvjete"), false],
    BlndPos: ["positionSet", "primary", t("Zadani položaj rolete"), true],
    BlndVal: ["positionStatus", "primary", t("Očitani položaj rolete"), false],
    BlndSlt: ["slatSet", "primary", t("Zadani kut lamela"), true],
    BlndAng: ["slatStatus", "primary", t("Očitani kut lamela"), false],
    BlndSts: ["operatingState", "primary", t("Stanje rolete"), false],
    BlndBtnUp: ["buttonUp", "other", t("Signal tipke gore"), false],
    BlndBtnDn: ["buttonDown", "other", t("Signal tipke dolje"), false],
    RmTmp: ["temperature", "primary", t("Temperatura"), false],
    RmRh: ["humidity", "primary", t("Vlažnost"), false],
    RmCO2: ["co2", "primary", t("CO₂"), false],
    EffSpt: ["setpoint", "primary", t("Zadana temperatura"), true],
    FanSpd: ["fanSpeed", "primary", t("Brzina ventilatora"), true],
    OnOffMd: ["power", "primary", t("Uključivanje"), true],
    SysMdCtrl: ["modeSet", "primary", t("Zadani način rada"), true],
    SysMdSts: ["modeStatus", "primary", t("Trenutačni način rada"), false],
    LtLvl: ["illuminance", "primary", t("Osvijetljenost"), false],
    OccSts: ["occupancy", "primary", t("Prisutnost"), false],
    DevSta: ["deviceStatus", "diagnostic", t("Status uređaja"), false],
    IduSts: ["availability", "diagnostic", t("Dostupnost jedinice"), false],
    DevErr: ["deviceFault", "diagnostic", t("Greška uređaja"), false],
    EcgFlt: ["driverFault", "diagnostic", t("Greška pogonske jedinice"), false],
    LtFlt: ["lightFault", "diagnostic", t("Greška rasvjete"), false],
    FilAlm: ["filterAlarm", "diagnostic", t("Alarm filtra"), false],
    IduAlm: ["unitAlarm", "diagnostic", t("Alarm unutarnje jedinice"), false],
    LtCol: ["presentationColor", "other", t("Boja prikaza"), false],
    DevCol: ["presentationColor", "other", t("Boja prikaza"), false],
    ScrnCol: ["presentationColor", "other", t("Boja prikaza"), false],
  };

  const properties = new Set([
    "ActiveCommandPriority", "OutOfService", "Reliability", "TotalRecordCount",
    "EventState", "DeviceProductCode", "DeviceProductRevision", "DeviceVendorName", "Status",
  ]);
  const flag = (value) => value === true || value === 1 || value === "1" || value === "true";
  const hasFlag = (value) => value === true || value === false || value === 1 || value === 0 || ["0", "1", "true", "false"].includes(value);
  const lastSegment = (id) => String(id || "").split("/").at(-1);
  const objectPath = (id) => /^(00|01|02|03|11)\//.test(id) ? id.slice(3) : null;

  function enumOptions(metadata, description) {
    const supplied = metadata.enumValues;
    let options = [];
    if (Array.isArray(supplied)) options = supplied.map((entry) => ({
      value: entry.value ?? entry.Value,
      label: String(entry.label ?? entry.text ?? entry.Text ?? entry.value ?? entry.Value ?? ""),
    })).filter((entry) => entry.value !== undefined);
    else if (supplied && typeof supplied === "object") options = Object.entries(supplied).map(([value, label]) => ({ value, label: String(label) }));
    if (!options.length) {
      const expression = /(-?\d+)\s*=\s*([^,;]+)(?:[,;]|$)/g;
      for (const match of String(description || "").matchAll(expression)) {
        options.push({ value: Number(match[1]), label: match[2].trim() });
      }
    }
    return options;
  }

  function classifyPoint(widget, metadata = {}) {
    const id = String(widget.id || "");
    const tail = lastSegment(id);
    const token = id.startsWith("11/") && tail === "Value" ? id.split("/").at(-2) : tail;
    const description = String(metadata.description ?? widget.description ?? "");
    const unit = String(metadata.unit ?? widget.unit ?? "");
    if (id.startsWith("11/") && properties.has(tail)) return {
      role: tail, importance: "diagnostic", label: tail, command: false,
      reason: t("Pomoćno svojstvo izvornog objekta; ne predstavlja zasebnu korisničku naredbu."),
    };
    const functionPath = /^(01|11)\//.test(id) && /\/(Values|Points|External Bindings)\//.test(id);
    const definition = functionPath && Object.hasOwn(definitions, token) ? definitions[token] : null;
    if (definition) {
      const [role, importance, label, command] = definition;
      return {
        role, importance, label, command,
        reason: role === "presentationColor"
          ? t("Boja grafičkog prikaza; nije potvrđena mogućnost upravljanja RGB rasvjetom.")
          : t`Uloga je prepoznata iz funkcije ${token}${description ? t` i opisa „${description}”` : ""}.`,
      };
    }
    // Units can identify useful readings, but cannot establish a command.
    const reading = /^(°C|°F|K)$/i.test(unit) ? ["temperature", t("Temperatura")]
      : /^(%RH|% RH)$/i.test(unit) ? ["humidity", t("Vlažnost")]
        : /^ppm$/i.test(unit) ? ["concentration", t("Koncentracija (ppm)")]
          : /^(lx|lux)$/i.test(unit) ? ["illuminance", t("Osvijetljenost")] : null;
    if (reading) return {
      role: reading[0], importance: "primary", label: reading[1], command: false,
      reason: t`Mjerna jedinica ${unit} prepoznaje očitanje; funkcija upravljanja nije potvrđena.`,
    };
    return {
      role: "unknown", importance: "other", label: widget.label || metadata.name || token || id,
      command: false, reason: t("Namjena nije potvrđena; dostupno u detaljima za ručnu provjeru."),
    };
  }

  function normalizePoint(widget, metadata = {}) {
    const classification = classifyPoint(widget, metadata);
    const description = String(metadata.description ?? widget.description ?? "");
    const sourceUnit = String(metadata.unit ?? widget.unit ?? "");
    const unit = /^none$/i.test(sourceUnit) ? "" : sourceUnit;
    const displayUnit = !unit && ["positionSet", "positionStatus", "slatSet"].includes(classification.role) ? "%" : unit;
    const state = widget.state === null || widget.state === undefined || widget.state === ""
      ? null : Number(widget.state);
    const options = enumOptions(metadata, description);
    const normalizedMetadata = { ...metadata, description, unit: sourceUnit };
    if (options.length) normalizedMetadata.enumValues = options;
    const serverWriteable = hasFlag(metadata.writeable ?? metadata.writable)
      ? flag(metadata.writeable ?? metadata.writable) : flag(widget.writable);
    const healthy = state === 0 && !widget.error;
    const unitKnown = classification.role === "setpoint" ? /^(°C|°F|K)$/i.test(unit)
      : classification.role === "brightnessSet" ? /^(|none|%)$/i.test(unit) : true;
    const enumKnown = !["modeSet", "fanSpeed", "power"].includes(classification.role) || options.length > 0;
    const valueKnown = widget.value !== null && widget.value !== undefined && widget.value !== ""
      && (options.length ? options.some((option) => String(option.value) === String(widget.value)) : Number.isFinite(Number(widget.value)));
    const controlAvailable = classification.command && serverWriteable && healthy && unitKnown && enumKnown && valueKnown;
    let control = null;
    if (classification.command) {
      control = options.length ? { kind: classification.role === "power" ? "toggle" : "select", options, rangeConfirmed: true }
        : { kind: "number", rangeConfirmed: false };
      if (classification.role === "brightnessSet") control = { kind: "range", min: 0, max: 100, step: 1, rangeConfirmed: true };
      if (["positionSet", "slatSet"].includes(classification.role)) {
        control = { kind: "range", min: 0, max: 100, step: 1, rangeConfirmed: true, rangeSource: "user-confirmed" };
      }
      if (classification.role === "setpoint" && unitKnown) {
        // Dashboard test policy, not limits discovered from EWS. The controller
        // can still reject a setpoint within this intentionally bounded range.
        const limits = /^°F$/i.test(unit) ? [41, 95] : /^K$/i.test(unit) ? [278.15, 308.15] : [5, 35];
        control = { kind: "number", min: limits[0], max: limits[1], step: 0.5, rangeConfirmed: true, rangeSource: "dashboard-policy" };
      }
    }
    const disabledReason = !classification.command ? t("Očitanje ili pomoćni podatak; nije korisnička naredba.")
      : !serverWriteable ? t("Server nije potvrdio da se vrijednost može postavljati.")
        : widget.error ? t("Očitanje ima grešku.")
          : state === 2 ? t("Vrijednost je forsirana (Forced).")
            : state !== 0 ? t("Stanje vrijednosti nije Good.")
              : !unitKnown ? t("Mjerna jedinica naredbe nije potvrđena.")
                : !enumKnown ? t("Dopuštene opcije upravljanja nisu potvrđene.")
                  : !valueKnown ? t("Trenutačno očitanje nije valjana vrijednost naredbe.") : null;
    const explicitServerPermission = hasFlag(metadata.writeable ?? metadata.writable) && flag(metadata.writeable ?? metadata.writable);
    const nativeCommand = String(widget.id || "").startsWith("01/");
    const liveControlAvailable = controlAvailable && explicitServerPermission && nativeCommand && control?.rangeConfirmed === true;
    const liveDisabledReason = disabledReason
      || (!nativeCommand ? t("Stvarno upravljanje koristi samo izvornu 01 točku; referenca se ne zapisuje.")
        : !explicitServerPermission ? t("Za stvarni upis potrebna je izričita dozvola servera Writeable.")
          : control?.rangeConfirmed !== true ? t("Raspon ove naredbe nije potvrđen; stvarni upis nije omogućen.")
            : !flag(widget.writable) ? t("Upis nije uključen u postavkama ove točke.") : null);
    return {
      id: String(widget.id || ""), label: classification.label, configuredLabel: widget.label || metadata.name || null,
      value: widget.value, state, error: widget.error || null, unit: displayUnit, updatedAt: widget.updatedAt || null, readAt: widget.readAt || null,
      role: classification.role, importance: classification.importance, reason: classification.reason,
      metadata: normalizedMetadata, command: classification.command, control, controlAvailable,
      writeAllowed: controlAvailable && flag(widget.writable), disabledReason,
      liveControlAvailable, liveDisabledReason,
      auxiliary: [],
    };
  }

  function roomForOwner(owner, roomByZone) {
    const match = Object.keys(roomByZone).filter((path) => owner === path || owner.startsWith(`${path}/`))
      .sort((a, b) => b.length - a.length)[0];
    if (!match) return null;
    const room = roomByZone[match];
    const label = typeof room === "string" ? room : room?.label;
    return label ? { label: String(label), source: match } : null;
  }

  function metadataForReference(widget, aliasMetadata, sourceWidget, sourceMetadata) {
    const source = {
      description: sourceWidget.description,
      unit: sourceWidget.unit,
      ...sourceMetadata,
    };
    const result = { ...aliasMetadata };
    const description = result.description ?? widget.description;
    if (!description || /^Value$/i.test(String(description).trim())) result.description = source.description || description || "";
    for (const field of ["unit", "type", "enumId"]) {
      if ((result[field] === null || result[field] === undefined || result[field] === "") && source[field] !== undefined) result[field] = source[field];
    }
    if (!enumOptions(result, "").length && enumOptions(source, "").length) result.enumValues = source.enumValues;
    // Runtime state and permissions belong to the visible reference. Inherit
    // only descriptive fields, never its source's Writeable/Forceable flags.
    return result;
  }

  function deviceType(device) {
    if (device.groupingKind === "zone") return "zone";
    const roles = device.roles;
    if (roles.positionSet || roles.positionStatus || roles.slatSet || roles.slatStatus) return "blind";
    if (roles.setpoint || roles.modeSet || roles.fanSpeed || (roles.temperature && roles.power)) return "climate";
    if (roles.brightnessSet || roles.brightnessStatus) return device.primary.some((point) => /\/GrpPct$/.test(point.sourceId || point.id)) ? "lightGroup" : "light";
    if (roles.temperature || roles.humidity || roles.co2 || roles.concentration || roles.illuminance || roles.occupancy) return "sensor";
    return "generic";
  }

  function defaultMetricIds(device) {
    const roles = device.roles;
    let primary = null;
    let secondary = [];
    if (["light", "lightGroup"].includes(device.type)) primary = roles.brightnessStatus || roles.brightnessSet;
    else if (device.type === "climate") {
      primary = roles.temperature;
      secondary = [roles.humidity, roles.co2, roles.modeStatus];
    } else if (device.type === "blind") primary = roles.positionStatus || roles.positionSet;
    else if (["sensor", "zone"].includes(device.type)) {
      primary = roles.illuminance || roles.temperature;
      secondary = [roles.occupancy, roles.temperature, roles.humidity, roles.co2].filter((point) => point !== primary);
    } else secondary = device.primary.slice(0, 3);
    return { primaryPointId: primary?.id || null, secondaryPointIds: secondary.filter(Boolean).map((point) => point.id) };
  }

  function displayMetric(point, id, automatic = false) {
    if (!point) return {
      id, label: t("Odabrano očitanje nije dostupno"), metricLabel: t("Odabrano očitanje nije dostupno"),
      value: null, state: null, error: t("Točka više nije dostupna među prikazanim vrijednostima."), unit: "",
      role: "unknown", importance: "other", metadata: {}, missing: true, auxiliary: [],
      command: false, control: null, controlAvailable: false, writeAllowed: false, liveControlAvailable: false,
    };
    const defaultCaptions = {
      brightnessSet: t("Očitana zadana svjetlina"), brightnessStatus: t("Očitana svjetlina"),
      positionSet: t("Očitani zadani položaj"), positionStatus: t("Očitani položaj"), modeStatus: t("Način rada uređaja"),
    };
    // A selected metric is always a display. Its source can be a command point,
    // but choosing it never adds or moves a control to another device.
    return {
      ...point, metricLabel: automatic ? defaultCaptions[point.role] || point.label : point.label,
      unit: point.unit || (point.role === "brightnessSet" && point.control?.rangeConfirmed === true && point.control.min === 0 && point.control.max === 100
        || point.role === "brightnessStatus" ? "%" : ""),
      command: false, control: null, controlAvailable: false, writeAllowed: false, liveControlAvailable: false,
    };
  }

  function prepareDeviceContext(widgets, metadataById) {
    const known = new Map((Array.isArray(widgets) ? widgets : []).filter((widget) => widget?.id).map((widget) => [String(widget.id), widget]));
    const byPath = new Map();
    const owners = new Map();
    for (const id of [...known.keys(), ...Object.keys(metadataById)]) {
      if (!id.startsWith("11/") && objectPath(id) !== null) byPath.set(objectPath(id), id);
    }
    for (const id of known.keys()) owners.set(id, grouping.deriveWidgetGrouping(id));
    return { known, byPath, owners };
  }

  function buildDevices(widgets, options = {}) {
    return buildDeviceModels(prepareDeviceContext(widgets, options.metadataById || {}), options);
  }

  function buildDeviceModels({ known, byPath, owners }, { metadataById = {}, roomByZone = {}, deviceSettings = [], roomRules = [], floors = [], roomDetails = [] } = {}, widgets = known.values()) {
    const floorNames = new Map(floors.map(floor => [floor.id, floor.name]));
    const roomDefinitions = new Map(roomDetails.map(room => [room.id, room]));
    const decoratedRoom = room => {
      const detail = room && roomDefinitions.get(room.label);
      return detail ? { ...room, id: detail.id, label: detail.name, floorId: detail.floorId, floorLabel: floorNames.get(detail.floorId) || null } : room;
    };
    const roomRulesByName = new Map(roomRules.map((rule) => [rule.from.normalize("NFC").toLocaleLowerCase("hr"), rule.to]));
    const resolvedRoom = (owner) => {
      const room = roomForOwner(owner, roomByZone);
      if (!room) return null;
      const key = room.label.normalize("NFC").toLocaleLowerCase("hr");
      if (!roomRulesByName.has(key)) return room;
      const label = roomRulesByName.get(key);
      return label ? { ...room, label, source: t`${room.source} · Naziv uređen na dashboardu` } : null;
    };
    const devices = new Map();
    const activePoints = new Map();
    const visiblePoints = new Map();
    const propertyPoints = [];
    for (const widget of widgets) {
      if (widget.visible === false) continue;
      const id = String(widget.id);
      const owner = owners.get(id);
      if (!devices.has(owner.key)) devices.set(owner.key, {
        key: owner.key, label: owner.kind === "zone" ? t(owner.label) : owner.label, type: "generic", room: resolvedRoom(owner.key),
        context: owner.context, groupingKind: owner.kind, roles: {}, primary: [], diagnostics: [], other: [],
        support: [], aliases: [], pointsCount: 0, reason: t("Grupiranje po punoj putanji vlasnika točaka."),
      });
      const device = devices.get(owner.key);
      device.pointsCount += 1;
      const valueReference = id.startsWith("11/") && lastSegment(id) === "Value";
      const candidate = valueReference ? `01/${id.slice(3, -6)}` : null;
      const pointMetadata = candidate && known.has(candidate)
        ? metadataForReference(widget, metadataById[id] || {}, known.get(candidate), metadataById[candidate] || {})
        : metadataById[id] || {};
      const point = normalizePoint(widget, pointMetadata);
      if (valueReference) {
        if (known.has(candidate)) {
          device.aliases.push({ sourceId: candidate, aliasId: id });
          point.sourceId = candidate;
          visiblePoints.set(id, point);
          if (known.get(candidate).visible !== false) continue;
          // A visible reference can represent the function while its source
          // widget stays hidden. Its own live state and permissions apply.
        } else {
          point.role = "unknown";
          point.importance = "other";
          point.command = false;
          point.controlAvailable = false;
          point.writeAllowed = false;
          point.liveControlAvailable = false;
          point.reason = t("Value referenca bez pronađene osnovne točke; veza nije potvrđena.");
        }
      }
      visiblePoints.set(id, point);
      if (id.startsWith("11/") && properties.has(lastSegment(id))) {
        point.property = lastSegment(id);
        point.sourcePath = id.slice(3, id.lastIndexOf("/"));
        point.sourceId = byPath.get(point.sourcePath) || null;
        device.support.push(point);
        device.diagnostics.push(point);
        propertyPoints.push(point);
        continue;
      }
      activePoints.set(point.sourceId || id, point);
      if (point.importance === "primary") device.primary.push(point);
      else if (point.importance === "diagnostic") device.diagnostics.push(point);
      else device.other.push(point);
      if (point.role !== "unknown" && !device.roles[point.role]) device.roles[point.role] = point;
    }
    for (const property of propertyPoints) {
      const source = activePoints.get(property.sourceId);
      if (source) source.auxiliary.push(property);
    }
    const settingsByKey = new Map((Array.isArray(deviceSettings) ? deviceSettings : []).filter((entry) => entry && typeof entry.key === "string").map((entry) => [entry.key, entry]));
    for (const device of devices.values()) {
      for (const point of device.primary.filter((item) => item.command)) {
        const matches = device.primary.filter((item) => item.command && item.role === point.role);
        if (matches.length > 1) {
          point.roleAmbiguous = true;
          point.liveControlAvailable = false;
          point.liveDisabledReason = t("Više naredbenih točaka ima istu ulogu na ovoj kartici; potrebno je ručno odabrati izvor.");
        }
      }
      device.type = deviceType(device);
      device.automaticLabel = device.label;
      device.automaticRoom = decoratedRoom(device.room);
      device.defaultMetrics = defaultMetricIds(device);
      const settings = settingsByKey.get(device.key) || {};
      if (typeof settings.label === "string" && settings.label.trim()) device.label = settings.label.trim();
      if (typeof settings.room === "string") device.room = settings.room.trim() ? { label: settings.room.trim(), source: t("Ručno dodijeljena prostorija") } : null;
      device.room = decoratedRoom(device.room);
      const foreignPrimary = typeof settings.primaryPointId === "string" && grouping.deriveWidgetGrouping(settings.primaryPointId).key !== device.key;
      const primaryId = typeof settings.primaryPointId === "string" && !foreignPrimary ? settings.primaryPointId : device.defaultMetrics.primaryPointId;
      const secondaryIds = Array.isArray(settings.secondaryPointIds) ? [...new Set(settings.secondaryPointIds)] : device.defaultMetrics.secondaryPointIds;
      device.metrics = {
        primary: primaryId ? displayMetric(visiblePoints.get(primaryId), primaryId, settings.primaryPointId == null || foreignPrimary) : null,
        // Older settings may reference another owner. Keep those out of this
        // card while preserving unavailable references to its own points.
        secondary: secondaryIds.filter((id) => id !== primaryId && grouping.deriveWidgetGrouping(id).key === device.key)
          .map((id) => displayMetric(visiblePoints.get(id), id, settings.secondaryPointIds == null)),
      };
      const automaticUnit = device.metrics.primary?.unit || "";
      device.primaryAutomaticUnit = device.metrics.primary?.role === "humidity" && /^%\s*RH$/i.test(automaticUnit) ? "%" : automaticUnit;
      if (device.metrics.primary && !foreignPrimary && typeof settings.primaryUnit === "string") {
        // This is a display suffix only. Never alter source metadata, numeric
        // values or the command points used for ranges and controller writes.
        device.metrics.primary.unit = settings.primaryUnit.trim();
        device.metrics.primary.unitOverridden = true;
      }
      device.reason += t(" Funkcije točaka određuju tip kartice; writeable samo po sebi ne određuje namjenu.");
      delete device.groupingKind;
    }
    return [...devices.values()];
  }

  function createDeviceIndex(widgets, options = {}) {
    const context = prepareDeviceContext(widgets, options.metadataById || {});
    const { known, byPath, owners } = context;
    const members = new Map();
    const related = new Map();
    const settings = new Map((options.deviceSettings || []).map((entry) => [entry.key, entry]));
    for (const [id, owner] of owners) {
      if (!members.has(owner.key)) members.set(owner.key, []);
      members.get(owner.key).push(id);
      related.set(owner.key, new Set());
    }
    // References and auxiliary properties must keep their source context,
    // even when legacy folder grouping places them on a different card.
    for (const id of known.keys()) {
      let source;
      if (id.startsWith("11/") && lastSegment(id) === "Value") source = `01/${id.slice(3, -6)}`;
      else if (id.startsWith("11/") && properties.has(lastSegment(id))) source = byPath.get(id.slice(3, id.lastIndexOf("/")));
      if (!known.has(source)) continue;
      const owner = owners.get(id).key;
      const sourceOwner = owners.get(source).key;
      related.get(owner).add(sourceOwner);
      related.get(sourceOwner).add(owner);
    }
    const devices = new Map(buildDeviceModels(context, options).map((device) => [device.key, device]));
    return {
      getDevices() { return [...devices.values()]; },
      updateValues(points = []) {
        const affected = new Set();
        for (const point of points) {
          const previous = known.get(point?.id);
          if (!previous) continue;
          const next = { ...previous };
          let changed = false;
          for (const field of ["value", "state", "error", "updatedAt", "readAt"]) {
            if (!Object.hasOwn(point, field)) continue;
            if (!Object.is(previous[field], point[field])) changed = true;
            next[field] = point[field];
          }
          if (!changed) continue;
          known.set(point.id, next);
          affected.add(owners.get(point.id).key);
        }
        for (const key of affected) for (const dependency of related.get(key)) affected.add(dependency);
        if (!affected.size) return [];
        const inputs = [];
        for (const key of affected) for (const id of members.get(key)) inputs.push(known.get(id));
        const scopedSettings = [...affected].map((key) => settings.get(key)).filter(Boolean);
        const updated = buildDeviceModels(context, { ...options, deviceSettings: scopedSettings }, inputs);
        for (const device of updated) devices.set(device.key, device);
        return updated;
      },
    };
  }

  // Which sensors a zone card lists without anyone choosing them. A sensor is
  // paired only when the match is not in doubt: exactly one zone card on the
  // same server carries the zone code from the sensor's path, and their rooms
  // do not disagree. When sensors with that code sit under more than one
  // controller the code alone is not trusted, so the sensor's room must also
  // be the zone's room. Returns sensor key -> zone key.
  function automaticZoneMembers(devices) {
    const place = (device) => {
      const parts = String(device.key).split("/");
      const index = parts.lastIndexOf("Zones");
      return index > 0 && parts[index + 1] ? { id: `${parts[0]}\u0000${parts[index + 1]}`, branch: parts.slice(0, index).join("/") } : null;
    };
    const roomOf = (device) => device.room?.id || device.room?.label || null;
    const zones = new Map();
    const branches = new Map();
    for (const device of devices) {
      const at = place(device);
      if (!at) continue;
      // A code carried by a second zone card is ambiguous and pairs nothing.
      if (device.type === "zone") zones.set(at.id, zones.has(at.id) ? null : device);
      else if (device.type === "sensor") branches.set(at.id, (branches.get(at.id) || new Set()).add(at.branch));
    }
    const members = new Map();
    for (const device of devices) {
      if (device.type !== "sensor") continue;
      const at = place(device);
      const zone = at && zones.get(at.id);
      if (!zone) continue;
      const sameRoom = roomOf(device) !== null && roomOf(device) === roomOf(zone);
      const otherRoom = roomOf(device) !== null && roomOf(zone) !== null && !sameRoom;
      if (otherRoom || branches.get(at.id).size > 1 && !sameRoom) continue;
      members.set(device.key, zone.key);
    }
    return members;
  }

  // Which cards each listed card is shown inside: member key -> parent keys.
  // Saved lists come first: lights in light groups, sensors in a zone. A light
  // can be listed by several groups (parents in saved-settings order); a sensor
  // has exactly one parent, the first zone that lists it. A zone with no saved
  // list then takes the sensors automaticZoneMembers pairs with it; a saved
  // list, even an empty one, replaces that. A sensor that an administrator
  // listed in any zone is never paired with another. A key appears only when
  // it has at least one parent.
  const memberLists = { lightGroup: ["lightMembers", "light"], zone: ["sensorMembers", "sensor"] };
  function deviceMembership(devices, deviceSettings = []) {
    const types = new Map(devices.map((device) => [device.key, device.type]));
    const parents = new Map();
    const decided = new Set();
    for (const entry of Array.isArray(deviceSettings) ? deviceSettings : []) {
      const [field, memberType] = memberLists[types.get(entry?.key)] || [];
      if (!field || !Array.isArray(entry[field])) continue;
      if (field === "sensorMembers") decided.add(entry.key);
      for (const member of entry[field]) {
        if (types.get(member) !== memberType) continue;
        const current = parents.get(member) ?? [];
        if (memberType === "light") {
          if (!current.includes(entry.key)) parents.set(member, [...current, entry.key]);
        } else if (!current.length) parents.set(member, [entry.key]);
      }
    }
    for (const [sensor, zone] of automaticZoneMembers(devices)) {
      if (!decided.has(zone) && !parents.has(sensor)) parents.set(sensor, [zone]);
    }
    return parents;
  }

  // Cards are shown floor by floor (saved floor order), room by room, and
  // within a room by kind of device. Unlisted floors follow the saved ones;
  // devices without a room come last.
  const DEVICE_TYPE_ORDER = ["zone", "lightGroup", "light", "blind", "climate", "sensor", "generic"];
  function sortDevicesForDisplay(devices, floors = []) {
    const floorRanks = new Map((Array.isArray(floors) ? floors : []).map((floor, index) => [floor?.id, index]));
    const unknownFloor = floorRanks.size;
    const floorRank = (device) => !device.room?.label ? unknownFloor + 1
      : floorRanks.has(device.room.floorId) ? floorRanks.get(device.room.floorId) : unknownFloor;
    const typeRank = (device) => {
      const index = DEVICE_TYPE_ORDER.indexOf(device.type);
      return index < 0 ? DEVICE_TYPE_ORDER.indexOf("generic") : index;
    };
    const text = (left = "", right = "") => String(left).localeCompare(String(right), "hr", { numeric: true });
    return [...devices].sort((a, b) => floorRank(a) - floorRank(b)
      || text(a.room?.label, b.room?.label)
      || text(a.room?.id, b.room?.id)
      || typeRank(a) - typeRank(b)
      || text(a.label, b.label)
      || text(a.key, b.key));
  }

  function validateDeviceCommand(point, value) {
    const denied = (reason, code = "INVALID_DEVICE_VALUE") => ({ allowed: false, reason, code });
    if (!point?.writeAllowed || !point.liveControlAvailable || point.roleAmbiguous) {
      return denied(point?.liveDisabledReason || t("Ova točka nije dostupna za stvarno upravljanje."), "DEVICE_CONTROL_UNAVAILABLE");
    }
    const control = point.control;
    if (control.options?.length) {
      if (!["string", "number", "boolean"].includes(typeof value)) return denied(t("Odaberi jednu od potvrđenih opcija."));
      const option = control.options.find((entry) => String(entry.value) === String(value));
      return option ? { allowed: true, value: option.value } : denied(t("Odabrana opcija nije u popisu koji je vratio kontroler."));
    }
    if (typeof value !== "number" || !Number.isFinite(value)) return denied(t("Naredba mora sadržavati konačan broj."));
    if (!Number.isFinite(control.min) || !Number.isFinite(control.max) || value < control.min || value > control.max) {
      return denied(t`Vrijednost mora biti između ${control.min} i ${control.max} ${point.unit || ""}.`.trim());
    }
    return { allowed: true, value };
  }

  const api = { buildDevices, createDeviceIndex, classifyPoint, normalizePoint, validateDeviceCommand, automaticZoneMembers, deviceMembership, sortDevicesForDisplay };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else globalThis.IoTDeviceModel = api;
})();
