// Shared parts of the bundled app pages: the module list, icons, the saved
// server, the theme and the reachability check. The pages are plain scripts;
// tests load this file with require().
(function (root) {
  "use strict";
  const serverKey = "serverOrigin";
  const labelKey = "serverLabel";

  // Line icons in the dashboard's style (24 × 24, stroked).
  const icons = {
    dashboard: ["M4 4h7v7H4z", "M13 4h7v4h-7z", "M13 10h7v10h-7z", "M4 13h7v7H4z"],
    ble: ["m7 7.5 10 9-5 4.5V3l5 4.5-10 9"],
    nfc: ["M6.5 8.5a5 5 0 0 1 0 7", "M10 6a8.5 8.5 0 0 1 0 12", "M13.5 3.5a12 12 0 0 1 0 17"],
    settings: ["m10 3-.7 2.3-2 .9L5 5.7 3 9l1.8 1.7v2.6L3 15l2 3.3 2.3-.5 2 .9L10 21h4l.7-2.3 2-.9 2.3.5 2-3.3-1.8-1.7v-2.6L21 9l-2-3.3-2.3.5-2-.9L14 3Z", "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"],
    back: ["m15 5-7 7 7 7"],
    next: ["m9 5 7 7-7 7"],
  };

  // The home screen lists these in order. Modules marked "preparing" are
  // placeholders until their scope is decided; they stay visible and say so.
  const modules = [
    { id: "dashboard", title: "Dashboard", subtitle: "Uređaji, prostorije, trendovi" },
    { id: "ble", title: "Bluetooth uređaji", subtitle: "Pronađi i postavi uređaj", preparing: true },
    { id: "nfc", title: "NFC oznake", subtitle: "Očitaj oznaku prostorije", preparing: true },
    { id: "settings", title: "Postavke", subtitle: "Server, izgled, o aplikaciji", href: "settings.html" },
  ];

  const themes = [["system", "Sustav"], ["light", "Svijetla"], ["dark", "Tamna"]];

  function moduleHref(module) {
    if (module.href) return module.href;
    if (module.preparing) return `module.html?id=${encodeURIComponent(module.id)}`;
    return "";
  }

  function findModule(id) {
    return modules.find(module => module.id === id) || null;
  }

  function iconSvg(name) {
    const paths = (icons[name] || []).map(d => `<path d="${d}"/>`).join("");
    return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
  }

  function plugins() {
    return root.Capacitor?.Plugins || {};
  }

  async function read(key) {
    const { Preferences } = plugins();
    if (!Preferences) return "";
    const { value } = await Preferences.get({ key });
    return value || "";
  }

  const savedServer = () => read(serverKey);
  const savedLabel = () => read(labelKey);

  async function saveServer(origin) {
    // The name belongs to the old installation; keeping it would mislabel another building.
    if (origin !== await savedServer()) await plugins().Preferences.remove({ key: labelKey });
    await plugins().Preferences.set({ key: serverKey, value: origin });
  }

  async function saveLabel(label) {
    const value = String(label || "").trim().slice(0, 60);
    if (value) await plugins().Preferences.set({ key: labelKey, value });
    else await plugins().Preferences.remove({ key: labelKey });
    return value;
  }

  async function forgetServer() {
    await plugins().Preferences.remove({ key: serverKey });
    await plugins().Preferences.remove({ key: labelKey });
  }

  // The theme is stored natively (AppTheme plugin), which hands it to every
  // page, the dashboard included. This page applies it at once.
  async function savedTheme() {
    const result = await plugins().AppTheme?.get?.().catch(() => null);
    return themes.some(([value]) => value === result?.choice) ? result.choice : "system";
  }

  async function saveTheme(choice) {
    if (!themes.some(([value]) => value === choice)) return;
    root.IoTAppTheme?.set(choice);
    await plugins().AppTheme?.set?.({ choice });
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

  // Short vibration for a tap that changes something; silent where unsupported.
  function tick() {
    try {
      root.navigator?.vibrate?.(8);
    } catch {
      // No vibration on this device.
    }
  }

  const api = {
    modules, themes, icons, moduleHref, findModule, iconSvg, savedServer, savedLabel, saveServer, saveLabel,
    forgetServer, savedTheme, saveTheme, checkServer, hostOf, tick,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.IoTShell = api;
})(globalThis);
