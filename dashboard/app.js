const express = require("express");
const path = require("node:path");
const { TelemetryClient } = require("./lib/telemetry/telemetry");
const { widgetGroup } = require("./lib/config");
const { deriveWidgetGrouping } = require("./public/devices/widgetGrouping");
const { DeviceMetadataClient } = require("./lib/devices/deviceMetadata");
const { createDeviceDemo } = require("./lib/devices/deviceDemo");
const { DeviceCommandService, DeviceCommandError } = require("./lib/devices/deviceCommands");
const { DeviceWidgetStore, DeviceWidgetStoreError } = require("./lib/storage/deviceWidgetStore");
const { buildDevices } = require("./public/devices/deviceModel");
const { DashboardTransfer } = require("./lib/storage/dashboardTransfer");
const { DashboardSettingsStore } = require("./lib/storage/dashboardSettings");
const { resolveRefreshScope, resolveManualRefreshScope } = require("./lib/telemetry/refreshScope");
const { buildHistoryCatalog } = require("./lib/telemetry/historyCatalog");
const { sendEvent, sendHeartbeat } = require("./lib/http/eventStream");
const { createStaticAssets } = require("./lib/http/staticAssets");
const { trackDashboardStream } = require("./lib/auth/dashboardAuth");
const { sessionHash } = require("./lib/push/pushStore");
const { createRoomIndex, scopeRooms } = require("./lib/auth/roomAccess");
const { proposeOrganization, applyOrganizationSelection } = require("./lib/devices/organizationProposal");
const { controllerCheck, systemStatus, sendDatabaseBackup } = require("./lib/http/systemStatus");

function publicWidget(widget) {
  const { id, label, description, unit, precision, writable, visible } = widget;
  return {
    id,
    label,
    description,
    unit,
    group: widgetGroup(widget),
    ...(precision === undefined ? {} : { precision }),
    writable: writable === true,
    visible: visible !== false,
  };
}

function scopedWidget(widget, access) {
  return { ...publicWidget(widget), writable: false, deviceWritable: widget.writable === true && access.controlPoints.has(widget.id) };
}

function viewerReadings(payload, access) {
  const { status, syncedAt, readAt, scope, widgets, error } = payload;
  return {
    status, syncedAt, readAt, scope,
    error: error ? "Očitanja trenutačno nisu dostupna." : error,
    ...(widgets && access && { widgets: widgets.filter(widget => access.points.has(widget.id)).map(widget => ({
      ...scopedWidget(widget, access), value: widget.value, state: widget.state,
      updatedAt: widget.updatedAt, readAt: widget.readAt,
      error: widget.error ? "Očitanje trenutačno nije dostupno." : widget.error,
    })) }),
  };
}

// Adds 1 now and takes it back once, when the response finishes or the client leaves.
function countUntilDone(response, change) {
  change(1);
  let done = false;
  const release = () => { if (!done) { done = true; change(-1); } };
  response.once("finish", release); response.once("close", release);
}

function requireJson(request, response, next) {
  if (!request.is("application/json")) {
    return response.status(415).json({
      error: "Content-Type must be application/json.",
      code: "JSON_REQUIRED",
    });
  }
  return next();
}

function sendOperationError(response, error, fallbackCode, fallbackMessage) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  return response.status(status).json({
    error: status >= 500 && !error?.code ? fallbackMessage : error.message,
    code: error?.code || fallbackCode,
  });
}

function parseWidgetSettings(body) {
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const label = typeof body?.label === "string" ? body.label.trim() : "";
  const description =
    typeof body?.description === "string" ? body.description.trim() : null;
  const unit = typeof body?.unit === "string" ? body.unit.trim() : null;
  const precision = body?.precision;
  const hasGroup = Object.hasOwn(body || {}, "group");
  const group = typeof body?.group === "string" ? body.group.trim() : null;

  if (
    !id ||
    !label ||
    label.length > 160 ||
    description === null ||
    description.length > 500 ||
    unit === null ||
    unit.length > 32 ||
    (hasGroup && (group === null || group.length > 1_024)) ||
    (precision !== null &&
      (!Number.isInteger(precision) || precision < 0 || precision > 6)) ||
    typeof body?.writable !== "boolean" ||
    typeof body?.visible !== "boolean"
  ) {
    return null;
  }

  return {
    id,
    label,
    description,
    unit,
    precision,
    ...(hasGroup ? { group } : {}),
    writable: body.writable,
    visible: body.visible,
  };
}

