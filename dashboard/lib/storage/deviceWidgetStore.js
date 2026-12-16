const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { deriveWidgetGrouping } = require("../../public/devices/widgetGrouping");
const organization = require("../devices/roomOrganization");

const fields = ["label", "room", "primaryPointId", "secondaryPointIds"];

// Cards that list other cards inside them. This is dashboard organization
// only and changes nothing on the controller. An omitted field keeps the
// stored list and null removes it. An empty light list also removes it. An
// empty sensor list is kept: it records that the administrator wants no
// sensors in the zone, where no list at all means automatic pairing. A light
// may be listed by several light groups; a sensor belongs to one zone only,
// so only lists marked exclusive reject a member another card already lists.
const memberLists = {
  lightMembers: {
    ownerKeys: "lightGroupKeys", memberKeys: "lightKeys", keepEmpty: false, exclusive: false,
    limit: "A light group can list at most 500 lights.", keys: "Light group members must be device keys.",
    duplicate: "A light can be listed only once in a group.", self: "A light group cannot contain itself.",
    owner: "Svjetla se mogu dodati samo grupi rasvjete.", member: "U grupu se mogu dodati samo postojeća pojedinačna svjetla.",
    admin: "Uređivanje svjetala u grupi zahtijeva administratorski pristup.",
  },
  sensorMembers: {
    ownerKeys: "zoneKeys", memberKeys: "sensorKeys", keepEmpty: true, exclusive: true,
    limit: "A zone can list at most 500 sensors.", keys: "Zone members must be device keys.",
    duplicate: "A sensor can be listed only once in a zone.", self: "A zone cannot contain itself.",
    owner: "Senzori se mogu dodati samo kartici zone.", member: "U zonu se mogu dodati samo postojeći senzori.",
    taken: "Senzor je već dodan drugoj zoni. Najprije ga ukloni iz te zone.", takenCode: "SENSOR_ALREADY_IN_ZONE",
    admin: "Uređivanje senzora u zoni zahtijeva administratorski pristup.",
  },
};

class DeviceWidgetStoreError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = "DeviceWidgetStoreError";
    this.status = status;
    this.code = code;
  }
}

function invalidSettings(message = "Device card settings are not valid.") {
  return new DeviceWidgetStoreError(message, 400, "INVALID_DEVICE_SETTINGS");
}

function roomName(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 160) throw invalidSettings("A room name of 1 to 160 characters is required.");
  return value.trim().normalize("NFC");
}

const roomKey = (value) => value.normalize("NFC").toLocaleLowerCase("hr");

function registerRoom(document, name) {
  const normalized = roomName(name);
  const rooms = document.rooms ||= [];
  const known = [...rooms, ...document.devices.map((device) => device.room).filter(Boolean)]
    .find((room) => room.toLocaleLowerCase("hr") === normalized.toLocaleLowerCase("hr"));
  const canonical = known || normalized;
  if (!rooms.includes(canonical)) rooms.push(canonical);
  return canonical;
}

