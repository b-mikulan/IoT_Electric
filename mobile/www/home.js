(() => {
  const shell = globalThis.IoTShell;
  const header = document.querySelector(".home-header");
  const list = document.getElementById("modules");
  const status = document.getElementById("server-status");
  const message = document.getElementById("home-message");
  let server = "";
  let opening = false;

  function showMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function setStatus(state, text) {
    header.dataset.status = state;
    status.textContent = text;
  }

  function tile(module) {
    const link = document.createElement("a");
    link.className = "module-tile";
    link.href = shell.moduleHref(module) || "#";
    link.dataset.module = module.id;
    if (module.preparing) link.classList.add("preparing");
    link.innerHTML = `<span class="module-icon">${shell.iconSvg(module.id)}</span><span class="module-text"><b></b><small></small></span>`;
    link.querySelector("b").textContent = module.title;
    link.querySelector("small").textContent = module.subtitle;
    if (module.preparing) {
      const badge = document.createElement("span");
      badge.className = "module-badge";
      badge.textContent = "U pripremi";
      link.append(badge);
    } else {
      link.insertAdjacentHTML("beforeend", `<span class="module-next">${shell.iconSvg("next")}</span>`);
    }
    return link;
  }

  // Dashboard: first use goes to the connect screen; otherwise check the saved
  // server and open its dashboard in this WebView (back returns here).
  async function openDashboard(link) {
    if (opening) return;
    if (!server) return globalThis.location.assign("connect.html");
    opening = true;
    link.classList.add("busy");
    link.querySelector("small").textContent = "Spajanje…";
    showMessage("");
    const problem = await shell.checkServer(server);
    if (!problem) return globalThis.location.assign(`${server}/`);
    opening = false;
    link.classList.remove("busy");
    link.querySelector("small").textContent = shell.findModule("dashboard").subtitle;
    setStatus("offline", `${name} · nije dostupan`);
    showMessage(`${problem} Adresu možeš promijeniti u Postavkama.`);
  }

  for (const module of shell.modules) list.append(tile(module));
  list.addEventListener("click", event => {
    const link = event.target.closest(".module-tile[data-module='dashboard']");
    if (!link) return;
    event.preventDefault();
    openDashboard(link);
  });

  let name = "";
  (async () => {
    if (!globalThis.Capacitor?.Plugins?.Preferences) return showMessage("Ova stranica radi samo u aplikaciji IoT Electric.");
    server = await shell.savedServer();
    if (!server) return;
    name = (await shell.savedLabel()) || shell.hostOf(server);
    setStatus("checking", `${name} · provjera…`);
    const problem = await shell.checkServer(server);
    setStatus(problem ? "offline" : "online", `${name} · ${problem ? "nije dostupan" : "spojeno"}`);
  })();
})();
