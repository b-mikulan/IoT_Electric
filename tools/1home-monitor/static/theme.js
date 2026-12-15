// Runs in <head> before the first paint, so a saved dark theme never flashes light.
(function () {
  try {
    const choice = localStorage.getItem("onehomeMonitor.theme");
    if (choice === "light" || choice === "dark") document.documentElement.dataset.theme = choice;
  } catch (e) { /* storage blocked: follow the system */ }
})();

document.addEventListener("DOMContentLoaded", () => {
  function showTheme() {
    const current = document.documentElement.dataset.theme || "system";
    for (const b of document.querySelectorAll("[data-theme-choice]")) {
      b.setAttribute("aria-pressed", String(b.dataset.themeChoice === current));
    }
  }
  for (const b of document.querySelectorAll("[data-theme-choice]")) {
    b.addEventListener("click", () => {
      const choice = b.dataset.themeChoice;
      if (choice === "system") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = choice;
      try {
        if (choice === "system") localStorage.removeItem("onehomeMonitor.theme");
        else localStorage.setItem("onehomeMonitor.theme", choice);
      } catch (e) { /* storage blocked: the choice lasts until reload */ }
      showTheme();
    });
  }
  showTheme();
});
