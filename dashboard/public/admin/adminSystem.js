(function () {
  "use strict";
  const { request } = globalThis.IoTAdmin;
  const element = id => document.getElementById(id);
  const faults = new Map();
  let sessionRequest = 0;
  function report(area, message) {
    if (message) faults.set(area, message); else faults.delete(area);
    element("admin-system-status").textContent = [...faults.values()].join(" ");
    element("admin-system-status").classList.toggle("is-error", faults.size > 0);
    element("admin-system-retry").hidden = faults.size === 0;
  }
  const settings = globalThis.IoTDashboardSettings.create({
    onPolling(state) {
      element("admin-polling-status").textContent = state.catalogScan ? "Skeniranje zgrade · očitanja i upravljanje su pauzirani" : state.active ? "Osvježavanje u tijeku"
        : state.paused ? "Automatsko osvježavanje je pauzirano" : "Automatsko osvježavanje je uključeno";
      if (!state.active) void loadHealth();
    },
  });
  async function loadHealth() {
    try {
      const data = await request("/health");
      element("admin-source").textContent = ({ demo: "Demo", connected: "Povezano", starting: "Pokretanje" })[data.source] || "Nije povezano";
      element("admin-health-status").textContent = data.source === "demo" ? "Demo podaci · nema veze sa stvarnim uređajima."
        : data.source === "connected" ? "Veza s izvorom podataka je uspostavljena."
          : "Izvor podataka trenutačno nije povezan. Provjeri vezu i postavke servisa.";
      element("admin-health-status").classList.toggle("is-error", !["demo", "connected", "starting"].includes(data.source));
      const date = data.lastSync && new Date(data.lastSync);
      element("admin-last-sync").textContent = date && Number.isFinite(date.getTime()) ? date.toLocaleString("hr-HR") : "Još nema očitanja";
      report("health", null);
    } catch (error) {
      element("admin-source").textContent = "Nedostupno";
      element("admin-health-status").textContent = "Status izvora podataka nije dostupan.";
      element("admin-last-sync").textContent = "Nije dostupno";
      report("health", `Status sustava nije dostupan. ${error.message}`);
    }
  }
  async function loadSessions() {
    const generation = ++sessionRequest;
    try {
      const data = await request("/api/admin/sessions");
      if (generation !== sessionRequest) return;
      element("admin-session-count").textContent = String(data.total);
      element("admin-current-user").textContent = data.currentUsername;
      document.dispatchEvent(new CustomEvent("admin-sessions-updated", { detail: data }));
      report("sessions", null);
    } catch (error) {
      if (generation !== sessionRequest) return;
      element("admin-session-count").textContent = "—";
      document.dispatchEvent(new CustomEvent("admin-sessions-updated", { detail: null }));
      report("sessions", `Aktivne sesije nisu dostupne. ${error.message}`);
    }
  }
  async function loadSettings() {
    try {
      const data = await request("/api/dashboard/settings");
      settings.setSettings(data);
      settings.setPolling(data.polling);
      settings.setCapabilities(data.capabilities);
      element("admin-rooms-link").hidden = data.capabilities.deviceSettingsEnabled !== true;
      element("admin-visibility-link").hidden = data.capabilities.widgetEditingEnabled !== true;
      element("admin-discovery-link").hidden = data.capabilities.discoveryEnabled !== true;
      report("settings", null);
    } catch (error) { report("settings", `Postavke nisu dostupne. ${error.message}`); }
  }
  async function loadTransfer() {
    try {
      const data = await request("/api/dashboard-transfer/status");
      element("admin-transfer-link").hidden = !data.enabled;
      report("transfer", null);
    } catch (error) { report("transfer", `Prijenos postavki nije dostupan. ${error.message}`); }
  }
  const pointText = count => `${count} ${count % 10 === 1 && count % 100 !== 11 ? "točka" : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? "točke" : "točaka"}`;
  let demoMode = false;
  async function loadInstallation() {
    try {
      const data = await request("/api/admin/system");
      demoMode = data.demoMode;
      element("install-dashboard-version").textContent = data.dashboardVersion || "Nepoznata (lokalni build)";
      const middleware = data.middleware;
      element("install-middleware").textContent = data.demoMode ? "Demo način · ne koristi se"
        : middleware.reachable ? `Dostupan · verzija ${middleware.version || "nepoznata"}` : middleware.error || "Nije dostupan";
      element("install-middleware").classList.toggle("is-error", !data.demoMode && !middleware.reachable);
      element("install-points").textContent = data.demoMode ? "Demo podaci"
        : data.pointCount ? pointText(data.pointCount) : "Još nema točaka. Dodaj ih kroz Dodavanje mjernih točaka.";
      const warning = element("install-version-warning");
      warning.hidden = !data.versionMismatch;
      warning.textContent = data.versionMismatch ? `Dashboard (${data.dashboardVersion}) i middleware (${middleware.version}) imaju različite verzije. Postavi isti IMAGE_TAG za oba servisa.` : "";
      const hints = element("install-hints");
      hints.replaceChildren(...data.hints.map(text => Object.assign(document.createElement("li"), { textContent: text })));
      hints.hidden = data.hints.length === 0;
      element("install-controller-check").disabled = data.demoMode;
      element("install-backup").hidden = !data.backupAvailable;
      report("installation", null);
    } catch (error) { report("installation", `Stanje instalacije nije dostupno. ${error.message}`); }
  }
  element("install-controller-check").addEventListener("click", async () => {
    const button = element("install-controller-check");
    const status = element("install-controller-status");
    button.disabled = true;
    status.classList.remove("is-error", "is-success");
    status.textContent = "Provjeravam vezu s kontrolerom…";
    try {
      const result = await request("/api/admin/system/controller-check", {});
      status.textContent = result.message;
      status.classList.toggle("is-success", result.state === "connected");
      status.classList.toggle("is-error", !["connected", "demo"].includes(result.state));
    } catch (error) {
      status.textContent = error.message;
      status.classList.add("is-error");
    } finally { button.disabled = demoMode; }
  });
  // Same fields and copy as the user's own dialog (public/shared/pushSettings.js); both edit one filter, last save wins.
  function pushSettingsForm(username, index, { configured, types, filter }) {
    const id = name => `admin-push-${index}-${name}`;
    const label = (box, caption) => {
      const node = document.createElement("label");
      node.className = "admin-push-check";
      const span = document.createElement("span");
      span.textContent = caption;
      node.append(box, span);
      return node;
    };
    const input = (type, name) => Object.assign(document.createElement("input"), { type, id: id(name), disabled: !configured });
    const button = (caption, type) => Object.assign(document.createElement("button"), { type, textContent: caption, className: `admin-button${type === "submit" ? "" : " secondary"}`, disabled: !configured });
    const enabled = input("checkbox", "enabled");
    enabled.checked = filter.enabled;
    const all = input("checkbox", "all");
    all.checked = filter.types.length === 0;
    // Keep types saved earlier that the controller no longer reports, so saving does not drop them silently.
    const boxes = [...new Set([...types, ...filter.types])].map((name, position) => {
      const box = input("checkbox", `type-${position}`);
      box.value = name; box.checked = filter.types.includes(name);
      box.addEventListener("change", () => { all.checked = !boxes.some(item => item.checked); });
      return box;
    });
    all.addEventListener("change", () => { if (all.checked) for (const box of boxes) box.checked = false; });
    const fieldset = document.createElement("fieldset");
    fieldset.className = "admin-push-types";
    const legend = document.createElement("legend");
    legend.textContent = "Sustavi";
    fieldset.append(legend, label(all, "Svi sustavi"), ...boxes.map(box => label(box, box.value)));
    const priority = input("number", "priority");
    Object.assign(priority, { min: "0", max: "1000", step: "1", inputMode: "numeric", value: filter.maxPriority ?? "" });
    priority.setAttribute("aria-describedby", id("hint"));
    const priorityLabel = document.createElement("label");
    priorityLabel.htmlFor = priority.id;
    priorityLabel.textContent = "Javi alarme s prioritetom do";
    const hint = document.createElement("div");
    hint.id = id("hint"); hint.className = "admin-push-hint";
    hint.textContent = "Manji broj = hitnije. Prazno polje javlja sve prioritete.";
    const normal = input("checkbox", "normal");
    normal.checked = filter.notifyNormal;
    const test = button("Pošalji probnu obavijest", "button");
    const save = button("Spremi", "submit");
    test.setAttribute("aria-label", `Pošalji probnu obavijest korisniku ${username}`);
    save.setAttribute("aria-label", `Spremi postavke obavijesti korisnika ${username}`);
    const status = document.createElement("div");
    status.className = "admin-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const say = (message, isError = false) => { status.textContent = message; status.classList.toggle("is-error", isError); };
    if (!configured) say("Push obavijesti nisu postavljene na serveru.", true);
    const form = document.createElement("form");
    form.className = "admin-push-form";
    form.append(label(enabled, "Uključeno"), fieldset, priorityLabel, priority, hint, label(normal, "Javi i kad se alarm vrati u normalu"), test, save, status);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      const value = priority.value.trim();
      try {
        await request("/api/admin/push/settings", {
          username, enabled: enabled.checked,
          types: all.checked ? [] : boxes.filter(box => box.checked).map(box => box.value),
          maxPriority: value === "" ? null : Number(value), notifyNormal: normal.checked,
        });
        say("Postavke su spremljene.");
      } catch (error) { say(error.message, true); }
      finally { save.disabled = !configured; }
    });
    test.addEventListener("click", async () => {
      test.disabled = true;
      try {
        const { sent = 0, total = 0 } = await request("/api/admin/push/test", { username });
        if (total) say(`Poslano na ${sent} od ${total} telefona.`, sent < total);
        else say("Probna obavijest nije poslana: nijedan telefon nije registriran.", true);
      } catch (error) { say(error.message, true); }
      finally { test.disabled = !configured; }
    });
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Postavke obavijesti";
    summary.setAttribute("aria-label", `Postavke obavijesti korisnika ${username}`);
    details.append(summary, form);
    return details;
  }
  // Phones that registered for alarm pushes; the section stays hidden when push is unavailable (503).
  async function loadPush() {
    try {
      const { devices, configured, types, filters } = await request("/api/admin/push/devices");
      const byUser = Map.groupBy(devices, device => device.username);
      const rows = [...byUser].sort(([a], [b]) => a.localeCompare(b, "hr")).map(([username, phones], index) => {
        const block = document.createElement("div");
        const heading = document.createElement("h3");
        heading.textContent = `${username} · telefona: ${phones.length}`;
        block.append(heading, ...phones.map(device => {
          const row = document.createElement("p");
          const remove = document.createElement("button");
          remove.type = "button"; remove.className = "admin-button secondary"; remove.textContent = "Ukloni";
          remove.setAttribute("aria-label", `Ukloni telefon ${device.label} korisnika ${username}`);
          remove.addEventListener("click", async () => {
            try { await request("/api/push/devices/remove", { id: device.id }); await loadPush(); }
            catch (error) { element("admin-push-status").textContent = error.message; }
          });
          const seen = new Date(device.lastSeenAt);
          row.append(`${device.label} · zadnje javljanje ${Number.isFinite(seen.getTime()) ? seen.toLocaleString("hr-HR") : "nepoznato"} `, remove);
          return row;
        }), pushSettingsForm(username, index, { configured, types, filter: filters[username] ?? { enabled: false, types: [], maxPriority: null, notifyNormal: false } }));
        return block;
      });
      element("admin-push-devices").replaceChildren(...rows);
      element("admin-push-status").textContent = rows.length ? "" : "Nijedan telefon nije registriran.";
      element("push").hidden = false;
      document.dispatchEvent(new CustomEvent("admin-push-updated", { detail: { phones: Object.fromEntries([...byUser].map(([name, list]) => [name, list.length])) } }));
    } catch {
      element("push").hidden = true;
      document.dispatchEvent(new CustomEvent("admin-push-updated", { detail: null }));
    }
  }
  function loadSystem() { void Promise.all([loadHealth(), loadSessions(), loadSettings(), loadTransfer(), loadInstallation(), loadPush()]); }
  element("admin-system-retry").addEventListener("click", loadSystem);
  document.addEventListener("admin-sessions-refresh", loadSessions);
  document.addEventListener("admin-push-refresh", loadPush);
  const events = new EventSource("/api/dashboard/events");
  events.addEventListener("dashboard-settings", event => settings.setSettings(JSON.parse(event.data)));
  events.addEventListener("polling", event => settings.setPolling(JSON.parse(event.data)));
  events.addEventListener("dashboard-imported", () => window.location.reload());
  events.addEventListener("session-ended", () => { events.close(); window.location.replace("/login"); });
  events.addEventListener("open", () => report("events", null));
  events.addEventListener("error", () => report("events", "Živa veza je prekinuta. Pokušavam se ponovno povezati."));
  const refresh = () => { if (!document.hidden) void Promise.all([loadHealth(), loadSessions()]); };
  const timer = setInterval(refresh, 30_000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pagehide", () => { clearInterval(timer); events.close(); });
  window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
  loadSystem();
})();
