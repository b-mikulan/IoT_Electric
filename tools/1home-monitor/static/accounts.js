function initAccounts(user) {
  const trigger = $("#accounts");
  const changePassword = () => location.assign("/password");
  trigger.hidden = false;
  if (user.username !== "admin") {
    trigger.textContent = "Moja lozinka";
    trigger.addEventListener("click", changePassword);
    return;
  }

  const dialog = $("#accounts-dialog");
  const form = $("#admin-form");
  const error = $("#admin-error");
  const temporary = $("#admin-temporary");
  const submit = $("#save-admin");
  const copy = $("#copy-admin");
  let method;

  function show(id, title) {
    for (const section of ["accounts-overview", "admin-form", "admin-result"]) {
      $("#" + section).hidden = section !== id;
    }
    $("#accounts-title").textContent = title;
    error.textContent = "";
    temporary.value = "";
    form.reset();
  }

  function edit(action, name = "") {
    method = action;
    const remove = action === "DELETE";
    const label = remove ? "Ukloni administratora" : name ? "Nova privremena lozinka" : "Dodaj administratora";
    show("admin-form", label);
    submit.textContent = remove ? "Ukloni" : name ? "Izdaj lozinku" : "Dodaj";
    submit.className = remove ? "btn danger" : "btn primary";
    form.elements.username.value = name;
    form.elements.username.readOnly = Boolean(name);
    $("#admin-info").textContent = remove
      ? "Korisnik će odmah biti odjavljen i izgubiti pristup. Stanovi i tagovi ostaju spremljeni."
      : (name ? "Korisnik će odmah biti odjavljen. " : "Koristi 3 do 32 znaka (a–z, 0–9, točka, crtica ili podvlaka). Počni slovom ili brojkom. ") +
        "Monitor će generirati privremenu lozinku koja vrijedi 24 sata.";
    (name ? form.elements.current : form.elements.username).focus();
  }

  function row({ username, temporary_until }) {
    const item = el("div", null, "admin-row");
    const info = el("div");
    const state = !temporary_until ? "Aktivan" :
      temporary_until * 1000 <= Date.now() ? "Privremena lozinka istekla" : "Čeka prvu prijavu";
    info.append(el("strong", username), el("small", state));
    const actions = el("div", null, "actions");
    for (const [action, label] of [["PUT", "Nova privremena lozinka"], ["DELETE", "Ukloni"]]) {
      const button = el("button", label, action === "DELETE" ? "btn sm danger" : "btn sm");
      button.setAttribute("aria-label", label + " · " + username);
      button.addEventListener("click", () => edit(action, username));
      actions.append(button);
    }
    item.append(info, actions);
    return item;
  }

  async function overview() {
    show("accounts-overview", "Administratori");
    const list = $("#admin-list");
    list.replaceChildren();
    try {
      const admins = await api("/api/admins");
      list.replaceChildren(...admins.map(row));
    } catch (e) {
      error.textContent = e.message;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const body = JSON.stringify(Object.fromEntries(new FormData(form)));
    form.elements.current.value = "";
    error.textContent = "";
    submit.disabled = $("#cancel-admin").disabled = true;
    try {
      const result = await api("/api/admins", { method, body });
      if (!result) return overview();
      show("admin-result", "Privremena lozinka");
      const expiry = new Date(result.temporary_until * 1000).toLocaleString("hr-HR");
      $("#admin-issued").textContent = `Račun ${result.username} · vrijedi do ${expiry}`;
      temporary.value = result.temporary_password;
      copy.textContent = "Kopiraj lozinku";
      copy.focus();
    } catch (e) {
      error.textContent = e.message;
      form.elements.current.focus();
    } finally {
      submit.disabled = $("#cancel-admin").disabled = false;
    }
  });

  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(temporary.value);
      copy.textContent = "Kopirano";
    } catch {
      temporary.select();
      error.textContent = "Kopiraj označenu lozinku ručno.";
    }
  });
  trigger.addEventListener("click", () => {
    overview();
    dialog.showModal();
  });
  dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    temporary.value = "";
    form.reset();
    $("#admin-list").replaceChildren();
  });
  $("#new-admin").addEventListener("click", () => edit("POST"));
  $("#my-password").addEventListener("click", changePassword);
  $("#admin-done").addEventListener("click", overview);
  $("#cancel-admin").addEventListener("click", overview);
  $("#close-accounts").addEventListener("click", () => dialog.close());
}
