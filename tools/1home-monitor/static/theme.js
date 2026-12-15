// Runs in <head> before the first paint, so a saved dark theme never flashes light.
(function () {
  try {
    const choice = localStorage.getItem("onehomeMonitor.theme");
    if (choice === "light" || choice === "dark") document.documentElement.dataset.theme = choice;
  } catch (e) { /* storage blocked: follow the system */ }
})();
