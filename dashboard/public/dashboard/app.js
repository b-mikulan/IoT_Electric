const { t, locale, plural } = globalThis.IoTI18n;
const grid = document.querySelector("#widget-grid");
const { widgetGroup, describeWidgetGroup, deriveWidgetGroup } = globalThis.IoTWidgetGrouping;
const template = document.querySelector("#widget-template");
const demoBadge = document.querySelector("#demo-badge");
const emptyState = document.querySelector("#empty-state");
const errorBanner = document.querySelector("#error-banner");
const errorMessage = document.querySelector("#error-message");
const lastSync = document.querySelector("#last-sync");
const connectionDot = document.querySelector("#connection-dot");
const connectionLabel = document.querySelector("#connection-label");
const connectionMode = document.querySelector("#connection-mode");
const connectionStatus = document.querySelector(".page-header-status .connection");
// Live data and the control mode share one header status. Demo pages show the
// amber demo badge instead, which already says controls only simulate.
let controlModeText = "";
const pollInterval = document.querySelector("#poll-interval");
const controlPanel = document.querySelector("#control-panel");
const writeForm = document.querySelector("#write-form");
const writeWidget = document.querySelector("#write-widget");
const writeValue = document.querySelector("#write-value");
const writeValueLabel = document.querySelector("#write-value-label");
const writeSubmit = document.querySelector("#write-submit");
const writeStatus = document.querySelector("#write-status");
const discoveryDialog = document.querySelector("#discovery-dialog");
const discoveryClose = document.querySelector("#discovery-close");
const discoveryForm = document.querySelector("#discovery-form");
const discoveryQuery = document.querySelector("#discovery-query");
const discoverySearch = document.querySelector("#discovery-search");
const discoveryStatus = document.querySelector("#discovery-status");
const discoveryResults = document.querySelector("#discovery-results");
const automaticDiscovery = document.querySelector("#automatic-discovery");
const discoveryAuto = document.querySelector("#discovery-auto");
const discoveryAutoStatus = document.querySelector("#discovery-auto-status");
const discoveryTree = document.querySelector("#discovery-tree");
const treeValuesById = new Map();
const discoveryItemTemplate = document.querySelector("#discovery-item-template");
const visibilityDialog = document.querySelector("#visibility-dialog");
const visibilityClose = document.querySelector("#visibility-close");
const visibilityList = document.querySelector("#visibility-list");
const visibilityStatus = document.querySelector("#visibility-status");
const widgetsClear = document.querySelector("#widgets-clear");
const widgetsClearConfirmation = document.querySelector("#widgets-clear-confirmation");
const widgetsClearMessage = document.querySelector("#widgets-clear-message");
const widgetsClearCancel = document.querySelector("#widgets-clear-cancel");
const widgetsClearConfirm = document.querySelector("#widgets-clear-confirm");
const widgetsClearStatus = document.querySelector("#widgets-clear-status");
const widgetsGroupSelect = document.querySelector("#widgets-group-select");
const widgetsGroupClear = document.querySelector("#widgets-group-clear");
const widgetsGroupRename = document.querySelector("#widgets-group-rename");
const groupRenameDialog = document.querySelector("#group-rename-dialog");
const groupRenameClose = document.querySelector("#group-rename-close");
const groupRenameCancel = document.querySelector("#group-rename-cancel");
const groupRenameForm = document.querySelector("#group-rename-form");
const groupRenameName = document.querySelector("#group-rename-name");
const groupRenameSave = document.querySelector("#group-rename-save");
const groupRenameMessage = document.querySelector("#group-rename-message");
const groupRenameStatus = document.querySelector("#group-rename-status");
const groupClearDialog = document.querySelector("#group-clear-dialog");
const groupClearClose = document.querySelector("#group-clear-close");
const groupClearCancel = document.querySelector("#group-clear-cancel");
const groupClearConfirm = document.querySelector("#group-clear-confirm");
const groupClearMessage = document.querySelector("#group-clear-message");
const groupClearStatus = document.querySelector("#group-clear-status");
const visibilityItemTemplate = document.querySelector("#visibility-item-template");
const settingsDialog = document.querySelector("#settings-dialog");
const settingsClose = document.querySelector("#settings-close");
const settingsCancel = document.querySelector("#settings-cancel");
const settingsForm = document.querySelector("#settings-form");
const settingsTitle = document.querySelector("#settings-title");
const settingsPointField = document.querySelector("#settings-point-field");
const settingsPoint = document.querySelector("#settings-point");
const settingsContext = document.querySelector("#settings-context");
const settingsWriteHint = document.querySelector("#settings-write-hint");
const settingsId = document.querySelector("#settings-id");
const settingsLabel = document.querySelector("#settings-label");
const settingsDescription = document.querySelector("#settings-description");
const settingsGroup = document.querySelector("#settings-group");
const settingsUnit = document.querySelector("#settings-unit");
const settingsPrecision = document.querySelector("#settings-precision");
const settingsWritable = document.querySelector("#settings-writable");
const settingsVisible = document.querySelector("#settings-visible");
const settingsSave = document.querySelector("#settings-save");
const settingsStatus = document.querySelector("#settings-status");
const settingsDelete = document.querySelector("#settings-delete");
const settingsDeleteConfirmation = document.querySelector("#settings-delete-confirmation");
const settingsDeleteMessage = document.querySelector("#settings-delete-message");
const settingsDeleteConfirm = document.querySelector("#settings-delete-confirm");
const settingsDeleteCancel = document.querySelector("#settings-delete-cancel");
const cardSettings = Object.fromEntries([
  "dialog", "title", "close", "form", "label", "label-hint", "room", "new-room-field", "new-room", "new-room-floor",
  "primary", "unit-mode", "unit", "unit-field", "unit-hint", "secondary-mode", "secondary-hint", "secondary-field", "search", "secondary-list",
  "secondary-count", "members-field", "members-title", "members-help", "members-search-label", "members-search", "members-list", "members-count", "members-auto",
  "functions", "reset", "cancel", "save", "status",
  "remove", "remove-confirmation", "remove-message", "remove-confirm", "remove-cancel",
].map((name) => [name, document.querySelector(`#device-settings-${name}`)]));

const roomsUi = Object.fromEntries(["dialog", "close", "form", "name", "floor", "edit-floor", "search", "filter-floor", "create", "list", "status", "count", "editor", "selected", "summary", "rename-form", "rename-name", "rename", "delete", "delete-confirmation", "delete-message", "delete-cancel", "delete-confirm"].map((name) => [name, document.querySelector(`#rooms-${name}`)]));
const floorsUi = Object.fromEntries(["management", "form", "name", "create", "list", "status", "editor", "selected", "rename-form", "rename-name", "rename", "delete", "delete-confirmation", "delete-message", "delete-cancel", "delete-confirm"].map(name => [name, document.querySelector(`#floors-${name}`)]));
const moveUi = Object.fromEntries(["dialog", "close", "form", "floor", "target", "hint", "new-field", "new", "cancel", "save", "summary", "status"].map((name) => [name, document.querySelector(`#device-room-${name}`)]));
const elementsById = new Map();
const configById = new Map();
const visibilityInputsById = new Map();
const latestValuesById = new Map();
const groupsByName = new Map();
const groupByWidgetId = new Map();
let widgetEditingEnabled = false;
let settingsBusy = false;
let settingsDeviceContext = null;
let lastDiscoveryPayload = null;
let updatingWidgets = false;
let automaticDiscoveryRunning = false;
let widgetClearBusy = false;
let groupClearTarget = "";
let groupRenameTarget = "";
let deviceCardView = null;
let deviceMetadata = { metadataById: {}, roomByZone: {} };
let deviceDemoWidgets = [];
let deviceDemoMode = false;
let deviceConnectionStatus = "connecting";
let deviceReadAt = null;
let deviceMetadataRequest = 0;
let deviceMetadataRefreshTimer;
const deviceSettingsByKey = new Map();
let deviceSettingsEnabled = false;
let cardSettingsEnabled = false;
let deviceSettingsWarning = "";
let deviceSettingsRequest = 0;
let cardSettingsContext = null;
let cardSettingsBusy = false;
let storedRooms = [];
let storedFloors = [];
let storedRoomDetails = [];
let selectedFloorId = null;
let storedRoomRules = [];
let selectedRoomName = null;
let roomsBusy = false;
let moveBusy = false;
let moveKeys = [];
let deviceCardsRefreshPending = false;
let generalSettingsView = null;
let editMode = null;
let selectionActive = false;
let discoveryAllowed = false;
let pollingState = { paused: false, active: false };
let deviceCardsFullRefresh = true;
const devicePointUpdates = new Set();
const consoleIssues = new Map();
const failedReadbackIds = new Set();
const consoleIssueLabels = {
  read: "Osvježavanje očitanja nije uspjelo.",
  events: "Veza preglednika s dashboard servisom je prekinuta; pokušavam ponovno.",
  readback: "Provjera odabranih očitanja nije uspjela.",
  "manual-refresh": "Ručno osvježavanje nije uspjelo.",
  startup: "Pokretanje dashboarda nije uspjelo.",
};

function reportConsoleIssue(kind, reason, details = {}) {
  const message = String(reason || "Nepoznata greška.");
  const signature = JSON.stringify([message, details]);
  if (consoleIssues.get(kind) === signature) return;
  consoleIssues.set(kind, signature);
  console[kind === "events" ? "warn" : "error"](`[IoT Electric] ${consoleIssueLabels[kind]}`, {
    timestamp: new Date().toISOString(), source: kind, reason: message,
    lastSuccessfulFullRead: deviceReadAt, configuredPointCount: configById.size,
    pollingPaused: pollingState.paused, ...details,
  });
}

function recoverConsoleIssue(kind, message) {
  if (!consoleIssues.delete(kind)) return;
  console.info(`[IoT Electric] ${message}`, {
    timestamp: new Date().toISOString(), source: kind, lastSuccessfulFullRead: deviceReadAt,
  });
}

function recordReadbackSuccess(payload) {
  if (payload.scope === "partial") {
    if (!failedReadbackIds.size) return;
    for (const id of payload.pointIds || []) failedReadbackIds.delete(id);
    if (failedReadbackIds.size) return;
  } else {
    if (payload.status !== "connected" && payload.status !== "online") return;
    failedReadbackIds.clear();
  }
  recoverConsoleIssue("readback", "Prethodno neuspjela odabrana očitanja ponovno su dohvaćena.");
}

function refreshDeviceCards({ full = true } = {}) {
  if (full) deviceCardsFullRefresh = true;
  if (!deviceCardView || updatingWidgets) return;
  if (deviceCardsRefreshPending) return;
  deviceCardsRefreshPending = true;
  requestAnimationFrame(() => {
    deviceCardsRefreshPending = false;
    renderDeviceCards();
  });
}

function renderDeviceCards() {
  if (!deviceCardView || updatingWidgets) return;
  if (!deviceCardsFullRefresh && typeof deviceCardView.updateValues === "function") {
    const widgets = [...devicePointUpdates].flatMap((id) => {
      const point = latestValuesById.get(id)?.widget;
      return configById.has(id) && point ? [point] : [];
    });
    devicePointUpdates.clear();
    deviceCardView.updateValues({ widgets, status: deviceConnectionStatus, readAt: deviceReadAt });
    return;
  }
  deviceCardsFullRefresh = false;
  devicePointUpdates.clear();
  const widgets = deviceDemoMode && deviceDemoWidgets.length
    ? deviceDemoWidgets
    : [...configById.values()].map((config) => {
      const point = latestValuesById.get(config.id)?.widget;
      return { ...config, writable: config.writable || config.deviceWritable === true,
        ...(point ? { value: point.value, state: point.state, error: point.error, updatedAt: point.updatedAt, readAt: point.readAt } : {}) };
    });
  deviceCardView.update({ widgets, status: deviceConnectionStatus, readAt: deviceReadAt, demo: deviceDemoMode,
    ...deviceMetadata, settingsEnabled: widgetEditingEnabled || deviceSettingsEnabled || cardSettingsEnabled,
    deviceSettings: [...deviceSettingsByKey.values()],
    rooms: storedRooms, roomRules: storedRoomRules, floors: storedFloors, roomDetails: storedRoomDetails, roomEditingEnabled: deviceSettingsEnabled,
    warnings: [...(deviceMetadata.warnings || []), ...(deviceSettingsWarning ? [deviceSettingsWarning] : [])],
  });
  if (roomsUi.dialog.open) renderRoomsList();
  if (moveUi.dialog.open && !moveBusy) renderBulkRoomOptions();
}

function applyDeviceSettings(entries, rooms, roomRules, floors, roomDetails) {
  if (!Array.isArray(entries)) return;
  deviceSettingsByKey.clear();
  for (const entry of entries) if (typeof entry?.key === "string") deviceSettingsByKey.set(entry.key, entry);
  if (Array.isArray(rooms)) storedRooms = [...new Set(rooms.filter((room) => typeof room === "string" && room.trim()))];
  if (Array.isArray(roomRules)) storedRoomRules = roomRules.map((rule) => ({ ...rule }));
  if (Array.isArray(floors)) storedFloors = floors.map(floor => ({ ...floor }));
  if (Array.isArray(roomDetails)) storedRoomDetails = roomDetails.map(room => ({ ...room }));
  deviceSettingsWarning = "";
  refreshDeviceCards();
  if (roomsUi.dialog.open) renderRoomsList();
}

async function refreshSavedDeviceSettings() {
  const request = ++deviceSettingsRequest;
  try {
    const response = await fetch("/api/devices/settings", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(payload.devices)) throw new Error(t(payload.error) || t("Postavke kartica nisu dostupne."));
    if (request !== deviceSettingsRequest) return;
    deviceSettingsEnabled = payload.enabled === true;
    editMode?.refresh();
    applyDeviceSettings(payload.devices, payload.rooms, payload.roomRules, payload.floors, payload.roomDetails);
  } catch {
    if (request !== deviceSettingsRequest) return;
    deviceSettingsWarning = t("Spremljene postavke kartica trenutačno nisu dostupne. Prethodni odabir je sačuvan.");
    refreshDeviceCards();
  }
}

async function refreshDeviceMetadata() {
  const request = ++deviceMetadataRequest;
  try {
    const response = await fetch("/api/devices/metadata", { cache: "no-store" });
    if (!response.ok) throw new Error(t("Opisi uređaja nisu dostupni."));
    const payload = await response.json();
    if (request !== deviceMetadataRequest) return;
    deviceMetadata = { metadataById: payload.metadataById || {}, roomByZone: payload.roomByZone || {}, warnings: (payload.warnings || []).map((warning) => t(warning)) };
    deviceDemoWidgets = deviceDemoMode && Array.isArray(payload.demoWidgets) ? payload.demoWidgets : [];
  } catch {
    if (request !== deviceMetadataRequest) return;
    deviceMetadata = { ...deviceMetadata, warnings: [t("Opisi uređaja trenutačno nisu dostupni.")] };
  }
  refreshDeviceCards();
}

function scheduleDeviceMetadataRefresh() {
  clearTimeout(deviceMetadataRefreshTimer);
  deviceMetadataRefreshTimer = setTimeout(() => void refreshDeviceMetadata(), 150);
}

// shortcut: every open admin tab reads the alarm list every 5 minutes; move to a shared server cache if many admins keep the page open.
const ALARM_CHECK_MS = 5 * 60_000;
async function checkAlarms() {
  const sidebar = globalThis.IoTSidebar;
  if (!sidebar || document.hidden) return;
  try {
    const response = await fetch("/api/alarms/query", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(payload.rows)) throw new Error("Alarm list unavailable.");
    const count = payload.rows.length;
    sidebar.setAlarm(count ? `${count}${payload.moreDataAvailable === true ? "+" : ""}` : null);
  } catch {
    // The lamp only reports a known count; the alarm page shows read errors.
    sidebar.setAlarm(null);
  }
}

