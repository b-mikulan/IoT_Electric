const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../public/shared/sidebar.js"), "utf8");

class Element {
  constructor(tag = "div", props = {}) {
    Object.assign(this, { tag, dataset: {}, attributes: {}, children: [], listeners: {}, hidden: false, textContent: "" }, props);
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  dispatch(type, event = {}) { for (const listener of this.listeners[type] || []) listener({ target: this, preventDefault() {}, ...event }); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  focus() { this.ownerDocument.activeElement = this; }
  closest(selector) { return selector === "a" && this.tag === "a" ? this : null; }
  get text() { return [this.textContent, ...this.children.map(child => (typeof child === "string" ? child : child.text))].join(""); }
}

function load({ storageThrows = false, withSidebar = true, openDialog = false, links = [], hash = "", sections = {}, page = { height: 1000, length: 1000 } } = {}) {
  const store = new Map();
  const document = { activeElement: null, listeners: {} };
  const make = (tag, props) => Object.assign(new Element(tag, props), { ownerDocument: document });
  const firstLink = make("a", { className: "sidebar-link" });
  // links: [href, server-marked] pairs, as partials/sidebar.html renders them.
  const linkNodes = links.map(([href, current]) => {
    const [pathname, fragment] = href.split("#");
    const link = make("a", { className: "sidebar-link", pathname, hash: fragment ? `#${fragment}` : "" });
    if (current) link.setAttribute("aria-current", "page");
    return link;
  });
  const sidebar = make("nav", {
    querySelector: selector => (selector === ".sidebar-link" ? firstLink : selector === 'a.sidebar-link[aria-current="page"]' ? linkNodes.find(link => link.getAttribute("aria-current")) ?? null : null),
    querySelectorAll: selector => (selector === "a.sidebar-link" ? linkNodes : []),
  });
  const ids = withSidebar ? {
    "app-sidebar": sidebar,
    "sidebar-collapse": make("button"),
    "sidebar-open": make("button"),
    "sidebar-close": make("button"),
    "sidebar-floors": make("ul", { hidden: true }),
    "sidebar-alarm": make("span", { hidden: true }),
    "sidebar-alarm-text": make("span"),
  } : {};
  // sections: id -> { top (from the top of the page), hidden }; the window scrolls over them.
  const view = { scrollY: 0 };
  for (const [id, section] of Object.entries(sections)) {
    ids[id] = make("section", { hidden: Boolean(section.hidden), getBoundingClientRect: () => ({ top: section.top - view.scrollY }) });
  }
  const classes = withSidebar ? { ".app-main": make("div", { inert: false }), ".sidebar-backdrop": make("div", { hidden: true }) } : {};
  if (openDialog) classes["dialog[open]"] = make("dialog");
  Object.assign(document, {
    documentElement: { dataset: {}, scrollHeight: page.length },
    getElementById: id => ids[id] ?? null,
    querySelector: selector => classes[selector] ?? null,
    createElement: tag => make(tag),
    addEventListener(type, listener) { (document.listeners[type] ||= []).push(listener); },
  });
  const localStorage = {
    getItem(key) { if (storageThrows) throw new Error("blocked"); return store.get(key) ?? null; },
    setItem(key, value) { if (storageThrows) throw new Error("blocked"); store.set(key, value); },
    removeItem(key) { if (storageThrows) throw new Error("blocked"); store.delete(key); },
  };
  const windowListeners = {};
  const window = {
    localStorage, location: { hash }, innerHeight: page.height, get scrollY() { return view.scrollY; }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener(type, listener) { (windowListeners[type] ||= []).push(listener); },
  };
  vm.runInNewContext(script, { IoTI18n: require("../public/shared/i18n"), window, document });
  const key = (name) => { for (const listener of document.listeners.keydown || []) listener({ key: name }); };
  const goTo = (next) => { window.location.hash = next; for (const listener of windowListeners.hashchange || []) listener({}); };
  const marked = () => linkNodes.filter(link => link.getAttribute("aria-current") === "page").map(link => link.pathname + link.hash);
  const scrollTo = (y) => { view.scrollY = y; for (const listener of windowListeners.scroll || []) listener({}); };
  return { api: window.IoTSidebar, root: document.documentElement, document, ids, classes, firstLink, store, key, goTo, marked, scrollTo };
}

test("collapsing the sidebar is remembered and announced", () => {
  const { root, ids, store } = load();
  const button = ids["sidebar-collapse"];
  button.dispatch("click");
  assert.equal(root.dataset.sidebar, "collapsed");
  assert.equal(store.get("iotElectric.dashboard.sidebar"), "collapsed");
  assert.equal(button.getAttribute("aria-expanded"), "false");
  assert.equal(button.getAttribute("aria-label"), "Prikaži izbornik");
  button.dispatch("click");
  assert.equal(root.dataset.sidebar, undefined);
  assert.equal(store.has("iotElectric.dashboard.sidebar"), false);
  assert.equal(button.getAttribute("aria-expanded"), "true");
  assert.equal(button.getAttribute("aria-label"), "Sakrij izbornik");
});

test("collapsing still works when storage is blocked", () => {
  const { root, ids } = load({ storageThrows: true });
  assert.doesNotThrow(() => ids["sidebar-collapse"].dispatch("click"));
  assert.equal(root.dataset.sidebar, "collapsed");
});

test("the drawer opens over the page and Escape closes it", () => {
  const { root, ids, classes, document, firstLink, key } = load();
  const opener = ids["sidebar-open"];
  opener.dispatch("click");
  assert.ok("sidebarOpen" in root.dataset);
  assert.equal(opener.getAttribute("aria-expanded"), "true");
  assert.equal(classes[".app-main"].inert, true);
  assert.equal(classes[".sidebar-backdrop"].hidden, false);
  assert.equal(document.activeElement, firstLink);
  key("Escape");
  assert.equal("sidebarOpen" in root.dataset, false);
  assert.equal(opener.getAttribute("aria-expanded"), "false");
  assert.equal(classes[".app-main"].inert, false);
  assert.equal(classes[".sidebar-backdrop"].hidden, true);
  assert.equal(document.activeElement, opener);
  opener.dispatch("click");
  classes[".sidebar-backdrop"].dispatch("click");
  assert.equal("sidebarOpen" in root.dataset, false, "a tap beside the drawer closes it");
  opener.dispatch("click");
  ids["app-sidebar"].dispatch("click", { target: firstLink });
  assert.equal("sidebarOpen" in root.dataset, false, "following a link closes it");
});

test("the close button inside the drawer closes it and returns focus", () => {
  const { root, ids, classes, document } = load();
  ids["sidebar-open"].dispatch("click");
  ids["sidebar-close"].dispatch("click");
  assert.equal("sidebarOpen" in root.dataset, false);
  assert.equal(classes[".app-main"].inert, false);
  assert.equal(document.activeElement, ids["sidebar-open"]);
});

test("Escape in a dialog opened from the drawer closes only the dialog", () => {
  const { root, ids, key } = load({ openDialog: true });
  ids["sidebar-open"].dispatch("click");
  key("Escape");
  assert.ok("sidebarOpen" in root.dataset);
});

test("floor shortcuts appear only for two or more floors and call back with the key", () => {
  const { api, ids, root, classes } = load();
  const list = ids["sidebar-floors"];
  const picked = [];
  api.setFloors([{ key: "p", label: "Prizemlje", count: 6 }], key => picked.push(key));
  assert.equal(list.hidden, true);
  api.setFloors([{ key: "p", label: "Prizemlje", count: 6 }, { key: "k1", label: "1. kat", count: 4 }], key => picked.push(key));
  assert.equal(list.hidden, false);
  assert.equal(list.children.length, 2);
  const button = list.children[1].children[0];
  assert.match(button.text, /1\. kat/);
  assert.match(button.text, /4/);
  ids["sidebar-open"].dispatch("click");
  button.dispatch("click");
  assert.deepEqual(picked, ["k1"]);
  assert.equal("sidebarOpen" in root.dataset, false, "the drawer closes before the jump");
  assert.equal(classes[".app-main"].inert, false, "the page can take focus for the jump");
});

test("the alarm lamp shows a known count and hides otherwise", () => {
  const { api, ids } = load();
  api.setAlarm("3");
  assert.equal(ids["sidebar-alarm"].hidden, false);
  assert.equal(ids["sidebar-alarm-text"].textContent, "3");
  api.setAlarm(null);
  assert.equal(ids["sidebar-alarm"].hidden, true);
});

test("pages without the sidebar still get a harmless API", () => {
  const { api } = load({ withSidebar: false });
  assert.doesNotThrow(() => { api.setFloors([], () => {}); api.setAlarm("1"); });
});

const trendsLinks = [["/", false], ["/trends.html", true], ["/trends.html#alarmi", false]];
const adminLinks = [["/admin#users", true], ["/admin#push", false], ["/admin#system", false], ["/transfer.html", false]];

test("a link to part of the page is marked by the address hash", () => {
  assert.deepEqual(load({ links: trendsLinks }).marked(), ["/trends.html"]);
  assert.deepEqual(load({ links: trendsLinks, hash: "#alarmi" }).marked(), ["/trends.html#alarmi"]);
  assert.deepEqual(load({ links: adminLinks, hash: "#system" }).marked(), ["/admin#system"]);
});

test("the marked link follows the hash and falls back to the page the server marked", () => {
  const admin = load({ links: adminLinks });
  assert.deepEqual(admin.marked(), ["/admin#users"]);
  admin.goTo("#push");
  assert.deepEqual(admin.marked(), ["/admin#push"]);
  admin.goTo("#unknown");
  assert.deepEqual(admin.marked(), ["/admin#users"]);
  const trends = load({ links: trendsLinks, hash: "#alarmi" });
  trends.goTo("");
  assert.deepEqual(trends.marked(), ["/trends.html"]);
});

const adminSections = { users: { top: 100 }, push: { top: 900 }, system: { top: 1700 } };
const adminPage = { height: 1000, length: 3000 };

test("scrolling marks the section that has passed the upper part of the window", () => {
  const admin = load({ links: adminLinks, sections: adminSections, page: adminPage });
  assert.deepEqual(admin.marked(), ["/admin#users"]);
  admin.scrollTo(700);
  assert.deepEqual(admin.marked(), ["/admin#push"]);
  admin.scrollTo(1450);
  assert.deepEqual(admin.marked(), ["/admin#system"]);
  admin.scrollTo(0);
  assert.deepEqual(admin.marked(), ["/admin#users"]);
});

test("a hidden section is skipped while scrolling", () => {
  const admin = load({ links: adminLinks, sections: { ...adminSections, push: { top: 900, hidden: true } }, page: adminPage });
  admin.scrollTo(700);
  assert.deepEqual(admin.marked(), ["/admin#users"]);
});

test("at the bottom a short last section is marked, or the linked one when it is on screen", () => {
  const sections = { users: { top: 100 }, push: { top: 900 }, system: { top: 1600 } };
  const admin = load({ links: adminLinks, sections, page: { height: 1000, length: 2000 } });
  admin.scrollTo(1000);
  assert.deepEqual(admin.marked(), ["/admin#system"]);
  admin.goTo("#push");
  assert.deepEqual(admin.marked(), ["/admin#push"]);
});

test("on a page too short to scroll the address hash decides", () => {
  const trends = load({ links: trendsLinks, hash: "#alarmi", sections: { alarmi: { top: 600 } }, page: { height: 1000, length: 1000 } });
  assert.deepEqual(trends.marked(), ["/trends.html#alarmi"]);
  trends.goTo("");
  assert.deepEqual(trends.marked(), ["/trends.html"]);
});

test("on Trendovi the page link stays marked until the alarms section is reached", () => {
  const trends = load({ links: trendsLinks, sections: { alarmi: { top: 1500 } }, page: { height: 1000, length: 3000 } });
  assert.deepEqual(trends.marked(), ["/trends.html"]);
  trends.scrollTo(1300);
  assert.deepEqual(trends.marked(), ["/trends.html#alarmi"]);
});

test("a link to part of this page chosen in the drawer moves focus to that section", () => {
  const admin = load({ links: adminLinks, sections: { users: { top: 0 }, push: { top: 900, hidden: true }, system: { top: 1200 } }, page: { height: 1000, length: 3000 } });
  const [, push, system, transfer] = admin.ids["app-sidebar"].querySelectorAll("a.sidebar-link");
  admin.ids["sidebar-open"].dispatch("click");
  admin.ids["app-sidebar"].dispatch("click", { target: system });
  assert.equal("sidebarOpen" in admin.root.dataset, false);
  assert.equal(admin.document.activeElement, admin.ids.system, "focus follows the jump, not back to the menu button");
  assert.equal(admin.ids.system.tabIndex, -1);

  admin.ids["sidebar-open"].dispatch("click");
  admin.ids["app-sidebar"].dispatch("click", { target: push });
  assert.equal(admin.document.activeElement, admin.ids["sidebar-open"], "a hidden section cannot take focus");

  admin.ids["sidebar-open"].dispatch("click");
  admin.ids["app-sidebar"].dispatch("click", { target: transfer });
  assert.equal(admin.document.activeElement, admin.ids["sidebar-open"], "another page loads anyway");
});
