(async () => {
  const shell = globalThis.IoTShell;
  const value = document.getElementById("server-value");
  const labelRow = document.getElementById("label-row");
  const label = document.getElementById("server-label");
  const forget = document.getElementById("forget-server");
  const themeChoice = document.getElementById("theme-choice");

  function showServer(server) {
    value.textContent = server || "Još nije postavljen";
    labelRow.hidden = !server;
    forget.hidden = !server;
  }

  const server = await shell.savedServer();
  showServer(server);
  label.value = await shell.savedLabel();
  label.addEventListener("change", async () => { label.value = await shell.saveLabel(label.value); });

  forget.addEventListener("click", async () => {
    if (!globalThis.confirm("Zaboraviti spremljeni server? Za ponovno spajanje trebat ćeš opet upisati adresu.")) return;
    await shell.forgetServer();
    label.value = "";
    showServer("");
  });

  const current = await shell.savedTheme();
  for (const [choice, text] of shell.themes) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "radio");
    button.dataset.choice = choice;
    button.textContent = text;
    button.setAttribute("aria-checked", String(choice === current));
    button.addEventListener("click", async () => {
      for (const other of themeChoice.children) other.setAttribute("aria-checked", String(other === button));
      shell.tick();
      await shell.saveTheme(choice);
    });
    themeChoice.append(button);
  }

  const info = await globalThis.Capacitor?.Plugins?.App?.getInfo?.().catch(() => null);
  if (info) document.getElementById("app-version").textContent = `IoT Electric ${info.version} (${info.build})`;
})();
