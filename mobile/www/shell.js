// Shared parts of the bundled app pages: the module list, the saved server
// and the reachability check. The pages are plain scripts; tests load this
// file with require().
(function (root) {
  "use strict";
  const serverKey = "serverOrigin";

  // The home screen lists these in order. "web" opens the dashboard of the
  // saved server; "native" modules live inside the app; "plain" is app chrome.
  // Bluetooth and NFC are placeholders until their scope is decided.
  const modules = [
    { id: "dashboard", kind: "web", icon: "PLC", title: "Dashboard", subtitle: "Uređaji, prostorije, trendovi" },
    { id: "ble", kind: "native", icon: "BLE", title: "Bluetooth uređaji", subtitle: "Pronađi i postavi uređaj", placeholder: true },
    { id: "nfc", kind: "native", icon: "NFC", title: "NFC oznake", subtitle: "Očitaj oznaku prostorije", placeholder: true },
    { id: "settings", kind: "plain", icon: "⚙", title: "Postavke", subtitle: "Server, o aplikaciji", href: "settings.html" },
  ];

  function moduleHref(module) {
    if (module.href) return module.href;
    if (module.placeholder) return `module.html?id=${encodeURIComponent(module.id)}`;
    return "";
  }

  function findModule(id) {
    return modules.find(module => module.id === id) || null;
  }

  function plugins() {
    return root.Capacitor?.Plugins || {};
  }

  async function savedServer() {
    const { Preferences } = plugins();
    if (!Preferences) return "";
    const { value } = await Preferences.get({ key: serverKey });
    return value || "";
  }

  async function saveServer(origin) {
    await plugins().Preferences.set({ key: serverKey, value: origin });
  }

  async function forgetServer() {
    await plugins().Preferences.remove({ key: serverKey });
  }

  // Native HTTP: the check is cross-origin and the dashboard sends no CORS headers.
  // Returns "" when the server answers, otherwise a message for the user.
  async function checkServer(origin) {
    try {
      const response = await plugins().CapacitorHttp.get({ url: `${origin}/health`, connectTimeout: 5000, readTimeout: 5000 });
      if (response.status !== 200) return `Server nije dostupan na toj adresi. (HTTP ${response.status})`;
      // Middleware also answers /health with 200; only the dashboard reports "source".
      return response.data?.source ? "" : "Na toj adresi je middleware, ne dashboard. Provjeri port (dashboard je obično 3001).";
    } catch (error) {
      return `Server nije dostupan na toj adresi. (${error?.message || error})`;
    }
  }

  function hostOf(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return origin;
    }
  }

  const api = { modules, moduleHref, findModule, savedServer, saveServer, forgetServer, checkServer, hostOf };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.IoTShell = api;
})(globalThis);
