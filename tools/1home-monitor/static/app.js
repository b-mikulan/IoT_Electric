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

// one line for overview.automations or overview.scenes; older servers may lack fields
function activity(label, a) {
  const p = el("p", `${label}: ${a.enabled ?? "?"} od ${a.total ?? "?"} uključeno · zadnja 24 h: `
    + `pokretanja ${a.lastDayRuns ?? "?"}, `);
  p.append(el("span", `greške ${a.lastDayErrors ?? "?"}`, a.lastDayErrors > 0 ? "bad" : null));
  if (a.lastHourErrors > 0) p.append(el("span", ` (zadnji sat: ${a.lastHourErrors})`, "bad"));
  return p;
}

async function renderDetails(c, box) {
  box.replaceChildren(el("p", "Učitavanje…"));
  const data = await api(`/api/connections/${c.id}/checks`);
  const ov = data.overview;
  const problems = (ov && ov.problems) || [];
  const parts = [];
  if (ov) {
    const sys = ov.system || {};
    parts.push(el("h3", "Sustav (zadnji uspješni pregled)"), el("p", [`Verzija ${sys.version || "?"}`, sys.product,
      sys.upSince && `radi od ${fmtTime(sys.upSince)}`].filter(Boolean).join(" · ")));
    if (ov.automations) parts.push(activity("Automatizacije", ov.automations));
    if (ov.scenes) parts.push(activity("Scene", ov.scenes));
  }
  parts.push(el("h3", "Problemi"));
  if (problems.length) {
    const ul = el("ul");
    for (const p of problems) ul.append(el("li", `${p.name || "?"}: ${p.message || ""} (${p.area || "?"})`));
    parts.push(ul);
  } else {
    parts.push(el("p", data.checks[0]?.status === "empty" ? NO_DEVICES
      : data.overview ? "Nema prijavljenih problema." : "Još nema uspješnog pregleda."));
  }
  const toggle = el("button", `Povijest provjera (${data.checks.length})`, "btn sm history-btn");
  toggle.type = "button";
  const history = el("div");
  const showHistory = (on) => {
    history.hidden = !on;
    toggle.setAttribute("aria-expanded", String(on));
  };
  showHistory(openHistory.has(c.id));
  toggle.addEventListener("click", () => {
    openHistory.has(c.id) ? openHistory.delete(c.id) : openHistory.add(c.id);
    showHistory(openHistory.has(c.id));
  });
  parts.push(toggle, history);
  const table = el("table");
  const head = table.createTHead().insertRow();
  for (const h of ["Vrijeme", "Status", "Uređaji", "KNX", "Detalji"]) head.append(el("th", h));
  const body = table.createTBody();
  for (const ch of data.checks) {
    const row = body.insertRow();
    row.insertCell().textContent = fmtTime(ch.finished_at);
    row.insertCell().textContent = STATE_TEXT[ch.status] || ch.status;
    row.insertCell().textContent = ch.total == null ? "—" : `${ch.online}/${ch.total}`;
    row.insertCell().textContent = ch.knx.join(", ") || "—";
    row.insertCell().textContent = ch.error || (ch.offline_devices.length ? `offline: ${ch.offline_devices.join(", ")}` : "");
  }
  history.append(data.checks.length ? table : el("p", "Još nema provjera."));
  box.replaceChildren(...parts);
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

function renderRow(c) {
  const li = $("#row").content.firstElementChild.cloneNode(true);
  const last = c.last;
  li.classList.add(last ? last.status : "none");
  $(".name", li).textContent = c.name;
  const byId = new Map(tags.map((t) => [t.id, t]));
  $(".tags", li).append(...c.tags.filter((id) => byId.has(id)).map((id) => tagChip(byId.get(id))));
  $(".state", li).textContent = c.running ? "PROVJERA…" : last ? STATE_TEXT[last.status] : "NIJE PROVJERENO";
  $(".devices", li).textContent = last && last.total != null ? `${last.online}/${last.total} uređaja` : "";
  $(".knx", li).textContent = last && last.knx.length ? `KNX ${last.knx.join(", ")}` : "";
  $(".time", li).textContent = last ? fmtTime(last.finished_at) : "";
  const hist = $(".history", li);
  for (const s of [...c.recent].reverse()) hist.append(el("i", null, s));
  $(".sub", li).textContent = !last ? "" : last.error ? last.error
    : last.status === "empty" ? NO_DEVICES
    : last.offline_devices.length ? `offline: ${last.offline_devices.join(", ")}` : "";

  const summary = $(".summary", li);
  const details = $(".details", li);
  const tagNames = c.tags.filter((id) => byId.has(id)).map((id) => byId.get(id).name);
  summary.setAttribute("aria-label", `${c.name}, ${$(".state", li).textContent}`
    + (tagNames.length ? `, tagovi: ${tagNames.join(", ")}` : "") + ", prikaži detalje");
  const show = (on) => {
    details.hidden = !on;
    summary.setAttribute("aria-expanded", String(on));
    if (on) renderDetails(c, details).catch((e) => details.replaceChildren(el("p", e.message, "error")));
  };
  if (open.has(c.id)) show(true);
  summary.addEventListener("click", () => {
    open.has(c.id) ? open.delete(c.id) : open.add(c.id);
    show(open.has(c.id));
  });

  const check = $(".check", li);
  check.disabled = c.running;
  check.setAttribute("aria-label", `Provjeri ${c.name}`);
  check.addEventListener("click", () => run(() => api(`/api/connections/${c.id}/check`, { method: "POST" })));
  if (viewer) {
    for (const button of li.querySelectorAll(".tags-btn, .edit, .delete")) button.remove();
    return li;
  }
  const tagsBtn = $(".tags-btn", li);
  tagsBtn.setAttribute("aria-label", `Tagovi za ${c.name}`);
  tagsBtn.addEventListener("click", () => openTags(c.id));
  $(".edit", li).addEventListener("click", () => openDialog(c));
  $(".delete", li).addEventListener("click", () => {
    if (confirm(`Obrisati konekciju „${c.name}” i njenu povijest? Ovo se ne može poništiti.`)) {
      open.delete(c.id);
      run(() => api(`/api/connections/${c.id}`, { method: "DELETE" }));
    }
  });
  return li;
}

function matches(c) {
  return (!statuses.size || statuses.has(c.last?.status)) && [...filters].every(([id, mode]) => c.tags.includes(id) === (mode === "has"));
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
  $("#list").replaceChildren(...shown.map(renderRow));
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
    const answer = await Promise.all([api("/api/connections"), api("/api/tags"), api("/api/status")]);
    if (seq !== refreshSeq) return; // a newer refresh started: its answer, and its timer, win
    let status;
    [items, tags, status] = answer;
    renderList();
    busy = status.running.length > 0;
    $("#check-all").disabled = busy;
    const next = status.next_full ? ` · sljedeća ${fmtTime(status.next_full)}` : "";
    $("#meta").textContent = (busy ? "Provjera u tijeku… · " : "")
      + `zadnja puna provjera ${fmtTime(status.last_full)}${next}`;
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
  form.url.required = !c;
  for (const f of [form.url, form.token]) f.placeholder = c ? "ostavi prazno = bez promjene" : "";
  $("#dialog").showModal();
}

$("#form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const body = { name: form.name.value, url: form.url.value, token: form.token.value };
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
  if (!user) return location.replace("/login");
  viewer = user.role !== "admin";
  $("#account").textContent = user.username;
  if (!viewer) {
    $("#manage-tags").hidden = false;
    $("#add").hidden = false;
  } else {
    addStatusFilters();
  }
  await refresh();
}

start().catch((e) => { $("#meta").textContent = e.message; });