function createApp({
  poller,
  config,
  dashboardAuth,
  widgetStore = null,
  deviceWidgetStore = new DeviceWidgetStore(
    config.demoMode ? "" : config.deviceWidgetsFile ||
      (config.widgetsFile ? path.join(path.dirname(config.widgetsFile), "device-widgets.json") : ""),
    { protectedFilePath: config.widgetsFile }
  ),
  telemetry = new TelemetryClient(config),
  deviceMetadata = new DeviceMetadataClient(config),
  deviceCommands = new DeviceCommandService({ poller, config, deviceMetadata }),
  dashboardTransfer = new DashboardTransfer(config),
  dashboardSettings = new DashboardSettingsStore(config),
  buildingScan,
  database,
  push,
  version = process.env.APP_VERSION?.trim(),
  secureCookies = process.env.DASHBOARD_SECURE_COOKIES === "true",
}) {
  if (!poller) throw new Error("A point poller is required.");
  if (!config) throw new Error("Dashboard configuration is required.");

  const app = express();
  const eventClients = new Set();
  const settingsClients = new Set();
  const discoveredById = new Map();
  let autoDiscovery = { state: "idle" };
  let clearingWidgets = false;
  let automaticRoomNames = deviceMetadata.roomNames?.() || [];
  let transferBusy = false;
  let activeConfigurationRequests = 0;
  let roomStateReady;
  let activeScanConflicts = 0;
  const demo = config.demoMode ? createDeviceDemo() : null;
  Object.assign(config, dashboardSettings.values);
  poller.configurePolling?.(dashboardSettings.values);
  const refreshModelOptions = () => ({
    ...(deviceMetadata.groupingMetadata?.() || {}),
    deviceSettings: deviceWidgetStore.devices,
    roomRules: deviceWidgetStore.roomRules,
    floors: deviceWidgetStore.floors,
    roomDetails: deviceWidgetStore.roomDetails,
  });
  poller.setWriteRefreshResolver?.(id => resolveRefreshScope(config.widgets, refreshModelOptions(), id, config.afterWriteScope));
  app.disable("x-powered-by");
  // Without this, everyone behind a reverse proxy shares one login-throttle address.
  if (config.trustProxy) app.set("trust proxy", /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);
  if (dashboardAuth) app.use(dashboardAuth.router);

  // Reserve dashboard/controller access for one paced topology reader. Existing
  // requests drain before start; cached pages and SSE remain available.
  app.use("/api", (request, response, next) => {
    // Push routes never reach the controller except the settings types read, which falls back to [].
    if (["/admin/catalog/status", "/admin/catalog/start", "/admin/catalog/pause", "/dashboard/events"].includes(request.path.replace(/\/$/, ""))
      || request.path.startsWith("/push/") || request.path.startsWith("/admin/push/")) return next();
    if (buildingScan?.busy && !["GET", "HEAD"].includes(request.method)) return response.status(409).json({ error: "Skeniranje kataloga je u tijeku. Za upravljanje ili promjenu postavki najprije pauziraj skeniranje.", code: "CATALOG_SCAN_ACTIVE" });
    countUntilDone(response, change => { activeScanConflicts += change; });
    return next();
  });

  // Count controller work for as long as it runs, not for as long as the
  // browser stays connected: an aborted request must not let a scan start
  // while its middleware read is still in flight. A handler that reaches the
  // controller only after a scan started is refused instead of overlapping it.
  async function controllerWork(operation) {
    if (buildingScan?.busy) throw new DeviceWidgetStoreError("Skeniranje kataloga je u tijeku. Pokušaj ponovno nakon pauze ili završetka.", 409, "CATALOG_SCAN_ACTIVE");
    activeScanConflicts++;
    try { return await operation(); } finally { activeScanConflicts--; }
  }
  // The alarm watcher reads the controller through the same gate.
  app.locals.controllerWork = controllerWork;

  function currentRoomIndex(metadata = demo || deviceMetadata.groupingMetadata?.()) {
    return createRoomIndex([...(demo?.widgets || []), ...config.widgets], {
      ...refreshModelOptions(), ...metadata,
    }, deviceWidgetStore.rooms);
  }

  async function prepareRoomState() {
    roomStateReady ??= synchronizeDeviceSettings().catch(error => {
      roomStateReady = undefined;
      throw error;
    });
    await roomStateReady;
    return roomMetadata();
  }

  // The metadata room access is derived from. Reads nothing into storage.
  async function roomMetadata() {
    if (demo) return demo;
    const cached = deviceMetadata.groupingMetadata?.();
    if (buildingScan?.busy) return cached;
    if (Object.keys(cached?.roomByZone || {}).length || !config.widgets.length) return cached;
    try {
      const metadata = await controllerWork(() => deviceMetadata.read(config.widgets));
      return deviceMetadata.groupingMetadata?.() || metadata;
    }
    catch { return cached; }
  }

  app.use(["/api", "/events"], async (request, response, next) => {
    const session = response.locals.dashboardSession;
    if (session?.role !== "user") return next();
    const metadata = await prepareRoomState();
    if (!response.locals.isSessionActive()) return response.status(401).json({ code: "LOGIN_REQUIRED" });
    response.locals.roomAccess = scopeRooms(currentRoomIndex(metadata), session.roomIds, session.writeRoomIds);
    response.locals.viewerMetadata = metadata;
    return next();
  });

  const pushUnavailable = response => response.status(503).json({ error: "Obavijesti na telefon nisu postavljene na ovom serveru.", code: "PUSH_NOT_CONFIGURED" });
  // Phone bookkeeping is logged, never allowed to fail an account change that already happened.
  const pushHook = (action, ...args) => {
    try { push?.store?.[action](...args); } catch (error) { console.warn(`Push ${action} failed: ${error.message}`); }
  };

  const hourMs = 60 * 60 * 1000;
  let alarmTypesCache = null;
  async function alarmTypes() {
    if (alarmTypesCache && Date.now() - alarmTypesCache.at < hourMs) return alarmTypesCache.types;
    try {
      const types = await controllerWork(() => telemetry.alarmTypes());
      alarmTypesCache = { types, at: Date.now() };
      return types;
    } catch { return []; }
  }
  // Only a list the controller actually returned restricts the choice. Types the user
  // already saved stay valid after the controller stops reporting them.
  function parsePushFilter(body, savedTypes) {
    const { enabled, types, maxPriority, notifyNormal } = body || {};
    const known = alarmTypesCache?.types || [];
    if (typeof enabled !== "boolean" || typeof notifyNormal !== "boolean" || !Array.isArray(types) || types.length > 100
      || types.some(type => typeof type !== "string" || type.length > 128
        || known.length && !known.includes(type) && !savedTypes.includes(type))
      || maxPriority !== null && !(Number.isInteger(maxPriority) && maxPriority >= 0 && maxPriority <= 1000)) return null;
    return { enabled, types, maxPriority, notifyNormal };
  }
  const invalidPushFilter = response => response.status(400).json({ error: "Postavke obavijesti nisu ispravne.", code: "INVALID_PUSH_FILTER" });

  if (dashboardAuth) {
    const { users, revoke, listSessions } = dashboardAuth;
    app.use("/api/admin", (request, response, next) => {
      if (response.locals.dashboardSession?.role !== "admin") return response.status(403).json({ code: "ADMIN_REQUIRED" });
      // User grants affect organization previews. These routes precede the
      // general configuration gate, so account operations participate here.
      // System checks and backups read only; a backup download must not hold off an import.
      if (!request.path.startsWith("/organization") && !request.path.startsWith("/catalog/")
        && !request.path.startsWith("/system") && !request.path.startsWith("/push/") && request.path !== "/backup") {
        if (transferBusy) return response.status(409).json({ error: "Promjena konfiguracije je u tijeku.", code: "TRANSFER_IN_PROGRESS" });
        countUntilDone(response, change => { activeConfigurationRequests += change; });
      }
      return next();
    });
    app.get("/api/admin/users", async (request, response) => {
      const metadata = await prepareRoomState();
      const { rooms, floors } = currentRoomIndex(metadata);
      const floorNames = new Map(floors.map(floor => [floor.id, floor.name]));
      return response.json({ users: users.list(), rooms: [...rooms.values()].map(room => ({
        id: room.id, name: room.name, floor: floorNames.get(room.floorId) || null,
      })) });
    });
    app.get("/api/admin/push/devices", async (request, response) => {
      if (!push?.store) return pushUnavailable(response);
      const devices = push.store.listDevices();
      const filters = Object.fromEntries([...new Set(devices.map(device => device.username))].map(name => [name, push.store.getFilter(name)]));
      return response.json({ devices, configured: push.configured === true, types: await alarmTypes(), filters });
    });
    const pushTarget = (request, response) => {
      const username = request.body?.username;
      const user = typeof username === "string" && users.find(username);
      if (!user) response.status(404).json({ error: "Korisnik više ne postoji." });
      return user || null;
    };
    app.post("/api/admin/push/settings", requireJson, express.json({ limit: "64kb" }), (request, response) => {
      if (!push?.store) return pushUnavailable(response);
      const user = pushTarget(request, response);
      if (!user) return undefined;
      const filter = parsePushFilter(request.body, push.store.getFilter(user.username).types);
      if (!filter) return invalidPushFilter(response);
      push.store.saveFilter(user.username, filter);
      return response.json({ filter: push.store.getFilter(user.username) });
    });
    app.post("/api/admin/push/test", requireJson, express.json({ limit: "4kb" }), async (request, response) => {
      if (!push?.store) return pushUnavailable(response);
      const user = pushTarget(request, response);
      if (!user) return undefined;
      if (!push.configured) return pushUnavailable(response);
      try { return response.json(await push.dispatcher.sendTest(user.username)); }
      catch (error) { return sendOperationError(response, error, "PUSH_TEST_FAILED", "Probnu obavijest nije moguće poslati."); }
    });
    app.get("/api/admin/sessions", (request, response) => {
      return response.json(listSessions(response.locals.dashboardSessionId));
    });
    app.post("/api/admin/users/revoke", requireJson, express.json({ limit: "4kb" }), (request, response) => {
      const username = request.body?.username;
      if (typeof username !== "string" || !username.trim() || username.length > 128) {
        return response.status(400).json({ error: "Odaberi korisnika." });
      }
      const user = users.find(username);
      if (!user) return response.status(404).json({ error: "Korisnik više ne postoji." });
      if (user.role !== "user") return response.status(403).json({ error: "Ovdje se mogu odjaviti samo obični korisnici." });
      const revoked = revoke(username);
      // Only this explicit sign-out stops the user's phones; revoke() alone keeps them.
      pushHook("removeDevicesOf", user.username);
      return response.json({ revoked });
    });
    app.post("/api/admin/users", requireJson, express.json({ limit: "512kb" }), async (request, response) => {
      const previous = request.body?.previousUsername;
      if (previous !== null && typeof previous !== "string") return response.status(400).json({ error: "Odaberi korisnika." });
      try {
        const metadata = await prepareRoomState();
        if (!response.locals.isSessionActive()) return response.status(401).json({ code: "LOGIN_REQUIRED" });
        const user = users.save(previous, request.body, currentRoomIndex(metadata).rooms);
        revoke(previous);
        if (previous && previous !== user.username) pushHook("renameUser", previous, user.username);
        return response.status(previous === null ? 201 : 200).json({ user });
      } catch (error) { return sendOperationError(response, error, "USER_SAVE_FAILED", error.status ? error.message : "Korisnika nije moguće spremiti."); }
    });
    app.post("/api/admin/users/delete", requireJson, express.json({ limit: "4kb" }), (request, response) => {
      try {
        const username = request.body?.username;
        // One transaction: a phone left behind would keep receiving alarm text. Phones go first,
        // because users.remove() updates the in-memory accounts once its own write succeeds.
        if (database) database.transaction(() => { push?.store?.removeUser(username); users.remove(username); });
        else users.remove(username);
        revoke(username);
        return response.sendStatus(204);
      } catch (error) { return sendOperationError(response, error, "USER_DELETE_FAILED", error.status ? error.message : "Korisnika nije moguće izbrisati."); }
    });
  }

  // Phone registrations and alarm filters are not dashboard configuration, so
  // they sit before the import gate below.
  const sessionUser = response => response.locals.dashboardSession.username;
  app.use("/api/push", (request, response, next) => push?.store ? next() : pushUnavailable(response));
  app.post("/api/push/devices", requireJson, express.json({ limit: "8kb" }), (request, response) => {
    const { token, label, notificationsAllowed, origin = "" } = request.body || {};
    if (typeof token !== "string" || !token || token.length > 4096 || typeof label !== "string" || label.length > 128
      || typeof notificationsAllowed !== "boolean"
      || typeof origin !== "string" || origin.length > 256 || origin && !/^https?:\/\/[^/?#\s]+$/i.test(origin)) {
      return response.status(400).json({ error: "Podaci o telefonu nisu ispravni.", code: "INVALID_PUSH_DEVICE" });
    }
    return response.json(push.store.registerDevice({
      token, label, notificationsAllowed, origin, username: sessionUser(response),
      sessionHash: sessionHash(response.locals.dashboardSessionId),
    }));
  });
  app.get("/api/push/settings", async (request, response) => {
    const username = sessionUser(response);
    return response.json({
      configured: push.configured === true, filter: push.store.getFilter(username),
      devices: push.store.listDevices(username), types: await alarmTypes(),
    });
  });
  app.post("/api/push/settings", requireJson, express.json({ limit: "64kb" }), (request, response) => {
    const username = sessionUser(response);
    const filter = parsePushFilter(request.body, push.store.getFilter(username).types);
    if (!filter) return invalidPushFilter(response);
    push.store.saveFilter(username, filter);
    return response.json({ filter: push.store.getFilter(username) });
  });
  app.post("/api/push/devices/remove", requireJson, express.json({ limit: "4kb" }), (request, response) => {
    const id = request.body?.id;
    const session = response.locals.dashboardSession;
    const removed = typeof id === "string" && push.store.removeDevice(id, session.role === "admin" ? undefined : session.username);
    if (!removed) return response.status(404).json({ error: "Telefon nije pronađen.", code: "PUSH_DEVICE_NOT_FOUND" });
    return response.json({ removed: true });
  });
  app.post("/api/push/test", requireJson, express.json({ limit: "4kb" }), async (request, response) => {
    if (!push.configured) return pushUnavailable(response);
    try { return response.json(await push.dispatcher.sendTest(sessionUser(response))); }
    catch (error) { return sendOperationError(response, error, "PUSH_TEST_FAILED", "Probnu obavijest nije moguće poslati."); }
  });

  // Hold configuration writes and reads that synchronize settings during an
  // import. Existing HTTP operations must finish before the import can start.
  app.use("/api", (request, response, next) => {
    const importing = request.path === "/dashboard-transfer/import";
    const observesConfiguration = ["/config", "/devices/settings", "/devices/metadata", "/history/catalog", "/dashboard-transfer/export", "/dashboard-transfer/preview"].includes(request.path);
    const configurationRequest = observesConfiguration || !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (transferBusy && configurationRequest) return response.status(409).json({ error: "Uvoz dashboarda je u tijeku. Pokušaj ponovno nakon završetka.", code: "TRANSFER_IN_PROGRESS" });
    if (!importing && configurationRequest) countUntilDone(response, change => { activeConfigurationRequests += change; });
    return next();
  });

  function broadcast(event, payload, { cardOnly = false } = {}) {
    if (["dashboard-settings", "polling", "refresh-error", "dashboard-imported"].includes(event)) for (const response of settingsClients) {
      try {
        if (!sendEvent(response, event, payload)) { settingsClients.delete(response); response.end(); }
      } catch { settingsClients.delete(response); response.end(); }
    }
    let roomIndex;
    const accessByRooms = new Map();
    for (const response of eventClients) {
      try {
        const session = response.locals.dashboardSession;
        if (session?.role === "user") {
          if (!response.locals.isSessionActive()) continue;
          if (event === "device-settings" && cardOnly) {
            roomIndex ??= currentRoomIndex();
            const { settings } = scopeRooms(roomIndex, session.roomIds);
            if (!sendEvent(response, "device-settings", settings)) response.end();
            continue;
          }
          if (["config", "removed", "visibility", "device-settings", "dashboard-imported"].includes(event)) {
            if (!sendEvent(response, "dashboard-imported", {})) response.end();
            continue;
          }
          if (!["update", "status", "sync"].includes(event) || payload.scope === "partial" && event !== "update") continue;
          let data = payload;
          if (event === "update") {
            roomIndex ??= currentRoomIndex();
            const key = JSON.stringify([session.roomIds, session.writeRoomIds]);
            if (!accessByRooms.has(key)) accessByRooms.set(key, scopeRooms(roomIndex, session.roomIds, session.writeRoomIds));
            data = viewerReadings(payload, accessByRooms.get(key));
            if (!data.widgets?.length) continue;
          } else data = viewerReadings(payload);
          if (!sendEvent(response, event, data)) response.end();
          continue;
        }
        if (!sendEvent(response, event, payload)) {
          eventClients.delete(response);
          response.end();
        }
      } catch (error) {
        eventClients.delete(response);
        response.end();
      }
    }
  }

  function deviceSettingsContext() {
    return {
      roomNames: automaticRoomNames,
      deviceKeys: buildDevices(config.widgets).map((device) => device.key),
      pointIds: config.widgets.filter((widget) => widget.visible !== false).map((widget) => widget.id),
    };
  }

  function organizationState() {
    return { floors: deviceWidgetStore.floors, roomDetails: deviceWidgetStore.roomDetails };
  }

  async function synchronizeDeviceSettings() {
    const previous = JSON.stringify([deviceWidgetStore.devices, deviceWidgetStore.rooms, deviceWidgetStore.roomRules, organizationState()]);
    const devices = await deviceWidgetStore.synchronize(deviceSettingsContext().deviceKeys, deviceSettingsContext());
    if (JSON.stringify([devices, deviceWidgetStore.rooms, deviceWidgetStore.roomRules, organizationState()]) !== previous) broadcast("device-settings", { devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
    return devices;
  }

  poller.on("update", (payload) => broadcast("update", payload));
  function updateAutoDiscovery(update) {
    autoDiscovery = { ...autoDiscovery, ...update };
    broadcast("discovery", autoDiscovery);
  }

  async function addDiscoveredValues(values, options) {
    const stored = await widgetStore.addMany(values.map((item) => ({
      id: item.id, label: item.name, description: item.description, unit: item.unit,
    })), options);
    const added = poller.addWidgets(stored);
    config.widgets.push(...added);
    return { added: added.length, skipped: values.length - added.length };
  }

  async function runAutoDiscovery(containerId) {
    try {
      const { values, tree, warnings } = await poller.discoverAllValues({
        containerId,
        onProgress: (progress) => updateAutoDiscovery(progress),
      });
      updateAutoDiscovery({ phase: "saving", pending: 0, found: values.length });
      const counts = await addDiscoveredValues(values);
      updateAutoDiscovery({ state: "done", ...counts, tree, warnings });
    } catch (error) {
      updateAutoDiscovery({ state: "error", error: error?.code ? error.message : "Automatsko dodavanje nije uspjelo. Provjeri vezu i mogućnost spremanja widgeta." });
    }
  }
  poller.on("status", (payload) => broadcast("status", payload));
  poller.on("sync", (payload) => broadcast("sync", payload));
  poller.on("polling", payload => broadcast("polling", payload));
  poller.on("refresh-error", payload => broadcast("refresh-error", payload));
  poller.on("config", (payload) => {
    broadcast("config", payload);
    // The route updates config.widgets immediately after the poller event.
    // Deferring synchronization includes newly discovered devices as well.
    queueMicrotask(() => synchronizeDeviceSettings().catch((error) => {
      broadcast("device-settings-error", { error: error.message, code: error.code || "DEVICE_SETTINGS_FAILED" });
    }));
  });
  poller.on("removed", (payload) => broadcast("removed", payload));

  app.get("/api/dashboard-transfer/status", (request, response) => response.json({ enabled: dashboardTransfer.enabled && Boolean(widgetStore?.enabled), demoMode: config.demoMode }));
  const organizationAdmin = (request, response, next) => {
    if (response.locals.dashboardSession?.role !== "admin" || !response.locals.isSessionActive?.()) {
      return response.status(403).json({ error: "Potreban je administratorski pristup.", code: "ADMIN_REQUIRED" });
    }
    return next();
  };
  app.get("/api/admin/system", organizationAdmin, async (request, response) => {
    response.set("Cache-Control", "no-store");
    response.json(await systemStatus({ request, config, version, secureCookies, database,
      pointCount: config.demoMode ? 0 : config.widgets.length }));
  });
  app.post("/api/admin/system/controller-check", organizationAdmin, async (request, response) => {
    if (config.demoMode) return response.json({ state: "demo", message: "Demo način ne kontaktira middleware ni kontroler." });
    try { return response.json(await controllerWork(() => controllerCheck(config))); }
    catch (error) { return response.status(error.status || 500).json({ error: error.message, code: error.code }); }
  });
  app.get("/api/admin/backup", organizationAdmin, async (request, response) => {
    if (!database) return response.status(404).json({ error: "Potpuni backup postoji samo uz SQLite bazu.", code: "BACKUP_UNAVAILABLE" });
    try { await sendDatabaseBackup(response, database); }
    catch { response.status(500).json({ error: "Backup baze nije uspio.", code: "BACKUP_FAILED" }); }
  });
  const catalogImportEnabled = () => Boolean(buildingScan && !config.demoMode && widgetStore?.enabled);
  app.get("/api/admin/catalog/status", organizationAdmin, (request, response) => {
    try {
      response.set("Cache-Control", "no-store");
      const status = buildingScan?.status() || { enabled: false, busy: false, jobs: [] };
      return response.json({ ...status, importEnabled: catalogImportEnabled() });
    } catch (error) { return sendOperationError(response, error, "CATALOG_STATUS_FAILED", "Stanje skeniranja nije dostupno."); }
  });
  app.post("/api/admin/catalog/start", organizationAdmin, requireJson, express.json({ limit: "8kb" }), (request, response) => {
    try {
      if (!buildingScan) throw new DeviceWidgetStoreError("Skeniranje nije dostupno u ovoj instalaciji.", 409, "CATALOG_SCAN_UNAVAILABLE");
      if (activeScanConflicts || activeConfigurationRequests > 1 || transferBusy || clearingWidgets || autoDiscovery.state === "running") throw new DeviceWidgetStoreError("Pričekaj završetak aktivnih zahtjeva ili otkrivanja pa pokušaj ponovno.", 409, "WIDGET_OPERATION_IN_PROGRESS");
      return response.status(202).json(buildingScan.start(request.body));
    } catch (error) { return sendOperationError(response, error, "CATALOG_START_FAILED", "Skeniranje nije pokrenuto."); }
  });
  app.post("/api/admin/catalog/pause", organizationAdmin, requireJson, express.json({ limit: "4kb" }), (request, response) => {
    try { return response.json(buildingScan.pause(request.body?.id)); }
    catch (error) { return sendOperationError(response, error, "CATALOG_PAUSE_FAILED", "Skeniranje nije moguće pauzirati."); }
  });
  app.get("/api/admin/catalog/:id/devices", organizationAdmin, async (request, response) => {
    try {
      response.set("Cache-Control", "no-store");
      const page = await buildingScan.devices(request.params.id, request.query.search || "", Number(request.query.offset || 0));
      const configuredDevices = new Set(config.widgets.map(widget => deriveWidgetGrouping(widget.id).key));
      const items = page.items.map(device => ({ ...device, onDashboard: configuredDevices.has(device.key) }));
      return response.json({ ...page, items });
    }
    catch (error) { return sendOperationError(response, error, "CATALOG_READ_FAILED", "Katalog nije dostupan."); }
  });
  app.post("/api/admin/catalog/:id/import", organizationAdmin, requireJson, express.json({ limit: "8mb" }), async (request, response) => {
    const { deviceKeys } = request.body || {};
    if (!Array.isArray(deviceKeys) || deviceKeys.length === 0 || deviceKeys.length > 1000
      || deviceKeys.some(key => typeof key !== "string" || !key.trim() || key.length > 4096 || /[\0\r\n]/.test(key))
      || new Set(deviceKeys).size !== deviceKeys.length) {
      return response.status(400).json({ error: "Odaberi od 1 do 1000 različitih uređaja iz kataloga.", code: "INVALID_CATALOG_SELECTION" });
    }
    if (!catalogImportEnabled()) {
      return response.status(409).json({ error: "Dodavanje iz kataloga zahtijeva stvarni način rada i trajnu pohranu.", code: "CATALOG_IMPORT_UNAVAILABLE" });
    }
    if (activeConfigurationRequests > 1 || clearingWidgets || autoDiscovery.state === "running") {
      return response.status(409).json({ error: "Pričekaj završetak promjene konfiguracije ili otkrivanja pa pokušaj ponovno.", code: "WIDGET_OPERATION_IN_PROGRESS" });
    }
    // Prevent concurrent configuration changes or rescanning the snapshot while
    // the selected points are resolved and persisted.
    transferBusy = true;
    try {
      const values = await buildingScan.importPoints(request.params.id, deviceKeys);
      if (!response.locals.isSessionActive()) {
        return response.status(401).json({ error: "Prijava je istekla.", code: "LOGIN_REQUIRED" });
      }
      return response.json(await addDiscoveredValues(values, { writable: true }));
    } catch (error) {
      return sendOperationError(response, error, "CATALOG_IMPORT_FAILED", "Odabrane uređaje nije moguće dodati.");
    } finally {
      transferBusy = false;
    }
  });
  app.get("/api/admin/catalog/:id/files/:filename", organizationAdmin, (request, response) => {
    try { response.set("Cache-Control", "no-store"); const file = buildingScan.download(request.params.id, request.params.filename); return response.download(path.basename(file), request.params.filename, { root: path.dirname(file) }); }
    catch (error) { return sendOperationError(response, error, "CATALOG_DOWNLOAD_FAILED", "Datoteka nije dostupna."); }
  });
  // Plan with the same room metadata that room access uses. Without a saved
  // catalog that is the live controller description, not the stored null.
  async function organizationMetadata() {
    const live = await roomMetadata();
    return { metadataById: live?.metadataById || {}, roomByZone: live?.roomByZone || {} };
  }
  const planningConfiguration = (configuration, metadata) => ({ ...configuration, metadata: { ...configuration.metadata, ...metadata } });
  app.post("/api/admin/organization/preview", organizationAdmin, requireJson, express.json({ limit: "8kb" }), async (request, response) => {
    try {
      if (!dashboardTransfer.enabled || !deviceWidgetStore.enabled || !widgetStore?.enabled) throw new DeviceWidgetStoreError("Organizacija zahtijeva trajnu pohranu i stvarni način rada.", 409, "ORGANIZATION_UNAVAILABLE");
      const metadata = await organizationMetadata();
      response.set("Cache-Control", "no-store");
      return response.json(proposeOrganization(planningConfiguration(dashboardTransfer.current(), metadata), dashboardAuth.users.list(), request.body?.scope));
    } catch (error) { return sendOperationError(response, error, "ORGANIZATION_PREVIEW_FAILED", "Prijedlog nije moguće pripremiti."); }
  });
  app.post("/api/admin/organization/apply", organizationAdmin, requireJson, express.json({ limit: "4mb" }), async (request, response) => {
    // This request is counted by the configuration gate above. Keep the same
    // global exclusion as imports, including reads that synchronize settings.
    if (activeConfigurationRequests > 1 || clearingWidgets || autoDiscovery.state === "running") return response.status(409).json({ error: "Pričekaj završetak promjene konfiguracije ili otkrivanja pa pokušaj ponovno.", code: "WIDGET_OPERATION_IN_PROGRESS" });
    if (!dashboardTransfer.enabled || !deviceWidgetStore.enabled || !widgetStore?.enabled) return response.status(409).json({ error: "Organizacija nije dostupna.", code: "ORGANIZATION_UNAVAILABLE" });
    // Hold other configuration changes, including automatic discovery, while
    // the room metadata is read too, not only while the result is saved.
    transferBusy = true;
    try {
      const metadata = await organizationMetadata();
      const result = await widgetStore.withExclusive(() => deviceWidgetStore.applyOrganization(document => {
        if (!response.locals.isSessionActive()) throw new DeviceWidgetStoreError("Prijava je istekla.", 401, "LOGIN_REQUIRED");
        // The backup below keeps the stored configuration, including its metadata.
        const configuration = { ...dashboardTransfer.current(), deviceWidgets: document };
        const planned = applyOrganizationSelection(planningConfiguration(configuration, metadata), dashboardAuth.users.list(), request.body);
        return { ...planned, backup: { format: "iot-electric-dashboard", version: 2, exportedAt: new Date().toISOString(), ...configuration } };
      }));
      broadcast("device-settings", { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
      return response.json({ ...result, backupUrl: `/api/admin/organization/backups/${result.backupId}` });
    } catch (error) { return sendOperationError(response, error, "ORGANIZATION_APPLY_FAILED", "Organizacija nije spremljena. Prethodne postavke su zadržane."); }
    finally { transferBusy = false; }
  });
  app.get("/api/admin/organization/backups/:id", organizationAdmin, async (request, response) => {
    try {
      const backup = await deviceWidgetStore.organizationBackup(request.params.id);
      response.set({ "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="dashboard-before-organization.json"' });
      return response.json(backup);
    } catch (error) { return sendOperationError(response, error, "ORGANIZATION_BACKUP_FAILED", "Sigurnosnu kopiju nije moguće preuzeti."); }
  });
  app.get("/api/dashboard-transfer/export", (request, response) => {
    try {
      response.set({ "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="dashboard-backup.json"' });
      return response.json(dashboardTransfer.export());
    } catch (error) { return sendOperationError(response, error, "TRANSFER_EXPORT_FAILED", "Izvoz postavki nije uspio."); }
  });
  app.get("/api/dashboard-transfer/backups/:id", (request, response) => {
    try {
      const backup = dashboardTransfer.exportBackup(request.params.id);
      response.set({ "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="dashboard-backup.json"' });
      return response.json(backup);
    } catch (error) { return sendOperationError(response, error, "TRANSFER_EXPORT_FAILED", "Sigurnosnu kopiju nije moguće preuzeti."); }
  });
  app.post("/api/dashboard-transfer/preview", requireJson, express.json({ limit: "16mb" }), (request, response) => {
    try {
      const { summary, token } = dashboardTransfer.prepare(request.body?.document);
      return response.json({ summary, token });
    } catch (error) { return sendOperationError(response, error, "TRANSFER_PREVIEW_FAILED", "Datoteku nije moguće pregledati."); }
  });
  app.post("/api/dashboard-transfer/import", requireJson, express.json({ limit: "16mb" }), async (request, response) => {
    if (!dashboardTransfer.enabled || !widgetStore?.enabled) return response.status(409).json({ error: "Za uvoz postavi DEMO_MODE=false i trajnu pohranu dashboarda.", code: "TRANSFER_UNAVAILABLE" });
    if (transferBusy) return response.status(409).json({ error: "Uvoz dashboarda je već u tijeku.", code: "TRANSFER_IN_PROGRESS" });
    if (activeConfigurationRequests || clearingWidgets || autoDiscovery.state === "running") return response.status(409).json({ error: "Pričekaj završetak trenutačne promjene ili automatske pretrage pa ponovi uvoz.", code: "WIDGET_OPERATION_IN_PROGRESS" });
    transferBusy = true;
    try {
      const result = await widgetStore.withExclusive(() => deviceWidgetStore.withExclusive(() => {
        const imported = dashboardTransfer.apply(request.body?.document, request.body?.token);
        // Publish the committed configuration together before serving any reads.
        // No observer can see a mixture of the previous and imported settings.
        config.widgets = imported.payload.widgets;
        if (imported.metadataFile) config.deviceMetadataFile = imported.metadataFile;
        deviceWidgetStore.adoptDocument(imported.payload.deviceWidgets);
        deviceMetadata.replaceCatalog(imported.payload.metadata);
        dashboardSettings.values = imported.payload.dashboardSettings;
        Object.assign(config, imported.payload.dashboardSettings);
        poller.configurePolling?.(dashboardSettings.values);
        deviceMetadata.setTimeoutMs?.(dashboardSettings.values.timeoutMs);
        automaticRoomNames = [...new Set(Object.values(imported.payload.metadata?.roomByZone || {}))];
        discoveredById.clear();
        poller.replaceWidgets(config.widgets);
        return imported;
      }));
      broadcast("dashboard-imported", { summary: result.summary });
      return response.json({
        summary: result.summary, backupId: result.backupId,
        ...(dashboardTransfer.database && { backupUrl: `/api/dashboard-transfer/backups/${result.backupId}` }),
      });
    } catch (error) { return sendOperationError(response, error, "TRANSFER_IMPORT_FAILED", "Uvoz dashboarda nije uspio."); }
    finally { transferBusy = false; }
  });

  app.get("/health", (request, response) => {
    const snapshot = poller.getStatus();
    response.json({
      status: "ok",
      source: config.demoMode ? "demo" : snapshot.status || "starting",
      lastSync: snapshot.syncedAt || null,
    });
  });

  app.get("/ready", (request, response) => {
    const snapshot = poller.getStatus();
    const ready = snapshot.status === "connected";

    response.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not-ready",
      source: snapshot.status,
      lastSync: snapshot.syncedAt || null,
      error: snapshot.error || null,
    });
  });

  app.get("/api/config", async (request, response) => {
    try {
      const access = response.locals.roomAccess;
      if (access) {
        const { enabled, devices: deviceSettings, ...organization } = access.settings;
        return response.json({
          title: "IoT Electric · PLC pregled", isAdmin: false, readOnly: true, demoMode: config.demoMode,
          intervalMs: config.intervalMs, deviceSettingsEnabled: enabled, deviceSettings, ...organization,
          cardSettingsEnabled: deviceWidgetStore.enabled && response.locals.dashboardSession.canEditDeviceSettings === true,
          controlDeviceKeys: [...access.controlDevices],
          widgets: config.widgets.filter(widget => access.points.has(widget.id)).map(widget => scopedWidget(widget, access)),
        });
      }
      const deviceSettings = await synchronizeDeviceSettings();
      return response.json({
        title: "IoT Electric · PLC pregled",
        isAdmin: response.locals.dashboardSession?.role === "admin",
        demoMode: config.demoMode,
        intervalMs: config.intervalMs,
        dashboardSettings: dashboardSettings.values,
        settingsPersisted: dashboardSettings.persisted,
        polling: poller.getPollingState?.() || { paused: false, active: false, scope: null },
        discoveryEnabled: !config.demoMode,
        widgetEditingEnabled:
          !config.demoMode && Boolean(widgetStore?.enabled),
        deviceSettingsEnabled: Boolean(deviceWidgetStore.enabled),
        deviceSettings,
        ...organizationState(),
        rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules,
        autoDiscovery,
        widgets: config.widgets.map(publicWidget),
      });
    } catch (error) {
      return sendOperationError(response, error, "DEVICE_SETTINGS_FAILED", "Device card settings could not be loaded.");
    }
  });

  app.get("/api/dashboard/settings", (request, response) => {
    response.set("Cache-Control", "no-store");
    return response.json({ settings: dashboardSettings.values, persisted: dashboardSettings.persisted, polling: poller.getPollingState?.(), capabilities: {
      deviceSettingsEnabled: Boolean(deviceWidgetStore.enabled), widgetEditingEnabled: !config.demoMode && Boolean(widgetStore?.enabled), discoveryEnabled: !config.demoMode,
    } });
  });
  app.get("/api/dashboard/events", (request, response) => {
    trackDashboardStream(response);
    response.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    response.flushHeaders?.();
    sendEvent(response, "dashboard-settings", { settings: dashboardSettings.values, persisted: dashboardSettings.persisted });
    sendEvent(response, "polling", poller.getPollingState?.());
    settingsClients.add(response);
    const heartbeat = setInterval(() => sendHeartbeat(response), 25_000);
    response.once("close", () => { clearInterval(heartbeat); settingsClients.delete(response); });
  });
  app.post("/api/dashboard/settings", requireJson, express.json({ limit: "4kb" }), (request, response) => {
    try {
      const settings = dashboardSettings.save(request.body);
      Object.assign(config, settings);
      poller.configurePolling?.(settings);
      deviceMetadata.setTimeoutMs?.(settings.timeoutMs);
      broadcast("dashboard-settings", { settings, persisted: dashboardSettings.persisted });
      return response.json({ settings, persisted: dashboardSettings.persisted });
    } catch (error) { return sendOperationError(response, error, "DASHBOARD_SETTINGS_SAVE_FAILED", "Spremanje općih postavki nije uspjelo."); }
  });
  app.post("/api/dashboard/pause", requireJson, express.json({ limit: "1kb" }), (request, response) => {
    if (typeof request.body?.paused !== "boolean") return response.status(400).json({ error: "Odaberi pauziranje ili nastavak osvježavanja.", code: "INVALID_POLLING_STATE" });
    return response.json({ polling: poller.setPaused(request.body.paused) });
  });
  app.post("/api/dashboard/refresh", (request, response) => {
    if (poller.getPollingState?.().active) return response.status(409).json({ error: "Osvježavanje je već u tijeku.", code: "REFRESH_IN_PROGRESS" });
    void poller.poll({ manual: true });
    return response.status(202).json({ polling: poller.getPollingState?.() });
  });
  app.post("/api/dashboard/refresh-scope", requireJson, express.json({ limit: "8kb" }), async (request, response) => {
    response.set("Cache-Control", "no-store");
    try {
      const { dashboardSession, isSessionActive } = response.locals;
      const scoped = dashboardSession?.role === "user";
      const metadata = scoped ? demo || deviceMetadata.groupingMetadata?.() : undefined;
      if (scoped && !isSessionActive()) return response.status(401).json({ code: "LOGIN_REQUIRED" });
      const access = scoped ? scopeRooms(currentRoomIndex(metadata), dashboardSession.roomIds) : undefined;
      const { ids, deviceCount } = resolveManualRefreshScope(config.widgets, { ...refreshModelOptions(), ...metadata }, request.body, access);
      const result = await controllerWork(() => poller.refreshScope(ids));
      if (scoped && !isSessionActive()) return response.status(401).json({ code: "LOGIN_REQUIRED" });
      return response.json({ ...request.body, deviceCount, ...result });
    } catch (error) { return sendOperationError(response, error, "SCOPED_REFRESH_FAILED", "Osvježavanje odabranih uređaja nije uspjelo."); }
  });

  app.get("/api/devices/settings", async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (response.locals.roomAccess) return response.json(response.locals.roomAccess.settings);
    try {
      return response.json({ enabled: Boolean(deviceWidgetStore.enabled), devices: await synchronizeDeviceSettings(), rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
    } catch (error) {
      return sendOperationError(response, error, "DEVICE_SETTINGS_FAILED", "Device card settings could not be loaded.");
    }
  });

  app.post("/api/devices/settings", requireJson, express.json({ limit: "64kb" }), async (request, response) => {
    response.set("Cache-Control", "no-store");
    try {
      const { dashboardSession, isSessionActive } = response.locals;
      const scoped = dashboardSession?.role === "user";
      const context = deviceSettingsContext();
      if (scoped) {
        if (["room", "newRoom", "lightMembers", "sensorMembers"].some(field => Object.hasOwn(request.body || {}, field))) {
          throw new DeviceWidgetStoreError("Premještanje uređaja zahtijeva administratorski pristup.", 403, "ADMIN_REQUIRED");
        }
        context.authorizeCardEdit = key => {
          if (!isSessionActive()) throw new DeviceWidgetStoreError("Potrebna je prijava.", 401, "LOGIN_REQUIRED");
          const index = currentRoomIndex();
          const room = index.devices.get(key);
          if (!dashboardSession.canEditDeviceSettings || !index.devices.has(key)
            || dashboardSession.roomIds !== null && !dashboardSession.roomIds.includes(room)) {
            throw new DeviceWidgetStoreError("Nemaš pravo uređivanja ove kartice.", 403, "DEVICE_SETTINGS_FORBIDDEN");
          }
        };
      } else if (["lightMembers", "sensorMembers"].some(field => Object.hasOwn(request.body || {}, field))) {
        // Same classification as the cards, including cached point metadata.
        const types = buildDevices(config.widgets, deviceMetadata.groupingMetadata?.() || {});
        const keysOf = type => new Set(types.filter(device => device.type === type).map(device => device.key));
        Object.assign(context, { lightKeys: keysOf("light"), lightGroupKeys: keysOf("lightGroup"), sensorKeys: keysOf("sensor"), zoneKeys: keysOf("zone") });
      }
      const device = await deviceWidgetStore.save(request.body, context);
      broadcast("device-settings", { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() }, { cardOnly: scoped });
      if (scoped) {
        const { settings } = scopeRooms(currentRoomIndex(), dashboardSession.roomIds);
        const saved = settings.devices.find(entry => entry.key === device.key);
        if (!isSessionActive()) return response.status(401).json({ code: "LOGIN_REQUIRED" });
        if (!saved) return response.status(403).json({ code: "DEVICE_SETTINGS_FORBIDDEN" });
        return response.json({ device: saved, ...settings });
      }
      return response.json({ device, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
    } catch (error) {
      return sendOperationError(response, error, "DEVICE_SETTINGS_UPDATE_FAILED", "Device card settings could not be saved.");
    }
  });

  app.post("/api/rooms", requireJson, express.json({ limit: "4kb" }), async (request, response) => {
    try {
      const room = await deviceWidgetStore.createRoom(request.body?.name, Object.hasOwn(request.body || {}, "floorId") ? { floorId: request.body.floorId, roomNames: automaticRoomNames } : {});
      broadcast("device-settings", { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
      return response.status(201).json({ room, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
    } catch (error) { return sendOperationError(response, error, "ROOM_CREATE_FAILED", "Prostoriju nije moguće stvoriti."); }
  });

  for (const action of ["rename", "delete"]) {
    app.post(`/api/rooms/${action}`, requireJson, express.json({ limit: "4kb" }), async (request, response) => {
      try {
        if (action === "delete" && dashboardAuth && typeof request.body?.name === "string") {
          // Grants go first: if the delete then fails, users lose access to a room that still exists, never the reverse.
          const key = request.body.name.trim().normalize("NFC").toLocaleLowerCase("hr");
          for (const username of dashboardAuth.users.removeRoomGrants(id => id.normalize("NFC").toLocaleLowerCase("hr") === key)) dashboardAuth.revoke(username);
        }
        const result = action === "rename"
          ? await deviceWidgetStore.renameRoom(request.body?.name, request.body?.newName, deviceSettingsContext())
          : await deviceWidgetStore.deleteRoom(request.body?.name, deviceSettingsContext());
        const state = { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() };
        broadcast("device-settings", state);
        return response.json({ ...result, ...state });
      } catch (error) { return sendOperationError(response, error, "ROOM_UPDATE_FAILED", "Prostoriju nije moguće promijeniti."); }
    });
  }

  app.post("/api/rooms/update", requireJson, express.json({ limit: "4kb" }), async (request, response) => {
    try {
      const result = await deviceWidgetStore.updateRoom(request.body?.id, request.body?.name, request.body?.floorId ?? null, deviceSettingsContext());
      const state = { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() };
      broadcast("device-settings", state);
      return response.json({ ...result, ...state });
    } catch (error) { return sendOperationError(response, error, "ROOM_UPDATE_FAILED", "Prostoriju nije moguće promijeniti."); }
  });

  for (const action of ["create", "rename", "delete"]) app.post(`/api/floors/${action}`, requireJson, express.json({ limit: "4kb" }), async (request, response) => {
    try {
      const result = await deviceWidgetStore.changeFloor(action, request.body, deviceSettingsContext());
      const state = { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() };
      broadcast("device-settings", state);
      return response.json({ ...result, ...state });
    } catch (error) { return sendOperationError(response, error, "FLOOR_UPDATE_FAILED", "Kat ili grupu nije moguće promijeniti."); }
  });

  app.post("/api/devices/rooms", requireJson, express.json({ limit: "1mb" }), async (request, response) => {
    try {
      const result = await deviceWidgetStore.assignRoom(request.body?.keys, request.body?.room, deviceSettingsContext(), request.body?.newRoom);
      broadcast("device-settings", { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
      return response.json({ ...result, devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
    } catch (error) { return sendOperationError(response, error, "DEVICE_ROOM_MOVE_FAILED", "Uređaje nije moguće premjestiti."); }
  });

  app.delete("/api/devices", requireJson, express.json({ limit: "8kb" }), async (request, response) => {
    if (config.demoMode || !widgetStore?.enabled) return response.status(409).json({ error: "Uklanjanje uređaja zahtijeva spremanje widgeta.", code: "WIDGET_FILE_UNAVAILABLE" });
    const key = request.body?.key;
    if (typeof key !== "string" || !key.trim() || key.length > 4096) return response.status(400).json({ error: "Odaberi uređaj za uklanjanje.", code: "INVALID_DEVICE_KEY" });
    if (clearingWidgets || autoDiscovery.state === "running") return response.status(409).json({ error: "Pričekaj završetak trenutačne promjene widgeta.", code: "WIDGET_OPERATION_IN_PROGRESS" });
    const ids = config.widgets.filter((widget) => deriveWidgetGrouping(widget.id).key === key).map((widget) => widget.id);
    if (!ids.length) return response.status(404).json({ error: "Uređaj nije pronađen na dashboardu.", code: "DEVICE_NOT_FOUND" });
    clearingWidgets = true;
    try {
      await widgetStore.removeMany(ids);
      poller.removeWidgets(ids);
      const removed = new Set(ids);
      config.widgets = config.widgets.filter((widget) => !removed.has(widget.id));
      for (const id of ids) discoveredById.delete(id);
      return response.json({ key, removed: ids.length, ids });
    } catch (error) { return sendOperationError(response, error, "DEVICE_REMOVE_FAILED", "Karticu uređaja nije moguće ukloniti."); }
    finally { clearingWidgets = false; }
  });

  app.get("/api/snapshot", (request, response) => {
    const snapshot = poller.getSnapshot();
    const access = response.locals.roomAccess;
    return response.json(access ? viewerReadings(snapshot, access) : snapshot);
  });

  app.get("/api/devices/metadata", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const access = response.locals.roomAccess;
    if (access) {
      const metadata = response.locals.viewerMetadata;
      return response.json({
        metadataById: Object.fromEntries(Object.entries(metadata?.metadataById || {}).filter(([id]) => access.points.has(id))),
        ...(demo && { demoWidgets: demo.widgets.filter(widget => access.points.has(widget.id)) }),
      });
    }
    if (config.demoMode) {
      return response.json({ metadataById: demo.metadataById, roomByZone: demo.roomByZone, demoWidgets: demo.widgets, warnings: [] });
    }
    try {
      const metadata = buildingScan?.busy ? deviceMetadata.groupingMetadata?.() || { metadataById: {}, roomByZone: {}, warnings: [] } : await controllerWork(() => deviceMetadata.read(config.widgets));
      automaticRoomNames = Object.values(metadata.roomByZone || {}).map((room) => typeof room === "string" ? room : room?.label).filter((name) => typeof name === "string" && name.trim());
      return response.json(metadata);
    } catch {
      return response.status(502).json({ error: "Opisi uređaja trenutačno nisu dostupni.", code: "DEVICE_METADATA_FAILED" });
    }
  });

  app.post("/api/devices/write", requireJson, express.json({ limit: "4kb" }), async (request, response) => {
    response.set("Cache-Control", "no-store");
    const body = request.body || {};
    if (typeof body.widgetId !== "string" || !Object.hasOwn(body, "value")) {
      return response.status(400).json({ error: "Body must contain widgetId and value.", code: "INVALID_WRITE_BODY" });
    }
    try {
      const { roomAccess, dashboardSession, isSessionActive } = response.locals;
      const pointId = body.widgetId.trim();
      const requireControl = access => {
        if (!access.controlPoints.has(pointId)) {
          throw new DeviceCommandError("Nemaš pravo upravljanja ovim uređajem.", 403, "ROOM_CONTROL_REQUIRED");
        }
      };
      if (roomAccess) requireControl(roomAccess);
      const authorize = roomAccess ? () => {
        if (!isSessionActive()) throw new DeviceCommandError("Potrebna je prijava.", 401, "LOGIN_REQUIRED");
        // The room assignment can change while the controller checks the point.
        requireControl(scopeRooms(currentRoomIndex(), dashboardSession.roomIds, dashboardSession.writeRoomIds));
      } : undefined;
      return response.json(await controllerWork(() => deviceCommands.write(pointId, body.value, authorize)));
    } catch (error) {
      return sendOperationError(response, error, "DEVICE_COMMAND_WRITE_FAILED", "Slanje naredbe nije uspjelo.");
    }
  });

  app.get("/api/history/catalog", async (request, response) => {
    response.set("Cache-Control", "no-store");
    try {
      await synchronizeDeviceSettings();
      return response.json({ demoMode: config.demoMode, ...buildHistoryCatalog(deviceMetadata.historyCatalog?.() || { available: false, items: [] }, config.widgets, {
        ...(deviceMetadata.groupingMetadata?.() || {}), deviceSettings: deviceWidgetStore.devices,
        roomRules: deviceWidgetStore.roomRules, ...organizationState(),
      }) });
    } catch (error) { return sendOperationError(response, error, "HISTORY_CATALOG_FAILED", "Popis trendova nije dostupan."); }
  });

  for (const kind of ["history", "alarms"]) {
    app.post(`/api/${kind}/query`, requireJson, express.json({ limit: "16kb" }), async (request, response) => {
      try {
        return response.json({ ...(await controllerWork(() => telemetry.query(kind, request.body || {}))), demoMode: Boolean(config.demoMode) });
      } catch (error) {
        return sendOperationError(response, error, "TELEMETRY_FAILED", "Dohvat podataka nije uspio.");
      }
    });
  }
  app.post("/api/history/browse", requireJson, express.json({ limit: "8kb" }), async (request, response) => {
    try {
      return response.json({ ...(await controllerWork(() => telemetry.browse(request.body?.containerId ?? ""))), demoMode: Boolean(config.demoMode) });
    } catch (error) {
      return sendOperationError(response, error, "TELEMETRY_FAILED", "Dohvat trendova nije uspio.");
    }
  });

  app.post(
    "/api/write",
    requireJson,
    express.json({ limit: "4kb" }),
    async (request, response) => {
      const body = request.body || {};
      const { widgetId, value } = body;
      if (typeof widgetId !== "string" || !Object.hasOwn(body, "value")) {
        return response.status(400).json({
          error: "Body must contain widgetId and value.",
          code: "INVALID_WRITE_BODY",
        });
      }

      try {
        // Recognized device commands must use the same fresh checks even when
        // submitted through the older value-widget endpoint.
        const result = await controllerWork(() => deviceCommands.isDeviceCommand(widgetId)
          ? deviceCommands.write(widgetId, value) : poller.writeValue(widgetId, value));
        return response.json(result);
      } catch (error) {
        return sendOperationError(
          response,
          error,
          "DASHBOARD_WRITE_FAILED",
          "Dashboard write request failed."
        );
      }
    }
  );

  app.post(
    "/api/discovery/search",
    requireJson,
    express.json({ limit: "4kb" }),
    async (request, response) => {
      const query = request.body?.query ?? "";
      if (typeof query !== "string") {
        return response.status(400).json({
          error: "query must be a string.",
          code: "INVALID_DISCOVERY_QUERY",
        });
      }

      try {
        const result = await controllerWork(() => poller.discoverObjects(query));
        discoveredById.clear();
        for (const item of result.items) {
          if (item.kind === "value") discoveredById.set(item.id, item);
        }
        return response.json({
          ...result,
          canAdd: Boolean(widgetStore?.enabled),
        });
      } catch (error) {
        return sendOperationError(
          response,
          error,
          "DISCOVERY_FAILED",
          "Dashboard discovery request failed."
        );
      }
    }
  );

  app.post(
    "/api/widgets",
    requireJson,
    express.json({ limit: "4kb" }),
    async (request, response) => {
      const id =
        typeof request.body?.id === "string" ? request.body.id.trim() : "";
      if (!id) {
        return response.status(400).json({
          error: "id must be a non-empty string.",
          code: "INVALID_WIDGET_ID",
        });
      }
      if (!widgetStore?.enabled) {
        return response.status(409).json({
          error: "Widget saving requires a writable WIDGETS_FILE.",
          code: "WIDGET_FILE_UNAVAILABLE",
        });
      }

      const candidate = discoveredById.get(id);
      if (!candidate) {
        return response.status(409).json({
          error: "Search for this object again before adding it.",
          code: "DISCOVERY_REQUIRED",
        });
      }
      if (config.widgets.some((widget) => widget.id === id)) {
        return response.status(409).json({
          error: "This object is already on the dashboard.",
          code: "WIDGET_ALREADY_EXISTS",
        });
      }

      const widget = {
        id: candidate.id,
        label: candidate.name,
        description: candidate.description,
        unit: candidate.unit,
        writable: false,
      };

      try {
        const storedWidget = await widgetStore.add(widget);
        const runtimeWidget = poller.addWidget(storedWidget);
        config.widgets.push(runtimeWidget);
        discoveredById.set(id, { ...candidate, alreadyAdded: true });
        return response.status(201).json({ widget: publicWidget(runtimeWidget) });
      } catch (error) {
        return sendOperationError(
          response,
          error,
          "WIDGET_ADD_FAILED",
          "Dashboard could not add the widget."
        );
      }
    }
  );

  app.post(
    "/api/widgets/visibility",
    requireJson,
    express.json({ limit: "4kb" }),
    async (request, response) => {
      const id =
        typeof request.body?.id === "string" ? request.body.id.trim() : "";
      const { visible } = request.body || {};
      if (!id || typeof visible !== "boolean") {
        return response.status(400).json({
          error: "Body must contain id and boolean visible.",
          code: "INVALID_VISIBILITY_BODY",
        });
      }
      if (!widgetStore?.enabled) {
        return response.status(409).json({
          error: "Widget visibility requires a writable WIDGETS_FILE.",
          code: "WIDGET_FILE_UNAVAILABLE",
        });
      }

      const widget = config.widgets.find((item) => item.id === id);
      if (!widget) {
        return response.status(404).json({
          error: "Widget was not found.",
          code: "WIDGET_NOT_FOUND",
        });
      }

      try {
        const result = await widgetStore.setVisibility(id, visible);
        widget.visible = result.visible;
        broadcast("visibility", result);
        return response.json(result);
      } catch (error) {
        return sendOperationError(
          response,
          error,
          "VISIBILITY_UPDATE_FAILED",
          "Dashboard could not update widget visibility."
        );
      }
    }
  );

  app.post(
    "/api/widgets/settings",
    requireJson,
    express.json({ limit: "8kb" }),
    async (request, response) => {
      const settings = parseWidgetSettings(request.body);
      if (!settings) {
        return response.status(400).json({
          error: "Widget settings are not valid.",
          code: "INVALID_WIDGET_SETTINGS",
        });
      }
      if (!widgetStore?.enabled) {
        return response.status(409).json({
          error: "Widget settings require a writable WIDGETS_FILE.",
          code: "WIDGET_FILE_UNAVAILABLE",
        });
      }

      const index = config.widgets.findIndex(
        (widget) => widget.id === settings.id
      );
      if (index < 0) {
        return response.status(404).json({
          error: "Widget was not found.",
          code: "WIDGET_NOT_FOUND",
        });
      }

      try {
        const storedWidget = await widgetStore.updateSettings(
          settings.id,
          settings
        );
        const runtimeWidget = poller.updateWidget(settings.id, storedWidget);
        // Other widgets can be removed while this file update is pending.
        const currentIndex = config.widgets.findIndex((widget) => widget.id === settings.id);
        config.widgets[currentIndex] = runtimeWidget;
        return response.json({ widget: publicWidget(runtimeWidget) });
      } catch (error) {
        return sendOperationError(
          response,
          error,
          "WIDGET_SETTINGS_UPDATE_FAILED",
          "Dashboard could not update widget settings."
        );
      }
    }
  );

  app.get("/api/discovery/auto", (request, response) => response.json(autoDiscovery));
  app.post("/api/discovery/auto", requireJson, express.json({ limit: "4kb" }), (request, response) => {
    const containerId = request.body?.containerId ?? "";
    if (typeof containerId !== "string" || containerId.trim().length > 1_024 || /[\r\n\0]/.test(containerId)) {
      return response.status(400).json({ error: "Container ID is not valid.", code: "INVALID_DISCOVERY_QUERY" });
    }
    if (config.demoMode || !widgetStore?.enabled) {
      return response.status(409).json({ error: "Automatic discovery requires a writable WIDGETS_FILE and a live EWS connection.", code: "WIDGET_FILE_UNAVAILABLE" });
    }
    if (autoDiscovery.state === "running") {
      return response.status(409).json({ error: "Automatic discovery is already running.", code: "DISCOVERY_IN_PROGRESS" });
    }
    if (clearingWidgets) {
      return response.status(409).json({ error: "A bulk widget change is still in progress.", code: "WIDGET_CLEAR_IN_PROGRESS" });
    }
    autoDiscovery = { state: "running", phase: "scanning", containerId: containerId.trim(), containers: 0, pending: 1, found: 0, failedBranches: 0 };
    broadcast("discovery", autoDiscovery);
    // Long scans continue on the server after browser closure or proxy timeouts.
    void runAutoDiscovery(containerId.trim());
    return response.status(202).json(autoDiscovery);
  });

  app.patch("/api/widgets/group", requireJson, express.json({ limit: "8kb" }), async (request, response) => {
    const group = typeof request.body?.group === "string" ? request.body.group.trim() : "";
    const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
    if (!group || !name || group.length > 1_024 || name.length > 1_024) {
      return response.status(400).json({ error: "group and name must be non-empty strings of at most 1024 characters.", code: "INVALID_WIDGET_GROUP" });
    }
    if (config.demoMode || !widgetStore?.enabled) {
      return response.status(409).json({ error: "Group renaming requires a writable WIDGETS_FILE.", code: "WIDGET_FILE_UNAVAILABLE" });
    }
    if (autoDiscovery.state === "running") {
      return response.status(409).json({ error: "Wait for automatic discovery to finish before renaming a group.", code: "DISCOVERY_IN_PROGRESS" });
    }
    if (clearingWidgets) {
      return response.status(409).json({ error: "A bulk widget change is already in progress.", code: "WIDGET_CLEAR_IN_PROGRESS" });
    }
    const members = config.widgets.filter((widget) => widgetGroup(widget) === group);
    if (members.length === 0) {
      return response.status(404).json({ error: "Widget group was not found.", code: "WIDGET_GROUP_NOT_FOUND" });
    }
    if (group === name) return response.json({ group, name, widgets: members.map(publicWidget) });
    if (config.widgets.some((widget) => widgetGroup(widget) === name)) {
      return response.status(409).json({ error: "A widget group with this name already exists.", code: "WIDGET_GROUP_EXISTS" });
    }
    clearingWidgets = true;
    try {
      const stored = await widgetStore.renameGroup(group, name);
      const updated = poller.updateWidgets(stored, { groupRename: { from: group, to: name } });
      const byId = new Map(updated.map((widget) => [widget.id, widget]));
      config.widgets = config.widgets.map((widget) => byId.get(widget.id) || widget);
      return response.json({ group, name, widgets: updated.map(publicWidget) });
    } catch (error) {
      return sendOperationError(response, error, "WIDGET_GROUP_RENAME_FAILED", "Dashboard could not rename the widget group.");
    } finally {
      clearingWidgets = false;
    }
  });

  app.delete("/api/widgets/group", requireJson, express.json({ limit: "4kb" }), async (request, response) => {
    const group = typeof request.body?.group === "string" ? request.body.group.trim() : "";
    if (!group || group.length > 1_024) {
      return response.status(400).json({ error: "group must be a non-empty string of at most 1024 characters.", code: "INVALID_WIDGET_GROUP" });
    }
    if (config.demoMode || !widgetStore?.enabled) {
      return response.status(409).json({ error: "Widget deletion requires a writable WIDGETS_FILE.", code: "WIDGET_FILE_UNAVAILABLE" });
    }
    if (autoDiscovery.state === "running") {
      return response.status(409).json({ error: "Wait for automatic discovery to finish before removing a group.", code: "DISCOVERY_IN_PROGRESS" });
    }
    if (clearingWidgets) {
      return response.status(409).json({ error: "A bulk widget change is already in progress.", code: "WIDGET_CLEAR_IN_PROGRESS" });
    }
    const ids = config.widgets.filter((widget) => widgetGroup(widget) === group).map((widget) => widget.id);
    if (ids.length === 0) {
      return response.status(404).json({ error: "Widget group was not found.", code: "WIDGET_GROUP_NOT_FOUND" });
    }
    clearingWidgets = true;
    try {
      await widgetStore.removeMany(ids);
      const removed = new Set(ids);
      config.widgets = config.widgets.filter((widget) => !removed.has(widget.id));
      for (const id of ids) discoveredById.delete(id);
      return response.json(poller.removeWidgets(ids));
    } catch (error) {
      return sendOperationError(response, error, "WIDGET_DELETE_FAILED", "Dashboard could not remove the widget group.");
    } finally {
      clearingWidgets = false;
    }
  });

  app.delete("/api/widgets/all", requireJson, express.json({ limit: "4kb" }), async (request, response) => {
    if (config.demoMode || !widgetStore?.enabled) {
      return response.status(409).json({ error: "Widget deletion requires a writable WIDGETS_FILE.", code: "WIDGET_FILE_UNAVAILABLE" });
    }
    if (autoDiscovery.state === "running") {
      return response.status(409).json({ error: "Wait for automatic discovery to finish before removing all widgets.", code: "DISCOVERY_IN_PROGRESS" });
    }
    if (clearingWidgets) {
      return response.status(409).json({ error: "A bulk widget change is already in progress.", code: "WIDGET_CLEAR_IN_PROGRESS" });
    }
    clearingWidgets = true;
    try {
      await widgetStore.clear();
      config.widgets = [];
      discoveredById.clear();
      return response.json(poller.removeAllWidgets());
    } catch (error) {
      return sendOperationError(response, error, "WIDGET_DELETE_FAILED", "Dashboard could not remove all widgets.");
    } finally {
      clearingWidgets = false;
    }
  });

  app.delete(
    "/api/widgets",
    requireJson,
    express.json({ limit: "4kb" }),
    async (request, response) => {
      const id = typeof request.body?.id === "string" ? request.body.id.trim() : "";
      if (!id) {
        return response.status(400).json({ error: "id must be a non-empty string.", code: "INVALID_WIDGET_ID" });
      }
      if (config.demoMode || !widgetStore?.enabled) {
        return response.status(409).json({ error: "Widget deletion requires a writable WIDGETS_FILE.", code: "WIDGET_FILE_UNAVAILABLE" });
      }
      if (!config.widgets.some((widget) => widget.id === id)) {
        return response.status(404).json({ error: "Widget was not found.", code: "WIDGET_NOT_FOUND" });
      }
      try {
        await widgetStore.remove(id);
        config.widgets = config.widgets.filter((widget) => widget.id !== id);
        discoveredById.delete(id);
        poller.removeWidget(id);
        return response.json({ id });
      } catch (error) {
        return sendOperationError(response, error, "WIDGET_DELETE_FAILED", "Dashboard could not delete the widget.");
      }
    }
  );

  app.get("/events", (request, response) => {
    trackDashboardStream(response);
    response.status(200);
    response.set({
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders?.();

    const access = response.locals.roomAccess;
    if (access) {
      sendEvent(response, "snapshot", viewerReadings(poller.getSnapshot(), access));
      sendEvent(response, "device-settings", access.settings);
    } else {
      sendEvent(response, "snapshot", poller.getSnapshot());
      sendEvent(response, "dashboard-settings", { settings: dashboardSettings.values, persisted: dashboardSettings.persisted });
      sendEvent(response, "polling", poller.getPollingState?.() || { paused: false, active: false, scope: null });
      sendEvent(response, "discovery", autoDiscovery);
      sendEvent(response, "device-settings", { devices: deviceWidgetStore.devices, rooms: deviceWidgetStore.rooms, roomRules: deviceWidgetStore.roomRules, ...organizationState() });
    }

    eventClients.add(response);
    const heartbeat = setInterval(() => sendHeartbeat(response), 25_000);

    response.once("close", () => {
      clearInterval(heartbeat);
      eventClients.delete(response);
    });
  });

  app.use(createStaticAssets());

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (error?.type === "entity.parse.failed") {
      return response.status(400).json({
        error: "Request body is not valid JSON.",
        code: "INVALID_JSON",
      });
    }
    if (error?.type === "entity.too.large") {
      return response.status(413).json({
        error: "Request body is too large.",
        code: "BODY_TOO_LARGE",
      });
    }
    return response.status(500).json({ error: "Dashboard request failed." });
  });

  return app;
}

module.exports = {
  createApp,
  sendEvent,
};
