// Load in <head> before shell.css. Sets data-theme on <html> from the app's
// theme choice: window.__iotAppTheme (handed in by the app before page scripts
// run), else the last choice this origin saw, else the phone's setting.
(function () {
  "use strict";
  const key = "iotElectric.app.theme";
  const choices = ["system", "light", "dark"];
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  let choice = window.__iotAppTheme;
  try {
    if (!choices.includes(choice)) choice = window.localStorage.getItem(key);
  } catch {
    // Storage blocked: the phone's setting applies.
  }
  if (!choices.includes(choice)) choice = "system";

  function apply() {
    root.dataset.theme = choice === "system" ? (media.matches ? "dark" : "light") : choice;
  }

  apply();
  media.addEventListener("change", apply);
  window.IoTAppTheme = Object.freeze({
    get choice() { return choice; },
    set(next) {
      if (!choices.includes(next)) return;
      choice = next;
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Still applies to this page.
      }
      apply();
    },
  });
})();
