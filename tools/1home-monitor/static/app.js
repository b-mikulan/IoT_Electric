// 1Home Monitor page. All data goes in with textContent; the API never returns URLs or keys.
const $ = (sel, root = document) => root.querySelector(sel);
const STATE_TEXT = { ok: "ONLINE", degraded: "DEGRADED", offline: "OFFLINE", empty: "BEZ UREĐAJA" };
const open = new Set();
let editing = null;
let timer = null;

function fmtTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString("hr-HR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("hr-HR", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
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

async function renderDetails(c, box) {
  box.replaceChildren(el("p", "Učitavanje…"));
  const data = await api(`/api/connections/${c.id}/checks`);
  const problems = (data.overview && data.overview.problems) || [];
  const parts = [el("h3", "Problemi (zadnji uspješni pregled)")];
  if (problems.length) {
    const ul = el("ul");
    for (const p of problems) ul.append(el("li", `${p.name || "?"}: ${p.message || ""} (${p.area || "?"})`));
    parts.push(ul);
  } else {
    parts.push(el("p", data.overview ? "Nema prijavljenih problema." : "Još nema uspješnog pregleda."));
  }
  parts.push(el("h3", "Povijest"));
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
  parts.push(data.checks.length ? table : el("p", "Još nema provjera."));
  box.replaceChildren(...parts);
}

function renderRow(c) {
  const li = $("#row").content.firstElementChild.cloneNode(true);
  const last = c.last;
  li.classList.add(last ? last.status : "none");
  $(".name", li).textContent = c.name;
  $(".state", li).textContent = c.running ? "PROVJERA…" : last ? STATE_TEXT[last.status] : "NIJE PROVJERENO";
  $(".devices", li).textContent = last && last.total != null ? `${last.online}/${last.total} uređaja` : "";
  $(".knx", li).textContent = last && last.knx.length ? `KNX ${last.knx.join(", ")}` : "";
  $(".time", li).textContent = last ? fmtTime(last.finished_at) : "";
  const hist = $(".history", li);
  for (const s of [...c.recent].reverse()) hist.append(el("i", null, s));
  $(".sub", li).textContent = !last ? "" : last.error ? last.error
    : last.offline_devices.length ? `offline: ${last.offline_devices.join(", ")}` : "";

  const summary = $(".summary", li);
  const details = $(".details", li);
  summary.setAttribute("aria-label", `${c.name}, ${$(".state", li).textContent}, prikaži detalje`);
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
  check.addEventListener("click", () => run(() => api(`/api/connections/${c.id}/check`, { method: "POST" })));
  $(".edit", li).addEventListener("click", () => openDialog(c));
  $(".delete", li).addEventListener("click", () => {
    if (confirm(`Obrisati konekciju „${c.name}” i njenu povijest? Ovo se ne može poništiti.`)) {
      open.delete(c.id);
      run(() => api(`/api/connections/${c.id}`, { method: "DELETE" }));
    }
  });
  return li;
}

async function refresh() {
  clearTimeout(timer);
  let busy = false;
  try {
    const [items, status] = await Promise.all([api("/api/connections"), api("/api/status")]);
    $("#list").replaceChildren(...items.map(renderRow));
    $("#empty").hidden = items.length > 0;
    busy = status.running.length > 0;
    $("#check-all").disabled = busy;
    const next = status.next_full ? ` · sljedeća ${fmtTime(status.next_full)}` : "";
    $("#meta").textContent = (busy ? "Provjera u tijeku… · " : "")
      + `zadnja puna provjera ${fmtTime(status.last_full)}${next}`;
  } catch (e) {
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

refresh();