function startAlarmChecks() {
  void checkAlarms();
  setInterval(() => void checkAlarms(), ALARM_CHECK_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void checkAlarms(); });
}

async function writeDeviceCommand({ widgetId, value }) {
  const response = await fetch("/api/devices/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ widgetId, value }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(t(payload.error) || t`Upis nije uspio (${response.status}).`);
  if (payload.success !== true || payload.id !== widgetId) {
    throw new Error(t("Nije primljena valjana potvrda upisa. Provjeri očitanje prije ponovnog pokušaja."));
  }
  return payload;
}

async function refreshDeviceScope(target) {
  try {
    const response = await fetch("/api/dashboard/refresh-scope", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(target),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(t(payload.error) || t`Osvježavanje nije uspjelo (HTTP ${response.status}).`);
    if (payload.scope !== target.scope || payload.id !== target.id || !Number.isFinite(Date.parse(payload.readAt))
      || !Number.isInteger(payload.pointCount) || payload.pointCount < 1 || !Number.isInteger(payload.errorCount)) {
      throw new Error(t("Nije primljena valjana potvrda osvježavanja."));
    }
    recoverConsoleIssue("manual-refresh", "Ručno osvježavanje ponovno radi.");
    return payload;
  } catch (error) {
    reportConsoleIssue("manual-refresh", error.message, target);
    throw error;
  }
}

// Colours are token names (styles.css), so the icons follow the light or dark theme.
function visualForUnit(unit = "") {
  const normalized = unit.trim().toLowerCase();

  if (normalized.includes("°c") || normalized === "c") {
    return { icon: "🌡", color: "var(--tone-rust)", soft: "var(--tone-rust-tint)" };
  }
  if (normalized === "%" || normalized.includes("rh")) {
    return { icon: "💧", color: "var(--tone-teal)", soft: "var(--tone-teal-tint)" };
  }
  if (normalized.includes("kw") || normalized.includes("w")) {
    return { icon: "⚡", color: "var(--tone-ochre)", soft: "var(--tone-ochre-tint)" };
  }
  if (normalized.includes("v") || normalized.includes("a")) {
    return { icon: "⌁", color: "var(--tone-violet)", soft: "var(--tone-violet-tint)" };
  }

  return { icon: "●", color: "var(--tone-neutral)", soft: "var(--tone-neutral-tint)" };
}

function widgetGroupName(widget) {
  return widgetGroup(widget);
}

// Only names the dashboard makes up are translated, never a folder's or a user's own.
function headingLabel({ kind, label }) {
  return kind === "zone" || kind === "folder" && label === "PLC vrijednosti" ? t(label) : label;
}

// The server saves this text for a point without a description of its own.
function descriptionLabel(description) {
  return description === "PLC vrijednost" ? t("PLC vrijednost") : description;
}

function placeWidgetInGroup(widget, column) {
  const name = widgetGroupName(widget);
  const heading = describeWidgetGroup(widget);
  let group = groupsByName.get(name);
  if (!group) {
    const section = document.createElement("details");
    section.className = "widget-group";
    section.open = true;
    const summary = document.createElement("summary");
    summary.className = "widget-group-summary";
    const title = document.createElement("h2");
    title.className = "widget-group-title";
    title.textContent = headingLabel(heading);
    const copy = document.createElement("div");
    copy.className = "widget-group-copy";
    const context = document.createElement("span");
    context.className = "widget-group-context";
    context.textContent = heading.context;
    context.hidden = !heading.context;
    copy.append(title, context);
    copy.title = name === heading.label ? headingLabel(heading) : name;
    const count = document.createElement("span");
    count.className = "widget-group-count";
    const actions = document.createElement("div");
    actions.className = "widget-group-actions";
    const rename = document.createElement("button");
    rename.type = "button";
    rename.className = "btn-flat";
    rename.textContent = t("Preimenuj");
    rename.hidden = !widgetEditingEnabled;
    rename.setAttribute("aria-label", t`Preimenuj grupu ${headingLabel(heading)}`);
    rename.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openGroupRenameDialog(name);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn-flat danger-action widget-group-delete";
    remove.textContent = t("Obriši grupu");
    remove.hidden = !widgetEditingEnabled;
    remove.setAttribute("aria-label", t`Obriši grupu ${headingLabel(heading)}`);
    remove.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openGroupClearDialog(name);
    });
    actions.append(rename, remove);
    summary.append(copy, count, actions);
    const body = document.createElement("div");
    body.className = "widget-group-body";
    const cards = document.createElement("div");
    cards.className = "row widget-group-grid";
    body.appendChild(cards);
    section.append(summary, body);
    grid.appendChild(section);
    group = { section, cards, count, remove, rename, heading };
    groupsByName.set(name, group);
  }
  if (column.parentElement !== group.cards) group.cards.appendChild(column);
  groupByWidgetId.set(widget.id, name);
}

function updateGroups() {
  if (updatingWidgets) return;
  const counts = new Map();
  for (const widget of configById.values()) {
    const name = widgetGroupName(widget);
    const count = counts.get(name) || { total: 0, visible: 0, heading: describeWidgetGroup(widget) };
    count.total += 1;
    if (widget.visible !== false) count.visible += 1;
    counts.set(name, count);
  }
  for (const [name, group] of groupsByName) {
    const count = counts.get(name);
    if (!count) {
      group.section.remove();
      groupsByName.delete(name);
    } else {
      group.section.hidden = count.visible === 0;
      group.count.textContent = t`Točke: ${count.visible}${count.visible === count.total ? "" : ` / ${count.total}`}`;
    }
  }
  const selection = widgetsGroupSelect.value;
  widgetsGroupSelect.replaceChildren(new Option(t("Odaberi grupu"), ""));
  [...counts.entries()].sort(([left], [right]) => left.localeCompare(right, "hr")).forEach(([name, count], index) => {
    const group = groupsByName.get(name);
    if (grid && group && grid.children[index] !== group.section) grid.insertBefore(group.section, grid.children[index] || null);
    const heading = [headingLabel(count.heading), count.heading.context].filter(Boolean).join(" · ");
    widgetsGroupSelect.add(new Option(`${heading} (${counts.get(name).total})`, name));
  });
  widgetsGroupSelect.value = counts.has(selection) ? selection : "";
}

function updateClearButton() {
  widgetsClear.disabled = widgetClearBusy || automaticDiscoveryRunning || configById.size === 0;
  widgetsClearConfirm.disabled = widgetsClear.disabled;
  widgetsClear.title = automaticDiscoveryRunning ? t("Pričekaj završetak automatskog dodavanja.") : "";
  if (configById.size === 0 && !widgetClearBusy) widgetsClearConfirmation.hidden = true;
  if (!widgetsClearConfirmation.hidden && !widgetClearBusy) widgetsClearMessage.textContent = t`Obrisati sve widgete s dashboarda (${configById.size})?`;
  widgetsGroupSelect.disabled = widgetClearBusy || automaticDiscoveryRunning;
  widgetsGroupClear.disabled = widgetClearBusy || automaticDiscoveryRunning || !widgetsGroupSelect.value;
  widgetsGroupRename.disabled = widgetsGroupClear.disabled;
  for (const group of groupsByName.values()) {
    group.remove.disabled = widgetClearBusy || automaticDiscoveryRunning;
    group.rename.disabled = group.remove.disabled;
  }
  if (groupClearDialog.open) {
    const count = [...configById.values()].filter((widget) => widgetGroupName(widget) === groupClearTarget).length;
    groupClearMessage.textContent = count > 0 ? t`Obrisati grupu „${groupClearTarget}” i sve njezine widgete (${count})?` : t("Grupa više nema widgeta.");
    groupClearConfirm.disabled = widgetClearBusy || automaticDiscoveryRunning || count === 0;
  }
  if (groupRenameDialog.open) {
    const count = [...configById.values()].filter((widget) => widgetGroupName(widget) === groupRenameTarget).length;
    groupRenameMessage.textContent = count > 0 ? t`Grupa „${groupRenameTarget}” · widgeta: ${count}` : t("Grupa više nije dostupna. Zatvori dijalog i odaberi grupu ponovno.");
    groupRenameSave.disabled = widgetClearBusy || automaticDiscoveryRunning || count === 0;
  }
}

function createWidget(widget) {
  if (configById.has(widget.id)) return;
  // The separate technical page owns individual point cards. The dashboard
  // retains only their configuration and readings for the device cards.
  if (!grid || !template) {
    configById.set(widget.id, widget);
    return;
  }

  const fragment = template.content.cloneNode(true);
  const column = fragment.querySelector(".widget-column");
  const card = fragment.querySelector(".widget-card");
  const icon = fragment.querySelector(".widget-icon");
  const settingsButton = fragment.querySelector(".widget-settings-button");
  const visual = visualForUnit(widget.unit);

  card.dataset.widgetId = widget.id;
  card.style.setProperty("--widget-color", visual.color);
  card.style.setProperty("--widget-soft", visual.soft);
  icon.textContent = visual.icon;
  fragment.querySelector(".widget-label").textContent = widget.label;
  fragment.querySelector(".widget-description").textContent = descriptionLabel(widget.description);
  fragment.querySelector(".widget-unit").textContent = widget.unit;
  column.hidden = widget.visible === false;
  settingsButton.hidden = !widgetEditingEnabled;
  settingsButton.setAttribute("aria-label", t`Uredi ${widget.label}`);
  settingsButton.addEventListener("click", () => openSettingsDialog(widget.id));

  placeWidgetInGroup(widget, column);
  elementsById.set(widget.id, column);
  configById.set(widget.id, widget);
}

function syncWriteOption(widget) {
  if (!writeWidget) return;
  let option = [...writeWidget.options].find(
    (candidate) => candidate.value === widget.id
  );
  if (widget.writable !== true) {
    const wasSelected = writeWidget.value === widget.id;
    option?.remove();
    if (wasSelected) configureWriteValueInput({ clear: true });
    updateWritePanel();
    return;
  }

  if (!option) {
    option = document.createElement("option");
    option.value = widget.id;
    writeWidget.appendChild(option);
  }
  option.textContent = widget.label;
  option.hidden = widget.visible === false;
  updateWritePanel();
}

function updateWritePanel() {
  if (!writeWidget || !controlPanel) return;
  const hasVisibleWritableWidget = [...writeWidget.options]
    .slice(1)
    .some((option) => !option.hidden);
  controlPanel.hidden = !hasVisibleWritableWidget;
}

function selectedWriteValueKind() {
  const current = latestValuesById.get(writeWidget.value)?.widget?.value;
  if (typeof current === "number") return "number";
  if (typeof current === "boolean") return "boolean";
  return "string";
}

function configureWriteValueInput({ clear = false } = {}) {
  if (!writeWidget || !writeValue) return;
  const hasSelection = configById.has(writeWidget.value);
  const kind = hasSelection ? selectedWriteValueKind() : "string";

  if (clear) writeValue.value = "";
  writeValue.setCustomValidity("");
  writeValue.dataset.valueKind = kind;
  writeValue.type = kind === "number" ? "number" : "text";
  writeValue.toggleAttribute("step", kind === "number");
  if (kind === "number") writeValue.step = "any";
  writeValue.inputMode = kind === "number" ? "decimal" : "text";
  writeValueLabel.textContent = kind === "string" ? t("Novi tekst") : t("Nova vrijednost");
  writeValue.placeholder = !hasSelection
    ? t("Najprije odaberi widget")
    : kind === "number"
      ? t("Upiši broj")
      : kind === "boolean"
        ? t("Upiši true ili false")
        : t("Upiši tekst");
}

function parseWriteValue() {
  const kind = writeValue.dataset.valueKind || "string";
  const rawValue = writeValue.value;

  if (kind === "number") {
    const numberValue = Number(rawValue);
    return Number.isFinite(numberValue)
      ? { valid: true, value: numberValue }
      : { valid: false, message: t("Upiši valjani broj.") };
  }

  if (kind === "boolean") {
    const booleanValue = rawValue.trim().toLowerCase();
    if (booleanValue === "true") return { valid: true, value: true };
    if (booleanValue === "false") return { valid: true, value: false };
    return { valid: false, message: t("Upiši true ili false.") };
  }

  return { valid: true, value: rawValue };
}

function updateEmptyState() {
  if (updatingWidgets) return;
  updateGroups();
  updateClearButton();
  if (emptyState) emptyState.hidden = [...configById.values()].some(
    (widget) => widget.visible !== false
  );
  refreshDeviceCards();
}

function setWidgetVisibility(id, visible) {
  const widget = configById.get(id);
  const column = elementsById.get(id);
  if (!widget) return;

  widget.visible = visible;
  if (column) column.hidden = !visible;
  const input = visibilityInputsById.get(id);
  if (input) input.checked = visible;

  const writeOption = [...(writeWidget?.options || [])].find(
    (option) => option.value === id
  );
  if (writeOption) {
    writeOption.hidden = !visible;
    if (!visible && writeWidget.value === id) {
      writeWidget.value = "";
      configureWriteValueInput({ clear: true });
    }
  }

  updateWritePanel();
  updateEmptyState();
}

function showVisibilityStatus(message, state = "") {
  visibilityStatus.className = `discovery-status${state ? ` is-${state}` : ""}`;
  visibilityStatus.textContent = message;
}

async function saveWidgetVisibility(widget, input) {
  const visible = input.checked;
  input.disabled = true;
  showVisibilityStatus(t`Spremam prikaz za „${widget.label}”…`);

  try {
    const response = await fetch("/api/widgets/visibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: widget.id, visible }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(t(payload.error) || t`Promjena prikaza nije uspjela (${response.status}).`);
    }

    setWidgetVisibility(widget.id, payload.visible === true);
    showVisibilityStatus(t("Prikaz dashboarda je spremljen."), "success");
  } catch (error) {
    input.checked = !visible;
    showVisibilityStatus(error.message || t("Promjena prikaza nije uspjela."), "error");
  } finally {
    input.disabled = false;
  }
}

function addVisibilityControl(widget) {
  if (!visibilityDialog.open) return;
  const existingInput = visibilityInputsById.get(widget.id);
  if (existingInput) {
    const item = existingInput.closest(".visibility-item");
    item.querySelector(".visibility-name").textContent = widget.label;
    existingInput.checked = widget.visible !== false;
    existingInput.setAttribute("aria-label", t`Prikaži ${widget.label}`);
    return;
  }

  const fragment = visibilityItemTemplate.content.cloneNode(true);
  const item = fragment.querySelector(".visibility-item");
  const input = fragment.querySelector(".visibility-checkbox");
  item.dataset.widgetId = widget.id;
  fragment.querySelector(".visibility-name").textContent = widget.label;
  fragment.querySelector(".visibility-id").textContent = widget.id;
  input.checked = widget.visible !== false;
  input.setAttribute("aria-label", t`Prikaži ${widget.label}`);
  input.addEventListener("change", () => {
    void saveWidgetVisibility(widget, input);
  });

  visibilityList.appendChild(fragment);
  visibilityInputsById.set(widget.id, input);
}

