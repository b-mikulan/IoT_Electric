// "Moje postavke": the theme, cards or tiles and the phone notifications, all
// per browser. The dialog sits in the sidebar partial; theme.js puts its switch
// into .my-settings-theme and pushSettings.js runs the notifications entry.
(function () {
  "use strict";
  // Same key and default as readCardView in devices/deviceCards.js, which also
  // runs without this file (tests, the user guide demo).
  const CARD_VIEW_KEY = "iotElectric.dashboard.cardView";
  const inApp = () => document.documentElement?.dataset?.app === "mobile";

  function readCardView() {
    let stored = null;
    try { stored = globalThis.localStorage?.getItem(CARD_VIEW_KEY); } catch { /* View preference only. */ }
    if (stored === "tiles" || stored === "cards") return stored;
    return inApp() ? "tiles" : "cards";
  }

  // Only a choice storage refused; a saved one is read back, so another tab's later choice shows.
  let unsavedView = null;
  function setCardView(view) {
    if (view !== "cards" && view !== "tiles") return;
    try { globalThis.localStorage.setItem(CARD_VIEW_KEY, view); unsavedView = null; } catch { unsavedView = view; }
    document.dispatchEvent(new CustomEvent("iot-cardviewchange", { detail: { view } }));
  }

  function mount() {
    const open = document.getElementById("my-settings-open");
    const dialog = document.getElementById("my-settings-dialog");
    if (!open || !dialog) return;
    const views = [...dialog.querySelectorAll("[data-card-view]")];
    const showView = () => {
      const current = unsavedView || readCardView();
      for (const button of views) button.setAttribute("aria-pressed", String(button.dataset.cardView === current));
    };
    // pushSettings.js decides whether its entry shows, so the sections are settled on every opening.
    function settle() {
      const theme = document.getElementById("my-settings-theme-section");
      if (theme) theme.hidden = inApp();
      const push = document.getElementById("push-open");
      const pushSection = document.getElementById("my-settings-push-section");
      if (pushSection) pushSection.hidden = !push || push.hidden;
      showView();
    }
    for (const button of views) button.addEventListener("click", () => { setCardView(button.dataset.cardView); showView(); });
    open.addEventListener("click", () => { settle(); dialog.showModal(); });
    dialog.querySelector("[data-my-settings-close]")?.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => open.focus());
  }

  window.IoTMySettings = Object.freeze({ readCardView, setCardView });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
})();
