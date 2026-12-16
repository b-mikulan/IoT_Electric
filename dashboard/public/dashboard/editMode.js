// "Uredi raspored": one header button opens a bar with the admin tools of the
// page (rooms, selection, point visibility, adding points). app.js supplies the
// tools and says which of them this installation offers.
(function () {
  "use strict";
  const { t } = globalThis.IoTI18n;

  // tools: [{ button, available: () => boolean, open: () => void }]
  function create({ toggle, bar, tools, onEnd }) {
    let on = false;
    let lastTool = null;

    function show(next) {
      on = next;
      bar.hidden = !on;
      toggle.textContent = on ? t("Gotovo") : t("Uredi raspored");
      toggle.setAttribute("aria-pressed", String(on));
    }
    function end() {
      if (!on) return;
      show(false);
      onEnd?.();
    }
    function refresh() {
      let any = false;
      for (const tool of tools) {
        tool.button.hidden = !tool.available();
        any ||= !tool.button.hidden;
      }
      if (!any) end();
      toggle.hidden = !any;
    }
    // Where focus returns after a tool's dialog closes.
    function focusTarget() {
      if (on && lastTool && !lastTool.hidden) return lastTool;
      return toggle.hidden ? null : toggle;
    }

    toggle.addEventListener("click", () => (on ? end() : show(true)));
    for (const tool of tools) tool.button.addEventListener("click", () => { lastTool = tool.button; tool.open(); });
    return { refresh, end, active: () => on, focusTarget };
  }

  window.IoTEditMode = Object.freeze({ create });
})();