function applyConfiguredWidget(widget) {
  if (!widget || typeof widget.id !== "string") return;
  updateTreeValue(widget.id, true);

  const current = configById.get(widget.id);
  if (!current) {
    createWidget(widget);
    syncWriteOption(widget);
    addVisibilityControl(widget);
    updateEmptyState();
    refreshDiscoveryItems();
    return;
  }

  const previousGroup = widgetGroupName(current);
  Object.assign(current, widget);
  if (settingsDialog.open && settingsId.value === current.id && widgetGroupName(current) !== previousGroup) {
    if (settingsGroup.value.trim() === previousGroup) settingsGroup.value = widgetGroupName(current);
    else showSettingsStatus(t`Grupa je u međuvremenu preimenovana u „${widgetGroupName(current)}”. Spremanje će primijeniti naziv koji si upisao.`, "error");
  }
  const column = elementsById.get(widget.id);
  if (column) {
    placeWidgetInGroup(current, column);
    const card = column.querySelector(".widget-card");
    const visual = visualForUnit(current.unit);
    card.style.setProperty("--widget-color", visual.color);
    card.style.setProperty("--widget-soft", visual.soft);
    column.querySelector(".widget-icon").textContent = visual.icon;
    column.querySelector(".widget-label").textContent = current.label;
    column.querySelector(".widget-description").textContent = descriptionLabel(current.description);
    column.querySelector(".widget-unit").textContent = current.unit;
    column
      .querySelector(".widget-settings-button")
      .setAttribute("aria-label", t`Uredi ${current.label}`);
  }

  syncWriteOption(current);
  addVisibilityControl(current);
  setWidgetVisibility(current.id, current.visible !== false);

  const latest = latestValuesById.get(current.id);
  if (latest) updateWidget(latest.widget, latest.syncedAt);
  refreshDiscoveryItems();
}

function removeConfiguredWidget(id) {
  updateTreeValue(id, false);
  elementsById.get(id)?.remove();
  elementsById.delete(id);
  configById.delete(id);
  groupByWidgetId.delete(id);
  if (configById.size === 0) showStatus({ state: "idle" });
  latestValuesById.delete(id);
  visibilityInputsById.get(id)?.closest(".visibility-item")?.remove();
  visibilityInputsById.delete(id);
  const wasSelected = writeWidget?.value === id;
  [...(writeWidget?.options || [])].find((option) => option.value === id)?.remove();
  if (wasSelected) configureWriteValueInput({ clear: true });
  if (settingsDialog.open && settingsId.value === id) settingsDialog.close();
  updateWritePanel();
  updateEmptyState();
  refreshDiscoveryItems();
}

function reconcileSnapshot(payload) {
  const widgets = Array.isArray(payload.widgets) ? payload.widgets : [];
  const ids = new Set(widgets.map((widget) => widget.id));
  removeConfiguredWidgets([...configById.keys()].filter((id) => !ids.has(id)));
  applyConfiguredWidgets(widgets);
  applyPayload(payload);
}

function formatValue(value, precision) {
  if (value === null || value === undefined || value === "") return "—";

  const numeric = Number(value);
  if (Number.isFinite(numeric) && String(value).trim() !== "") {
    const decimals = precision ?? (Number.isInteger(numeric) ? 0 : 2);
    return new Intl.NumberFormat(locale, {
      maximumFractionDigits: decimals,
      minimumFractionDigits: decimals,
    }).format(numeric);
  }

  return String(value);
}

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "—";

  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function updateWidget(widget, syncedAt) {
  latestValuesById.set(widget.id, { widget: { ...widget }, syncedAt });
  devicePointUpdates.add(widget.id);
  const column = elementsById.get(widget.id);
  if (!column) return;

  const config = configById.get(widget.id) || {};
  const card = column.querySelector(".widget-card");
  const state = column.querySelector(".widget-state");

  const valueElement = column.querySelector(".widget-value");
  const formattedValue = formatValue(widget.value, config.precision);
  const numericValue = Number(widget.value);
  const isTextValue =
    widget.value !== null &&
    widget.value !== undefined &&
    String(widget.value).trim() !== "" &&
    !Number.isFinite(numericValue);

  valueElement.textContent = formattedValue;
  valueElement.title = formattedValue === "—" ? "" : formattedValue;
  valueElement.classList.toggle("is-text", isTextValue);
  column
    .querySelector(".widget-reading")
    .classList.toggle("has-text-value", isTextValue);
  if (writeWidget.value === widget.id) configureWriteValueInput();
  const changedAt = Object.hasOwn(widget, "updatedAt")
    ? widget.updatedAt
    : syncedAt;
  const widgetTime = column.querySelector(".widget-time");
  widgetTime.textContent = t`Promjena: ${formatTime(changedAt)}`;
  widgetTime.title = t("Vrijeme kada je dashboard zadnji put uočio promjenu vrijednosti.");

  const pointStatus = widgetPointStatus(widget);
  card.classList.toggle("has-error", pointStatus.kind === "error");
  state.classList.toggle("is-error", pointStatus.kind === "error");
  state.classList.toggle("is-warning", pointStatus.kind === "warning");
  state.classList.toggle("is-current", pointStatus.kind === "current");
  state.textContent = pointStatus.text;

  card.classList.remove("is-updated");
  requestAnimationFrame(() => card.classList.add("is-updated"));
}

// EWS point states: 0 normal, 1 uncertain, 2 forced, 3 offline, 4 error (same labels as the device cards).
function widgetPointStatus(widget) {
  if (widget.error) return { kind: "error", text: t(widget.error) };
  const state = widget.state;
  if (state === null || state === undefined || state === "" || state === "ok" || String(state) === "0") return { kind: "current", text: t("Aktualno") };
  const known = { 1: ["warning", t("Nesigurno očitanje")], 2: ["warning", t("Forsirano")], 3: ["error", t("Izvan mreže")], 4: ["error", t("Greška")] }[String(state)];
  return known ? { kind: known[0], text: known[1] } : { kind: "warning", text: t("Stanje nije poznato") };
}

function showStatus(status = {}) {
  const state =
    typeof status === "string"
      ? status
      : status.state || status.status || "connecting";
  deviceConnectionStatus = state;
  const isOnline = state === "connected" || state === "online";
  const isOffline = state === "error" || state === "offline";
  const isEmpty = state === "idle" && configById.size === 0;

  connectionDot.className = `connection-dot ${
    isOffline ? "is-offline" : pollingState.paused ? "is-paused" : isOnline ? "is-online" : isEmpty ? "" : "is-connecting"
  }`;
  connectionLabel.textContent = !isOffline && pollingState.paused ? t("Osvježavanje pauzirano") : isOnline
    ? t("Podaci uživo")
    : isOffline
      ? t("Veza prekinuta")
      : isEmpty ? t("Nema konfiguriranih točaka") : t("Povezivanje…");
  connectionMode.textContent = controlModeText;
  connectionMode.hidden = !controlModeText || isOffline || isEmpty;

  if (isEmpty) lastSync.textContent = t("Dodaj vrijednost kroz pretragu za početak praćenja");

  errorBanner.hidden = !isOffline;
  if (isOffline) {
    errorMessage.textContent =
      t(status.error) || t(status.message) || t("Servis će pokušati ponovno.");
    // Polling-state notifications can redraw this status without a new error.
    if (state === "error" && (status.error || status.message)) {
      reportConsoleIssue("read", status.error || status.message, { scope: "all", endpoint: "/api/values/read", requestFrom: "dashboard backend" });
    }
  } else if (isOnline && status.scope !== "partial") {
    recoverConsoleIssue("read", "Osvježavanje očitanja ponovno radi.");
  }
  refreshDeviceCards({ full: false });
}

function applyPayload(payload = {}) {
  const widgets = payload.widgets || payload.changed || [];
  for (const widget of widgets) updateWidget(widget, payload.readAt || payload.syncedAt);

  const syncTime = payload.syncedAt || payload.lastSync;
  if (syncTime && payload.scope !== "partial") {
    deviceReadAt = syncTime;
    // The app's one-line header has room for the time only; screen readers still hear what it is.
    if (document.documentElement?.dataset?.app === "mobile") {
      const label = document.createElement("span");
      label.className = "visually-hidden";
      label.textContent = t("Zadnja uspješna provjera: ");
      lastSync.replaceChildren(label, formatTime(syncTime));
    } else lastSync.textContent = t`Zadnja uspješna provjera: ${formatTime(syncTime)}`;
  }
  if (payload.status) showStatus(payload);
  refreshDeviceCards({ full: false });
}

function setupWriteControls(widgets) {
  if (!controlPanel) return;
  controlPanel.hidden = true;
  widgets.forEach(syncWriteOption);
}

function setupVisibilityControls(widgets) {
  visibilityList.replaceChildren();
  visibilityInputsById.clear();
  widgets.forEach(addVisibilityControl);
}

function setDiscoveryBusy(busy) {
  discoveryQuery.disabled = busy;
  discoverySearch.disabled = busy;
  discoverySearch.classList.toggle("is-loading", busy);
}

function showDiscoveryStatus(message, state = "") {
  discoveryStatus.className = `discovery-status${state ? ` is-${state}` : ""}`;
  discoveryStatus.textContent = message;
}

async function addDiscoveredWidget(item, button) {
  button.disabled = true;
  button.textContent = t("Dodajem…");

  try {
    const response = await fetch("/api/widgets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(t(payload.error) || t`Dodavanje nije uspjelo (${response.status}).`);
    }

    applyConfiguredWidget(payload.widget);
    item.alreadyAdded = true;
    button.textContent = t("Dodano");
    showDiscoveryStatus(t`„${item.name}” je dodan u widgets.json i na dashboard.`, "success");
  } catch (error) {
    button.disabled = false;
    button.textContent = t("Dodaj");
    showDiscoveryStatus(error.message || t("Dodavanje widgeta nije uspjelo."), "error");
  }
}

const discoveryContainerButtons = new Set();

function updateDiscoveryContainerButtons() {
  for (const button of discoveryContainerButtons) {
    button.disabled = automaticDiscoveryRunning || widgetClearBusy || !widgetEditingEnabled;
  }
}

function renderDiscoveryItems(payload) {
  lastDiscoveryPayload = payload;
  discoveryResults.replaceChildren();
  discoveryContainerButtons.clear();
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "discovery-empty";
    empty.textContent = t("Nema pronađenih containera ili vrijednosti za ovaj ID.");
    discoveryResults.appendChild(empty);
    return;
  }

  for (const item of items) {
    if (item.kind === "value") item.alreadyAdded = configById.has(item.id);
    const fragment = discoveryItemTemplate.content.cloneNode(true);
    const article = fragment.querySelector(".discovery-item");
    const kind = fragment.querySelector(".discovery-kind");
    const action = fragment.querySelector(".discovery-action");

    article.dataset.objectId = item.id;
    kind.textContent = item.kind === "container" ? t("Container") : t("Vrijednost");
    kind.classList.toggle("is-value", item.kind === "value");
    fragment.querySelector(".discovery-name").textContent = item.name;
    fragment.querySelector(".discovery-id").textContent = item.id;

    const details = [
      item.description,
      item.type,
      item.unit,
      item.controllerWritable ? t("Kontroler podržava upis") : "",
    ]
      .filter(Boolean)
      .join(" · ");
    fragment.querySelector(".discovery-item-description").textContent = details;

    if (item.kind === "container") {
      action.textContent = t("Otvori");
      action.addEventListener("click", () => {
        discoveryQuery.value = item.id;
        discoveryForm.requestSubmit();
      });
      if (widgetEditingEnabled && payload.canAdd === true) {
        const actions = document.createElement("div");
        actions.className = "discovery-item-actions";
        const scan = document.createElement("button");
        scan.type = "button";
        scan.className = "discovery-action btn-small waves-effect";
        scan.textContent = t("Automatski dodaj iz ove mape");
        scan.title = t`Dodaj vrijednosti iz mape „${item.name}” i svih podmapa (${item.id}).`;
        scan.addEventListener("click", () => startAutomaticDiscovery(item.id));
        discoveryContainerButtons.add(scan);
        actions.append(action, scan);
        article.appendChild(actions);
      }
    } else if (item.alreadyAdded) {
      action.textContent = t("Već dodano");
      action.disabled = true;
    } else if (!widgetEditingEnabled || payload.canAdd !== true) {
      action.textContent = t("Samo pregled");
      action.disabled = true;
      action.title = t("Za spremanje je potreban zapisivi WIDGETS_FILE.");
    } else {
      action.textContent = t("Dodaj");
      action.addEventListener("click", () => addDiscoveredWidget(item, action));
    }

    discoveryResults.appendChild(fragment);
  }
  updateDiscoveryContainerButtons();
}

function refreshDiscoveryItems() {
  if (updatingWidgets) return;
  if (lastDiscoveryPayload && discoveryDialog.open) renderDiscoveryItems(lastDiscoveryPayload);
}

async function searchObjects() {
  setDiscoveryBusy(true);
  lastDiscoveryPayload = null;
  discoveryResults.replaceChildren();
  showDiscoveryStatus(t("Dohvaćam objekte iz middlewarea…"));

  try {
    const response = await fetch("/api/discovery/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: discoveryQuery.value.trim() }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(t(payload.error) || t`Pretraga nije uspjela (${response.status}).`);
    }

    renderDiscoveryItems(payload);
    const suffix = payload.truncated ? t(" Prikazano je prvih 500 rezultata.") : "";
    const discoveryErrors = Array.isArray(payload.errors) ? payload.errors : [];
    if (discoveryErrors.length > 0 && payload.items.length === 0) {
      showDiscoveryStatus(t(discoveryErrors[0].message), "error");
    } else {
      showDiscoveryStatus(
        t`Pronađeno: ${payload.items.length}.${suffix}`,
        payload.items.length > 0 ? "success" : ""
      );
    }
  } catch (error) {
    showDiscoveryStatus(error.message || t("Pretraga objekata nije uspjela."), "error");
  } finally {
    setDiscoveryBusy(false);
  }
}

function applyConfiguredWidgets(widgets, groupRename = null) {
  const previousGroup = groupsByName.get(groupRename?.from);
  const previousOpen = previousGroup?.section.open;
  const selectedGroupRenamed = previousGroup && widgetsGroupSelect.value === groupRename.from;
  updatingWidgets = true;
  try {
    widgets.forEach(applyConfiguredWidget);
  } finally {
    updatingWidgets = false;
    if (previousOpen !== undefined && groupRename.from !== groupRename.to) {
      const renamedGroup = groupsByName.get(groupRename.to);
      if (renamedGroup) renamedGroup.section.open = previousOpen;
    }
    updateEmptyState();
    if (selectedGroupRenamed) {
      widgetsGroupSelect.value = groupRename.to;
      updateClearButton();
    }
    refreshDiscoveryItems();
    scheduleDeviceMetadataRefresh();
  }
}

function updateTreeValue(id, added) {
  const badge = treeValuesById.get(id);
  if (badge) badge.textContent = added ? t("Na dashboardu") : t("Nije na dashboardu");
}

function renderDiscoveryTree(nodes) {
  discoveryTree.replaceChildren();
  treeValuesById.clear();
  const childLists = new Map();
  const fragment = document.createDocumentFragment();
  // The scan returns parents before their children, so even deep trees need no recursion.
  for (const node of nodes) {
    const entry = document.createElement("li");
    if (node.kind === "container") {
      const folder = document.createElement("details");
      folder.open = node.parentId === null || Boolean(node.error);
      const title = document.createElement("summary");
      title.textContent = `📁 ${node.name}${node.error ? " ⚠" : ""}`;
      title.title = node.id || "EWS root";
      const children = document.createElement("ul");
      folder.appendChild(title);
      if (node.error) {
        const warning = document.createElement("p");
        warning.className = "tree-warning";
        warning.textContent = t`Nije u potpunosti pročitano: ${t(node.error)}`;
        folder.appendChild(warning);
      }
      folder.appendChild(children);
      entry.appendChild(folder);
      childLists.set(node.id, children);
    } else {
      entry.className = "tree-value";
      const title = document.createElement("span");
      title.textContent = `◇ ${node.name}${node.unit ? ` (${node.unit})` : ""}`;
      const badge = document.createElement("span");
      badge.className = "tree-added";
      treeValuesById.set(node.id, badge);
      updateTreeValue(node.id, configById.has(node.id));
      const id = document.createElement("span");
      id.className = "tree-id";
      id.textContent = node.id;
      entry.append(title, badge, id);
    }
    if (node.parentId === null) {
      const root = document.createElement("ul");
      root.appendChild(entry);
      fragment.appendChild(root);
    } else {
      childLists.get(node.parentId)?.appendChild(entry);
    }
  }
  discoveryTree.appendChild(fragment);
  discoveryTree.hidden = false;
}

