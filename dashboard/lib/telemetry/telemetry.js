const { middlewareRequest } = require("../middlewareClient");

const asArray = (value) => value == null || value === "" ? [] : Array.isArray(value) ? value : [value];

function failure(message, status = 502, code = "TELEMETRY_FAILED") {
  return Object.assign(new Error(message), { status, code });
}

function queryOptions(kind, body = {}) {
  const options = {};
  for (const key of ["historyItemId", "timeFrom", "timeTo", "moreDataRef"]) {
    if (body[key] === undefined || body[key] === "") continue;
    if (typeof body[key] !== "string" || body[key].length > 4096) {
      throw failure(`Neispravno polje: ${key}.`, 400, "INVALID_QUERY");
    }
    options[key] = ["timeFrom", "timeTo"].includes(key) ? body[key].trim() : body[key];
  }
  if (kind === "history") {
    if (!options.historyItemId?.trim() || !options.timeFrom || !options.timeTo) {
      throw failure("Odaberi trend i vremenski raspon.", 400, "INVALID_QUERY");
    }
    for (const key of ["timeFrom", "timeTo"]) {
      if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(options[key]) || !Number.isFinite(Date.parse(options[key]))) {
        throw failure("Datum mora sadržavati vremensku zonu.", 400, "INVALID_QUERY");
      }
      options[key] = new Date(options[key]).toISOString();
    }
    if (options.timeFrom >= options.timeTo) {
      throw failure("Početak mora biti prije kraja razdoblja.", 400, "INVALID_QUERY");
    }
  } else {
    delete options.historyItemId;
    delete options.timeFrom;
    delete options.timeTo;
  }
  return options;
}

function xmlBoolean(value, optional = false) {
  if (optional && value === undefined) return false;
  if (typeof value === "string") value = value.trim();
  if ([true, 1, "true", "1"].includes(value)) return true;
  if ([false, 0, "false", "0"].includes(value)) return false;
  throw failure("Middleware je vratio neispravnu XML oznaku nastavka ili osvježavanja.");
}

function normalizeResponse(kind, payload, prefix = kind === "history" ? "GetHistory" : "GetAlarmEvents") {
  const status = payload?.[`${prefix}ResponseStatus`];
  const errors = asArray(payload?.[`${prefix}ErrorResults`]?.ErrorResult);
  if (errors.length) {
    throw failure(errors.map((item) => String(item.Message || "EWS greška.")).join("; "));
  }
  if (!status || typeof status !== "object") {
    throw failure("Middleware je vratio neprepoznatljiv odgovor.");
  }
  const moreDataAvailable = xmlBoolean(status.MoreDataAvailable);
  const moreDataRef = status.MoreDataRef;
  if (moreDataAvailable && (typeof moreDataRef !== "string" || moreDataRef.length === 0)) throw failure("Nedostaje valjana tekstualna oznaka za nastavak dohvata.");
  const common = { moreDataAvailable, moreDataRef: moreDataAvailable ? moreDataRef : null };
  if (kind === "history") {
    const records = payload.GetHistoryHistoryRecords || {};
    return {
      ...common,
      unit: String(records.Unit || ""),
      valueItemId: String(records.ValueItemId || ""),
      rows: asArray(records.List?.HistoryRecord).map((row) => ({
        timestamp: String(row.TimeStamp ?? ""), value: row.Value ?? null, state: row.State ?? null,
      })),
    };
  }
  return {
    ...common,
    needsRefresh: xmlBoolean(status.NeedsRefresh, true),
    lastUpdate: String(status.LastUpdate ?? ""),
    rows: asArray(payload[`${prefix}AlarmEvents`]?.AlarmEvent).map((row) => ({
      id: String(row.ID ?? ""), sourceId: String(row.SourceID ?? ""),
      source: String(row.SourceName ?? ""), message: String(row.Message ?? ""),
      occurredAt: String(row.TimeStampOccurrence ?? ""), timestamp: String(row.TimeStampTransition ?? ""),
      priority: row.Priority ?? null, state: row.State ?? null, type: String(row.Type ?? ""),
    })),
  };
}