function normalizeSettings(value, { requireFields = false } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidSettings();
  const key = typeof value.key === "string" ? value.key.trim() : "";
  if (!key || key.length > 4_096) throw invalidSettings("A device key of at most 4096 characters is required.");
  if (requireFields && fields.some((field) => !Object.hasOwn(value, field))) throw invalidSettings();

  const result = { key };
  for (const field of ["label", "room", "primaryPointId"]) {
    const supplied = value[field] ?? null;
    const limit = field === "primaryPointId" ? 4_096 : 160;
    if (supplied !== null && (typeof supplied !== "string" || supplied.trim().length > limit)) throw invalidSettings();
    const normalized = supplied === null ? null : supplied.trim();
    if (field === "primaryPointId" && normalized === "") throw invalidSettings();
    result[field] = field === "label" && normalized === "" ? null : normalized;
  }
  // Optional for older files and clients. Empty means deliberately unitless;
  // null (including an omitted field) preserves automatic display units.
  const primaryUnit = value.primaryUnit ?? null;
  if (primaryUnit !== null && (typeof primaryUnit !== "string" || primaryUnit.trim().length > 40)) throw invalidSettings("The primary display unit must be at most 40 characters.");
  result.primaryUnit = primaryUnit === null ? null : primaryUnit.trim();
  const secondary = value.secondaryPointIds ?? null;
  if (secondary !== null && (!Array.isArray(secondary) || secondary.length > 12)) throw invalidSettings();
  result.secondaryPointIds = secondary === null ? null : secondary.map((id) => {
    if (typeof id !== "string" || !id.trim() || id.trim().length > 4_096) throw invalidSettings();
    return id.trim();
  });
  if (result.secondaryPointIds && (
    new Set(result.secondaryPointIds).size !== result.secondaryPointIds.length ||
    result.secondaryPointIds.includes(result.primaryPointId)
  )) throw invalidSettings("Primary and secondary readings must be distinct.");
  for (const [field, list] of Object.entries(memberLists)) {
    if (Object.hasOwn(value, field)) result[field] = normalizeMembers(value[field], key, list);
  }
  return result;
}

function normalizeMembers(value, ownerKey, list) {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length > 500) throw invalidSettings(list.limit);
  const members = value.map((member) => {
    if (typeof member !== "string" || !member.trim() || member.trim().length > 4_096) throw invalidSettings(list.keys);
    return member.trim();
  });
  if (new Set(members).size !== members.length) throw invalidSettings(list.duplicate);
  if (members.includes(ownerKey)) throw invalidSettings(list.self);
  return members.length || list.keepEmpty ? members : null;
}

function checkMembers(document, entry, previous, field, context) {
  const list = memberLists[field];
  if (!entry[field]) return;
  if (!context[list.ownerKeys]?.has(entry.key)) throw invalidSettings(list.owner);
  const present = new Set(context.deviceKeys);
  const kept = new Set(previous?.[field] || []);
  for (const member of entry[field]) {
    // Previously saved references may be temporarily absent; keep them.
    if (kept.has(member)) continue;
    if (!context[list.memberKeys]?.has(member)) throw invalidSettings(list.member);
    if (!list.exclusive) continue;
    const other = document.devices.find((device) => device.key !== entry.key && present.has(device.key)
      && Array.isArray(device[field]) && device[field].includes(member));
    if (other) throw new DeviceWidgetStoreError(list.taken, 409, list.takenCode);
  }
}

function parseDocument(raw) {
  let document;
  try {
    document = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!document || typeof document !== "object" || Array.isArray(document) || document.version !== 1 || !Array.isArray(document.devices)) throw new Error("Unsupported structure or version.");
    if (document.rooms !== undefined) {
      if (!Array.isArray(document.rooms) || document.rooms.some((room) => roomName(room) !== room)
        || new Set(document.rooms.map((room) => room.toLocaleLowerCase("hr"))).size !== document.rooms.length) throw new Error("Invalid room registry.");
    }
    if (document.roomRules !== undefined && (!Array.isArray(document.roomRules)
      || document.roomRules.some((rule) => !rule || roomName(rule.from) !== rule.from || rule.to !== "" && roomName(rule.to) !== rule.to)
      || new Set(document.roomRules.map((rule) => roomKey(rule.from))).size !== document.roomRules.length)) throw new Error("Invalid room rules.");
    organization.validateOrganization(document);
    const keys = new Set();
    for (const device of document.devices) {
      const { key } = normalizeSettings(device);
      if (keys.has(key)) throw new Error("Duplicate device key.");
      keys.add(key);
    }
  } catch {
    throw new DeviceWidgetStoreError("Device card configuration is invalid; the existing file was retained.", 500, "INVALID_DEVICE_WIDGET_FILE");
  }
  return document;
}

class DeviceWidgetStore {
  #filePath;
  #database;
  #fs;
  #operation = Promise.resolve();
  #devices = [];
  #rooms = [];
  #roomRules = [];
  #floors = [];
  #roomDetails = [];

