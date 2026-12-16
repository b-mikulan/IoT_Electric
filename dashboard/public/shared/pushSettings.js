// "Obavijesti" dialog: alarm push filter and the user's registered phones.
// Only shown inside the Android app (same user-agent test as theme.js); the API does not check it.
(function () {
  "use strict";
  const { t } = globalThis.IoTI18n;
  const element = id => document.getElementById(id);
  const open = element("push-open");
  if (!open) return;
  open.hidden = !/\bIoTElectricApp\//.test(globalThis.navigator?.userAgent || "");
  if (open.hidden) return;

  const dialog = element("push-dialog");
  const all = element("push-all");
  const types = element("push-types");
  const status = element("push-status");
  const controls = ["enabled", "all", "priority", "normal", "test", "save"].map(name => element(`push-${name}`));
  let typeBoxes = [];

  async function call(url, body) {
    const response = await fetch(url, body === undefined ? { cache: "no-store" } : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 503 && data.code === "PUSH_NOT_CONFIGURED") return null;
    if (!response.ok) throw new Error(t(data.error) || t("Zahtjev nije uspio. Pokušaj ponovno."));
    return data;
  }
  function say(message, isError = false) {
    status.textContent = message;
    status.className = `discovery-status${isError ? " is-error" : ""}`;
  }
  function text(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  }
  function ago(value) {
    const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
    if (!Number.isFinite(minutes)) return t("nepoznato");
    if (minutes < 1) return t("upravo");
    if (minutes < 60) return t`prije ${minutes} min`;
    return minutes < 2880 ? t`prije ${Math.round(minutes / 60)} h` : t`prije ${Math.round(minutes / 1440)} d`;
  }
  function renderDevices(devices) {
    const rows = devices.map(device => {
      const row = document.createElement("li");
      row.className = "push-device";
      const remove = text("button", t("Ukloni"), "btn-flat");
      remove.type = "button";
      remove.setAttribute("aria-label", t`Ukloni telefon ${device.label}`);
      remove.addEventListener("click", async () => {
        try { await call("/api/push/devices/remove", { id: device.id }); await load(); } catch (error) { say(error.message, true); }
      });
      row.append(text("span", t`${device.label} · zadnje javljanje ${ago(device.lastSeenAt)}`), remove);
      if (!device.notificationsAllowed) row.append(text("p", t("Telefon nije dopustio obavijesti."), "settings-context"));
      return row;
    });
    element("push-devices").replaceChildren(...(rows.length ? rows : [text("li", t("Prijavi se u Android aplikaciji IoT Electric."), "settings-context")]));
  }
  function render(data) {
    const configured = data?.configured === true;
    element("push-unconfigured").hidden = configured;
    for (const control of controls) control.disabled = !configured;
    if (!data) return renderDevices([]);
    const { filter } = data;
    element("push-enabled").checked = filter.enabled;
    all.checked = filter.types.length === 0;
    element("push-priority").value = filter.maxPriority ?? "";
    element("push-normal").checked = filter.notifyNormal;
    // Keep types saved earlier that the controller no longer reports, so saving does not drop them silently.
    const names = [...new Set([...data.types, ...filter.types])];
    const labels = [];
    typeBoxes = names.map(name => {
      const box = document.createElement("input");
      box.type = "checkbox"; box.value = name; box.checked = filter.types.includes(name); box.disabled = !configured;
      box.addEventListener("change", () => { all.checked = !typeBoxes.some(item => item.checked); });
      const label = document.createElement("label");
      label.className = "push-row";
      label.append(box, text("span", name));
      labels.push(label);
      return box;
    });
    types.replaceChildren(...labels);
    renderDevices(data.devices);
  }
  let generation = 0;
  async function load() {
    const mine = ++generation;
    // Stay locked until a successful render, so a failed or pending load cannot be saved over the real filter.
    for (const control of controls) control.disabled = true;
    types.replaceChildren();
    typeBoxes = [];
    element("push-devices").replaceChildren();
    try {
      const data = await call("/api/push/settings");
      if (mine === generation) render(data); // a superseded load must not overwrite newer state
    } catch (error) { if (mine === generation) say(error.message, true); }
  }
  all.addEventListener("change", () => { if (all.checked) for (const box of typeBoxes) box.checked = false; });
  open.addEventListener("click", () => {
    say("");
    dialog.showModal();
    element("push-close").focus();
    void load();
  });
  element("push-close").addEventListener("click", () => dialog.close());
  element("push-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (element("push-save").disabled) return;
    const priority = element("push-priority").value.trim();
    try {
      await call("/api/push/settings", {
        enabled: element("push-enabled").checked,
        types: all.checked ? [] : typeBoxes.filter(box => box.checked).map(box => box.value),
        maxPriority: priority === "" ? null : Number(priority),
        notifyNormal: element("push-normal").checked,
      });
      say(t("Postavke su spremljene."));
    } catch (error) { say(error.message, true); }
  });
  element("push-test").addEventListener("click", async () => {
    try {
      const result = await call("/api/push/test", {});
      const { sent = 0, total = 0 } = result || {};
      if (total) say(t`Poslano na ${sent} od ${total} telefona.`, sent < total);
      else say(t("Probna obavijest nije poslana: nijedan telefon nije registriran."), true);
    } catch (error) { say(error.message, true); }
  });
})();
