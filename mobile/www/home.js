(() => {
  const shell = globalThis.IoTShell;
  const list = document.getElementById("modules");
  const status = document.getElementById("server-status");
  const message = document.getElementById("home-message");
  let server = "";
  let opening = false;

  function showMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function tile(module) {
    const link = document.createElement("a");
    link.className = `module-tile ${module.kind}`;
    link.href = shell.moduleHref(module) || "#";
    link.dataset.module = module.id;
    link.innerHTML = '<span class="module-icon"></span><span class="module-text"><b></b><small></small></span><span class="module-kind"></span>';
    link.querySelector(".module-icon").textContent = module.icon;
    link.querySelector("b").textContent = module.title;
    link.querySelector("small").textContent = module.subtitle;
    link.querySelector(".module-kind").textContent = module.kind === "web" ? "web" : module.kind === "native" ? "modul" : "";
    return link;
  }

  // Dashboard: first use goes to the connect screen; otherwise check the saved
  // server and open its dashboard in this WebView (the back button returns here).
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
    showMessage(`${problem} Adresu možeš promijeniti u Postavkama.`);
  }

  for (const module of shell.modules) list.append(tile(module));
  list.addEventListener("click", event => {
    const link = event.target.closest(".module-tile[data-module='dashboard']");
    if (!link) return;
    event.preventDefault();
    openDashboard(link);
  });

  (async () => {
    if (!globalThis.Capacitor?.Plugins?.Preferences) return showMessage("Ova stranica radi samo u aplikaciji IoT Electric.");
    server = await shell.savedServer();
    if (!server) return;
    status.textContent = `${shell.hostOf(server)} · provjera…`;
    const problem = await shell.checkServer(server);
    status.textContent = `${shell.hostOf(server)} · ${problem ? "nedostupan" : "spojeno"}`;
    status.classList.toggle("offline", Boolean(problem));
  })();
})();
