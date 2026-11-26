(() => {
  const { Preferences, CapacitorHttp } = globalThis.Capacitor?.Plugins || {};
  const { normalizeServerAddress } = globalThis.IoTServerAddress;
  const storageKey = "serverOrigin";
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

  // Native HTTP: the check is cross-origin and the dashboard sends no CORS headers.
  async function reachable(origin) {
    try {
      const response = await CapacitorHttp.get({ url: `${origin}/health`, connectTimeout: 5000, readTimeout: 5000 });
      return response.status === 200 ? "" : `Server nije dostupan na toj adresi. (HTTP ${response.status})`;
    } catch (error) {
      return `Server nije dostupan na toj adresi. (${error?.message || error})`;
    }
  }

  async function connect(origin) {
    button.disabled = true;
    button.textContent = "Spajanje…";
    showMessage("");
    const problem = await reachable(origin);
    if (!problem) {
      await Preferences.set({ key: storageKey, value: origin });
      globalThis.location.replace(`${origin}/`);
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
    if (!Preferences || !CapacitorHttp) return showMessage("Ova stranica radi samo u aplikaciji IoT Electric.");
    const { value } = await Preferences.get({ key: storageKey });
    if (value) input.value = value;
    updateWarning();
    if (value && globalThis.location.hash !== "#change") await connect(value);
  })();
})();
