const fs = require("node:fs");
const path = require("node:path");
const { readSavedSettings, settingsFile, settingsFromConfig, validateSettings } = require("./storage/dashboardSettings");
const { deriveWidgetGroup, widgetGroup } = require("../public/devices/widgetGrouping");

const DEFAULT_DEMO_WIDGETS = [
  {
    id: "demo-room-temperature",
    label: "Temperatura prostora",
    description: "Ured · prizemlje",
    unit: "°C",
    precision: 1,
    demoValue: 22.4,
  },
  {
    id: "demo-room-humidity",
    label: "Relativna vlažnost",
    description: "Ured · prizemlje",
    unit: "%",
    precision: 0,
    demoValue: 47,
  },
  {
    id: "demo-active-power",
    label: "Trenutna snaga",
    description: "Glavni razvod",
    unit: "kW",
    precision: 2,
    demoValue: 3.18,
  },
];

function parseBoolean(value, fallback) {
  if (value === undefined || value === "") return fallback;

  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;

  throw new Error(`Invalid boolean value: ${value}`);
}

function parseInterval(value) {
  const intervalMs = Number(value || 15_000);

  if (!Number.isInteger(intervalMs) || intervalMs < 1_000) {
    throw new Error("POLL_INTERVAL_MS must be an integer of at least 1000.");
  }

  return intervalMs;
}

function parseTimeout(value) {
  const timeoutMs = Number(value || 10_000);

  if (!Number.isInteger(timeoutMs) || timeoutMs < 100) {
    throw new Error("MIDDLEWARE_TIMEOUT_MS must be an integer of at least 100.");
  }

  return timeoutMs;
}

function parseBoundedInteger(value, fallback, name, minimum, maximum) {
  const parsed = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  return parsed;
}

function readMiddlewarePassword(env, demoMode) {
  if (env.MIDDLEWARE_PASSWORD) return String(env.MIDDLEWARE_PASSWORD);
  if (!env.MIDDLEWARE_PASSWORD_FILE) return "";

  try {
    return fs
      .readFileSync(String(env.MIDDLEWARE_PASSWORD_FILE), "utf8")
      .replace(/\r?\n$/, "");
  } catch (error) {
    // The Portainer stack always names the middleware's generated file. A demo
    // stack never contacts the middleware, which may not have created it.
    if (demoMode && error.code === "ENOENT") return "";
    throw new Error(`Unable to read MIDDLEWARE_PASSWORD_FILE: ${error.message}`);
  }
}

function readWidgetConfiguration(env, { allowMissing = false } = {}) {
  const inlineWidgets = String(env.WIDGETS_JSON || "").trim();
  if (inlineWidgets) return inlineWidgets;

  const filePath = String(env.WIDGETS_FILE || "").trim();
  if (!filePath) return "";

  try {
    return fs
      .readFileSync(filePath, "utf8")
      .replace(/^\uFEFF/, "")
      .trim();
  } catch (error) {
    if (allowMissing && error.code === "ENOENT") return "";
    throw new Error(`Unable to read WIDGETS_FILE ${filePath}: ${error.message}`);
  }
}

function normalizeWidget(widget, index) {
  if (!widget || typeof widget !== "object" || Array.isArray(widget)) {
    throw new Error(`Widget ${index + 1} must be an object.`);
  }

  const id = String(widget.id || "").trim();
  if (!id) {
    throw new Error(`Widget ${index + 1} is missing an id.`);
  }

  const precision =
    widget.precision === undefined ? undefined : Number(widget.precision);

  if (
    precision !== undefined &&
    (!Number.isInteger(precision) || precision < 0 || precision > 6)
  ) {
    throw new Error(`Widget ${id} has an invalid precision.`);
  }

  if (widget.writable !== undefined && typeof widget.writable !== "boolean") {
    throw new Error(`Widget ${id} has an invalid writable flag.`);
  }

  if (widget.visible !== undefined && typeof widget.visible !== "boolean") {
    throw new Error(`Widget ${id} has an invalid visible flag.`);
  }

  if (widget.group !== undefined &&
      (typeof widget.group !== "string" || widget.group.trim().length > 1_024)) {
    throw new Error(`Widget ${id} has an invalid group.`);
  }

  return {
    id,
    label: String(widget.label || id),
    description: String(widget.description || "PLC vrijednost"),
    unit: String(widget.unit || ""),
    group: widgetGroup(widget),
    ...(precision === undefined ? {} : { precision }),
    ...(widget.demoValue === undefined ? {} : { demoValue: widget.demoValue }),
    writable: widget.writable === true,
    visible: widget.visible !== false,
  };
}

