(() => {
  const shell = globalThis.IoTShell;
  const { normalizeServerAddress } = globalThis.IoTServerAddress;
  const form = document.getElementById("connect-form");
  const input = document.getElementById("server-address");
  const button = document.getElementById("connect-button");
  const warning = document.getElementById("insecure-warning");
  const message = document.getElementById("connect-message");

  function showMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function updateWarning() {
    const result = normalizeServerAddress(input.value);
    warning.hidden = !(result.ok && result.insecure);
  }

  // A reachable server is saved and its dashboard opens right away.
  async function connect(origin) {
    button.disabled = true;
    button.textContent = "Spajanje…";
    showMessage("");
    const problem = await shell.checkServer(origin);
    if (!problem) {
      await shell.saveServer(origin);
      globalThis.location.assign(`${origin}/`);
      return;
    }
    button.disabled = false;
    button.textContent = "Spoji se";
    showMessage(problem);
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const result = normalizeServerAddress(input.value);
    if (!result.ok) return showMessage(result.error);
    input.value = result.origin;
    return connect(result.origin);
  });
  input.addEventListener("input", updateWarning);

  (async () => {
    const { Preferences, CapacitorHttp } = globalThis.Capacitor?.Plugins || {};
    if (!Preferences || !CapacitorHttp) return showMessage("Ova stranica radi samo u aplikaciji IoT Electric.");
    input.value = await shell.savedServer();
    updateWarning();
  })();
})();