function showAutomaticDiscovery(payload) {
  const warningCount = payload.failedBranches || 0;
  automaticDiscoveryRunning = payload.state === "running";
  discoveryAuto.disabled = automaticDiscoveryRunning || widgetClearBusy || !widgetEditingEnabled;
  updateDiscoveryContainerButtons();
  updateClearButton();
  discoveryAuto.textContent = automaticDiscoveryRunning ? t("Automatsko dodavanje u tijeku…") : t("Automatski dodaj sve vrijednosti");
  discoveryAutoStatus.className = `discovery-status${payload.state === "error" ? " is-error" : warningCount > 0 ? " is-warning" : payload.state === "done" ? " is-success" : ""}`;
  if (automaticDiscoveryRunning) {
    discoveryTree.hidden = true;
    discoveryAutoStatus.textContent = payload.phase === "saving"
      ? t`Spremam pronađene vrijednosti: ${payload.found}.`
      : t`Pregledano mapa: ${payload.containers}. Pronađeno vrijednosti: ${payload.found}. Preostalo mapa: ${payload.pending}.`;
    if (warningCount > 0) discoveryAutoStatus.textContent += t` Grane s upozorenjem: ${warningCount}.`;
  } else if (payload.state === "done") {
    if (Array.isArray(payload.tree)) renderDiscoveryTree(payload.tree);
    discoveryAutoStatus.textContent = t`Dodano: ${payload.added}. Već postojeće: ${payload.skipped}. Pregledano mapa: ${payload.containers}.`;
    if (warningCount > 0) discoveryAutoStatus.textContent += t` Grane s upozorenjem: ${warningCount}. Otvori označene mape u stablu za detalje.`;
  } else if (payload.state === "error") {
    discoveryAutoStatus.textContent = t(payload.error);
  }
  if (payload.containerId) discoveryAutoStatus.textContent += t` Početna mapa: ${payload.containerId}.`;
}

async function startAutomaticDiscovery(containerId = "") {
  if (automaticDiscoveryRunning || widgetClearBusy || !widgetEditingEnabled) return;
  showAutomaticDiscovery({ state: "running", containerId, containers: 0, found: 0, pending: 1 });
  try {
    const response = await fetch("/api/discovery/auto", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ containerId }),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 409 && payload.code === "DISCOVERY_IN_PROGRESS") {
      const statusResponse = await fetch("/api/discovery/auto", { cache: "no-store" });
      if (!statusResponse.ok) throw new Error(t("Status automatskog dodavanja nije dostupan."));
      showAutomaticDiscovery(await statusResponse.json());
    } else if (!response.ok) {
      throw new Error(t(payload.error) || t("Automatsko dodavanje nije uspjelo."));
    }
    // Progress and completion arrive through SSE, including after reconnecting.
  } catch (error) {
    showAutomaticDiscovery({ state: "error", containerId, error: error.message });
  }
}

discoveryAuto.addEventListener("click", () => startAutomaticDiscovery());

function openDiscoveryDialog() {
  discoveryDialog.showModal();
  requestAnimationFrame(() => discoveryQuery.focus());
}

discoveryClose.addEventListener("click", () => discoveryDialog.close());
discoveryDialog.addEventListener("click", (event) => {
  if (event.target === discoveryDialog) discoveryDialog.close();
});
discoveryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void searchObjects();
});

function openVisibilityDialog() {
  showVisibilityStatus("");
  if (!widgetClearBusy) {
    widgetsClearConfirmation.hidden = true;
    widgetsClearStatus.textContent = "";
  }
  updateClearButton();
  visibilityDialog.showModal();
  setupVisibilityControls([...configById.values()]);
}

visibilityDialog.addEventListener("close", () => {
  visibilityList.replaceChildren();
  visibilityInputsById.clear();
});

visibilityClose.addEventListener("click", () => { if (!widgetClearBusy) visibilityDialog.close(); });
visibilityDialog.addEventListener("click", (event) => {
  if (event.target === visibilityDialog && !widgetClearBusy) visibilityDialog.close();
});
visibilityDialog.addEventListener("cancel", (event) => {
  if (widgetClearBusy) event.preventDefault();
});

function removeConfiguredWidgets(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  updatingWidgets = true;
  try {
    ids.forEach(removeConfiguredWidget);
  } finally {
    updatingWidgets = false;
    updateEmptyState();
    refreshDiscoveryItems();
  }
}

function setWidgetClearBusy(busy) {
  widgetClearBusy = busy;
  visibilityClose.disabled = busy;
  widgetsClearConfirm.disabled = busy;
  widgetsClearCancel.disabled = busy;
  groupClearClose.disabled = busy;
  groupClearCancel.disabled = busy;
  groupRenameClose.disabled = busy;
  groupRenameCancel.disabled = busy;
  groupRenameName.disabled = busy;
  for (const input of visibilityInputsById.values()) input.disabled = busy;
  discoveryAuto.disabled = busy || automaticDiscoveryRunning || !widgetEditingEnabled;
  updateDiscoveryContainerButtons();
  updateClearButton();
}

widgetsClear.addEventListener("click", () => {
  if (widgetClearBusy || automaticDiscoveryRunning || configById.size === 0) return;
  widgetsClearMessage.textContent = t`Obrisati sve widgete s dashboarda (${configById.size})?`;
  widgetsClearConfirmation.hidden = false;
  widgetsClearCancel.focus();
});
widgetsClearCancel.addEventListener("click", () => {
  widgetsClearConfirmation.hidden = true;
  widgetsClear.focus();
});
widgetsClearConfirm.addEventListener("click", async () => {
  if (widgetClearBusy || widgetsClearConfirmation.hidden) return;
  let removed = false;
  setWidgetClearBusy(true);
  widgetsClearStatus.className = "discovery-status";
  widgetsClearStatus.textContent = t("Brišem sve widgete…");
  try {
    const response = await fetch("/api/widgets/all", {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(t(payload.error) || t`Brisanje nije uspjelo (${response.status}).`);
    removeConfiguredWidgets(payload.ids);
    widgetsClearConfirmation.hidden = true;
    widgetsClearStatus.className = "discovery-status is-success";
    widgetsClearStatus.textContent = t("Svi widgeti su uklonjeni. Nove vrijednosti možeš dodati kroz discovery.");
    removed = true;
  } catch (error) {
    widgetsClearStatus.className = "discovery-status is-error";
    widgetsClearStatus.textContent = error.message || t("Brisanje widgeta nije uspjelo.");
  } finally {
    setWidgetClearBusy(false);
    if (removed) visibilityClose.focus();
  }
});

function openGroupClearDialog(name) {
  if (widgetClearBusy || automaticDiscoveryRunning || !groupsByName.has(name)) return;
  groupClearTarget = name;
  groupClearStatus.textContent = "";
  groupClearDialog.showModal();
  updateClearButton();
  groupClearCancel.focus();
}

// Dialogs opened from "Uredi raspored" hand focus back to the tool that opened
// them, else to "Uredi raspored", else (read-only views) to the device search.
// "Uredi raspored" (editMode.js): the tools this page and installation offer.
function setupEditMode(readOnly) {
  const toggle = document.querySelector("#layout-edit");
  const bar = document.querySelector("#edit-bar");
  if (readOnly || !toggle || !bar || !globalThis.IoTEditMode) return null;
  const cardsMove = () => deviceSettingsEnabled && Boolean(deviceCardView);
  const tools = [
    ["#edit-rooms", cardsMove, openRoomsDialog],
    ["#edit-select", cardsMove, () => deviceCardView?.setSelectionMode(!selectionActive)],
    ["#edit-visibility", () => widgetEditingEnabled, openVisibilityDialog],
    ["#edit-discovery", () => discoveryAllowed, openDiscoveryDialog],
    ["#edit-settings", () => Boolean(generalSettingsView), () => generalSettingsView?.open()],
  ].map(([selector, available, open]) => ({ button: document.querySelector(selector), available, open })).filter((tool) => tool.button);
  const mode = globalThis.IoTEditMode.create({ toggle, bar, tools, onEnd: () => deviceCardView?.setSelectionMode(false) });
  mode.refresh();
  return mode;
}

function focusEditEntry() {
  (editMode?.focusTarget() || document.querySelector("#device-search"))?.focus();
}

function closeGroupClearDialog() {
  if (widgetClearBusy) return;
  groupClearDialog.close();
  if (visibilityDialog.open) widgetsGroupSelect.focus();
  else focusEditEntry();
}

widgetsGroupSelect.addEventListener("change", updateClearButton);
widgetsGroupClear.addEventListener("click", () => openGroupClearDialog(widgetsGroupSelect.value));
groupClearClose.addEventListener("click", closeGroupClearDialog);
groupClearCancel.addEventListener("click", closeGroupClearDialog);
groupClearDialog.addEventListener("click", (event) => {
  if (event.target === groupClearDialog) closeGroupClearDialog();
});
groupClearDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeGroupClearDialog();
});
groupClearConfirm.addEventListener("click", async () => {
  if (widgetClearBusy || automaticDiscoveryRunning || !groupsByName.has(groupClearTarget)) return;
  let removed = false;
  setWidgetClearBusy(true);
  groupClearStatus.className = "discovery-status";
  groupClearStatus.textContent = t("Brišem grupu…");
  try {
    const response = await fetch("/api/widgets/group", {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ group: groupClearTarget }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(t(payload.error) || t`Brisanje nije uspjelo (${response.status}).`);
    removeConfiguredWidgets(payload.ids);
    groupClearDialog.close();
    if (visibilityDialog.open) {
      widgetsClearStatus.className = "discovery-status is-success";
      widgetsClearStatus.textContent = t`Grupa „${groupClearTarget}” je uklonjena.`;
    }
    removed = true;
  } catch (error) {
    groupClearStatus.className = "discovery-status is-error";
    groupClearStatus.textContent = error.message || t("Brisanje grupe nije uspjelo.");
  } finally {
    setWidgetClearBusy(false);
    if (removed) {
      if (visibilityDialog.open) widgetsGroupSelect.focus();
      else focusEditEntry();
    }
  }
});

function focusGroupControl(name) {
  if (visibilityDialog.open) widgetsGroupSelect.focus();
  else if (groupsByName.has(name)) groupsByName.get(name).rename.focus();
  else focusEditEntry();
}

function openGroupRenameDialog(name) {
  if (widgetClearBusy || automaticDiscoveryRunning || !widgetEditingEnabled || !groupsByName.has(name)) return;
  groupRenameTarget = name;
  groupRenameName.value = name;
  groupRenameName.setCustomValidity("");
  groupRenameStatus.textContent = "";
  groupRenameDialog.showModal();
  updateClearButton();
  groupRenameName.focus();
  groupRenameName.select();
}

function closeGroupRenameDialog() {
  if (widgetClearBusy) return;
  groupRenameDialog.close();
  focusGroupControl(groupRenameTarget);
}

widgetsGroupRename.addEventListener("click", () => openGroupRenameDialog(widgetsGroupSelect.value));
groupRenameClose.addEventListener("click", closeGroupRenameDialog);
groupRenameCancel.addEventListener("click", closeGroupRenameDialog);
groupRenameDialog.addEventListener("click", (event) => {
  if (event.target === groupRenameDialog) closeGroupRenameDialog();
});
groupRenameDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeGroupRenameDialog();
});
groupRenameName.addEventListener("input", () => groupRenameName.setCustomValidity(""));
groupRenameForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (widgetClearBusy || automaticDiscoveryRunning || !groupsByName.has(groupRenameTarget)) return;
  const name = groupRenameName.value.trim();
  groupRenameName.setCustomValidity(name ? "" : t("Upiši naziv grupe."));
  if (!groupRenameForm.reportValidity()) return;
  let renamed = false;
  setWidgetClearBusy(true);
  groupRenameStatus.className = "discovery-status";
  groupRenameStatus.textContent = t("Spremam naziv grupe…");
  try {
    const response = await fetch("/api/widgets/group", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group: groupRenameTarget, name }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.code === "WIDGET_GROUP_EXISTS" ? t("Grupa s tim nazivom već postoji. Odaberi drugi naziv.") : t(payload.error) || t`Preimenovanje nije uspjelo (${response.status}).`);
    }
    applyConfiguredWidgets(payload.widgets, { from: payload.group, to: payload.name });
    groupRenameTarget = payload.name;
    widgetsGroupSelect.value = payload.name;
    groupRenameDialog.close();
    if (visibilityDialog.open) {
      widgetsClearStatus.className = "discovery-status is-success";
      widgetsClearStatus.textContent = t`Naziv grupe je spremljen: „${payload.name}”.`;
    }
    renamed = true;
  } catch (error) {
    groupRenameStatus.className = "discovery-status is-error";
    groupRenameStatus.textContent = error.message || t("Preimenovanje grupe nije uspjelo.");
  } finally {
    setWidgetClearBusy(false);
    if (renamed) focusGroupControl(groupRenameTarget);
  }
});

function showCardSettingsStatus(message, state = "") {
  cardSettings.status.className = `discovery-status${state ? ` is-${state}` : ""}`;
  cardSettings.status.textContent = message;
}

function knownRoomNames() {
  const rooms = new Map();
  const add = (name) => { if (typeof name === "string" && name.trim()) rooms.set(name.toLocaleLowerCase("hr"), name); };
  for (const device of cardSettingsDevices()) { add(device.room?.id || device.room?.label); add(device.automaticRoom?.id || device.automaticRoom?.label); }
  for (const entry of deviceSettingsByKey.values()) add(entry.room);
  for (const name of storedRooms) add(name);
  for (const room of storedRoomDetails) add(room.id);
  return [...rooms.values()].sort((a, b) => roomDisplayName(a).localeCompare(roomDisplayName(b), "hr"));
}

function roomDefinition(id) { return storedRoomDetails.find(room => room.id === id); }
function roomNameConflict(name, floorId, exceptId) {
  return knownRoomNames().some(id => id !== exceptId && (roomDefinition(id)?.floorId || null) === floorId
    && (roomDefinition(id)?.name || id).toLocaleLowerCase("hr") === name.toLocaleLowerCase("hr"));
}
function roomDisplayName(id) {
  const detail = roomDefinition(id);
  if (!detail) return id;
  const floor = storedFloors.find(floor => floor.id === detail.floorId);
  return [detail.name, floor?.name].filter(Boolean).join(" · ");
}
function populateFloorSelect(select) {
  const previous = select.value;
  select.replaceChildren();
  appendSettingsOption(select, "", t("Kat nije određen"));
  for (const floor of storedFloors) appendSettingsOption(select, floor.id, floor.name);
  select.value = storedFloors.some(floor => floor.id === previous) ? previous : "";
}