  constructor(filePath, { fsImpl = fs, protectedFilePath = "", database } = {}) {
    this.#filePath = String(filePath || "").trim();
    this.#fs = fsImpl;
    this.#database = database;
    if (this.#filePath && protectedFilePath && path.resolve(this.#filePath).toLowerCase() === path.resolve(protectedFilePath).toLowerCase()) {
      throw new Error("DEVICE_WIDGETS_FILE must be separate from WIDGETS_FILE.");
    }
  }

  get enabled() { return Boolean(this.#database || this.#filePath); }

  get devices() { return structuredClone(this.#devices); }
  get rooms() { return this.#rooms.slice(); }
  get roomRules() { return structuredClone(this.#roomRules); }
  get floors() { return structuredClone(this.#floors); }
  get roomDetails() { return structuredClone(this.#roomDetails); }

  withExclusive(operation) { return this.#enqueue(operation); }

  // The callback plans against the document read inside the existing write
  // queue. A backup must succeed before any settings become visible.
  applyOrganization(plan) {
    return this.#enqueue(async () => {
      this.#assertEnabled();
      const { document: previous } = await this.#read();
      const { document, backup, count } = plan(structuredClone(previous));
      parseDocument(JSON.stringify(document));
      let backupId;
      if (this.#database) {
        backupId = this.#database.transaction(() => {
          const current = this.#database.readConfiguration();
          return this.#database.replaceConfiguration({ ...current, deviceWidgets: document }, backup.dashboardSettings);
        });
      } else {
        backupId = randomUUID();
        try {
          await this.#fs.writeFile(`${this.#filePath}.organization-${backupId}.json`, JSON.stringify(backup, null, 2), { flag: "wx", mode: 0o600 });
        } catch { throw new DeviceWidgetStoreError("Sigurnosna kopija nije spremljena. Postavke nisu promijenjene.", 500, "ORGANIZATION_BACKUP_FAILED"); }
        await this.#write(document);
      }
      this.#publish(document);
      return { backupId, count };
    });
  }

  async organizationBackup(id) {
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw new DeviceWidgetStoreError("Sigurnosna kopija nije pronađena.", 404, "BACKUP_NOT_FOUND");
    if (this.#database) {
      const backup = this.#database.readBackup(id);
      if (backup) return { format: "iot-electric-dashboard", version: 2, ...backup };
    } else if (this.#filePath) {
      try { return JSON.parse(await this.#fs.readFile(`${this.#filePath}.organization-${id}.json`, "utf8")); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    throw new DeviceWidgetStoreError("Sigurnosna kopija nije pronađena.", 404, "BACKUP_NOT_FOUND");
  }

  adoptDocument(document) { this.#publish(parseDocument(JSON.stringify(document))); }

  #publish(document) {
    this.#devices = document.devices.map((device) => normalizeSettings(device));
    this.#rooms = [...(document.rooms || [])];
    this.#roomRules = structuredClone(document.roomRules || []);
    this.#floors = structuredClone(document.floors || []);
    this.#roomDetails = structuredClone(document.roomDetails || []);
  }

  synchronize(keys, { roomNames = [] } = {}) {
    return this.#enqueue(async () => {
      if (!this.enabled) return [];
      const { document, missing } = await this.#read();
      const known = new Set(document.devices.map((device) => normalizeSettings(device).key));
      let changed = missing;
      if (organization.migrateOrganization(document, roomNames)) changed = true;
      for (const key of keys) {
        const entry = normalizeSettings({ key });
        if (known.has(entry.key)) continue;
        document.devices.push(entry);
        known.add(entry.key);
        changed = true;
      }
      if (changed) await this.#write(document);
      this.#publish(document);
      return this.devices;
    });
  }

  save(settings, { deviceKeys, pointIds, roomNames = [], authorizeCardEdit, lightKeys, lightGroupKeys, sensorKeys, zoneKeys }) {
    return this.#enqueue(async () => {
      if (!this.enabled) throw new DeviceWidgetStoreError("Device card settings require a writable DEVICE_WIDGETS_FILE or WIDGETS_FILE directory.", 409, "DEVICE_WIDGET_FILE_UNAVAILABLE");
      const entry = normalizeSettings(authorizeCardEdit ? { ...settings, room: null } : settings, { requireFields: true });
      authorizeCardEdit?.(entry.key);
      if (!new Set(deviceKeys).has(entry.key)) throw new DeviceWidgetStoreError("The device is not present on the dashboard.", 404, "DEVICE_NOT_FOUND");
      const configuredPoints = new Set(pointIds);
      if ([entry.primaryPointId, ...(entry.secondaryPointIds || [])].some((id) => id !== null && !configuredPoints.has(id))) {
        throw invalidSettings("Readings must reference visible, configured dashboard points.");
      }
      if ([entry.primaryPointId, ...(entry.secondaryPointIds || [])].some((id) => id !== null && deriveWidgetGrouping(id).key !== entry.key)) {
        throw invalidSettings("All readings must belong to this device.");
      }
      const { document } = await this.#read();
      for (const [field, list] of Object.entries(memberLists)) {
        if (!Object.hasOwn(entry, field)) continue;
        if (authorizeCardEdit) throw new DeviceWidgetStoreError(list.admin, 403, "ADMIN_REQUIRED");
        const previous = document.devices.find((device) => device.key === entry.key);
        checkMembers(document, entry, previous && normalizeSettings(previous), field, { deviceKeys, lightKeys, lightGroupKeys, sensorKeys, zoneKeys });
      }
      if (authorizeCardEdit) {
        authorizeCardEdit(entry.key);
        entry.room = document.devices.find(device => normalizeSettings(device).key === entry.key)?.room ?? null;
      } else if (settings.newRoom) {
        this.#ensureOrganization(document, roomNames);
        entry.room = this.#organization(() => organization.addRoom(document, settings.newRoom.name, settings.newRoom.floorId ?? null)).id;
      }
      if (!authorizeCardEdit && entry.room) entry.room = registerRoom(document, entry.room);
      const known = new Set(document.devices.map((device) => normalizeSettings(device).key));
      for (const key of deviceKeys) {
        if (!known.has(key)) {
          document.devices.push(normalizeSettings({ key }));
          known.add(key);
        }
      }
      const index = document.devices.findIndex((device) => normalizeSettings(device).key === entry.key);
      if (index < 0) document.devices.push(entry);
      else document.devices[index] = { ...document.devices[index], ...entry };
      const saved = document.devices[index < 0 ? document.devices.length - 1 : index];
      for (const field of Object.keys(memberLists)) if (saved[field] === null) delete saved[field];
      await this.#write(document);
      this.#publish(document);
      return normalizeSettings(saved);
    });
  }

  createRoom(name, options = {}) {
    return this.#enqueue(async () => {
      this.#assertEnabled();
      const normalized = roomName(name);
      const { document } = await this.#read();
      if (Object.hasOwn(options, "floorId")) {
        this.#ensureOrganization(document, options.roomNames);
        const room = this.#organization(() => organization.addRoom(document, normalized, options.floorId));
        await this.#write(document); this.#publish(document); return room.id;
      }
      if ((document.rooms || []).some((room) => room.toLocaleLowerCase("hr") === normalized.toLocaleLowerCase("hr"))) {
        throw new DeviceWidgetStoreError("A room with this name already exists.", 409, "ROOM_ALREADY_EXISTS");
      }
      const room = registerRoom(document, normalized);
      await this.#write(document);
      this.#publish(document);
      return room;
    });
  }

  assignRoom(keys, room, { deviceKeys, roomNames = [] }, newRoom) {
    return this.#enqueue(async () => {
      this.#assertEnabled();
      if (!Array.isArray(keys) || keys.length < 1 || keys.length > 1000 || keys.some((key) => typeof key !== "string" || !key.trim() || key.length > 4096)
        || new Set(keys).size !== keys.length) throw invalidSettings("Select 1 to 1000 distinct devices.");
      if (room !== null && room !== "") roomName(room);
      const current = new Set(deviceKeys);
      if (keys.some((key) => !current.has(key))) throw new DeviceWidgetStoreError("A selected device is no longer present on the dashboard.", 404, "DEVICE_NOT_FOUND");
      const { document } = await this.#read();
      if (newRoom) {
        this.#ensureOrganization(document, roomNames);
        room = this.#organization(() => organization.addRoom(document, newRoom.name, newRoom.floorId ?? null)).id;
      }
      const target = room ? registerRoom(document, room) : room;
      const entries = new Map(document.devices.map((device) => [normalizeSettings(device).key, device]));
      for (const key of keys) {
        if (!entries.has(key)) {
          const entry = normalizeSettings({ key });
          document.devices.push(entry);
          entries.set(key, entry);
        }
        entries.get(key).room = target;
      }
      await this.#write(document);
      this.#publish(document);
      return { moved: keys.length, room: target };
    });
  }

  renameRoom(name, newName, context = {}) {
    return this.#changeRoom(name, newName, context);
  }

  deleteRoom(name, context = {}) {
    return this.#changeRoom(name, "", context, true);
  }

  updateRoom(id, name, floorId, { roomNames = [] } = {}) {
    return this.#enqueue(async () => {
      this.#assertEnabled();
      const { document } = await this.#read();
      this.#ensureOrganization(document, roomNames);
      const room = document.roomDetails.find(entry => entry.id === id);
      if (!room) throw new DeviceWidgetStoreError("Prostorija više ne postoji.", 404, "ROOM_NOT_FOUND");
      this.#organization(() => { organization.checkFloor(document, floorId); room.name = organization.checkRoomName(document, name, floorId, id); });
      room.floorId = floorId;
      await this.#write(document); this.#publish(document);
      return { room: id, name: room.name, floorId };
    });
  }

  changeFloor(action, { id, name } = {}, context = {}) {
    return this.#enqueue(async () => {
      this.#assertEnabled();
      const { document } = await this.#read();
      this.#ensureOrganization(document, context.roomNames);
      let floor = document.floors.find(entry => entry.id === id);
      if (action !== "create" && !floor) throw new DeviceWidgetStoreError("Kat ili grupa više ne postoji.", 404, "FLOOR_NOT_FOUND");
      if (action === "delete") {
        document.floors = document.floors.filter(entry => entry.id !== id);
        for (const room of document.roomDetails) if (room.floorId === id) room.floorId = null;
      } else {
        const normalized = this.#organization(() => organization.organizationName(name));
        if (document.floors.some(entry => entry.id !== id && organization.organizationKey(entry.name) === organization.organizationKey(normalized))) throw new DeviceWidgetStoreError("Kat ili grupa s tim nazivom već postoji.", 409, "FLOOR_ALREADY_EXISTS");
        if (action === "create") { floor = { id: `floor-${randomUUID()}`, name: normalized }; document.floors.push(floor); }
        else floor.name = normalized;
      }
      await this.#write(document); this.#publish(document);
      return { floor: structuredClone(floor) };
    });
  }

  #organization(callback) {
    try { return callback(); } catch (error) { throw invalidSettings(error.message); }
  }

  #ensureOrganization(document, names = []) {
    this.#organization(() => organization.migrateOrganization(document, names, { force: true }));
  }

  // saveWith(isRemoved) saves the user grants together with the deleted room.
  #changeRoom(name, target, { roomNames = [], saveWith }, deleting = false) {
    return this.#enqueue(async () => {
      this.#assertEnabled();
      const requested = roomName(name);
      if (!deleting) target = roomName(target);
      const { document } = await this.#read();
      const detail = document.roomDetails?.find(room => room.id === name);
      if (detail && !deleting) {
        detail.name = this.#organization(() => organization.checkRoomName(document, target, detail.floorId, detail.id));
        await this.#write(document); this.#publish(document); return { previousName: name, room: name, name: detail.name };
      }
      const rules = document.roomRules ||= [];
      const ruleMap = new Map(rules.map((rule) => [roomKey(rule.from), rule.to]));
      const automaticRooms = roomNames.map((room) => ruleMap.has(roomKey(room)) ? ruleMap.get(roomKey(room)) : room);
      const available = [...(document.rooms || []), ...document.devices.map((device) => device.room), ...automaticRooms].filter(Boolean);
      const previousName = available.find((room) => roomKey(room) === roomKey(requested));
      if (!previousName) throw new DeviceWidgetStoreError("Prostorija više ne postoji. Osvježi popis prostorija.", 404, "ROOM_NOT_FOUND");
      const previousKey = roomKey(previousName);
      if (target && roomKey(target) !== previousKey && available.some((room) => roomKey(room) === roomKey(target))) {
        throw new DeviceWidgetStoreError("Prostorija s tim nazivom već postoji.", 409, "ROOM_ALREADY_EXISTS");
      }
      // Preserve every other card preference, including settings for devices
      // temporarily absent from the dashboard.
      for (const device of document.devices) if (device.room && roomKey(device.room) === previousKey) device.room = target;
      document.rooms = (document.rooms || []).filter((room) => roomKey(room) !== previousKey);
      if (document.roomDetails) document.roomDetails = document.roomDetails.filter(room => roomKey(room.id) !== previousKey);
      for (const rule of rules) if (rule.to && roomKey(rule.to) === previousKey) rule.to = target;
      const sourceRule = rules.find((rule) => roomKey(rule.from) === previousKey);
      if (sourceRule) sourceRule.to = target;
      else rules.push({ from: previousName, to: target });
      if (target) registerRoom(document, target);
      await this.#write(document, saveWith && (() => saveWith((id) => roomKey(id) === previousKey)));
      this.#publish(document);
      return { previousName, room: target };
    });
  }

  #assertEnabled() {
    if (!this.enabled) throw new DeviceWidgetStoreError("Room settings require a writable device configuration file.", 409, "DEVICE_WIDGET_FILE_UNAVAILABLE");
  }

  #enqueue(operation) {
    const result = this.#operation.then(operation);
    this.#operation = result.catch(() => {});
    return result;
  }

  async #read() {
    if (this.#database) return { document: this.#database.readDocument("devices"), missing: false };
    let raw;
    try {
      raw = await this.#fs.readFile(this.#filePath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return { document: { version: 1, devices: [] }, missing: true };
      throw new DeviceWidgetStoreError("Unable to read device card configuration.", 500, "DEVICE_WIDGET_FILE_READ_FAILED");
    }
    return { document: parseDocument(raw), missing: false };
  }

  async #write(document, alongside) {
    const temporaryPath = this.#database ? null : `${this.#filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      organization.migrateOrganization(document);
      organization.validateOrganization(document);
      if (this.#database) {
        this.#database.transaction(() => {
          this.#database.saveDocument("devices", document);
          alongside?.(); // last: it also updates the accounts in memory
        });
        return;
      }
      await this.#fs.writeFile(temporaryPath, `${JSON.stringify(document, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      alongside?.(); // two files cannot change together: rather lose a grant than leave one for a deleted room
      await this.#fs.rename(temporaryPath, this.#filePath);
    } catch {
      throw new DeviceWidgetStoreError("Unable to save device card configuration; previous settings were retained.", 500, "DEVICE_WIDGET_FILE_WRITE_FAILED");
    } finally {
      if (temporaryPath) await this.#fs.unlink(temporaryPath).catch(() => {});
    }
  }
}

module.exports = { DeviceWidgetStore, DeviceWidgetStoreError, parseDeviceDocument: parseDocument, normalizeSettings };
