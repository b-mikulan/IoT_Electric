require("dotenv").config({ quiet: true });

const fs = require("node:fs");
const path = require("node:path");
const { createApp } = require("./app");
const { loadConfig, readWidgetConfiguration } = require("./lib/config");
const { PointPoller } = require("./lib/telemetry/pointPoller");
const { WidgetStore } = require("./lib/storage/widgetStore");
const { DeviceWidgetStore, parseDeviceDocument } = require("./lib/storage/deviceWidgetStore");
const { DashboardTransfer, initializeTransferFiles } = require("./lib/storage/dashboardTransfer");
const { DashboardSettingsStore, settingsFromConfig } = require("./lib/storage/dashboardSettings");
const { DeviceMetadataClient, readCatalog } = require("./lib/devices/deviceMetadata");
const { createDashboardAuth } = require("./lib/auth/dashboardAuth");
const { DashboardUsers } = require("./lib/auth/dashboardUsers");
const { BuildingScan } = require("./lib/catalog/buildingScan");
const { startScheduledBackups } = require("./lib/storage/scheduledBackup");
const { TelemetryClient } = require("./lib/telemetry/telemetry");
const { PushStore, sessionHash } = require("./lib/push/pushStore");
const { PushDispatcher } = require("./lib/push/pushDispatcher");
const { FcmSender } = require("./lib/push/fcmSender");
const { AlarmWatcher } = require("./lib/push/alarmWatcher");

const configDirectory = path.join(__dirname, "config");

function legacyWidgetFile(env) {
  return env.WIDGETS_JSON?.trim() ? "" : env.WIDGETS_FILE?.trim() || "";
}

function loadRuntimeState(env, database, usersFile) {
  const storedSettings = database?.readDocument("settings");
  if (storedSettings !== undefined) {
    const widgets = database.readWidgets();
    const rawWidgets = widgets.length ? JSON.stringify(widgets) : "";
    return { config: loadConfig(env, { rawWidgets, storedSettings, allowEmptyWidgets: true }),
      users: new DashboardUsers(usersFile, env, { database }) };
  }

  initializeTransferFiles(env, { createMissing: !database });
  const rawWidgets = readWidgetConfiguration(env, { allowMissing: Boolean(database) });
  const config = loadConfig(env, { rawWidgets, allowEmptyWidgets: Boolean(database) });
  const users = new DashboardUsers(usersFile, env, { database });
  if (database) {
    const deviceWidgets = config.deviceWidgetsFile && fs.existsSync(config.deviceWidgetsFile)
      ? parseDeviceDocument(fs.readFileSync(config.deviceWidgetsFile, "utf8")) : { version: 1, devices: [] };
    database.saveConfiguration({
      widgets: rawWidgets ? JSON.parse(rawWidgets) : [],
      deviceWidgets,
      metadata: config.deviceMetadataFile ? readCatalog(config.deviceMetadataFile) : null,
      dashboardSettings: config.dashboardSettingsFile && fs.existsSync(config.dashboardSettingsFile) ? settingsFromConfig(config) : null,
    });
  }
  return { config, users };
}

function createRuntime(env = process.env, { databaseFile = env.DASHBOARD_DB_FILE?.trim() } = {}) {
  const widgetsFile = legacyWidgetFile(env);
  const root = widgetsFile ? path.dirname(path.resolve(widgetsFile)) : configDirectory;
  const usersFile = path.resolve(env.DASHBOARD_USERS_FILE?.trim() || path.join(
    root, "dashboard-users.json"
  ));
  const legacyFiles = [
    widgetsFile, env.DEVICE_WIDGETS_FILE?.trim() || path.join(root, "device-widgets.json"),
    env.DEVICE_METADATA_FILE?.trim() || path.join(root, "catalog-metadata.json"), path.join(root, "dashboard-settings.json"),
  ].filter(Boolean).map(file => path.resolve(file).toLowerCase());
  if (legacyFiles.includes(usersFile.toLowerCase())) {
    throw new Error("DASHBOARD_USERS_FILE must be separate from other dashboard configuration files.");
  }
  const publicDirectory = path.join(__dirname, "public").toLowerCase() + path.sep;
  if (usersFile.toLowerCase().startsWith(publicDirectory)) throw new Error("DASHBOARD_USERS_FILE must be outside the public directory.");
  let database;
  if (databaseFile) {
    const filename = path.resolve(databaseFile);
    const target = filename.toLowerCase();
    if (target.startsWith(publicDirectory) || target === usersFile.toLowerCase() || legacyFiles.includes(target)) {
      throw new Error("DASHBOARD_DB_FILE must be outside the public directory and separate from legacy configuration files.");
    }
    const { DashboardDatabase } = require("./lib/storage/dashboardDatabase");
    database = new DashboardDatabase(filename);
  }
  try {
    const { config, users } = database
      ? database.transaction(() => loadRuntimeState(env, database, usersFile))
      : loadRuntimeState(env, undefined, usersFile);
    return startRuntime(env, config, users, database, databaseFile ? path.dirname(path.resolve(databaseFile)) : root);
  } catch (error) {
    database?.close();
    throw error;
  }
}