function renderFloors() {
  for (const select of [roomsUi.floor, roomsUi["edit-floor"], cardSettings["new-room-floor"]]) populateFloorSelect(select);
  floorsUi.list.replaceChildren();
  if (!storedFloors.some(floor => floor.id === selectedFloorId)) selectedFloorId = null;
  for (const floor of storedFloors) {
    const count = storedRoomDetails.filter(room => room.floorId === floor.id).length;
    const row = document.createElement("li"), button = document.createElement("button");
    button.type = "button"; button.className = "room-registry-select"; button.disabled = roomsBusy;
    button.setAttribute("aria-pressed", String(selectedFloorId === floor.id));
    button.setAttribute("aria-label", t`${floor.name} · ${count} prostorija`);
    const name = document.createElement("span"), total = document.createElement("small");
    name.textContent = floor.name; total.textContent = t`${count} prostorija`; button.append(name, total);
    button.addEventListener("click", () => {
      if (roomsBusy) return;
      selectedFloorId = floor.id; floorsUi["rename-name"].value = floor.name; floorsUi["delete-confirmation"].hidden = true;
      renderFloors(); floorsUi["rename-name"].focus();
    });
    row.append(button); floorsUi.list.appendChild(row);
  }
  floorsUi.editor.hidden = !selectedFloorId;
  if (selectedFloorId) {
    floorsUi.selected.textContent = storedFloors.find(floor => floor.id === selectedFloorId).name;
    const count = storedRoomDetails.filter(room => room.floorId === selectedFloorId).length;
    floorsUi["delete-message"].textContent = t`Izbrisati ovu grupu? Prostorije (${count}) ostaju spremljene i prelaze u „Kat nije određen”. Uređaji ostaju u svojim prostorijama.`;
  }
}

function renderRoomsList() {
  renderFloors();
  roomsUi.list.replaceChildren();
  const names = knownRoomNames();
  const previousFloor = roomsUi["filter-floor"].value;
  roomsUi["filter-floor"].replaceChildren();
  appendSettingsOption(roomsUi["filter-floor"], "all", t("Svi katovi i grupe"));
  for (const floor of storedFloors) appendSettingsOption(roomsUi["filter-floor"], floor.id, floor.name);
  appendSettingsOption(roomsUi["filter-floor"], "unknown", t("Kat nije određen"));
  const floor = previousFloor === "unknown" || storedFloors.some(item => item.id === previousFloor) ? previousFloor : "all";
  roomsUi["filter-floor"].value = floor;
  const searchable = value => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("hr");
  const terms = searchable(roomsUi.search.value.trim()).split(/\s+/).filter(Boolean);
  const filtered = names.filter(id => {
    const detail = roomDefinition(id);
    const matchesFloor = floor === "all" || (floor === "unknown" ? !detail?.floorId : detail?.floorId === floor);
    const text = searchable(`${roomDisplayName(id)} ${id}`);
    return matchesFloor && terms.every(term => text.includes(term));
  });
  roomsUi.count.textContent = terms.length || floor !== "all" ? t`Prikazano: ${filtered.length} od ${names.length}` : t`Ukupno: ${names.length}`;
  const counts = new Map();
  for (const device of cardSettingsDevices()) if (device.room?.label) { const id = device.room.id || device.room.label; counts.set(id, (counts.get(id) || 0) + 1); }
  if (selectedRoomName && !names.includes(selectedRoomName)) selectedRoomName = null;
  for (const name of filtered) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "room-registry-select";
    button.disabled = roomsBusy;
    button.setAttribute("aria-pressed", String(selectedRoomName === name));
    button.setAttribute("aria-label", t`${roomDisplayName(name)} · ${counts.get(name) || 0} uređaja`);
    const label = document.createElement("span");
    label.className = "room-registry-name";
    label.textContent = roomDisplayName(name);
    const count = document.createElement("small");
    count.textContent = t`${counts.get(name) || 0} uređaja`;
    button.append(label, count);
    button.addEventListener("click", () => {
      if (roomsBusy) return;
      selectedRoomName = name;
      roomsUi["rename-name"].value = roomDefinition(name)?.name || name;
      roomsUi["delete-confirmation"].hidden = true;
      roomsUi.status.textContent = "";
      renderRoomsList();
      roomsUi["edit-floor"].value = roomDefinition(name)?.floorId || "";
      roomsUi["rename-name"].focus();
    });
    row.append(button);
    roomsUi.list.appendChild(row);
  }
  if (!filtered.length) {
    const empty = document.createElement("li");
    empty.className = "room-registry-empty";
    empty.textContent = names.length ? t("Nema prostorija za odabrane filtre. Promijeni pretragu ili kat.") : t("Još nema prostorija. Stvori prvu prostoriju iznad.");
    roomsUi.list.appendChild(empty);
  }
  roomsUi.editor.hidden = !selectedRoomName;
  roomsUi.dialog.classList.toggle("has-room-selection", Boolean(selectedRoomName));
  if (selectedRoomName) {
    const count = counts.get(selectedRoomName) || 0;
    roomsUi.selected.textContent = roomDisplayName(selectedRoomName);
    roomsUi.summary.textContent = t`Uređaja u prostoriji: ${count}. Promjena naziva i grupe vrijedi za sve uređaje u ovoj prostoriji.`;
    roomsUi["delete-message"].textContent = t`Izbrisati prostoriju „${roomDisplayName(selectedRoomName)}”? Uređaji (${count}) prijeći će u „Bez prostorije”. Kartice uređaja ostaju na dashboardu.`;
  }
}

function openRoomsDialog() {
  if (!deviceSettingsEnabled || roomsBusy) return;
  selectedRoomName = null;
  roomsUi.search.value = "";
  roomsUi["filter-floor"].value = "all";
  roomsUi["delete-confirmation"].hidden = true;
  renderRoomsList();
  roomsUi.name.value = "";
  roomsUi.status.textContent = "";
  roomsUi.dialog.showModal();
  requestAnimationFrame(() => roomsUi.name.focus());
}

roomsUi.search.addEventListener("input", renderRoomsList);
roomsUi["filter-floor"].addEventListener("change", renderRoomsList);

async function persistRoomChange(endpoint, body) {
  const request = ++deviceSettingsRequest;
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(t(payload.error) || t("Spremanje prostorije nije uspjelo."));
  if (request === deviceSettingsRequest) applyDeviceSettings(payload.devices || [...deviceSettingsByKey.values()], payload.rooms, payload.roomRules, payload.floors, payload.roomDetails);
  else await refreshSavedDeviceSettings();
  return payload;
}

roomsUi.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (roomsBusy || !deviceSettingsEnabled) return;
  const name = roomsUi.name.value.trim().normalize("NFC");
  if (!name || name.length > 160) { roomsUi.status.textContent = t("Upiši naziv prostorije do 160 znakova."); return; }
  if (roomNameConflict(name, roomsUi.floor.value || null)) { roomsUi.status.textContent = t("Prostorija s tim nazivom već postoji u odabranoj grupi."); return; }
  setRoomsBusy(true);
  roomsUi.status.textContent = t("Spremam prostoriju…");
  try {
    const payload = await persistRoomChange("/api/rooms", { name, floorId: roomsUi.floor.value || null });
    roomsUi.name.value = "";
    renderRoomsList();
    roomsUi.status.textContent = t`Prostorija „${roomDisplayName(payload.room)}” je stvorena. Odaberi uređaje za premještanje.`;
  } catch (error) { roomsUi.status.textContent = error.message; }
  finally { setRoomsBusy(false); }
});

function setRoomsBusy(busy) {
  roomsBusy = busy;
  for (const name of ["create", "close", "name", "floor", "edit-floor", "rename-name", "rename", "delete", "delete-cancel", "delete-confirm"]) roomsUi[name].disabled = busy;
  for (const name of ["name", "create", "rename-name", "rename", "delete", "delete-cancel", "delete-confirm"]) floorsUi[name].disabled = busy;
  renderRoomsList();
}

roomsUi["rename-form"].addEventListener("submit", async (event) => {
  event.preventDefault();
  if (roomsBusy || !deviceSettingsEnabled || !selectedRoomName) return;
  const name = selectedRoomName;
  const newName = roomsUi["rename-name"].value.trim().normalize("NFC");
  if (!newName || newName.length > 160) { roomsUi.status.textContent = t("Upiši naziv prostorije do 160 znakova."); return; }
  if (roomNameConflict(newName, roomsUi["edit-floor"].value || null, name)) { roomsUi.status.textContent = t("Prostorija s tim nazivom već postoji u odabranoj grupi."); return; }
  setRoomsBusy(true);
  roomsUi["delete-confirmation"].hidden = true;
  roomsUi.status.textContent = t("Spremam novi naziv…");
  try {
    const structured = Boolean(roomDefinition(name));
    const payload = await persistRoomChange(structured ? "/api/rooms/update" : "/api/rooms/rename", structured ? { id: name, name: newName, floorId: roomsUi["edit-floor"].value || null } : { name, newName });
    selectedRoomName = payload.room;
    roomsUi["rename-name"].value = roomDefinition(payload.room)?.name || payload.room;
    roomsUi.status.textContent = t`Prostorija „${roomDisplayName(payload.room)}” je spremljena.`;
  } catch (error) { roomsUi.status.textContent = error.message; }
  finally { setRoomsBusy(false); }
});

roomsUi.delete.addEventListener("click", () => {
  if (!roomsBusy && selectedRoomName) roomsUi["delete-confirmation"].hidden = false;
});
roomsUi["delete-cancel"].addEventListener("click", () => {
  if (!roomsBusy) roomsUi["delete-confirmation"].hidden = true;
});
roomsUi["delete-confirm"].addEventListener("click", async () => {
  if (roomsBusy || !deviceSettingsEnabled || !selectedRoomName) return;
  const name = selectedRoomName;
  setRoomsBusy(true);
  roomsUi.status.textContent = t("Brišem prostoriju…");
  try {
    await persistRoomChange("/api/rooms/delete", { name });
    selectedRoomName = null;
    roomsUi["delete-confirmation"].hidden = true;
    roomsUi.status.textContent = t`Prostorija „${name}” je izbrisana. Uređaji su zadržani.`;
  } catch (error) { roomsUi.status.textContent = error.message; }
  finally { setRoomsBusy(false); }
});
floorsUi.form.addEventListener("submit", async event => {
  event.preventDefault();
  if (roomsBusy || !deviceSettingsEnabled) return;
  setRoomsBusy(true); floorsUi.status.textContent = t("Spremam novu grupu…");
  try {
    const payload = await persistRoomChange("/api/floors/create", { name: floorsUi.name.value.trim() });
    selectedFloorId = payload.floor.id; floorsUi.name.value = ""; floorsUi["rename-name"].value = payload.floor.name;
    renderFloors(); roomsUi.floor.value = payload.floor.id; floorsUi.status.textContent = t("Grupa je stvorena. Možeš joj dodati prostorije.");
  } catch (error) { floorsUi.status.textContent = error.message; }
  finally { setRoomsBusy(false); }
});
floorsUi["rename-form"].addEventListener("submit", async event => {
  event.preventDefault(); if (roomsBusy || !selectedFloorId) return;
  setRoomsBusy(true); floorsUi.status.textContent = t("Spremam grupu…");
  try {
    await persistRoomChange("/api/floors/rename", { id: selectedFloorId, name: floorsUi["rename-name"].value.trim() });
    floorsUi.status.textContent = t("Naziv grupe je spremljen. Prostorije i uređaji ostaju povezani.");
  } catch (error) { floorsUi.status.textContent = error.message; }
  finally { setRoomsBusy(false); }
});
floorsUi.delete.addEventListener("click", () => { if (!roomsBusy && selectedFloorId) floorsUi["delete-confirmation"].hidden = false; });
floorsUi["delete-cancel"].addEventListener("click", () => { floorsUi["delete-confirmation"].hidden = true; });
floorsUi["delete-confirm"].addEventListener("click", async () => {
  if (roomsBusy || !selectedFloorId) return;
  setRoomsBusy(true); floorsUi.status.textContent = t("Brišem grupu…");
  try {
    await persistRoomChange("/api/floors/delete", { id: selectedFloorId });
    selectedFloorId = null; floorsUi["delete-confirmation"].hidden = true;
    floorsUi.status.textContent = t("Grupa je izbrisana. Prostorije i uređaji su zadržani.");
  } catch (error) { floorsUi.status.textContent = error.message; }
  finally { setRoomsBusy(false); }
});

roomsUi.close.addEventListener("click", () => { if (!roomsBusy) roomsUi.dialog.close(); });
roomsUi.dialog.addEventListener("cancel", (event) => { if (roomsBusy) event.preventDefault(); });

function updateBulkRoomMode() {
  const custom = moveUi.target.value === "new";
  moveUi["new-field"].hidden = !custom;
  moveUi.new.required = custom;
  moveUi.floor.setCustomValidity("");
  const floor = storedFloors.find(floor => `floor:${floor.id}` === moveUi.floor.value);
  if (moveUi.target.value === "unassigned") moveUi.hint.textContent = t("Uređaji će ostati bez prostorije i bez dodijeljenog kata.");
  else if (moveUi.target.value === "auto") moveUi.hint.textContent = t("Vraća se prostorija prema serveru. Kat/grupa preuzima se iz te prostorije.");
  else if (custom) moveUi.hint.textContent = floor ? t`Nova prostorija bit će spremljena u grupu „${floor.name}”.`
    : moveUi.floor.value === "unknown" ? t("Nova prostorija neće imati dodijeljen kat/grupu.")
      : t("Za novu prostoriju odaberi kat/grupu ili „Kat nije određen”.");
  else if (moveUi.target.value.startsWith("room:")) moveUi.hint.textContent = t`Odredište: ${roomDisplayName(moveUi.target.value.slice(5))}. Uređaji preuzimaju kat te prostorije.`;
  else moveUi.hint.textContent = t("Odaberi kat/grupu pa prostoriju. Kat uređaja određuje njegova prostorija.");
}

function bulkRoomNames() {
  const filter = moveUi.floor.value;
  return knownRoomNames().filter(id => filter === "all" || (filter === "unknown"
    ? !roomDefinition(id)?.floorId : `floor:${roomDefinition(id)?.floorId}` === filter));
}

function renderBulkRoomOptions(preferredFloor = moveUi.floor.value) {
  const previousFloor = preferredFloor;
  moveUi.floor.replaceChildren();
  appendSettingsOption(moveUi.floor, "all", t("Svi katovi / grupe"));
  for (const floor of storedFloors) appendSettingsOption(moveUi.floor, `floor:${floor.id}`, floor.name);
  appendSettingsOption(moveUi.floor, "unknown", t("Kat nije određen"));
  moveUi.floor.value = previousFloor === "unknown" || storedFloors.some(floor => `floor:${floor.id}` === previousFloor) ? previousFloor : "all";
  const previousRoom = moveUi.target.value;
  const rooms = bulkRoomNames();
  moveUi.target.replaceChildren();
  appendSettingsOption(moveUi.target, "", t("Odaberi prostoriju"));
  appendSettingsOption(moveUi.target, "unassigned", t("Bez prostorije"));
  appendSettingsOption(moveUi.target, "auto", t("Automatski prema serveru"));
  for (const id of rooms) appendSettingsOption(moveUi.target, `room:${id}`, moveUi.floor.value === "all" ? roomDisplayName(id) : roomDefinition(id)?.name || id);
  appendSettingsOption(moveUi.target, "new", t("Nova prostorija…"));
  moveUi.target.value = ["unassigned", "auto", "new"].includes(previousRoom) || rooms.some(id => `room:${id}` === previousRoom) ? previousRoom : "";
  updateBulkRoomMode();
}

