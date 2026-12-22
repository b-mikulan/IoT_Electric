// 1Home Monitor page. All data goes in with textContent; the API never returns URLs or keys.
const $ = (sel, root = document) => root.querySelector(sel);
const STATE_TEXT = { ok: "ONLINE", degraded: "DEGRADED", offline: "OFFLINE", empty: "BEZ UREĐAJA" };
const NO_DEVICES = "Server radi, ali u njemu još nema uređaja.";
// suggested starting colours for a new tag; any colour can be picked
const PRESETS = ["#2e7d46", "#1c5d99", "#6b3fa0", "#b7790a", "#c2362b", "#00838f", "#ad1457", "#5a646a"];
const open = new Set();
const openHistory = new Set();  // flats whose check history is expanded inside the details
const filters = new Map();  // tag id -> "has" | "not"; not remembered across reloads
const statuses = new Set();  // shown statuses, empty = all
let descending = false;
let items = [];
let tags = [];
let tagging = null;  // connection id whose tags dialog is open
let editing = null;
let timer = null;
let viewer = false;
let limited = false;
const NETWORK = { resident_internet: "Internet stanara", our_router: "Naš router" };

function fmtTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString("hr-HR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("hr-HR", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  if (res.status === 401) location.replace("/login");
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Greška ${res.status}`);
  }
  return res.status === 204 ? null : res.json();
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function fullTime(iso) {
  const d = new Date(iso);
  return iso && Number.isFinite(d.getTime())
    ? d.toLocaleString("hr-HR", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

function serverFacts(sys, at) {
  const facts = el("dl", null, "server-facts");
  for (const [label, value] of [
    ["Zadnji uspješni pregled", fullTime(at)],
    ["Model servera", sys.product],
    ["Verzija", sys.version],
    ["Radi od", fullTime(sys.upSince)],
  ]) {
    const field = el("div");
    field.append(el("dt", label), el("dd", value || "—"));
    facts.append(field);
  }
  return facts;
}

function overviewTable(cls, label, headers, rows) {
  const table = el("table", null, cls);
  table.setAttribute("aria-label", label);
  const head = el("thead"), tr = el("tr"), body = el("tbody");
  for (const header of headers) {
    const th = el("th", header);
    th.scope = "col";
    tr.append(th);
  }
  head.append(tr);
  body.append(...rows);
  table.append(head, body);
  return table;
}

// The time windows end at the snapshot, even when today's check failed.
function activityTable(ov) {
  const headers = ["Vrsta", "Uključeno", "Pokretanja", "Greške"];
  const rows = [];
  for (const [label, a] of [["Automatizacije", ov.automations], ["Scene", ov.scenes]]) {
    if (!a) continue;
    const row = el("tr"), name = el("th", label);
    name.scope = "row";
    const errors = el("td", a.lastDayErrors ?? "—", a.lastDayErrors > 0 ? "bad" : null);
    if (a.lastHourErrors > 0) {
      errors.append(el("small", `${a.lastHourErrors} u satu prije pregleda`, "bad"));
    }
    const cells = [el("td", `${a.enabled ?? "—"} / ${a.total ?? "—"}`), el("td", a.lastDayRuns ?? "—"), errors];
    cells.forEach((cell, i) => { cell.dataset.label = headers[i + 1]; });
    row.append(name, ...cells);
    rows.push(row);
  }
  return overviewTable("activity", "Aktivnost u 24 h prije pregleda", headers, rows);
}

const AREAS = new Map([
  ["devices", "Uređaji"], ["automations", "Automatizacije"], ["scenes", "Scene"],
  ["knx", "KNX"], ["matter", "Matter"],
]);

function problemTable(problems) {
  const rows = problems.map(p => {
    const row = el("tr"), name = el("th", p.name || "—");
    name.scope = "row";
    if (p.id != null && p.id !== "") {
      const id = el("code", String(p.id).slice(0, 8));
      id.title = String(p.id);
      name.append(id);
    }
    const level = el("td", null, "level");
    if (p.severity === "error") level.append(el("span", "Greška", "bad"));
    else if (p.severity === "warning") level.append(el("span", "Upozorenje", "warning"));
    else level.textContent = p.severity || "—";
    const message = p.message === "device is offline (knx)" ? "Uređaj je izvan mreže (KNX)" : p.message;
    row.append(name, el("td", AREAS.get(p.area) || p.area || "—", "area"), el("td", message || "—"), level);
    return row;
  });
  return overviewTable("problems", "Problemi", ["Naziv", "Područje", "Opis", "Razina"], rows);
}

function overviewParts({ overview: ov, overview_at: at, checks }) {
  const status = checks[0]?.status;
  if (!ov) return [el("p", status === "empty" ? NO_DEVICES : "Nema dostupnog pregleda.")];

  const parts = [serverFacts(ov.system || {}, at || ov.serverTime)];
  if (status === "offline") {
    parts.push(el("p", "Zadnja provjera nije uspjela. Prikazani podaci i greške odnose se na raniji pregled.", "stale"));
  }
  if (ov.automations || ov.scenes) {
    const heading = el("h3", "Aktivnost");
    heading.append(el("span", "24 h prije pregleda"));
    parts.push(heading, activityTable(ov));
  }
  const problems = Array.isArray(ov.problems) ? ov.problems : [];
  const heading = el("h3", "Problemi");
  const count = problems.length + (ov.moreProblems || 0);
  if (count) heading.append(el("span", count, "count"));
  parts.push(heading);
  if (problems.length) {
    parts.push(problemTable(problems));
  } else if (!ov.moreProblems) {
    parts.push(el("p", status === "empty" ? NO_DEVICES : "Nema prijavljenih problema."));
  }
  if (ov.moreProblems > 0) parts.push(el("p", `Dodatnih problema izvan popisa: ${ov.moreProblems}.`, "hint"));
  return parts;
}

function offlineSummary(names) {
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
  return [...counts].map(([name, n]) => n > 1 ? `${name} × ${n}` : name).join(", ");
}

async function renderDetails(c, box) {
  const overview = $(".overview", box);
  const toggle = $(".history-btn", box);
  const history = $(".check-history", box);
  const key = c.last ? `${c.last.id}/${c.last.finished_at}` : "none";
  if (box.dataset.check === key) return;
  box.dataset.check = key;
  overview.replaceChildren(el("p", "Učitavanje…"));
  if (!c.last) {
    toggle.hidden = history.hidden = true;
    history.replaceChildren();
  }
  let data;
  try {
    data = await api(`/api/connections/${c.id}/checks`);
  } catch (e) {
    if (box.dataset.check !== key) return;
    delete box.dataset.check; // retry on the next refresh
    overview.replaceChildren(el("p", e.message, "error"));
    toggle.hidden = history.hidden = true;
    return;
  }
  if (box.dataset.check !== key) return;
  overview.replaceChildren(...overviewParts(data));
  toggle.hidden = false;
  toggle.textContent = `Povijest provjera (${data.checks.length})`;
  history.replaceChildren();
  const showHistory = (on) => {
    history.hidden = !on;
    toggle.setAttribute("aria-expanded", String(on));
    if (on && !history.hasChildNodes()) history.append(historyTable(data.checks));
  };
  showHistory(openHistory.has(c.id));
  toggle.onclick = () => {
    openHistory.has(c.id) ? openHistory.delete(c.id) : openHistory.add(c.id);
    showHistory(openHistory.has(c.id));
  };
}

function historyTable(checks) {
  if (!checks.length) return el("p", "Još nema provjera.");
  const table = el("table");
  const head = table.createTHead().insertRow();
  for (const h of ["Vrijeme", "Status", "Uređaji", "KNX", "Detalji"]) head.append(el("th", h));
  const body = table.createTBody();
  for (const ch of checks) {
    const row = body.insertRow();
    row.insertCell().textContent = fmtTime(ch.finished_at);
    row.insertCell().textContent = STATE_TEXT[ch.status] || ch.status;
    row.insertCell().textContent = ch.total == null ? "—" : `${ch.online}/${ch.total}`;
    row.insertCell().textContent = ch.knx.join(", ") || "—";
    row.insertCell().textContent = ch.error || (ch.offline_devices.length ? `offline: ${offlineSummary(ch.offline_devices)}` : "");
  }
  return table;
}

// white or black text, whichever contrasts more with the tag colour (WCAG luminance)
function inkFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? "#ffffff" : "#000000";
}

function tagChip(t, tag = "span") {
  const chip = el(tag, t.name, "tag");
  chip.style.backgroundColor = t.color;  // server accepts only #rrggbb
  chip.style.borderColor = t.color;
  chip.style.color = inkFor(t.color);
  return chip;
}

function nextColor() {
  const used = new Set(tags.map((t) => t.color));
  return PRESETS.find((c) => !used.has(c)) || PRESETS[tags.length % PRESETS.length];
}

async function createTag(form) {
  return api("/api/tags", { method: "POST", body: JSON.stringify({ name: form.name.value, color: form.color.value }) });
}

function renderNetwork(c, box) {
  box.hidden = !limited && Object.keys(NETWORK).every(key => c[key] == null);
  if (box.hidden) return;
  box.replaceChildren(...Object.entries(NETWORK).map(([key, label]) => {
    const field = el("span", label + " ");
    const value = el("strong", c[key] == null ? "—" : c[key] ? "Da" : "Ne");
    if (c[key] == null) value.setAttribute("aria-label", "Nepoznato");
    field.append(value);
    return field;
  }));
}

function rowStatus(c) {
  if (!limited) return c.last?.status;
  return c.online == null ? undefined : c.online ? "ok" : "offline";
}

function renderRow(c, li = $(limited ? "#availability-row" : "#row").content.firstElementChild.cloneNode(true)) {
  li.dataset.id = String(c.id);
  const state = rowStatus(c);
  li.className = `row ${state || "none"}`;
  $(".name", li).textContent = c.name;
  const byId = new Map(tags.map((t) => [t.id, t]));
  $(".tags", li).replaceChildren(...c.tags.filter((id) => byId.has(id)).map((id) => tagChip(byId.get(id))));
  $(".state", li).textContent = c.running ? "PROVJERA…" : STATE_TEXT[state] || "NIJE PROVJERENO";
  const check = $(".check", li);
  check.disabled = c.running;
  check.setAttribute("aria-label", `Provjeri ${c.name}`);
  check.onclick = () => run(() => api(`/api/connections/${c.id}/check`, { method: "POST" }));
  renderNetwork(c, $(".network", li));
  if (limited) return li;

  const last = c.last;
  $(".devices", li).textContent = last && last.total != null ? `${last.online}/${last.total} uređaja` : "";
  $(".knx", li).textContent = last && last.knx.length ? `KNX ${last.knx.join(", ")}` : "";
  $(".time", li).textContent = last ? fmtTime(last.finished_at) : "";
  const hist = $(".history", li);
  hist.replaceChildren(...[...c.recent].reverse().map(s => el("i", null, s)));
  $(".sub", li).textContent = !last ? "" : last.error ? last.error
    : last.status === "empty" ? NO_DEVICES
    : last.offline_devices.length ? `offline: ${offlineSummary(last.offline_devices)}` : "";

  const summary = $(".summary", li);
  const details = $(".details", li);
  const tagNames = c.tags.filter((id) => byId.has(id)).map((id) => byId.get(id).name);
  summary.setAttribute("aria-label", `${c.name}, ${$(".state", li).textContent}`
    + (tagNames.length ? `, tagovi: ${tagNames.join(", ")}` : "") + ", prikaži detalje");
  const show = (on) => {
    details.hidden = !on;
    summary.setAttribute("aria-expanded", String(on));
    if (on) void renderDetails(c, details);
  };
  show(open.has(c.id));
  summary.onclick = () => {
    open.has(c.id) ? open.delete(c.id) : open.add(c.id);
    show(open.has(c.id));
  };

  if (viewer) {
    for (const button of li.querySelectorAll(".tags-btn, .edit, .delete")) button.remove();
    return li;
  }
  const tagsBtn = $(".tags-btn", li);
  tagsBtn.setAttribute("aria-label", `Tagovi za ${c.name}`);
  tagsBtn.onclick = () => openTags(c.id);
  $(".edit", li).onclick = () => openDialog(c);
  $(".delete", li).onclick = () => {
    if (confirm(`Obrisati konekciju „${c.name}” i njenu povijest? Ovo se ne može poništiti.`)) {
      open.delete(c.id);
      openHistory.delete(c.id);
      run(() => api(`/api/connections/${c.id}`, { method: "DELETE" }));
    }
  };
  return li;
}

function matches(c) {
  return (!statuses.size || statuses.has(rowStatus(c))) && [...filters].every(([id, mode]) => c.tags.includes(id) === (mode === "has"));
}

function renderFilters() {
  const known = new Set(tags.map((t) => t.id));
  for (const id of filters.keys()) if (!known.has(id)) filters.delete(id);
  $("#filters").hidden = tags.length === 0 && !viewer;
  for (const b of $("#status-chips").children) {
    const on = statuses.has(b.dataset.status);
    b.classList.toggle("has", on);
    b.setAttribute("aria-pressed", String(on));
  }
  $("#filter-chips").replaceChildren(...tags.map((t) => {
    const mode = filters.get(t.id);
    const b = tagChip(t, "button");
    b.type = "button";
    b.classList.add("filter-chip");
    if (mode) b.classList.add(mode);
    b.textContent = mode === "has" ? `✓ ${t.name}` : mode === "not" ? `✗ nema: ${t.name}` : t.name;
    b.setAttribute("aria-pressed", String(Boolean(mode)));
    b.setAttribute("aria-label", `Filter ${t.name}: ${mode === "has" ? "ima" : mode === "not" ? "nema" : "isključen"}`);
    b.title = "Klik: ima → nema → bez filtera";
    b.addEventListener("click", () => {
      const next = { undefined: "has", has: "not", not: undefined }[mode];
      next ? filters.set(t.id, next) : filters.delete(t.id);
      renderList();
    });
    return b;
  }));
  $("#filter-clear").hidden = !filters.size && !statuses.size;
}

function renderList() {
  renderFilters();
  const shown = items.filter(matches);
  if (viewer) shown.sort((a, b) => a.name.localeCompare(b.name, "hr", { numeric: true }) * (descending ? -1 : 1));
  // Keep the focused control and the open history in place across polling cycles.
  const list = $("#list");
  const rows = new Map([...list.children].map(row => [Number(row.dataset.id), row]));
  for (const [index, c] of shown.entries()) {
    const row = renderRow(c, rows.get(c.id));
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
  }
  while (list.children.length > shown.length) list.lastElementChild.remove();
  $("#empty").hidden = shown.length > 0;
  $("#empty").textContent = items.length ? "Nijedan stan ne odgovara filteru."
    : viewer ? "Još nema konekcija." : "Još nema konekcija. Dodaj prvu gumbom „+ Dodaj”.";
  $("#filter-count").textContent = filters.size || statuses.size ? `Prikazano ${shown.length} od ${items.length}` : "";
}

let refreshSeq = 0;
async function refresh() {
  clearTimeout(timer);
  const seq = ++refreshSeq;
  let busy = false;
  try {
    const answer = limited ? await api("/api/availability")
      : await Promise.all([api("/api/connections"), api("/api/tags"), api("/api/status")]);
    if (seq !== refreshSeq) return; // a newer refresh started: its answer, and its timer, win
    if (limited) {
      ({ connections: items, tags } = answer);
      busy = items.some(c => c.running);
      const online = items.filter(c => c.online === true).length;
      $("#meta").textContent = busy ? "Provjera u tijeku…" : `1Home serveri online: ${online} od ${items.length}`;
    } else {
      let status;
      [items, tags, status] = answer;
      busy = status.running.length > 0;
      const next = status.next_full ? ` · sljedeća ${fmtTime(status.next_full)}` : "";
      $("#meta").textContent = (busy ? "Provjera u tijeku… · " : "")
        + `zadnja puna provjera ${fmtTime(status.last_full)}${next}`;
    }
    renderList();
    $("#check-all").disabled = busy;
  } catch (e) {
    if (seq !== refreshSeq) return;
    $("#meta").textContent = `Servis nije dostupan: ${e.message}`;
  }
  timer = setTimeout(refresh, busy ? 3000 : 60000);
}

async function run(action) {
  try {
    await action();
  } catch (e) {
    alert(e.message);
  }
  refresh();
}

function openDialog(c) {
  if ($("#dialog").open) return;
  editing = c || null;
  const form = $("#form");
  form.reset();
  $("#form-error").textContent = "";
  $("#dialog-title").textContent = c ? `Uredi: ${c.name}` : "Nova konekcija";
  form.name.value = c ? c.name : "";
  for (const key of Object.keys(NETWORK)) {
    form.elements[key].value = c?.[key] == null ? "" : String(c[key]);
  }
  form.url.required = !c;
  for (const f of [form.url, form.token]) f.placeholder = c ? "ostavi prazno = bez promjene" : "";
  $("#dialog").showModal();
}

$("#form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const body = { name: form.name.value, url: form.url.value, token: form.token.value };
  for (const key of Object.keys(NETWORK)) {
    const value = form.elements[key].value;
    const flag = value === "" ? null : value === "true";
    if (flag !== (editing?.[key] ?? null)) body[key] = flag;
  }
  try {
    if (editing) await api(`/api/connections/${editing.id}`, { method: "PATCH", body: JSON.stringify(body) });
    else await api("/api/connections", { method: "POST", body: JSON.stringify(body) });
    form.reset();  // do not keep the URL or key in the page after saving
    $("#dialog").close();
    refresh();
  } catch (e) {
    $("#form-error").textContent = e.message;
  }
});
$("#cancel").addEventListener("click", () => { $("#form").reset(); $("#dialog").close(); });
$("#add").addEventListener("click", () => openDialog(null));
$("#check-all").addEventListener("click", () => run(() => api("/api/check", { method: "POST" })));


function renderTagOptions() {
  const c = items.find((x) => x.id === tagging);
  if (!c) { $("#tags-dialog").close(); return; }
  $("#tags-title").textContent = `Tagovi: ${c.name}`;
  $("#tag-options").replaceChildren(...tags.map((t) => {
    const li = el("li");
    const label = el("label", null, "check");
    const box = el("input");
    box.type = "checkbox";
    box.checked = c.tags.includes(t.id);
    box.addEventListener("change", () => setTag(c.id, t.id, box.checked));
    label.append(box, tagChip(t));
    li.append(label);
    return li;
  }));
  if (!tags.length) $("#tag-options").append(el("li", "Još nema spremljenih tagova.", "hint"));
}

// the dialog may be closed or opened for another flat before the request fails
function tagError(cid, e) {
  if (tagging === cid) $("#tags-error").textContent = e.message;
  else alert(`Tagovi za ${items.find((c) => c.id === cid)?.name ?? "obrisani stan"}: ${e.message}`);
}

async function setTag(cid, tid, on) {
  $("#tags-error").textContent = "";
  try {
    await api(`/api/connections/${cid}/tags/${tid}`, { method: on ? "PUT" : "DELETE" });
  } catch (e) {
    tagError(cid, e);
  }
  await refresh();
  renderTagOptions();
}

function openTags(cid) {
  if ($("#tags-dialog").open) return;
  tagging = cid;
  const form = $("#new-tag-form");
  form.reset();
  form.color.value = nextColor();
  $("#tags-error").textContent = "";
  renderTagOptions();
  $("#tags-dialog").showModal();
}

$("#new-tag-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const cid = tagging;  // the dialog may be reopened for another flat while the requests run
  const submit = $("button[type=submit]", form);
  if (submit.disabled) return;
  const sent = form.name.value;
  submit.disabled = true;
  $("#tags-error").textContent = "";
  let saved = false;
  try {
    const t = await createTag(form);
    await api(`/api/connections/${cid}/tags/${t.id}`, { method: "PUT" });
    saved = tagging === cid && form.name.value === sent;  // keep what was typed meanwhile
    if (saved) form.name.value = "";
  } catch (e) {
    tagError(cid, e);
  } finally {
    submit.disabled = false;
  }
  await refresh();
  renderTagOptions();
  if (saved && tagging === cid && !form.name.value) form.color.value = nextColor();
});
$("#tags-done").addEventListener("click", () => $("#tags-dialog").close());
$("#tags-dialog").addEventListener("close", () => { tagging = null; });

function renderManage() {
  $("#manage-empty").hidden = tags.length > 0;
  $("#manage-list").replaceChildren(...tags.map((t) => {
    const li = el("li");
    const name = el("input");
    name.value = t.name;
    name.maxLength = 30;
    name.setAttribute("aria-label", `Naziv taga ${t.name}`);
    const color = el("input");
    color.type = "color";
    color.value = t.color;
    color.setAttribute("aria-label", `Boja taga ${t.name}`);
    const save = el("button", "Spremi", "btn sm");
    save.type = "button";
    save.setAttribute("aria-label", `Spremi tag ${t.name}`);
    save.addEventListener("click", () => manage(() => api(`/api/tags/${t.id}`,
      { method: "PATCH", body: JSON.stringify({ name: name.value, color: color.value }) })));
    const del = el("button", "Obriši", "btn sm danger");
    del.type = "button";
    del.setAttribute("aria-label", `Obriši tag ${t.name}`);
    del.addEventListener("click", () => {
      const n = items.filter((c) => c.tags.includes(t.id)).length;
      if (confirm(`Obrisati tag „${t.name}”? Uklonit će se sa svih stanova (${n}).`)) {
        manage(() => api(`/api/tags/${t.id}`, { method: "DELETE" }));
      }
    });
    li.append(tagChip(t), name, color, save, del);
    return li;
  }));
}

async function manage(action) {
  $("#manage-error").textContent = "";
  try {
    await action();
  } catch (e) {
    $("#manage-error").textContent = e.message;
  }
  await refresh();
  renderManage();
}

$("#manage-new-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const submit = $("button[type=submit]", form);
  if (submit.disabled) return;
  submit.disabled = true;
  await manage(async () => {
    await createTag(form);
    form.name.value = "";
  });
  submit.disabled = false;
  form.color.value = nextColor();
});

$("#manage-tags").addEventListener("click", () => {
  if ($("#manage-dialog").open) return;
  $("#manage-error").textContent = "";
  $("#manage-new-form").reset();
  $("#manage-new-form").color.value = nextColor();
  renderManage();
  $("#manage-dialog").showModal();
});
$("#manage-done").addEventListener("click", () => $("#manage-dialog").close());

$("#filter-clear").addEventListener("click", () => { filters.clear(); statuses.clear(); renderList(); });

$("#sort").addEventListener("click", () => {
  descending = !descending;
  $("#sort").textContent = descending ? "Naziv Z–A" : "Naziv A–Z";
  renderList();
});

function addStatusFilters() {
  for (const [status, text] of Object.entries(STATE_TEXT)) {
    if (limited && status !== "ok" && status !== "offline") continue;
    const b = el("button", text, "tag filter-chip status-chip");
    b.type = "button";
    b.dataset.status = status;
    b.addEventListener("click", () => {
      statuses.has(status) ? statuses.delete(status) : statuses.add(status);
      renderList();
    });
    $("#status-chips").append(b);
  }
  $("#sort").hidden = false;
}

$("#access").addEventListener("click", async () => {
  $("#access").disabled = true;
  try {
    const [{ enabled }, visible] = await Promise.all([api("/api/status-account"), api("/api/availability")]);
    $("#access-state").textContent = enabled ? "je uključen." : "je isključen.";
    $("#disable-access").hidden = !enabled;
    $("#save-access").textContent = enabled ? "Promijeni lozinku" : "Uključi";
    $("#shared-tags").replaceChildren(...visible.tags.map(t => tagChip(t)));
    if (!visible.tags.length) $("#shared-tags").textContent = "Nema vidljivih tagova.";
    $("#access-error").textContent = "";
    $("#access-dialog").showModal();
  } catch (e) {
    alert(e.message);
  } finally {
    $("#access").disabled = false;
  }
});

async function changeAccess(options) {
  $("#save-access").disabled = $("#disable-access").disabled = true;
  try {
    await api("/api/status-account", options);
    $("#access-dialog").close();
    $("#meta").textContent = options.method === "DELETE" ? "Vanjski pristup je isključen." : "Lozinka za račun status je spremljena.";
  } catch (e) {
    $("#access-error").textContent = e.message;
  } finally {
    $("#save-access").disabled = $("#disable-access").disabled = false;
  }
}

$("#access-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const { password, repeat } = event.target.elements;
  if (password.value !== repeat.value) {
    $("#access-error").textContent = "Lozinke se ne podudaraju.";
    return;
  }
  changeAccess({ method: "PUT", body: JSON.stringify({ password: password.value }) });
});
$("#disable-access").addEventListener("click", () => {
  if (confirm("Isključiti račun status i odjaviti njegove korisnike?")) changeAccess({ method: "DELETE" });
});
$("#cancel-access").addEventListener("click", () => $("#access-dialog").close());
$("#access-dialog").addEventListener("close", () => $("#access-form").reset());

$("#logout").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
    location.replace("/login");
  } catch (e) {
    $("#meta").textContent = e.message;
  }
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});

async function start() {
  const { user } = await api("/api/session");
  if (!user || user.must_change_password) return location.replace("/login");
  viewer = user.role !== "admin";
  limited = user.role === "limited";
  $("#account").textContent = user.username;
  if (!viewer) {
    initAccounts(user);
    $("#access").hidden = false;
    $("#manage-tags").hidden = false;
    $("#add").hidden = false;
  } else {
    addStatusFilters();
  }
  await refresh();
}

start().catch((e) => { $("#meta").textContent = e.message; });