// Phones and filters need the database; sending also needs the FCM key.
function createPush(config, database) {
  if (!database || config.demoMode) return undefined;
  const store = new PushStore(database);
  let sender;
  if (config.fcmCredentialsFile) {
    try { sender = FcmSender.fromFile(config.fcmCredentialsFile); }
    catch (error) { console.warn(`Alarm push notifications are off: ${error.message}`); }
  }
  return { store, configured: Boolean(sender), ...(sender && { dispatcher: new PushDispatcher({ store, sender }) }) };
}

function startRuntime(env, config, users, database, storageRoot) {
  const push = createPush(config, database);
  push?.store.removeUnknownUsers(username => Boolean(users.find(username)));
  const dashboardAuth = createDashboardAuth(env, users, { onLogout: id => push?.store.removeSession(sessionHash(id)) });
  const poller = new PointPoller({
    middlewareUrl: config.middlewareUrl,
    username: config.username,
    password: config.password,
    widgets: config.widgets,
    intervalMs: config.intervalMs,
    timeoutMs: config.timeoutMs,
    readBatchSize: config.readBatchSize,
    readBatchDelayMs: config.readBatchDelayMs,
    demoMode: config.demoMode,
  });
  const writableDatabase = config.demoMode ? undefined : database;
  const widgetStore = new WidgetStore(config.demoMode ? "" : config.widgetsFile, { database: writableDatabase });
  const deviceWidgetStore = new DeviceWidgetStore(config.demoMode ? "" : config.deviceWidgetsFile, {
    protectedFilePath: config.widgetsFile, database: writableDatabase,
  });
  const dashboardSettings = new DashboardSettingsStore(config, { database });
  const dashboardTransfer = new DashboardTransfer(config, { database });
  const deviceMetadata = new DeviceMetadataClient(config, { catalog: database?.readDocument("metadata") });
  const buildingScan = new BuildingScan({ directory: path.join(storageRoot, "building-scans"), config, poller,
    ...(env.DASHBOARD_SCAN_PYTHON && { python: env.DASHBOARD_SCAN_PYTHON }), caFile: env.DASHBOARD_SCAN_CA_FILE || undefined });
  const telemetry = new TelemetryClient(config);
  const app = createApp({ poller, config, dashboardAuth, widgetStore, deviceWidgetStore, dashboardSettings, dashboardTransfer, deviceMetadata, buildingScan, database, telemetry, push });
  if (push?.configured) {
    push.watcher = new AlarmWatcher({
      telemetry, controllerWork: app.locals.controllerWork, intervalMs: config.pushAlarmIntervalMs,
      isActive: () => push.configured && push.store.subscribers().length > 0,
      onEvents: events => push.dispatcher.handle(events),
    });
  }

  return { app, config, poller, widgetStore, deviceWidgetStore, database, buildingScan, push };
}

if (require.main === module) {
  const widgetsFile = legacyWidgetFile(process.env);
  const databaseFile = process.env.DASHBOARD_DB_FILE?.trim() || path.join(widgetsFile ? path.dirname(path.resolve(widgetsFile)) : configDirectory, "dashboard.sqlite");
  const { app, config, poller, database, buildingScan, push } = createRuntime(process.env, { databaseFile });
  let shuttingDown = false;
  let flushTimer;
  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log(`PLC dashboard listening on port ${config.port}`);
    poller.start();
    if (push?.watcher) {
      push.watcher.start();
      // Its own timer, so a slow FCM send never stalls alarm watching and queued events leave once the user's minute ends.
      flushTimer = setInterval(() => push.dispatcher.flush().catch(error => console.warn(`Alarm push flush failed: ${error.message}`)), 15_000).unref();
    }
  });
  const stopBackups = config.demoMode ? () => {} : startScheduledBackups(database, process.env);

  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    poller.stop();
    push?.watcher?.stop();
    clearInterval(flushTimer);
    stopBackups();
    await buildingScan.shutdown();
    server.close(() => {
      database.close();
      process.exit(0);
    });

    const forceCloseTimer = setTimeout(() => {
      server.closeAllConnections?.();
    }, 1_000);
    forceCloseTimer.unref();
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

module.exports = {
  createRuntime,
};