function openBulkRoomDialog(devices) {
  if (!deviceSettingsEnabled || moveBusy || !Array.isArray(devices) || !devices.length) return;
  moveKeys = devices.map((device) => device.key);
  moveUi.summary.textContent = t`Odabrano uređaja: ${devices.length}. ${devices.slice(0, 8).map((device) => device.label).join(", ")}${devices.length > 8 ? "…" : ""}`;
  const sharedFloor = devices[0].room?.floorId;
  const preferredFloor = sharedFloor && devices.every(device => device.room?.floorId === sharedFloor) ? `floor:${sharedFloor}` : "all";
  moveUi.target.value = "";
  moveUi.new.value = "";
  moveUi.status.textContent = "";
  renderBulkRoomOptions(preferredFloor);
  moveUi.dialog.showModal();
}

moveUi.target.addEventListener("change", updateBulkRoomMode);
moveUi.floor.addEventListener("change", () => { moveUi.status.textContent = ""; renderBulkRoomOptions(); });
moveUi.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (moveBusy || !deviceSettingsEnabled || !moveKeys.length) return;
  const selected = moveUi.target.value;
  const name = moveUi.new.value.trim().normalize("NFC");
  if (!selected || selected === "new" && (!name || name.length > 160)) { moveUi.status.textContent = t("Odaberi prostoriju ili upiši naziv nove prostorije."); return; }
  if (selected === "new" && moveUi.floor.value !== "unknown" && !storedFloors.some(floor => `floor:${floor.id}` === moveUi.floor.value)) {
    moveUi.status.textContent = t("Za novu prostoriju odaberi kat/grupu ili „Kat nije određen”.");
    moveUi.floor.setCustomValidity(moveUi.status.textContent); moveUi.floor.reportValidity(); return;
  }
  if (selected.startsWith("room:") && !bulkRoomNames().includes(selected.slice(5))) {
    moveUi.status.textContent = t("Odaberi prostoriju na odabranom katu/grupi."); return;
  }
  let room = selected === "auto" ? null : selected === "unassigned" ? "" : selected === "new" ? name : selected.slice(5);
  if (room) room = knownRoomNames().find((known) => known.toLocaleLowerCase("hr") === room.toLocaleLowerCase("hr")) || room;
  moveBusy = true;
  for (const element of moveUi.form.elements) element.disabled = true;
  moveUi.close.disabled = true;
  moveUi.status.textContent = t("Premještam odabrane uređaje…");
  try {
    const payload = await persistRoomChange("/api/devices/rooms", { keys: moveKeys, room: selected === "new" ? "" : room,
      ...(selected === "new" ? { newRoom: { name, floorId: moveUi.floor.value === "unknown" ? null : moveUi.floor.value.slice(6) } } : {}) });
    deviceCardView?.clearSelection?.(t`Premješteno uređaja: ${payload.moved}.`);
    moveUi.dialog.close();
  } catch (error) { moveUi.status.textContent = error.message; }
  finally { moveBusy = false; for (const element of moveUi.form.elements) element.disabled = false; moveUi.close.disabled = false; }
});
for (const button of [moveUi.close, moveUi.cancel]) button.addEventListener("click", () => { if (!moveBusy) moveUi.dialog.close(); });
moveUi.dialog.addEventListener("cancel", (event) => { if (moveBusy) event.preventDefault(); });

cardSettings.remove.addEventListener("click", () => {
  if (!cardSettingsContext || !widgetEditingEnabled || cardSettingsBusy) return;
  const count = [...configById.values()].filter((widget) => globalThis.IoTWidgetGrouping.deriveWidgetGrouping(widget.id).key === cardSettingsContext.key).length;
  cardSettings["remove-message"].textContent = t`Ukloniti karticu „${cardSettingsContext.device.label}” i njezinih ${count} pointova s dashboarda?`;
  cardSettings["remove-confirmation"].hidden = false;
});
cardSettings["remove-cancel"].addEventListener("click", () => { if (!cardSettingsBusy) cardSettings["remove-confirmation"].hidden = true; });
cardSettings["remove-confirm"].addEventListener("click", async () => {
  if (!cardSettingsContext || !widgetEditingEnabled || cardSettingsBusy) return;
  const key = cardSettingsContext.key;
  setCardSettingsBusy(true);
  showCardSettingsStatus(t("Uklanjam karticu i njezine widgete…"));
  try {
    const response = await fetch("/api/devices", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(t(payload.error) || t("Uklanjanje kartice nije uspjelo."));
    removeConfiguredWidgets(payload.ids || []);
    cardSettings.dialog.close();
    cardSettingsContext = null;
  } catch (error) { showCardSettingsStatus(error.message, "error"); }
  finally { setCardSettingsBusy(false); }
});

function cardSettingsDevices() {
  return deviceCardView?.getDevices?.() || [];
}

function metricChoicesForDevice(device) {
  const owners = new Map(cardSettingsDevices().map((entry) => [entry.key, entry.label]));
  const choices = [];
  for (const widget of configById.values()) {
    if (widget.visible === false) continue;
    const owner = globalThis.IoTWidgetGrouping.deriveWidgetGrouping(widget.id);
    if (owner.key !== device.key) continue;
    const point = globalThis.IoTDeviceModel.normalizePoint(widget, deviceMetadata.metadataById[widget.id] || {});
    const title = point.role === "unknown" ? widget.label : point.label;
    const reference = widget.id.startsWith("11/") ? " · referenca" : "";
    const ownerLabel = owners.get(owner.key) || owner.label;
    choices.push({ id: widget.id, title, owner: ownerLabel, label: `${title} · ${ownerLabel}${reference}`, related: owner.key === device.key });
  }
  choices.sort((left, right) => Number(right.related) - Number(left.related) || left.label.localeCompare(right.label, "hr"));
  return choices;
}

function appendSettingsOption(select, value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.appendChild(option);
}

function effectiveCardPrimaryId() {
  return cardSettings.primary.value === "auto" ? cardSettingsContext?.device.defaultMetrics?.primaryPointId : cardSettings.primary.value;
}

function renderCardSecondaryChoices() {
  if (!cardSettingsContext) return;
  const { choices, secondaryIds } = cardSettingsContext;
  const relatedIds = new Set(choices.filter((choice) => choice.related).map((choice) => choice.id));
  for (const id of secondaryIds) if (!relatedIds.has(id)) secondaryIds.delete(id);
  const primaryId = effectiveCardPrimaryId();
  if (primaryId) secondaryIds.delete(primaryId);
  const query = cardSettings.search.value.trim().toLocaleLowerCase("hr");
  cardSettings["secondary-list"].replaceChildren();
  let count = 0;
  for (const choice of choices) {
    if (!choice.related) continue;
    if (query && !`${choice.label} ${choice.id}`.toLocaleLowerCase("hr").includes(query)) continue;
    const label = document.createElement("label");
    label.className = "device-metric-option";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "browser-default";
    checkbox.value = choice.id;
    checkbox.checked = secondaryIds.has(choice.id);
    checkbox.disabled = cardSettingsBusy || choice.id === primaryId;
    checkbox.setAttribute("aria-label", choice.label);
    checkbox.addEventListener("change", () => {
      if (cardSettingsBusy) return;
      if (checkbox.checked && secondaryIds.size >= 12) {
        checkbox.checked = false;
        showCardSettingsStatus(t("Odaberi najviše 12 sekundarnih očitanja."), "error");
        return;
      }
      if (checkbox.checked) secondaryIds.add(choice.id);
      else secondaryIds.delete(choice.id);
      cardSettings["secondary-count"].textContent = t`${secondaryIds.size} / 12 odabranih · Redoslijed prati odabir.`;
      showCardSettingsStatus("");
    });
    const copy = document.createElement("span");
    copy.textContent = choice.title;
    const source = document.createElement("small");
    source.textContent = `${choice.owner}${choice.missing ? t(" · nije dostupno") : ""}${choice.id.startsWith("11/") ? " · referenca" : ""}`;
    copy.appendChild(source);
    label.append(checkbox, copy);
    cardSettings["secondary-list"].appendChild(label);
    count++;
  }
  if (!count) {
    const empty = document.createElement("p");
    empty.className = "settings-context";
    empty.textContent = t("Nema očitanja za taj upit.");
    cardSettings["secondary-list"].appendChild(empty);
  }
  cardSettings["secondary-count"].textContent = t`${secondaryIds.size} / 12 odabranih · Redoslijed prati odabir.`;
}

function updateCardSecondaryMode() {
  cardSettings["secondary-field"].hidden = cardSettings["secondary-mode"].value !== "custom";
  renderCardSecondaryChoices();
}

function updateCardUnitMode() {
  const custom = cardSettings["unit-mode"].value === "custom";
  cardSettings["unit-field"].hidden = !custom;
  cardSettings.unit.required = custom;
  cardSettings.unit.setCustomValidity("");
  cardSettings["unit-hint"].textContent = t("Jedinica vrijedi za glavno očitanje. Mijenja oznaku, bez preračunavanja vrijednosti.");
}

function updateCardAutomaticUnit() {
  if (!cardSettingsContext) return;
  const [device] = globalThis.IoTDeviceModel.buildDevices([...configById.values()], {
    ...deviceMetadata,
    roomRules: storedRoomRules,
    deviceSettings: [{ key: cardSettingsContext.key, primaryPointId: cardSettings.primary.value === "auto" ? null : cardSettings.primary.value }],
  }).filter((entry) => entry.key === cardSettingsContext.key);
  const automaticUnit = device?.primaryAutomaticUnit || "";
  const option = [...cardSettings["unit-mode"].options].find((entry) => entry.value === "auto");
  if (option) option.textContent = t`Automatski · ${automaticUnit || t("bez jedinice")}`;
}

function updateCardRoomMode() {
  const custom = cardSettings.room.value === "new";
  cardSettings["new-room-field"].hidden = !custom;
  cardSettings["new-room"].required = custom;
  cardSettings["new-room"].setCustomValidity("");
}

function populateCardSettings(entry) {
  const { device } = cardSettingsContext;
  const automaticLabel = device.automaticLabel || device.label;
  cardSettings.label.value = entry?.label || "";
  cardSettings.label.placeholder = automaticLabel;
  cardSettings["label-hint"].textContent = t`Prazno polje koristi automatski naziv: ${automaticLabel}.`;
  cardSettings.room.replaceChildren();
  appendSettingsOption(cardSettings.room, "auto", t`Automatski · ${device.automaticRoom ? roomDisplayName(device.automaticRoom.id || device.automaticRoom.label) : t("Bez prostorije")}`);
  appendSettingsOption(cardSettings.room, "unassigned", t("Bez prostorije"));
  const rooms = new Set();
  for (const candidate of cardSettingsDevices()) {
    if (candidate.room?.label) rooms.add(candidate.room.id || candidate.room.label);
    if (candidate.automaticRoom?.label) rooms.add(candidate.automaticRoom.id || candidate.automaticRoom.label);
  }
  for (const saved of deviceSettingsByKey.values()) if (saved.room) rooms.add(saved.room);
  for (const room of storedRooms) rooms.add(room);
  for (const room of storedRoomDetails) rooms.add(room.id);
  if (entry?.room) rooms.add(entry.room);
  for (const room of [...rooms].sort((a, b) => roomDisplayName(a).localeCompare(roomDisplayName(b), "hr"))) appendSettingsOption(cardSettings.room, `room:${room}`, roomDisplayName(room));
  appendSettingsOption(cardSettings.room, "new", t("Nova prostorija…"));
  cardSettings.room.value = entry?.room === "" ? "unassigned" : entry?.room ? `room:${entry.room}` : "auto";
  cardSettings["new-room"].value = "";
  populateFloorSelect(cardSettings["new-room-floor"]);
  updateCardRoomMode();
  const roomField = document.querySelector("#device-settings-room-field");
  if (roomField) roomField.hidden = !deviceSettingsEnabled;

  const choices = metricChoicesForDevice(device);
  const configuredIds = new Set(choices.map((choice) => choice.id));
  for (const id of [entry?.primaryPointId, ...(entry?.secondaryPointIds || [])]) {
    if (!id || configuredIds.has(id)) continue;
    const related = globalThis.IoTWidgetGrouping.deriveWidgetGrouping(id).key === device.key;
    if (!related) continue;
    choices.push({ id, title: t("Nedostupna točka"), owner: id, label: t`Nedostupna točka · ${id}`, missing: true, related });
    configuredIds.add(id);
  }
  cardSettingsContext.choices = choices;
  cardSettings.primary.replaceChildren();
  const defaultPrimaryId = device.defaultMetrics?.primaryPointId;
  const defaultPrimary = choices.find((choice) => choice.id === defaultPrimaryId);
  appendSettingsOption(cardSettings.primary, "auto", t`Automatski${defaultPrimary ? ` · ${defaultPrimary.title}` : ""}`);
  for (const choice of choices) appendSettingsOption(cardSettings.primary, choice.id, choice.label);
  const foreignPrimary = entry?.primaryPointId && globalThis.IoTWidgetGrouping.deriveWidgetGrouping(entry.primaryPointId).key !== device.key;
  cardSettings.primary.value = foreignPrimary ? "auto" : entry?.primaryPointId || "auto";
  const primaryUnit = !foreignPrimary && typeof entry?.primaryUnit === "string" ? entry.primaryUnit : null;
  cardSettings["unit-mode"].replaceChildren();
  appendSettingsOption(cardSettings["unit-mode"], "auto", t("Automatski"));
  appendSettingsOption(cardSettings["unit-mode"], "none", t("Bez jedinice"));
  appendSettingsOption(cardSettings["unit-mode"], "custom", t("Vlastita jedinica"));
  cardSettings["unit-mode"].value = primaryUnit === null ? "auto" : primaryUnit === "" ? "none" : "custom";
  cardSettings.unit.value = primaryUnit || "";
  updateCardAutomaticUnit();
  updateCardUnitMode();
  cardSettings["secondary-mode"].value = Array.isArray(entry?.secondaryPointIds) ? "custom" : "auto";
  const defaults = device.defaultMetrics?.secondaryPointIds || [];
  cardSettingsContext.secondaryIds = new Set(entry?.secondaryPointIds || defaults);
  const defaultLabels = defaults.map((id) => choices.find((choice) => choice.id === id)?.title).filter(Boolean);
  cardSettings["secondary-hint"].textContent = defaultLabels.length ? t`Automatski: ${defaultLabels.join(", ")}.` : t("Automatski: bez dodatnih očitanja.");
  cardSettings.search.value = "";
  updateCardSecondaryMode();
  cardSettings.functions.disabled = !widgetEditingEnabled;
  cardSettings.functions.hidden = !widgetEditingEnabled && cardSettingsEnabled;
  cardSettings.remove.hidden = !widgetEditingEnabled;
  cardSettings["remove-confirmation"].hidden = true;
}

function openDeviceCardSettingsDialog(device) {
  if (!device || cardSettingsBusy || widgetClearBusy) return;
  if (!deviceSettingsEnabled && !cardSettingsEnabled) {
    openDeviceSettingsDialog(device);
    return;
  }
  cardSettingsContext = { key: device.key, device, secondaryIds: new Set(), choices: [] };
  cardSettings.title.textContent = t`Postavke kartice ${device.label}`;
  populateCardSettings(deviceSettingsByKey.get(device.key));
  // Kept outside populateCardSettings so "Vrati automatski odabir" leaves membership alone.
  const memberKind = deviceSettingsEnabled ? memberKinds[device.type] || null : null;
  cardSettingsContext.memberKind = memberKind;
  cardSettings["members-field"].hidden = !memberKind;
  cardSettings["members-search"].value = "";
  if (memberKind) {
    cardSettings["members-title"].textContent = memberKind.title;
    cardSettings["members-help"].textContent = memberKind.help;
    cardSettings["members-search-label"].textContent = memberKind.search;
    cardSettings["members-list"].setAttribute("aria-label", memberKind.title);
  }
  resetCardMembers();
  renderCardMemberChoices();
  showCardSettingsStatus("");
  if (!cardSettings.dialog.open) cardSettings.dialog.showModal();
  requestAnimationFrame(() => cardSettings.label.focus());
}

function setCardSettingsBusy(busy) {
  cardSettingsBusy = busy;
  for (const element of cardSettings.form.elements) element.disabled = busy;
  cardSettings.close.disabled = busy;
  cardSettings.functions.disabled = busy || !widgetEditingEnabled;
  renderCardSecondaryChoices();
  renderCardMemberChoices();
}

const MEMBER_CHOICE_LIMIT = 150;

// Cards that list other cards inside them, and the words for each case. A
// zone without a saved list shows the sensors the model pairs with it.
const memberKinds = {
  lightGroup: {
    field: "lightMembers", member: "light", automatic: false, exclusive: false, title: t("Svjetla u grupi"), search: t("Pronađi svjetlo"),
    help: t("Popis samo organizira prikaz: označena svjetla prikazuju se unutar ove kartice. Grupna naredba i dalje upravlja stvarnom DALI grupom, bez obzira na ovaj popis. Svjetlo može biti u više grupa; prikazuje se u svakoj."),
    missing: t("Nedostupno svjetlo"), elsewhere: t("također u grupi"), nouns: [t("svjetlo"), t("svjetla"), t("svjetala")], where: t("u grupi"),
    saved: t("Postavke kartice i popis svjetala u grupi su spremljeni."),
  },
  zone: {
    field: "sensorMembers", member: "sensor", automatic: true, exclusive: true, title: t("Senzori u zoni"), search: t("Pronađi senzor"),
    help: t("Popis samo organizira prikaz: označeni senzori prikazuju se unutar ove kartice umjesto na glavnom popisu. Dok popis ne promijeniš, kartica sama prikazuje senzore koji joj sigurno pripadaju."),
    missing: t("Nedostupan senzor"), elsewhere: t("već u zoni"), nouns: [t("senzor"), t("senzora"), t("senzora")], where: t("u zoni"),
    saved: t("Postavke kartice i popis senzora u zoni su spremljeni."),
  },
};

// Members the card shows with the given settings: saved lists first, then
// automatic pairing where the model allows it.
function shownMembers(parentKey, settings) {
  return [...globalThis.IoTDeviceModel.deviceMembership(cardSettingsDevices(), settings)].filter(([, parents]) => parents.includes(parentKey)).map(([member]) => member);
}

// Start the list from what the card shows now, so opening and saving a zone
// does not turn its automatic choice into a saved list.
function resetCardMembers() {
  const { key, memberKind } = cardSettingsContext;
  const saved = memberKind && deviceSettingsByKey.get(key)?.[memberKind.field];
  cardSettingsContext.membersAutomatic = false;
  cardSettingsContext.initialMembers = !memberKind ? null : Array.isArray(saved) ? [...saved] : shownMembers(key, [...deviceSettingsByKey.values()]);
  cardSettingsContext.members = memberKind ? new Set(cardSettingsContext.initialMembers) : null;
  cardSettings["members-auto"].hidden = !(memberKind?.automatic && Array.isArray(saved));
}

function renderCardMemberChoices() {
  const list = cardSettings["members-list"];
  if (!cardSettingsContext?.members) { list.replaceChildren(); return; }
  const { members, key: groupKey, device: group, memberKind: kind } = cardSettingsContext;
  const devices = cardSettingsDevices();
  const byKey = new Map(devices.map((device) => [device.key, device]));
  // A light may be listed by several groups; a sensor by one zone only. Show where else a member is listed.
  const otherGroup = new Map();
  for (const entry of deviceSettingsByKey.values()) {
    if (entry.key === groupKey || !byKey.has(entry.key)) continue;
    for (const member of entry[kind.field] || []) otherGroup.set(member, [...(otherGroup.get(member) || []), byKey.get(entry.key).label]);
  }
  // Sensors paired with a zone on their own can still be listed here; that moves them.
  const paired = kind.automatic ? globalThis.IoTDeviceModel.automaticZoneMembers(devices) : new Map();
  const shown = kind.automatic ? globalThis.IoTDeviceModel.deviceMembership(devices, [...deviceSettingsByKey.values()]) : new Map();
  const roomId = (device) => device?.room?.id || device?.room?.label || "";
  const fold = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("hr");
  const query = fold(cardSettings["members-search"].value.trim());
  const candidates = [
    ...[...members].filter((key) => byKey.get(key)?.type !== kind.member).map((key) => ({ key, label: kind.missing, room: null, missing: true })),
    ...devices.filter((device) => device.type === kind.member),
  ].filter((device) => !query || fold(`${device.label} ${device.room?.label || ""} ${device.key}`).includes(query));
  const rank = (device) => members.has(device.key) ? 0 : paired.get(device.key) === groupKey ? 1 : roomId(device) && roomId(device) === roomId(group) ? 2 : 3;
  candidates.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, "hr", { numeric: true }));
  list.replaceChildren();
  for (const device of candidates.slice(0, MEMBER_CHOICE_LIMIT)) {
    const label = document.createElement("label");
    label.className = "device-metric-option";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "browser-default";
    checkbox.checked = members.has(device.key);
    const listedIn = otherGroup.get(device.key)?.join(", ") || "";
    // Zones keep their "already in" note for unchecked sensors; lights show it whether or not the box is checked.
    const elsewhere = listedIn && (!kind.exclusive || !checkbox.checked) ? listedIn : "";
    checkbox.disabled = cardSettingsBusy || Boolean(kind.exclusive && elsewhere);
    checkbox.setAttribute("aria-label", `${device.label} · ${device.key}`);
    checkbox.addEventListener("change", () => {
      if (cardSettingsBusy) return;
      if (checkbox.checked) members.add(device.key); else members.delete(device.key);
      // Any manual change makes this a saved list again.
      cardSettingsContext.membersAutomatic = false;
      cardSettings["members-count"].textContent = memberCountText(candidates.length);
      showCardSettingsStatus("");
    });
    const copy = document.createElement("span");
    copy.textContent = device.label;
    const source = document.createElement("small");
    const shownIn = shown.get(device.key)?.[0];
    const automaticParent = !elsewhere && shownIn !== groupKey && byKey.get(shownIn);
    source.textContent = [device.room?.label || (device.missing ? null : t("Bez prostorije")), elsewhere ? `${kind.elsewhere} ${elsewhere}` : null,
      paired.get(device.key) === groupKey ? t("automatski uparen s ovom zonom") : automaticParent ? t`sada automatski u zoni ${automaticParent.label}` : null,
      device.missing ? t("trenutačno nije na dashboardu; odznači za uklanjanje") : null, device.key].filter(Boolean).join(" · ");
    copy.appendChild(source);
    label.append(checkbox, copy);
    list.appendChild(label);
  }
  cardSettings["members-count"].textContent = memberCountText(candidates.length);
}

