(() => {
  // Turns what a person types into the dashboard origin the app connects to.
  function normalizeServerAddress(input) {
    const text = String(input ?? "").trim();
    if (!text) return { ok: false, error: "Upiši adresu servera." };
    let url;
    try { url = new URL(text.includes("://") || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text) ? text : `https://${text}`); }
    catch { return { ok: false, error: "Adresa nije ispravna." }; }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { ok: false, error: "Adresa mora počinjati s http:// ili https://." };
    }
    if (url.username || url.password) {
      return { ok: false, error: "Adresa ne smije sadržavati korisničko ime ili lozinku." };
    }
    if (!url.hostname) return { ok: false, error: "Adresa nije ispravna." };
    return { ok: true, origin: url.origin, insecure: url.protocol === "http:" };
  }

  const api = { normalizeServerAddress };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else globalThis.IoTServerAddress = api;
})();
