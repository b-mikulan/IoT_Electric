// Sidebar behaviour for partials/sidebar.html: collapse to icons (remembered
// per browser), the drawer on narrow screens and in the mobile app, floor
// shortcuts on the main page and the admin alarm lamp. theme.js restores a
// collapsed sidebar before the first paint; this file only changes it.
(function () {
  "use strict";
  const { t } = globalThis.IoTI18n;
  const storageKey = "iotElectric.dashboard.sidebar";
  const noop = () => {};
  const root = document.documentElement;
  const sidebar = document.getElementById("app-sidebar");
  if (!sidebar) {
    window.IoTSidebar = Object.freeze({ setFloors: noop, setAlarm: noop });
    return;
  }

  const collapse = document.getElementById("sidebar-collapse");
  function showCollapsed() {
    if (!collapse) return;
    const collapsed = root.dataset.sidebar === "collapsed";
    const label = collapsed ? t("Prikaži izbornik") : t("Sakrij izbornik");
    collapse.setAttribute("aria-expanded", String(!collapsed));
    collapse.setAttribute("aria-label", label);
    collapse.title = label;
  }
  collapse?.addEventListener("click", () => {
    const collapsed = root.dataset.sidebar !== "collapsed";
    if (collapsed) root.dataset.sidebar = "collapsed";
    else delete root.dataset.sidebar;
    try {
      if (collapsed) window.localStorage.setItem(storageKey, "collapsed");
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Still collapsed on this page; just not remembered.
    }
    showCollapsed();
  });
  showCollapsed();

  const opener = document.getElementById("sidebar-open");
  const main = document.querySelector(".app-main");
  const backdrop = document.querySelector(".sidebar-backdrop");
  const isOpen = () => "sidebarOpen" in root.dataset;
  function openDrawer() {
    root.dataset.sidebarOpen = "";
    opener?.setAttribute("aria-expanded", "true");
    if (main) main.inert = true;
    if (backdrop) backdrop.hidden = false;
    sidebar.querySelector(".sidebar-link")?.focus();
  }
  function closeDrawer(returnFocus = true) {
    if (!isOpen()) return;
    delete root.dataset.sidebarOpen;
    opener?.setAttribute("aria-expanded", "false");
    if (main) main.inert = false;
    if (backdrop) backdrop.hidden = true;
    if (returnFocus) opener?.focus();
  }
  opener?.addEventListener("click", () => (isOpen() ? closeDrawer() : openDrawer()));
  backdrop?.addEventListener("click", () => closeDrawer());
  document.getElementById("sidebar-close")?.addEventListener("click", () => closeDrawer());
  // Escape in a dialog opened from the drawer (Moje obavijesti) closes only that dialog.
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen() && !document.querySelector("dialog[open]")) closeDrawer();
  });
  sidebar.addEventListener("click", (event) => {
    const link = event.target?.closest?.("a");
    if (!link) return;
    // A link to part of this page: focus follows the jump (as the floor shortcuts do), not back to the menu button.
    const section = isOpen() && samePage.includes(link) ? sectionOf(link) : null;
    if (!section || section.hidden) return closeDrawer();
    closeDrawer(false);
    if (section.getAttribute("tabindex") == null) section.tabIndex = -1;
    section.focus({ preventScroll: true });
  });
  // Widening past the drawer breakpoint shows the sidebar in place: never leave the page inert behind it.
  window.matchMedia?.("(min-width: 761px)").addEventListener?.("change", (event) => {
    if (event.matches && root.dataset.app !== "mobile") closeDrawer(false);
  });

  // The server marks the current page. Links to parts of that page (Alarmi on
  // Trendovi, the admin sections) differ only by #hash: the section scrolled to
  // picks one, and the address hash where scrolling cannot tell.
  const pageLink = sidebar.querySelector('a.sidebar-link[aria-current="page"]');
  const samePage = pageLink ? [...sidebar.querySelectorAll("a.sidebar-link")].filter((link) => link.pathname === pageLink.pathname) : [];
  const sectionOf = (link) => (link.hash ? document.getElementById(decodeURIComponent(link.hash.slice(1))) : null);
  function linkInView() {
    const sections = samePage.map((link) => ({ link, target: sectionOf(link) })).filter(({ link, target }) => !link.hash || (target && !target.hidden));
    if (!sections.some(({ target }) => target)) return null;
    const top = ({ target }) => (target ? target.getBoundingClientRect().top : -Infinity);
    const height = window.innerHeight;
    // At the bottom (or on a page too short to scroll) a short last section never reaches
    // the line: prefer the linked one if it shows; at the bottom of a scrolled page, the last.
    if (height + window.scrollY >= document.documentElement.scrollHeight - 2) {
      const linked = sections.find(({ link, target }) => target && link.hash === window.location.hash);
      const rect = linked?.target.getBoundingClientRect();
      if (rect && rect.top < height && (rect.bottom ?? Infinity) > 0) return linked.link;
      if (window.scrollY > 0) return sections.at(-1)?.link;
    }
    return sections.filter((section) => top(section) <= height * 0.3).at(-1)?.link;
  }
  function markSection() {
    const hash = window.location.hash;
    const current = linkInView() || samePage.find((link) => link.hash === hash) || samePage.find((link) => !link.hash) || pageLink;
    for (const link of samePage) {
      if (link === current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }
  if (samePage.length > 1) {
    let pending = false;
    const onScroll = () => {
      if (pending) return;
      pending = true;
      (window.requestAnimationFrame || ((callback) => callback()))(() => { pending = false; markSection(); });
    };
    markSection();
    window.addEventListener("hashchange", markSection);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
  }

  const floorList = document.getElementById("sidebar-floors");
  function setFloors(floors, onPick) {
    if (!floorList) return;
    floorList.replaceChildren(...floors.map((floor) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sidebar-floor";
      button.dataset.floor = floor.key;
      const count = document.createElement("span");
      count.className = "sidebar-floor-count";
      count.textContent = String(floor.count);
      button.append(floor.label, count);
      // The drawer closes first, so the page is no longer inert when the jump focuses its heading.
      button.addEventListener("click", () => {
        closeDrawer(false);
        onPick?.(floor.key);
      });
      item.append(button);
      return item;
    }));
    floorList.hidden = floors.length < 2;
  }

  const alarm = document.getElementById("sidebar-alarm");
  const alarmText = document.getElementById("sidebar-alarm-text");
  function setAlarm(text) {
    if (!alarm) return;
    alarm.hidden = text == null;
    if (alarmText) alarmText.textContent = text ?? "";
  }

  window.IoTSidebar = Object.freeze({ setFloors, setAlarm });
})();