function parseWidgets(rawWidgets, demoMode) {
  if (!rawWidgets) {
    if (demoMode) return DEFAULT_DEMO_WIDGETS.map(normalizeWidget);

    throw new Error(
      "WIDGETS_JSON or WIDGETS_FILE is required when DEMO_MODE is disabled."
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawWidgets);
  } catch (error) {
    throw new Error(`Widget configuration is not valid JSON: ${error.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error("Widget configuration must contain an array.");
  }

  const widgets = parsed.map(normalizeWidget);
  const ids = new Set();

  for (const widget of widgets) {
    if (ids.has(widget.id)) {
      throw new Error(`Widget configuration contains duplicate id: ${widget.id}`);
    }
    ids.add(widget.id);
  }

  return widgets;
}

function loadConfig(env = process.env, { rawWidgets = readWidgetConfiguration(env), storedSettings, allowEmptyWidgets = false } = {}) {
  const inlineWidgets = String(env.WIDGETS_JSON || "").trim();
  const widgetsFile = inlineWidgets
    ? ""
    : String(env.WIDGETS_FILE || "").trim();
  const deviceWidgetsFile = String(env.DEVICE_WIDGETS_FILE || "").trim() ||
    (widgetsFile ? path.join(path.dirname(widgetsFile), "device-widgets.json") : "");
  const adjacentMetadataFile = widgetsFile ? path.join(path.dirname(widgetsFile), "catalog-metadata.json") : "";
  const deviceMetadataFile = String(env.DEVICE_METADATA_FILE || "").trim() ||
    (adjacentMetadataFile && fs.existsSync(adjacentMetadataFile) ? adjacentMetadataFile : "");
  if (deviceWidgetsFile && widgetsFile && path.resolve(deviceWidgetsFile).toLowerCase() === path.resolve(widgetsFile).toLowerCase()) {
    throw new Error("DEVICE_WIDGETS_FILE must be separate from WIDGETS_FILE.");
  }
  const demoMode = parseBoolean(env.DEMO_MODE, !rawWidgets && (!allowEmptyWidgets || !inlineWidgets && !widgetsFile));
  const parsedWidgets = parseWidgets(rawWidgets || (allowEmptyWidgets && !demoMode ? "[]" : ""), demoMode);
  const widgets = allowEmptyWidgets && demoMode && !parsedWidgets.length ? DEFAULT_DEMO_WIDGETS.map(normalizeWidget) : parsedWidgets;
  const password = readMiddlewarePassword(env, demoMode);
  const port = Number(env.PORT || 3001);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be a valid TCP port.");
  }

  if (!demoMode && (!env.MIDDLEWARE_USER || !password)) {
    throw new Error(
      "MIDDLEWARE_USER and either MIDDLEWARE_PASSWORD or MIDDLEWARE_PASSWORD_FILE are required when DEMO_MODE is disabled."
    );
  }

  const config = {
    port,
    demoMode,
    intervalMs: parseInterval(env.POLL_INTERVAL_MS),
    timeoutMs: parseTimeout(env.MIDDLEWARE_TIMEOUT_MS),
    readBatchSize: parseBoundedInteger(env.READ_BATCH_SIZE, 500, "READ_BATCH_SIZE", 1, 500),
    readBatchDelayMs: parseBoundedInteger(env.READ_BATCH_DELAY_MS, 0, "READ_BATCH_DELAY_MS", 0, 60_000),
    middlewareUrl: String(
      env.MIDDLEWARE_URL || "http://127.0.0.1:3000"
    ).replace(/\/+$/, ""),
    username: String(env.MIDDLEWARE_USER || ""),
    password,
    widgets,
    widgetsFile,
    deviceWidgetsFile,
    deviceMetadataFile,
    // Hop count (such as 1) or address list of the reverse proxy in front, if any.
    trustProxy: String(env.TRUST_PROXY || "").trim(),
    // Firebase service-account key; without it alarm pushes stay off.
    fcmCredentialsFile: String(env.DASHBOARD_FCM_CREDENTIALS_FILE || "").trim(),
    pushAlarmIntervalMs: parseBoundedInteger(env.DASHBOARD_PUSH_ALARM_INTERVAL_MS, 15_000, "DASHBOARD_PUSH_ALARM_INTERVAL_MS", 1_000, 3_600_000),
  };
  config.dashboardSettingsFile = settingsFile(config);
  if (config.dashboardSettingsFile && [widgetsFile, deviceWidgetsFile, deviceMetadataFile].some(file => file && path.resolve(file).toLowerCase() === path.resolve(config.dashboardSettingsFile).toLowerCase())) {
    throw new Error("dashboard-settings.json must be separate from point, device and metadata files.");
  }
  Object.assign(config, storedSettings === undefined
    ? readSavedSettings(config)
    : storedSettings === null ? settingsFromConfig(config) : validateSettings(storedSettings, settingsFromConfig(config)));
  return config;
}

module.exports = {
  DEFAULT_DEMO_WIDGETS,
  loadConfig,
  parseWidgets,
  readWidgetConfiguration,
  deriveWidgetGroup,
  widgetGroup,
};