function memberCountText(found) {
  const selected = cardSettingsContext?.members?.size || 0;
  const more = found > MEMBER_CHOICE_LIMIT ? t` · prikazano prvih ${MEMBER_CHOICE_LIMIT} od ${found}, suzi pretragu` : "";
  const { nouns: [one, few, many], where } = cardSettingsContext.memberKind;
  return `${selected} ${plural(selected, one, few, many)} ${where}${more}`;
}

cardSettings.room.addEventListener("change", updateCardRoomMode);
cardSettings.primary.addEventListener("change", () => {
  renderCardSecondaryChoices();
  updateCardAutomaticUnit();
});
cardSettings["unit-mode"].addEventListener("change", updateCardUnitMode);
cardSettings["secondary-mode"].addEventListener("change", updateCardSecondaryMode);
cardSettings.search.addEventListener("input", renderCardSecondaryChoices);
cardSettings["members-search"].addEventListener("input", renderCardMemberChoices);
cardSettings["members-auto"].addEventListener("click", () => {
  if (!cardSettingsContext?.memberKind?.automatic || cardSettingsBusy) return;
  // Show what the zone would list without its saved list; saving then removes that list.
  const { key, memberKind } = cardSettingsContext;
  const withoutList = [...deviceSettingsByKey.values()].map((entry) => entry.key === key ? { ...entry, [memberKind.field]: null } : entry);
  cardSettingsContext.members = new Set(shownMembers(key, withoutList));
  cardSettingsContext.membersAutomatic = true;
  renderCardMemberChoices();
  showCardSettingsStatus(t("Odabrani su senzori koji automatski pripadaju ovoj zoni. Spremi karticu za potvrdu."));
});
cardSettings.close.addEventListener("click", () => { if (!cardSettingsBusy) cardSettings.dialog.close(); });
cardSettings.cancel.addEventListener("click", () => { if (!cardSettingsBusy) cardSettings.dialog.close(); });
cardSettings.dialog.addEventListener("click", (event) => {
  if (event.target === cardSettings.dialog && !cardSettingsBusy) cardSettings.dialog.close();
});
cardSettings.dialog.addEventListener("cancel", (event) => { if (cardSettingsBusy) event.preventDefault(); });
cardSettings.reset.addEventListener("click", () => {
  if (!cardSettingsContext || cardSettingsBusy) return;
  populateCardSettings(null);
  showCardSettingsStatus(deviceSettingsEnabled
    ? t("Automatski naziv, prostorija, očitanja i jedinica su odabrani. Spremi karticu za potvrdu.")
    : t("Automatski naziv, očitanja i jedinica su odabrani. Spremi karticu za potvrdu."));
});
cardSettings.functions.addEventListener("click", () => {
  if (!cardSettingsContext || cardSettingsBusy) return;
  const current = cardSettingsDevices().find((device) => device.key === cardSettingsContext.key) || cardSettingsContext.device;
  openDeviceSettingsDialog(current);
});
cardSettings.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!cardSettingsContext || cardSettingsBusy || !(deviceSettingsEnabled || cardSettingsEnabled)) return;
  const newRoom = cardSettings["new-room"].value.trim();
  const needsRoom = deviceSettingsEnabled && cardSettings.room.value === "new";
  const customUnit = cardSettings["unit-mode"].value === "custom";
  const unit = cardSettings.unit.value.trim();
  const invalidUnit = customUnit && (!unit || unit.length > 40);
  cardSettings.unit.setCustomValidity(invalidUnit ? t("Upiši mjernu jedinicu do 40 znakova ili odaberi Bez jedinice.") : "");
  cardSettings["new-room"].setCustomValidity(needsRoom && !newRoom ? t("Upiši naziv nove prostorije.") : "");
  if (!cardSettings.form.reportValidity() || needsRoom && !newRoom || invalidUnit) return;
  const room = cardSettings.room.value === "auto" ? null
    : cardSettings.room.value === "unassigned" ? ""
      : needsRoom ? newRoom : cardSettings.room.value.slice(5);
  const primaryPointId = cardSettings.primary.value === "auto" ? null : cardSettings.primary.value;
  if (primaryPointId && globalThis.IoTWidgetGrouping.deriveWidgetGrouping(primaryPointId).key !== cardSettingsContext.key) {
    showCardSettingsStatus(t("Odaberi očitanje ovog uređaja."), "error");
    return;
  }
  const secondaryPointIds = cardSettings["secondary-mode"].value === "auto" ? null
    : [...cardSettingsContext.secondaryIds].filter((id) => id !== effectiveCardPrimaryId()
      && globalThis.IoTWidgetGrouping.deriveWidgetGrouping(id).key === cardSettingsContext.key);
  const primaryUnit = cardSettings["unit-mode"].value === "auto" ? null : customUnit ? unit : "";
  const settings = { key: cardSettingsContext.key, label: cardSettings.label.value.trim() || null, primaryPointId, primaryUnit, secondaryPointIds };
  if (deviceSettingsEnabled) settings.room = room;
  if (needsRoom) { settings.room = ""; settings.newRoom = { name: newRoom, floorId: cardSettings["new-room-floor"].value || null }; }
  // Sent only when changed, so a dialog left open cannot overwrite a newer list.
  const { members, initialMembers, memberKind, membersAutomatic } = cardSettingsContext;
  if (membersAutomatic) settings[memberKind.field] = null;
  else if (members && (members.size !== initialMembers.length || initialMembers.some((key) => !members.has(key)))) settings[memberKind.field] = [...members];
  // Older reconnect reads must not replace the result of this user save.
  const saveRequest = ++deviceSettingsRequest;
  setCardSettingsBusy(true);
  showCardSettingsStatus(t("Spremam postavke kartice…"));
  try {
    const response = await fetch("/api/devices/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(t(payload.error) || t`Spremanje nije uspjelo (${response.status}).`);
    if (payload.device?.key !== settings.key) throw new Error(t("Potvrda spremanja ne odgovara odabranoj kartici."));
    if (saveRequest === deviceSettingsRequest) {
      deviceSettingsByKey.set(payload.device.key, payload.device);
      if (Array.isArray(payload.rooms)) storedRooms = payload.rooms;
      if (Array.isArray(payload.roomRules)) storedRoomRules = payload.roomRules;
      if (Array.isArray(payload.floors)) storedFloors = payload.floors;
      if (Array.isArray(payload.roomDetails)) storedRoomDetails = payload.roomDetails;
      deviceSettingsWarning = "";
      refreshDeviceCards();
    } else {
      // Another settings event/read happened while the POST was in flight.
      // Reconcile with storage instead of overwriting it with this older response.
      await refreshSavedDeviceSettings();
    }
    const current = cardSettingsDevices().find((device) => device.key === settings.key);
    if (current) {
      cardSettingsContext.device = current;
      cardSettings.title.textContent = t`Postavke kartice ${current.label}`;
    }
    if (cardSettingsContext.members) {
      resetCardMembers();
      renderCardMemberChoices();
    }
    showCardSettingsStatus(memberKind && Object.hasOwn(settings, memberKind.field) ? memberKind.saved
      : deviceSettingsEnabled ? t("Naziv, prostorija, očitanja i jedinica kartice su spremljeni.")
        : t("Postavke kartice su spremljene."), "success");
  } catch (error) {
    showCardSettingsStatus(error.message || t("Postavke kartice nisu spremljene."), "error");
  } finally {
    setCardSettingsBusy(false);
  }
});

function showSettingsStatus(message, state = "") {
  settingsStatus.className = `discovery-status${state ? ` is-${state}` : ""}`;
  settingsStatus.textContent = message;
}

function populateSettingsForm(widget) {
  settingsForm.reset();
  settingsPoint.value = widget.id;
  settingsId.value = widget.id;
  settingsLabel.value = widget.label;
  settingsDescription.value = widget.description;
  settingsGroup.value = widget.group || "";
  settingsGroup.placeholder = deriveWidgetGroup(widget.id);
  settingsUnit.value = widget.unit;
  settingsPrecision.value = Number.isInteger(widget.precision)
    ? String(widget.precision)
    : "";
  settingsWritable.checked = widget.writable === true;
  settingsVisible.checked = widget.visible !== false;
  settingsPrecision.setCustomValidity("");
  showSettingsStatus("");
  settingsDeleteConfirmation.hidden = true;
  updateSettingsWritePermission();
}