class TelemetryClient {
  constructor(config, fetchImpl = globalThis.fetch) {
    this.config = config;
    this.fetch = fetchImpl;
  }

  async request(endpoint, body) {
    const { middlewareUrl, username, password, timeoutMs } = this.config;
    try {
      const { ok, status, payload } = await middlewareRequest({
        fetchImpl: this.fetch, middlewareUrl: middlewareUrl.replace(/\/+$/, ""), username, password, timeoutMs: timeoutMs || 10000,
      }, endpoint, body);
      // Also recognize faults from older middleware deployments that returned HTTP 200.
      if (payload?.soapFault) {
        const reason = String(payload.soapFault.reason || "EWS greška.");
        throw failure(`Kontroler je odbio zahtjev: ${reason}`);
      }
      if (!ok) throw failure(`Middleware je odbio dohvat (${status}).`);
      if (payload?.error) throw failure("Middleware je prijavio grešku pri dohvatu.");
      return payload;
    } catch (error) {
      if (error.code === "TELEMETRY_FAILED") throw error;
      if (error.timedOut || error.name === "TimeoutError" || error.name === "AbortError") {
        throw failure("Isteklo je vrijeme za dohvat. Pokušaj ponovno.", 504, "TELEMETRY_TIMEOUT");
      }
      throw failure("Dohvat preko middlewarea nije uspio.");
    }
  }

  async browse(containerId = "") {
    if (typeof containerId !== "string" || containerId.length > 4096) {
      throw failure("Neispravan ID mape.", 400, "INVALID_QUERY");
    }
    if (this.config.demoMode) return { items: [{ id: "demo-history", name: "Demo temperatura", kind: "history", unit: "°C" }], errors: [] };
    const payload = await this.request(`/api/containers?id=${encodeURIComponent(containerId)}`);
    const items = [];
    for (const container of asArray(payload.containers)) {
      for (const child of asArray(container.containerItems)) {
        items.push({ id: child.id, name: child.name || child.id, kind: "container", unit: "" });
      }
      for (const item of asArray(container.historyItems)) {
        items.push({ id: String(item.Id), name: String(item.Name || item.Id), kind: "history", unit: String(item.Unit || "") });
      }
    }
    return { items, errors: asArray(payload.errors) };
  }

  async query(kind, body) {
    const options = queryOptions(kind, body);
    if (this.config.demoMode) {
      if (kind === "history") {
        const from = Date.parse(options.timeFrom), to = Date.parse(options.timeTo);
        return { moreDataAvailable: false, moreDataRef: null, unit: "°C", rows: Array.from({ length: 49 }, (_, i) => ({
          timestamp: new Date(from + (to - from) * i / 48).toISOString(),
          value: Math.round((22 + 2 * Math.sin(i / 5)) * 10) / 10, state: 0,
        })) };
      }
      return { moreDataAvailable: false, moreDataRef: null, rows: [{
        id: "demo-alarm", sourceId: "demo-room-temperature", source: "Demo temperatura",
        message: "Demo: temperatura iznad granice", timestamp: new Date().toISOString(),
        occurredAt: new Date().toISOString(), priority: 100, state: 1, type: "Demo",
      }] };
    }
    return normalizeResponse(kind, await this.request(`/api/${kind === "history" ? "history" : "alarms"}/query`, options));
  }

  // Alarm changes since a previous LastUpdate token (EWS GetUpdatedAlarmEvents).
  async alarmUpdates({ lastUpdate, moreDataRef } = {}) {
    if (this.config.demoMode) return { rows: [], moreDataAvailable: false, moreDataRef: null, needsRefresh: false, lastUpdate: "demo" };
    const body = { lastUpdate, ...(moreDataRef ? { moreDataRef } : {}) };
    return normalizeResponse("alarms", await this.request("/api/alarms/updates", body), "GetUpdatedAlarmEvents");
  }

  async alarmTypes() {
    if (this.config.demoMode) return ["Demo"];
    const payload = await this.request("/api/alarm-event-types");
    return asArray(payload?.GetAlarmEventTypesTypes?.Type).map(String);
  }
}

module.exports = { TelemetryClient, normalizeResponse, queryOptions };
