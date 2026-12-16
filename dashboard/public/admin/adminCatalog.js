(function () {
  "use strict";
  const { t, locale } = globalThis.IoTI18n;
  const { request } = globalThis.IoTAdmin;
  const get = name => document.getElementById(`catalog-${name}`);
  const states = { starting: t("Priprema"), running: t("Skeniranje"), stopping: t("Pauziranje"), indexing: t("Spremanje kataloga"), paused: t("Pauzirano"), interrupted: t("Prekinuto"), partial: t("Potrebna provjera"), failed: t("Greška"), completed: t("Završeno") };
  const maxSelection = 1000;
  const selectedDevices = new Set();
  let data = { jobs: [], enabled: false, busy: false }, selected = "", busy = false, refreshing = false, offset = 0, search = "", browserKey = "", deviceRequest = 0;
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const job = () => data.jobs.find(item => item.id === selected);
  function status(message, error = false) {
    get("status").textContent = message;
    get("status").classList.toggle("is-error", error);
  }
  function importStatus(message, state = "") {
    const notice = get("import-status");
    notice.classList.toggle("is-success", state === "success");
    notice.classList.toggle("is-error", state === "error");
    notice.textContent = message;
  }
  const canSelectDevices = () => browserKey !== "" && data.importEnabled && job()?.importable && !data.busy && !busy;
  const deviceCheckboxes = () => get("devices").querySelectorAll('input[type="checkbox"]');
  function selectionControls() {
    const enabled = canSelectDevices();
    const full = selectedDevices.size >= maxSelection;
    get("import").disabled = !enabled || selectedDevices.size === 0;
    const summary = get("selected");
    let message = t`Odabrano uređaja: ${selectedDevices.size}.`;
    if (data.busy) message += t(" Dodavanje je dostupno kad skeniranje stane.");
    else if (!data.importEnabled || !job()?.importable) message += t(" Dodavanje iz ove snimke nije dostupno.");
    else if (full) message += t` Dosegnut je limit od ${maxSelection} uređaja po dodavanju.`;
    if (summary.textContent !== message) summary.textContent = message;
    let hasSelected = false;
    let hasUnselected = false;
    for (const checkbox of deviceCheckboxes()) {
      checkbox.checked = selectedDevices.has(checkbox.value);
      checkbox.disabled = !enabled || (full && !checkbox.checked);
      if (checkbox.checked) hasSelected = true;
      else hasUnselected = true;
    }
    get("select-visible").disabled = !enabled || full || !hasUnselected;
    get("clear-visible").disabled = !enabled || !hasSelected;
  }
  function selectVisibleDevices(checked) {
    if (!canSelectDevices()) return;
    for (const checkbox of deviceCheckboxes()) {
      if (checked) {
        if (selectedDevices.size >= maxSelection) break;
        selectedDevices.add(checkbox.value);
      } else selectedDevices.delete(checkbox.value);
    }
    selectionControls();
  }
  function controls() {
    const confirmed = get("confirm").checked;
    get("start").disabled = busy || data.busy || !data.enabled || !confirmed;
    get("resume").disabled = busy || data.busy || !data.enabled || !confirmed || !job()?.canResume;
    const active = data.jobs.find(item => item.id === data.activeId);
    get("pause").disabled = busy || !data.busy || ["stopping", "indexing"].includes(active?.state);
    for (const name of ["root", "profile", "limit", "confirm", "retry"]) get(name).disabled = busy || data.busy;
    get("job").disabled = busy;
    selectionControls();
  }
  async function devices() {
    const current = job(), version = ++deviceRequest;
    get("devices").replaceChildren();
    selectionControls();
    get("prev").disabled = get("next").disabled = true;
    get("devices-status").textContent = t("Učitavam uređaje…");
    try {
      const page = await request(`/api/admin/catalog/${current.id}/devices?search=${encodeURIComponent(search)}&offset=${offset}`);
      if (version !== deviceRequest || selected !== current.id) return;
      get("devices-status").textContent = page.total ? t`Prikaz ${offset + 1}–${offset + page.items.length} od ${page.total} uređaja.` : t("Nema uređaja za odabranu pretragu.");
      for (const device of page.items) {
        const row = node("article", undefined, "organization-item");
        const label = node("label", undefined, "admin-checkbox");
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.value = device.key;
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) selectedDevices.add(device.key);
          else selectedDevices.delete(device.key);
          selectionControls();
        });
        label.append(checkbox, node("strong", device.label || device.key));
        const heading = node("div", undefined, "catalog-device-heading");
        heading.append(label);
        if (device.onDashboard === true) heading.append(node("span", t("Na dashboardu"), "catalog-device-badge"));
        row.append(heading, node("p", `${device.type} · ${device.room_label || t("Bez prepoznate prostorije")}`, "admin-hint"), node("code", device.key));
        get("devices").append(row);
      }
      selectionControls();
      get("prev").disabled = offset === 0;
      get("next").disabled = offset + page.items.length >= page.total;
    } catch (error) { if (version === deviceRequest) get("devices-status").textContent = error.message; }
  }
  function render() {
    get("history").hidden = !data.jobs.length;
    const options = data.jobs.map(item => {
      const option = node("option", `${new Date(item.createdAt).toLocaleString(locale)} · ${states[item.state] || item.state}`);
      option.value = item.id; return option;
    });
    get("job").replaceChildren(...options);
    if (!job()) selected = data.activeId || data.jobs[0]?.id || "";
    get("job").value = selected;
    const current = job();
    const browsable = Boolean(current?.catalog) && current.id !== data.activeId;
    get("browser").hidden = get("import").hidden = get("selected").hidden = !browsable;
    const key = browsable ? `${current.id}:${current.catalog.snapshotId}` : "";
    if (key !== browserKey) {
      browserKey = key;
      ++deviceRequest;
      offset = 0;
      selectedDevices.clear();
      importStatus("");
      if (browsable) void devices();
    }
    controls();
    if (!current) return;
    get("message").textContent = `${states[current.state] || current.state}: ${t(current.message)}`;
    get("scope").textContent = `${current.profile === "full" ? t("Sve dostupne grane") : t("Uređaji i točke")} · ${current.root || t("Cijela dostupna zgrada")}`;
    const summary = current.summary || {}, counts = summary.states || {};
    const pairs = [[t("Zahtjevi u ovom pokretanju"), `${current.requests || 0}${current.maxRequests ? ` / ${current.maxRequests}` : ""}`], [t("Spremljene stranice"), summary.pages || 0], [t("Grane na čekanju"), counts.pending || 0], [t("Greške / nepotpune grane"), (counts.error || 0) + (counts.partial || 0) + (counts.unknown || 0)], [t("Preskočene grane"), counts.pruned || 0]];
    if (current.catalog) pairs.push([t("Uređaji u katalogu"), current.catalog.devices], [t("Točke u katalogu"), current.catalog.points]);
    get("counts").replaceChildren(...pairs.map(([label, value]) => { const div = node("div"); div.append(node("dt", label), node("dd", String(value))); return div; }));
    get("coverage").textContent = summary.completenessConfirmed ? t("Potpunost dostupnog obuhvata je potvrđena.") : t("Ukupan broj grana unaprijed nije poznat. Potpunost cijele zgrade nije potvrđena; provjeri preskočene i neuspjele grane.");
    get("downloads").replaceChildren(...(current.files || []).map(file => {
      const link = node("a", t`Preuzmi ${file}`, "admin-text-button");
      link.href = `/api/admin/catalog/${current.id}/files/${encodeURIComponent(file)}`; return link;
    }));
  }
  async function refresh({ updateDevices = false } = {}) {
    if (refreshing) return;
    refreshing = true;
    try {
      data = await request("/api/admin/catalog/status");
      const previousKey = browserKey;
      render();
      if (updateDevices && browserKey && browserKey === previousKey) void devices();
      status(!data.enabled ? t("Skeniranje nije dostupno u demo načinu ili bez backend vjerodajnica.") : data.busy ? t("Skeniranje je aktivno. Očitanja i upravljanje su privremeno pauzirani.") : t("Spremno. Odaberi novi sken ili nastavi spremljeni napredak."));
    } catch (error) { status(error.message, true); }
    finally { refreshing = false; }
  }
  async function action(kind) {
    if (busy) return;
    busy = true; controls();
    try {
      const body = kind === "pause" ? { id: data.activeId } : {
        confirmPause: get("confirm").checked, maxRequests: Number(get("limit").value),
        ...(kind === "resume" ? { resumeId: selected, retryFailed: get("retry").checked } : { root: get("root").value, profile: get("profile").value }),
      };
      const result = await request(`/api/admin/catalog/${kind === "pause" ? "pause" : "start"}`, body);
      selected = result.id; get("confirm").checked = false;
      await refresh();
    } catch (error) { status(error.message, true); }
    finally { busy = false; controls(); }
  }
  async function importDevices() {
    if (!canSelectDevices() || !selectedDevices.size) return;
    const id = selected;
    const deviceKeys = [...selectedDevices];
    busy = true;
    controls();
    importStatus(t("Dodajem mjerne točke odabranih uređaja…"));
    try {
      const result = await request(`/api/admin/catalog/${id}/import`, { deviceKeys });
      selectedDevices.clear();
      importStatus(t`Dodano točaka: ${result.added}. Preskočeno postojećih točaka: ${result.skipped}.`, "success");
      if (selected === id && browserKey) await devices();
    } catch (error) { importStatus(error.message, "error"); }
    finally { busy = false; controls(); }
  }
  for (const kind of ["start", "pause", "resume"]) get(kind).addEventListener("click", () => void action(kind));
  get("import").addEventListener("click", () => void importDevices());
  get("refresh").addEventListener("click", () => void refresh({ updateDevices: true }));
  get("confirm").addEventListener("change", controls);
  get("job").addEventListener("change", () => { selected = get("job").value; render(); });
  get("search-form").addEventListener("submit", event => { event.preventDefault(); search = get("search").value.trim(); offset = 0; void devices(); });
  get("select-visible").addEventListener("click", () => selectVisibleDevices(true));
  get("clear-visible").addEventListener("click", () => selectVisibleDevices(false));
  get("prev").addEventListener("click", () => { offset = Math.max(0, offset - 50); void devices(); });
  get("next").addEventListener("click", () => { offset += 50; void devices(); });
  void refresh();
  setInterval(() => { if (!document.hidden && !busy) void refresh(); }, 4000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !busy) void refresh({ updateDevices: true }); });
}());