function updateSettingsWritePermission() {
  const point = settingsDeviceContext?.points.find((entry) => entry.id === settingsId.value);
  const reading = Boolean(settingsDeviceContext) && (!point?.command || !point.id.startsWith("01/"));
  settingsWritable.disabled = settingsBusy || reading;
  settingsWriteHint.hidden = !settingsDeviceContext;
  settingsWriteHint.textContent = reading
    ? t("Ova funkcija služi za očitanje. Dozvola za upis uređuje se na izvornoj naredbenoj funkciji.")
    : t("Dozvola vrijedi za odabranu naredbu. Stanje Forced i ograničenja kontrolera i dalje se provjeravaju prije upisa.");
}

function openSettingsDialog(id) {
  const widget = configById.get(id);
  if (!widget || !widgetEditingEnabled || settingsBusy || widgetClearBusy) return;
  settingsDeviceContext = null;
  settingsDialog.setAttribute("data-device-settings", "false");
  settingsTitle.textContent = t("Uredi widget");
  settingsPointField.hidden = true;
  settingsContext.hidden = true;
  settingsPoint.replaceChildren();
  populateSettingsForm(widget);
  if (!settingsDialog.open) settingsDialog.showModal();
  requestAnimationFrame(() => settingsLabel.focus());
}

function openDeviceSettingsDialog(device) {
  if (!device || !widgetEditingEnabled || settingsBusy || widgetClearBusy) return;
  const candidates = device.primary?.length ? device.primary
    : [...(device.other || []), ...(device.diagnostics || [])];
  const seen = new Set();
  const points = [];
  for (const point of candidates) {
    const id = configById.has(point.sourceId) ? point.sourceId : point.id;
    if (!configById.has(id) || seen.has(id)) continue;
    seen.add(id);
    points.push({ id, label: point.label || configById.get(id).label, command: point.command === true && id.startsWith("01/") });
  }
  points.sort((left, right) => Number(right.command) - Number(left.command));
  if (!points.length) return;
  settingsDeviceContext = { key: device.key, label: device.label, points };
  settingsDialog.setAttribute("data-device-settings", "true");
  settingsTitle.textContent = t`Postavke uređaja ${device.label}`;
  settingsPointField.hidden = false;
  settingsContext.hidden = false;
  settingsContext.textContent = t`Postavke se odnose na odabranu funkciju uređaja ${device.label}.`;
  settingsPoint.replaceChildren();
  for (const point of points) {
    const option = document.createElement("option");
    option.value = point.id;
    option.textContent = `${point.command ? t("Upravljanje") : t("Očitanje")} · ${point.label}`;
    settingsPoint.appendChild(option);
  }
  populateSettingsForm(configById.get(points[0].id));
  if (!settingsDialog.open) settingsDialog.showModal();
  requestAnimationFrame(() => settingsPoint.focus());
}

settingsPoint.addEventListener("change", () => {
  if (!settingsDeviceContext || settingsBusy) return;
  const widget = configById.get(settingsPoint.value);
  if (!widget || !settingsDeviceContext.points.some((point) => point.id === widget.id)) {
    showSettingsStatus(t("Odabrana funkcija više nije dostupna. Ponovno otvori postavke uređaja."), "error");
    return;
  }
  populateSettingsForm(widget);
});

function setSettingsBusy(busy) {
  settingsBusy = busy;
  for (const element of settingsForm.elements) element.disabled = busy;
  settingsClose.disabled = busy;
  settingsDeleteConfirm.disabled = busy;
  settingsDeleteCancel.disabled = busy;
  updateSettingsWritePermission();
}

settingsClose.addEventListener("click", () => { if (!settingsBusy) settingsDialog.close(); });
settingsCancel.addEventListener("click", () => { if (!settingsBusy) settingsDialog.close(); });
settingsDialog.addEventListener("click", (event) => {
  if (event.target === settingsDialog && !settingsBusy) settingsDialog.close();
});
settingsDialog.addEventListener("cancel", (event) => {
  if (settingsBusy) event.preventDefault();
});

settingsDelete.addEventListener("click", () => {
  if (settingsBusy) return;
  const widget = configById.get(settingsId.value);
  if (!widget) return;
  settingsDeleteMessage.textContent = t`Obrisati „${widget.label}” s dashboarda?`;
  settingsDeleteConfirmation.hidden = false;
  settingsDeleteCancel.focus();
});
settingsDeleteCancel.addEventListener("click", () => {
  settingsDeleteConfirmation.hidden = true;
  settingsDelete.focus();
});
settingsDeleteConfirm.addEventListener("click", async () => {
  if (settingsBusy || settingsDeleteConfirmation.hidden) return;
  const id = settingsId.value;
  setSettingsBusy(true);
  showSettingsStatus(t("Brišem widget…"));
  try {
    const response = await fetch("/api/widgets", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(t(payload.error) || t`Brisanje nije uspjelo (${response.status}).`);
    removeConfiguredWidget(id);
    settingsDialog.close();
  } catch (error) {
    showSettingsStatus(error.message || t("Brisanje widgeta nije uspjelo."), "error");
  } finally {
    setSettingsBusy(false);
  }
});

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (settingsBusy) return;
  const rawPrecision = settingsPrecision.value.trim();
  const precision = rawPrecision === "" ? null : Number(rawPrecision);
  const precisionIsValid =
    precision === null ||
    (Number.isInteger(precision) && precision >= 0 && precision <= 6);
  settingsPrecision.setCustomValidity(
    precisionIsValid ? "" : t("Broj decimala mora biti cijeli broj od 0 do 6.")
  );
  if (!settingsForm.reportValidity() || !precisionIsValid) return;
  const currentWidget = configById.get(settingsId.value);
  if (!currentWidget) return;
  const group = settingsGroup.value.trim();

  const settings = {
    id: settingsId.value,
    label: settingsLabel.value.trim(),
    description: settingsDescription.value.trim(),
    ...(group === widgetGroupName(currentWidget) ? {} : { group }),
    unit: settingsUnit.value.trim(),
    precision,
    writable: settingsWritable.checked,
    visible: settingsVisible.checked,
  };

  setSettingsBusy(true);
  settingsDeleteConfirmation.hidden = true;
  showSettingsStatus(t("Spremam postavke u widgets.json…"));
  try {
    const response = await fetch("/api/widgets/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(t(payload.error) || t`Spremanje nije uspjelo (${response.status}).`);
    }

    applyConfiguredWidget(payload.widget);
    showSettingsStatus(t("Postavke widgeta su spremljene."), "success");
  } catch (error) {
    showSettingsStatus(error.message || t("Spremanje postavki nije uspjelo."), "error");
  } finally {
    setSettingsBusy(false);
  }
});

writeWidget?.addEventListener("change", () => {
  configureWriteValueInput({ clear: true });
  writeStatus.className = "write-status";
  writeStatus.textContent = "";
});

writeForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const widget = configById.get(writeWidget.value);
  const parsedValue = parseWriteValue();
  writeValue.setCustomValidity(parsedValue.valid ? "" : parsedValue.message);
  if (!writeForm.reportValidity() || !widget || widget.writable !== true) return;
  const value = parsedValue.value;

  const confirmed = window.confirm(
    t`Postaviti "${widget.label}" na ${writeValue.value}${widget.unit ? ` ${widget.unit}` : ""}?`
  );
  if (!confirmed) return;

  writeWidget.disabled = true;
  writeValue.disabled = true;
  writeSubmit.disabled = true;
  writeStatus.className = "write-status";
  writeStatus.textContent = t("Šaljem vrijednost kontroleru…");

  try {
    const response = await fetch("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ widgetId: widget.id, value }),
    });
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(t(payload.error) || t`Upis nije uspio (${response.status}).`);
    }
    if (payload.success !== true || payload.id !== widget.id) {
      throw new Error(t("Dashboard nije primio valjanu potvrdu upisa."));
    }

    writeStatus.className = "write-status is-success";
    writeStatus.textContent = t("Kontroler je prihvatio vrijednost. Očitanje će se osvježiti automatski.");
    writeValue.value = "";
  } catch (error) {
    writeStatus.className = "write-status is-error";
    writeStatus.textContent = t`${error.message || t("Upis nije uspio.")} Provjeri trenutačnu vrijednost prije ponovnog pokušaja.`;
  } finally {
    writeWidget.disabled = false;
    writeValue.disabled = false;
    writeSubmit.disabled = false;
  }
});

async function boot() {
  let phase = "configuration";
  try {
    const response = await fetch("/api/config", { cache: "no-store" });
    if (response.status === 401) {
      globalThis.location?.replace("/login");
      return;
    }
    if (!response.ok) throw new Error(t`Konfiguracija nije dostupna (HTTP ${response.status}).`);

    const config = await response.json();
    // The alarm lamp is the main page's only: the technical page shares this file.
    if (config.isAdmin === true && document.body.classList.contains("dashboard-page")) startAlarmChecks();
    const readOnly = config.readOnly === true;
    phase = "initialization";
    deviceDemoMode = config.demoMode === true;
    const deviceContainer = document.querySelector("#device-cards-section");
    const controlDeviceKeys = new Set(config.controlDeviceKeys || []);
    deviceCardView = deviceContainer && globalThis.IoTDeviceCards?.create({
      container: deviceContainer,
      readOnly,
      controlDeviceKeys,
      searchToggleSlot: document.querySelector(".page-header-actions"),
      onWrite: !readOnly || controlDeviceKeys.size ? writeDeviceCommand : undefined,
      onSettings: openDeviceCardSettingsDialog,
      onMove: openBulkRoomDialog,
      onSelectionMode(active) {
        selectionActive = active;
        const select = document.querySelector("#edit-select");
        if (!select) return;
        select.textContent = active ? t("Završi odabir") : t("Odaberi uređaje");
        select.setAttribute("aria-pressed", String(active));
      },
      onRefresh: readOnly && deviceDemoMode ? undefined : refreshDeviceScope,
      onFloors: (floors) => globalThis.IoTSidebar?.setFloors(floors, (key) => deviceCardView?.jumpToFloor(key)),
      showModeBadge: false,
    });
    demoBadge.hidden = !config.demoMode;
    connectionStatus.hidden = config.demoMode === true;
    const hasControl = !readOnly || controlDeviceKeys.size > 0;
    controlModeText = config.demoMode ? "" : hasControl ? t("Stvarno upravljanje") : t("Samo pregled");
    connectionMode.title = hasControl ? t("Aktivne kontrole mijenjaju stvarne uređaje u zgradi.") : t("Ovaj račun može samo pregledavati uređaje.");
    widgetEditingEnabled = config.widgetEditingEnabled === true;
    deviceSettingsEnabled = config.deviceSettingsEnabled === true;
    cardSettingsEnabled = config.cardSettingsEnabled === true;
    applyDeviceSettings(config.deviceSettings || [], config.rooms, config.roomRules, config.floors, config.roomDetails);
    automaticDiscovery.hidden = !widgetEditingEnabled;
    pollInterval.textContent = t`Interval: ${Math.round(config.intervalMs / 1000)} s`;
    config.widgets.forEach(createWidget);
    showAutomaticDiscovery(config.autoDiscovery || { state: "idle" });
    setupWriteControls(config.widgets);
    configureWriteValueInput();
    setupVisibilityControls(config.widgets);
    updateEmptyState();
    if (!readOnly) generalSettingsView = globalThis.IoTDashboardSettings?.create({
      onPolling(state) { pollingState = state; showStatus({ state: deviceConnectionStatus }); },
    });
    generalSettingsView?.setSettings({ settings: config.dashboardSettings, persisted: config.settingsPersisted });
    generalSettingsView?.setPolling(config.polling);
    discoveryAllowed = config.discoveryEnabled === true;
    editMode = setupEditMode(readOnly);
    const requestedAction = globalThis.location?.hash?.slice(1);
    if (["rooms", "visibility", "discovery"].includes(requestedAction)) {
      if (requestedAction === "rooms" && deviceSettingsEnabled) openRoomsDialog();
      else if (requestedAction === "visibility" && widgetEditingEnabled) openVisibilityDialog();
      else if (requestedAction === "discovery" && discoveryAllowed) openDiscoveryDialog();
      // A linked dialog has no opener for the browser to return focus to.
      [roomsUi.dialog, visibilityDialog, discoveryDialog].find((dialog) => dialog?.open)?.addEventListener("close", focusEditEntry, { once: true });
    }
    void refreshDeviceMetadata();

    const events = new EventSource("/events");
    // Cached pages would hold an HTTP connection and restore stale readings and language.
    window.addEventListener("pagehide", () => events.close());
    window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
    events.addEventListener("session-ended", () => {
      events.close();
      window.location.replace("/login");
    });
    events.addEventListener("dashboard-settings", event => generalSettingsView?.setSettings(JSON.parse(event.data)));
    events.addEventListener("polling", event => generalSettingsView?.setPolling(JSON.parse(event.data)));
    events.addEventListener("refresh-error", event => {
      const payload = JSON.parse(event.data);
      const ids = Array.isArray(payload.pointIds) ? payload.pointIds : [];
      for (const id of ids) failedReadbackIds.add(id);
      reportConsoleIssue("readback", payload.error, { scope: "partial", pointCount: ids.length, samplePointIds: ids.slice(0, 3) });
      generalSettingsView?.showError(t`Provjera odabranih očitanja nije uspjela: ${t(payload.error)}`);
    });
    events.addEventListener("dashboard-imported", () => window.location.reload());
    events.addEventListener("snapshot", (event) => {
      reconcileSnapshot(JSON.parse(event.data));
    });
    events.addEventListener("update", (event) => {
      applyPayload(JSON.parse(event.data));
    });
    events.addEventListener("status", (event) => {
      applyPayload(JSON.parse(event.data));
    });
    events.addEventListener("sync", (event) => {
      const payload = JSON.parse(event.data);
      applyPayload(payload);
      recordReadbackSuccess(payload);
    });
    events.addEventListener("config", (event) => {
      const payload = JSON.parse(event.data);
      applyConfiguredWidgets(payload.widgets || [payload.widget], payload.groupRename);
    });
    events.addEventListener("device-settings", (event) => {
      ++deviceSettingsRequest;
      const payload = JSON.parse(event.data);
      applyDeviceSettings(payload.devices, payload.rooms, payload.roomRules, payload.floors, payload.roomDetails);
    });
    events.addEventListener("device-settings-error", () => {
      deviceSettingsWarning = t("Postavke kartica nije moguće spremiti. Provjeri datoteku konfiguracije.");
      refreshDeviceCards();
    });
    events.addEventListener("discovery", (event) => showAutomaticDiscovery(JSON.parse(event.data)));
    events.addEventListener("visibility", (event) => {
      const payload = JSON.parse(event.data);
      setWidgetVisibility(payload.id, payload.visible === true);
    });
    events.addEventListener("removed", (event) => {
      const payload = JSON.parse(event.data);
      removeConfiguredWidgets(Array.isArray(payload.ids) ? payload.ids : [payload.id]);
    });
    events.onopen = () => {
      recoverConsoleIssue("events", "Veza preglednika s dashboard servisom ponovno je uspostavljena.");
      showStatus({ state: "connecting" });
      void refreshSavedDeviceSettings();
    };
    events.onerror = () => {
      reportConsoleIssue("events", "SSE veza nije dostupna.", {
        endpoint: "/events", readyState: events.readyState, browserOnline: globalThis.navigator?.onLine,
      });
      showStatus({ state: "offline", message: t("Veza s dashboard servisom je prekinuta. Pokušavam ponovno.") });
    };
  } catch (error) {
    reportConsoleIssue("startup", error.message, { phase, ...(phase === "configuration" ? { endpoint: "/api/config" } : {}) });
    // Nothing is loading any more; the error status explains why the page is empty.
    const skeleton = document.querySelector(".dc-skeleton");
    if (skeleton) skeleton.hidden = true;
    showStatus({ state: "offline", message: error.message });
  }
}

boot();
