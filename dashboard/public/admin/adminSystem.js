(function () {
  "use strict";
  const { t, locale, plural } = globalThis.IoTI18n;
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
      element("admin-polling-status").textContent = state.catalogScan ? t("Skeniranje zgrade · očitanja i upravljanje su pauzirani") : state.active ? t("Osvježavanje u tijeku")
        : state.paused ? t("Automatsko osvježavanje je pauzirano") : t("Automatsko osvježavanje je uključeno");
      if (!state.active) void loadHealth();
    },
  });
  async function loadHealth() {
    try {
      const data = await request("/health");
      element("admin-source").textContent = ({ demo: "Demo", connected: t("Povezano"), starting: t("Pokretanje") })[data.source] || t("Nije povezano");
      element("admin-health-status").textContent = data.source === "demo" ? t("Demo podaci · nema veze sa stvarnim uređajima.")
        : data.source === "connected" ? t("Veza s izvorom podataka je uspostavljena.")
          : t("Izvor podataka trenutačno nije povezan. Provjeri vezu i postavke servisa.");
      element("admin-health-status").classList.toggle("is-error", !["demo", "connected", "starting"].includes(data.source));
      const date = data.lastSync && new Date(data.lastSync);
      element("admin-last-sync").textContent = date && Number.isFinite(date.getTime()) ? date.toLocaleString(locale) : t("Još nema očitanja");
      report("health", null);
    } catch (error) {
      element("admin-source").textContent = t("Nedostupno");
      element("admin-health-status").textContent = t("Status izvora podataka nije dostupan.");
      element("admin-last-sync").textContent = t("Nije dostupno");
      report("health", t`Status sustava nije dostupan. ${error.message}`);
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
      report("sessions", t`Aktivne sesije nisu dostupne. ${error.message}`);
    }
  }
  async function loadSettings() {
    try {
      const data = await request("/api/dashboard/settings");
      settings.setSettings(data);
      settings.setPolling(data.polling);
      element("admin-rooms-link").hidden = data.capabilities.deviceSettingsEnabled !== true;
      element("admin-visibility-link").hidden = data.capabilities.widgetEditingEnabled !== true;
      element("admin-discovery-link").hidden = data.capabilities.discoveryEnabled !== true;
      report("settings", null);
    } catch (error) { report("settings", t`Postavke nisu dostupne. ${error.message}`); }
  }
  async function loadTransfer() {
    try {
      const data = await request("/api/dashboard-transfer/status");
      element("admin-transfer-link").hidden = !data.enabled;
      report("transfer", null);
    } catch (error) { report("transfer", t`Prijenos postavki nije dostupan. ${error.message}`); }
  }
  const pointText = count => `${count} ${plural(count, t("točka"), t("točke"), t("točaka"))}`;
  let demoMode = false;
  async function loadInstallation() {
    try {
      const data = await request("/api/admin/system");
      demoMode = data.demoMode;
      element("install-dashboard-version").textContent = data.dashboardVersion || t("Nepoznata (lokalni build)");
      const middleware = data.middleware;
      element("install-middleware").textContent = data.demoMode ? t("Demo način · ne koristi se")
        : middleware.reachable ? t`Dostupan · verzija ${middleware.version || t("nepoznata")}` : t(middleware.error) || t("Nije dostupan");
      element("install-middleware").classList.toggle("is-error", !data.demoMode && !middleware.reachable);
      element("install-points").textContent = data.demoMode ? t("Demo podaci")
        : data.pointCount ? pointText(data.pointCount) : t("Još nema točaka. Dodaj ih kroz Dodavanje mjernih točaka.");
      const warning = element("install-version-warning");
      warning.hidden = !data.versionMismatch;
      warning.textContent = data.versionMismatch ? t`Dashboard (${data.dashboardVersion}) i middleware (${middleware.version}) imaju različite verzije. Postavi isti IMAGE_TAG za oba servisa.` : "";
      const hints = element("install-hints");
      hints.replaceChildren(...data.hints.map(text => Object.assign(document.createElement("li"), { textContent: t(text) })));
      hints.hidden = data.hints.length === 0;
      element("install-controller-check").disabled = data.demoMode;
      element("install-backup").hidden = !data.backupAvailable;
      report("installation", null);
    } catch (error) { report("installation", t`Stanje instalacije nije dostupno. ${error.message}`); }
  }
  element("install-controller-check").addEventListener("click", async () => {
    const button = element("install-controller-check");
    const status = element("install-controller-status");
    button.disabled = true;
    status.classList.remove("is-error", "is-success");
    status.textContent = t("Provjeravam vezu s kontrolerom…");
    try {
      const result = await request("/api/admin/system/controller-check", {});
      status.textContent = t(result.message);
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
    legend.textContent = t("Sustavi");
    fieldset.append(legend, label(all, t("Svi sustavi")), ...boxes.map(box => label(box, box.value)));
    const priority = input("number", "priority");
    Object.assign(priority, { min: "0", max: "1000", step: "1", inputMode: "numeric", value: filter.maxPriority ?? "" });
    priority.setAttribute("aria-describedby", id("hint"));
    const priorityLabel = document.createElement("label");
    priorityLabel.htmlFor = priority.id;
    priorityLabel.textContent = t("Javi alarme s prioritetom do");
    const hint = document.createElement("div");
    hint.id = id("hint"); hint.className = "admin-push-hint";
    hint.textContent = t("Manji broj = hitnije. Prazno polje javlja sve prioritete.");
    const normal = input("checkbox", "normal");
    normal.checked = filter.notifyNormal;
    const test = button(t("Pošalji probnu obavijest"), "button");
    const save = button(t("Spremi"), "submit");
    test.setAttribute("aria-label", t`Pošalji probnu obavijest korisniku ${username}`);
    save.setAttribute("aria-label", t`Spremi postavke obavijesti korisnika ${username}`);
    const status = document.createElement("div");
    status.className = "admin-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const say = (message, isError = false) => { status.textContent = message; status.classList.toggle("is-error", isError); };
    if (!configured) say(t("Push obavijesti nisu postavljene na serveru."), true);
    const form = document.createElement("form");
    form.className = "admin-push-form";
    form.append(label(enabled, t("Uključeno")), fieldset, priorityLabel, priority, hint, label(normal, t("Javi i kad se alarm vrati u normalu")), test, save, status);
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
        say(t("Postavke su spremljene."));
      } catch (error) { say(error.message, true); }
      finally { save.disabled = !configured; }
    });
    test.addEventListener("click", async () => {
      test.disabled = true;
      try {
        const { sent = 0, total = 0 } = await request("/api/admin/push/test", { username });
        if (total) say(t`Poslano na ${sent} od ${total} telefona.`, sent < total);
        else say(t("Probna obavijest nije poslana: nijedan telefon nije registriran."), true);
      } catch (error) { say(error.message, true); }
      finally { test.disabled = !configured; }
    });
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = t("Postavke obavijesti");
    summary.setAttribute("aria-label", t`Postavke obavijesti korisnika ${username}`);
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
        heading.textContent = t`${username} · telefona: ${phones.length}`;
        block.append(heading, ...phones.map(device => {
          const row = document.createElement("p");
          const remove = document.createElement("button");
          remove.type = "button"; remove.className = "admin-button secondary"; remove.textContent = t("Ukloni");
          remove.setAttribute("aria-label", t`Ukloni telefon ${device.label} korisnika ${username}`);
          remove.addEventListener("click", async () => {
            try { await request("/api/push/devices/remove", { id: device.id }); await loadPush(); }
            catch (error) { element("admin-push-status").textContent = error.message; }
          });
          const seen = new Date(device.lastSeenAt);
          row.append(t`${device.label} · zadnje javljanje ${Number.isFinite(seen.getTime()) ? seen.toLocaleString(locale) : t("nepoznato")} `, remove);
          return row;
        }), pushSettingsForm(username, index, { configured, types, filter: filters[username] ?? { enabled: false, types: [], maxPriority: null, notifyNormal: false } }));
        return block;
      });
      element("admin-push-devices").replaceChildren(...rows);
      element("admin-push-status").textContent = rows.length ? "" : t("Nijedan telefon nije registriran.");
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
  events.addEventListener("error", () => report("events", t("Živa veza je prekinuta. Pokušavam se ponovno povezati.")));
  const refresh = () => { if (!document.hidden) void Promise.all([loadHealth(), loadSessions()]); };
  const timer = setInterval(refresh, 30_000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pagehide", () => { clearInterval(timer); events.close(); });
  window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
  loadSystem();
})();
