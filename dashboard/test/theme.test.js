const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createRuntime } = require("../server");

const publicDirectory = path.join(__dirname, "../public");
const styles = fs.readFileSync(path.join(publicDirectory, "shared/styles.css"), "utf8").replace(/\r\n/g, "\n");
const themeScript = fs.readFileSync(path.join(publicDirectory, "shared/theme.js"), "utf8");

function declarations(block) {
  const tokens = new Map();
  for (const match of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) tokens.set(match[1], match[2].trim());
  return tokens;
}

function blockAfter(marker) {
  const start = styles.indexOf(marker);
  assert.notEqual(start, -1, `styles.css has no block starting with ${marker}`);
  const open = styles.indexOf("{", start + marker.length - 1);
  return styles.slice(open + 1, styles.indexOf("}", open));
}

const lightTokens = declarations(blockAfter(':root,\n:root[theme="light"] {'));
const mediaDarkTokens = declarations(blockAfter('@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {'));
const attributeDarkTokens = declarations(blockAfter(':root[data-theme="dark"] {'));

function luminance(hex) {
  const channels = hex.replace("#", "").match(/../g).map(value => parseInt(value, 16) / 255);
  const [r, g, b] = channels.map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground, background) {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

test("the dark theme for the system preference and the explicit choice set the same tokens", () => {
  assert.ok(attributeDarkTokens.size > 40);
  assert.deepEqual([...mediaDarkTokens], [...attributeDarkTokens]);
  assert.match(blockAfter(':root[data-theme="dark"] {'), /color-scheme: dark;/);
});

test("every colour token has a dark value and the dark theme adds no unknown token", () => {
  for (const name of attributeDarkTokens.keys()) assert.ok(lightTokens.has(name), `${name} has no light value`);
  for (const [name, value] of lightTokens) {
    if (/#|rgba?\(|url\(/.test(value)) assert.ok(attributeDarkTokens.has(name), `${name} has no dark value`);
  }
});

// Text needs 4.5:1, focus rings, field borders and status lamps 3:1 (WCAG 2.2 AA).
const contrastPairs = [
  ["--ink", "--surface", 4.5], ["--ink", "--canvas", 4.5], ["--ink-2", "--surface", 4.5], ["--ink", "--surface-sunken-2", 4.5],
  ["--muted", "--surface", 4.5], ["--muted", "--canvas", 4.5], ["--muted", "--surface-sunken", 4.5],
  ["--action", "--surface", 4.5], ["--action", "--canvas", 4.5], ["--action-strong", "--action-tint", 4.5],
  ["--on-action", "--action", 4.5], ["--on-action", "--action-strong", 4.5],
  ["--on-alarm", "--alarm", 4.5],
  ["--ok-ink", "--ok-tint", 4.5], ["--warn-ink", "--warn-tint", 4.5], ["--alarm-ink", "--alarm-tint", 4.5],
  ["--ok-ink", "--surface", 4.5], ["--warn-ink", "--surface", 4.5], ["--alarm-ink", "--surface", 4.5],
  ["--focus", "--surface", 3], ["--focus", "--canvas", 3], ["--line-strong", "--surface", 3],
  ["--ok", "--surface", 3], ["--warn", "--surface", 3], ["--alarm", "--surface", 3],
  ["--control-thumb", "--action", 3],
  // Category tones colour icons, which are graphics.
  ...["rust", "teal", "ochre", "violet", "olive", "neutral"].map(tone => [`--tone-${tone}`, `--tone-${tone}-tint`, 3]),
];

// Placeholder text. The light value predates the dark theme and is below 4.5:1 (see docs/ui-style-guide.md).
const darkOnlyPairs = [["--muted-2", "--surface", 4.5], ["--muted-2", "--surface-sunken", 4.5]];

for (const [themeName, tokens, extraPairs] of [["light", lightTokens, []], ["dark", attributeDarkTokens, darkOnlyPairs]]) {
  test(`${themeName} tokens meet WCAG AA contrast`, () => {
    for (const [foreground, background, minimum] of [...contrastPairs, ...extraPairs]) {
      const ratio = contrast(tokens.get(foreground), tokens.get(background));
      assert.ok(ratio >= minimum, `${themeName}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1, needs ${minimum}:1`);
    }
  });
}

function loadTheme({ stored, storedSidebar, systemDark = false, storageThrows = false, reducedMotion = false, userAgent = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0", elements, appTheme, body = null, windowExtra = {} } = {}) {
  const store = new Map([...(stored ? [["iotElectric.dashboard.theme", stored]] : []), ...(storedSidebar ? [["iotElectric.dashboard.sidebar", storedSidebar]] : [])]);
  const localStorage = {
    getItem(key) { if (storageThrows) throw new Error("blocked"); return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { if (storageThrows) throw new Error("blocked"); store.set(key, value); },
    removeItem(key) { if (storageThrows) throw new Error("blocked"); store.delete(key); },
  };
  const events = [];
  const classes = new Set();
  const classLog = [];
  const timers = [];
  const document = {
    // With page elements given, the page has loaded and the switch mounts at once.
    readyState: elements ? "complete" : "loading",
    createElement: (tag) => {
      const node = { tag, dataset: {}, attributes: {}, children: [], addEventListener() {} };
      node.setAttribute = (name, value) => { node.attributes[name] = value; };
      node.append = (...nodes) => { node.children.push(...nodes); };
      return node;
    },
    documentElement: {
      dataset: {},
      style: { props: {}, setProperty(name, value) { this.props[name] = value; } },
      classList: {
        add(name) { classes.add(name); classLog.push(`+${name}`); },
        remove(name) { classes.delete(name); classLog.push(`-${name}`); },
      },
    },
    body,
    addEventListener() {},
    dispatchEvent(event) { events.push(event.detail); },
    querySelector(selector) { return elements?.[selector] ?? null; },
    querySelectorAll() { return []; },
  };
  const window = {
    localStorage,
    __iotAppTheme: appTheme,
    location: { host: "bms.firma.hr" },
    navigator: { userAgent },
    matchMedia: (query) => ({ matches: query.includes("reduced-motion") ? reducedMotion : systemDark, addEventListener() {} }),
    addEventListener() {},
  };
  const setTimeout = (callback, ms) => timers.push({ callback, ms });
  Object.assign(window, windowExtra);
  vm.runInNewContext(themeScript, { IoTI18n: require("../public/shared/i18n"), window, document, CustomEvent, setTimeout, clearTimeout() {} });
  const runTimers = () => { for (const timer of timers.splice(0)) timer.callback(); };
  return { root: document.documentElement, theme: window.IoTTheme, store, events, classes, classLog, timers, runTimers };
}

test("theme.js fades between themes, but not on first paint or for reduced motion", () => {
  const page = loadTheme();
  assert.deepEqual(page.classLog, []);
  page.theme.set("dark");
  assert.equal(page.classes.has("theme-animating"), true);
  assert.ok(page.timers[0].ms >= 220);
  page.runTimers();
  assert.equal(page.classes.has("theme-animating"), false);
  page.theme.set("dark");
  assert.deepEqual(page.timers, []);

  const reduced = loadTheme({ reducedMotion: true });
  reduced.theme.set("dark");
  assert.deepEqual(reduced.classLog, ["+theme-changing", "-theme-changing"]);
  assert.deepEqual(reduced.timers, []);
});

test("theme.js applies the stored or system theme before the page renders", () => {
  assert.equal(loadTheme({ stored: "dark" }).root.dataset.theme, "dark");
  assert.equal(loadTheme({ stored: "light", systemDark: true }).root.dataset.theme, "light");
  const system = loadTheme({ systemDark: true });
  assert.equal(system.root.dataset.theme, "dark");
  assert.equal(system.root.dataset.themeChoice, "system");
  assert.equal(loadTheme({ stored: "purple" }).root.dataset.themeChoice, "system");
});

test("theme.js marks pages opened in the mobile app before they render", () => {
  const app = loadTheme({ userAgent: "Mozilla/5.0 (Linux; Android 16; SM-A546B; wv) Chrome/158.0 Mobile Safari/537.36 IoTElectricApp/0.1" });
  assert.equal(app.root.dataset.app, "mobile");
  assert.equal(loadTheme().root.dataset.app, undefined);
  assert.equal(loadTheme({ userAgent: "Mozilla/5.0 (Linux; Android 16; SM-A546B) Chrome/158.0 Mobile Safari/537.36" }).root.dataset.app, undefined);
});

test("the mobile app hides device card details", () => {
  const cards = fs.readFileSync(path.join(publicDirectory, "devices/deviceCards.css"), "utf8");
  const rule = cards.match(/:root\[data-app="mobile"\][^{]*\.dc-details\s*\{([^}]*)\}/);
  assert.ok(rule, "deviceCards.css has no mobile-app rule for .dc-details");
  assert.match(rule[1], /display:\s*none/);
  // Later rules that reopen details (group members) must not win over the app rule.
  const after = cards.slice(cards.indexOf(rule[0]) + rule[0].length);
  assert.doesNotMatch(after, /\.dc-details[^{]*\{[^}]*display:\s*block/);
});

const appCss = () => ["shared/styles.css", "devices/deviceCards.css", "dashboard/dashboard.css"]
  .map((file) => fs.readFileSync(path.join(publicDirectory, file), "utf8")).join("\n");
// The declaration block of the first rule whose selector list contains every given part.
function ruleFor(css, ...parts) {
  for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (parts.every((part) => match[1].includes(part))) return match[2];
  }
  return null;
}

test("the mobile app drops the footer, the device count and the type label", () => {
  const css = appCss();
  for (const target of [".app-footer", ".dc-summary", ".dc-type-label"]) {
    const rule = ruleFor(css, ':root[data-app="mobile"]', target);
    assert.ok(rule, `no mobile-app rule for ${target}`);
    assert.match(rule, /display:\s*none/, target);
  }
});

test("every page in the mobile app has the one-line header, and the status bar keeps its dark band while scrolling", () => {
  // The shared stylesheet, so Trendovi, Prijenos and the admin page get it too, not only Uređaji.
  const css = fs.readFileSync(path.join(publicDirectory, "shared/styles.css"), "utf8");
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".page-header-copy") || "", /flex-direction:\s*row|display:\s*flex/);
  // Only Uređaji puts the last check in the title's place; the technical page keeps its title.
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".dashboard-page #page-title") || "", /clip|position:\s*absolute/);
  assert.equal([...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].includes("#page-title") && !m[1].includes(".dashboard-page")).length, 0, "no page title is hidden outside Uređaji");
  assert.match(ruleFor(css, ':root[data-app="mobile"]', "body:not(.dashboard-page)", ".last-sync") || "", /display:\s*none/, "the technical title is not cut short by the last check");
  // "Uredi raspored" sits in the sticky header, so its tools stay just below it however far the page is scrolled.
  const editBar = ruleFor(css, ':root[data-app="mobile"]', ".edit-bar") || "";
  assert.match(editBar, /position:\s*sticky/);
  assert.match(editBar, /top:\s*var\(--app-header-h/);
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".page-header-description") || "", /display:\s*none/);
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".page-header-actions:not(:has(") || "", /display:\s*none/, "a header with no visible action keeps no empty second line");
  const band = ruleFor(css, ':root[data-app="mobile"]', "body::before") || "";
  assert.match(band, /position:\s*fixed/, "fixed, so content and the drawer scroll beneath it");
  assert.match(band, /safe-area-inset-top/);
});

test("search fields open only in the mobile app, and the sidebar replaces the app menu", () => {
  const css = appCss();
  const webToggle = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((match) => match[1].trim().endsWith(".dc-search-toggle") && !match[1].includes("data-app"));
  assert.match(webToggle?.[2] || "", /display:\s*none/, "search button is hidden on the web");
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".page-header-actions > .dc-search-toggle") || "", /margin-left:\s*auto/, "in the app it sits at the right of the header");
  assert.match([...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((match) => match[1].trim().endsWith(':root[data-app="mobile"] .dc-search-toggle'))?.[2] || "", /display:\s*(inline-)?(flex|grid|block)/);
  const fields = ruleFor(css, ':root[data-app="mobile"]', ":not(.dc-search-open)", ".dc-search-field");
  assert.ok(fields && /display:\s*none/.test(fields), "the search field stays closed until opened");
  assert.equal(ruleFor(css, ".app-menu"), null, "no app menu rules are left");
  const page = fs.readFileSync(path.join(publicDirectory, "pages/index.html"), "utf8");
  assert.doesNotMatch(page, /class="app-menu"/);
  assert.doesNotMatch(page, /class="logout-form"/, "sign-out lives in the sidebar");
});

test("the theme switch sits in Moje postavke when the page has a sidebar", () => {
  const sidebar = [];
  const header = [];
  loadTheme({ elements: { ".my-settings-theme": { append: (node) => sidebar.push(node) }, ".page-header-actions": { append: (node) => header.push(node) } } });
  assert.equal(sidebar[0]?.className, "theme-switch");
  assert.deepEqual(header, []);
});

test("a collapsed sidebar is restored before the page renders", () => {
  assert.equal(loadTheme({ storedSidebar: "collapsed" }).root.dataset.sidebar, "collapsed");
  assert.equal(loadTheme({}).root.dataset.sidebar, undefined);
  assert.equal(loadTheme({ storedSidebar: "collapsed", storageThrows: true }).root.dataset.sidebar, undefined);
});

const appAgent = "Mozilla/5.0 (Linux; Android 16; wv) Chrome/158.0 Mobile Safari/537.36 IoTElectricApp/0.1";

test("inside the app the theme comes from the app, is never stored and has no switch", () => {
  const appended = [];
  const actions = { append: (node) => appended.push(node) };
  const copy = { prepend: (node) => appended.push(node) };
  const app = loadTheme({ userAgent: appAgent, appTheme: "dark", stored: "light", elements: { ".page-header-actions": actions, ".page-header-copy": copy } });
  assert.equal(app.root.dataset.theme, "dark", "the app's choice wins over a choice stored on the web");
  app.theme.set("light");
  assert.equal(app.store.get("iotElectric.dashboard.theme"), "light", "the web's stored choice is left alone");
  assert.equal(appended.some((node) => node.className === "theme-switch"), false, "no theme switch in the app");
  assert.equal(loadTheme({ userAgent: appAgent, systemDark: true }).root.dataset.theme, "dark", "without a choice the phone's setting applies");
  assert.equal(loadTheme({ userAgent: appAgent, appTheme: "purple" }).root.dataset.themeChoice, "system");
  const web = [];
  loadTheme({ appTheme: "dark", elements: { ".page-header-actions": { append: (node) => web.push(node) } } });
  assert.equal(web[0].className, "theme-switch", "the web keeps its switch and ignores the app's value");
});

test("inside the app a back arrow leads to the app's home screen, in the drawer or in a bar of its own", () => {
  const drawer = [];
  const header = [];
  loadTheme({ userAgent: appAgent, elements: { "#app-sidebar": { prepend: (node) => drawer.push(node) }, ".page-header-copy": { prepend: (node) => header.push(node) } } });
  assert.deepEqual(header, [], "the header keeps only the menu button");
  assert.equal(drawer.length, 1);
  assert.equal(drawer[0].className, "sidebar-home");
  assert.equal(drawer[0].href, "https://localhost/");
  assert.match(drawer[0].innerHTML, /Početni ekran/);
  const body = [];
  loadTheme({ userAgent: appAgent, elements: { ".dashboard-auth-panel": {} }, body: { prepend: (node) => body.push(node) } });
  assert.equal(body[0].className, "app-bar", "the sign-in page gets a bar with the arrow");
  assert.equal(body[0].children[0].className, "app-back");
  assert.match(body[0].children[1].children.map((node) => node.textContent).join(""), /bms\.firma\.hr/, "the bar names the server");
  const web = [];
  loadTheme({ elements: { ".page-header-copy": { prepend: (node) => web.push(node) }, ".page-header-actions": { append() {} } } });
  assert.deepEqual(web, [], "the web has no back arrow");
});

test("inside the app pages draw under the status bar; the web viewport is unchanged", () => {
  const meta = { content: "width=device-width, initial-scale=1" };
  loadTheme({ userAgent: appAgent, elements: { "meta[name=viewport]": meta } });
  assert.equal(meta.content, "width=device-width, initial-scale=1, viewport-fit=cover");
  const webMeta = { content: "width=device-width, initial-scale=1" };
  loadTheme({ elements: { "meta[name=viewport]": webMeta } });
  assert.equal(webMeta.content, "width=device-width, initial-scale=1");
  const css = fs.readFileSync(path.join(publicDirectory, "shared/styles.css"), "utf8");
  assert.match(ruleFor(css, ':root[data-app="mobile"] .app-header') || "", /padding-top:\s*env\(safe-area-inset-top/);
});

test("the bundled Barlow is only used inside the app and the sign-in page may load it", async t => {
  const css = fs.readFileSync(path.join(publicDirectory, "shared/styles.css"), "utf8");
  assert.doesNotMatch(lightTokens.get("--font-din"), /IoT Barlow/, "the web's DIN stack is unchanged");
  assert.match(ruleFor(css, ':root[data-app="mobile"] {') || css.match(/:root\[data-app="mobile"\] \{([^}]*)\}/)[1], /--font-din:\s*"IoT Barlow"/);
  for (const weight of [500, 600, 700]) {
    for (const subset of ["latin", "latin-ext"]) assert.ok(css.includes(`/fonts/barlow-${subset}-${weight}-normal.woff2`), `${subset} ${weight}`);
  }
  assert.ok(fs.existsSync(path.join(publicDirectory, "fonts/OFL.txt")), "the font licence ships with the font");
  const request = await startDashboard(t);
  const font = await request("/fonts/barlow-latin-ext-600-normal.woff2");
  assert.equal(font.status, 200, "the sign-in page can load the font before sign-in");
  assert.match(font.headers.get("content-type"), /font\/woff2/);
});

test("in the app the search field opens just under the header and the header keeps one top line", () => {
  const css = appCss();
  const field = ruleFor(css, ':root[data-app="mobile"]', ".dc-search-open", ".dc-search-tools") || "";
  assert.match(field, /position:\s*sticky/, "seen wherever the page is scrolled");
  assert.match(field, /top:\s*var\(--app-header-h/);
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".page-header-side") || "", /display:\s*contents/);
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".demo-badge-more") || "", /display:\s*none/);
  const page = fs.readFileSync(path.join(publicDirectory, "pages/index.html"), "utf8");
  // One flex item, so the web badge keeps its old spacing.
  assert.match(page, /<div id="demo-badge" class="demo-badge" hidden><span>Demo<span class="demo-badge-more"> podaci · simulacija upravljanja<\/span><\/span><\/div>/, "the web still reads the full label");
  assert.doesNotMatch(ruleFor(css, ':root[data-app="mobile"]', ".page-header-inner") || "", /grid-template-columns:[^;]*var\(--control-h\)/, "no column is kept for the old menu");
});

test("the state line on a filled tile keeps 4.5:1 in both themes", () => {
  const cards = fs.readFileSync(path.join(publicDirectory, "devices/deviceCards.css"), "utf8");
  assert.match(ruleFor(cards, ".dc-tile-level", ".dc-tile-state") || "", /color:\s*var\(--ink-2/);
  const mix = (a, b, share) => "#" + [0, 2, 4].map(i => Math.round(parseInt(a.slice(1 + i, 3 + i), 16) * share + parseInt(b.slice(1 + i, 3 + i), 16) * (1 - share)).toString(16).padStart(2, "0")).join("");
  for (const [name, tokens] of [["light", lightTokens], ["dark", attributeDarkTokens]]) {
    for (const base of ["--surface", "--surface-sunken"]) {
      for (const [tone, share] of [["--tone-ochre", 0.24], ["--tone-teal", 0.2]]) {
        const fill = mix(tokens.get(tone), tokens.get(base), share);
        const ratio = contrast(tokens.get("--ink-2"), fill);
        assert.ok(ratio >= 4.5, `${name}: --ink-2 on ${tone} over ${base} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test("the tile level is drawn on the web and in the app and respects reduced motion", () => {
  const cards = fs.readFileSync(path.join(publicDirectory, "devices/deviceCards.css"), "utf8");
  const fills = [...cards.matchAll(/([^{}]+)\{[^}]*--dc-fill-edge[^}]*\}/g)].filter(match => !/@property/.test(match[1]));
  assert.ok(fills.length >= 3, "base, light and blind fill rules");
  for (const match of fills) assert.doesNotMatch(match[1], /data-app/, `${match[1].trim()} applies on the web too`);
  assert.match(cards, /@media \(prefers-reduced-motion: reduce\) \{\s*\.dc-view-tiles[^{]*dc-tile-level[^{]*\{ transition: none; \}/);
});

test("theme.js remembers the choice and survives blocked storage", () => {
  const page = loadTheme();
  page.theme.set("dark");
  assert.equal(page.store.get("iotElectric.dashboard.theme"), "dark");
  assert.equal(page.root.dataset.theme, "dark");
  assert.deepEqual(page.events.map(detail => ({ ...detail })), [{ theme: "dark", choice: "dark" }]);
  page.theme.set("system");
  assert.equal(page.store.has("iotElectric.dashboard.theme"), false);
  assert.equal(page.root.dataset.theme, "light");

  const blocked = loadTheme({ storageThrows: true, systemDark: true });
  assert.equal(blocked.root.dataset.theme, "dark");
  assert.doesNotThrow(() => blocked.theme.set("light"));
  assert.equal(blocked.root.dataset.theme, "light");
});

async function startDashboard(t) {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "dashboard-theme-"));
  const { app, poller, database } = createRuntime({
    DEMO_MODE: "true",
    DASHBOARD_USERS_FILE: path.join(directory, "dashboard-users.json"),
    DASHBOARD_DB_FILE: path.join(directory, "dashboard.sqlite"),
    DASHBOARD_ADMIN_USER: "admin",
    DASHBOARD_ADMIN_PASSWORD: "test-admin",
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    poller.stop();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    database?.close();
    await fsp.rm(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return (pathname, options) => fetch(baseUrl + pathname, { redirect: "manual", ...options });
}

// A blocking script ahead of the stylesheets is what prevents a light flash.
function assertThemeLoadsFirst(html, page) {
  const script = html.indexOf('<script src="/theme.js"></script>');
  assert.notEqual(script, -1, `${page} does not load theme.js as a blocking script`);
  assert.ok(script < html.indexOf('rel="stylesheet"'), `${page} loads a stylesheet before theme.js`);
  assert.ok(script < html.indexOf("</head>"), `${page} loads theme.js outside <head>`);
}

test("every page applies the theme before its stylesheets, including the sign-in page", async t => {
  const request = await startDashboard(t);
  const script = await request("/theme.js");
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /javascript/);
  assertThemeLoadsFirst(await (await request("/login")).text(), "/login");

  const signedIn = await request("/login", { method: "POST", body: new URLSearchParams({ username: "admin", password: "test-admin" }) });
  const cookie = signedIn.headers.get("set-cookie").split(";")[0];
  for (const page of ["/", "/technical.html", "/trends.html", "/transfer.html", "/admin"]) {
    const response = await request(page, { headers: { cookie } });
    assert.equal(response.status, 200, page);
    assertThemeLoadsFirst(await response.text(), page);
  }
});

test("in the app the header stays at the top, and jumps to a floor or section land below it", () => {
  const css = appCss();
  assert.match(ruleFor(css, ':root[data-app="mobile"]', ".app-header {") || ruleFor(css, ':root[data-app="mobile"] .app-header') || "", /position:\s*sticky/);
  assert.match(css, /:root\[data-app="mobile"\]\s*\{[^}]*scroll-padding-top:\s*var\(--app-header-h/);
  const header = { offsetHeight: 120 };
  const observed = [];
  class ResizeObserver { constructor(callback) { this.callback = callback; } observe(node) { observed.push([node, this.callback]); } }
  const app = loadTheme({ userAgent: appAgent, elements: { "#app-sidebar": { prepend() {} }, ".app-header": header }, windowExtra: { ResizeObserver } });
  assert.equal(app.root.style.props["--app-header-h"], "120px");
  assert.equal(observed[0][0], header, "a header that grows (Uredi raspored, a wrapped status) is measured again");
  header.offsetHeight = 180;
  observed[0][1]();
  assert.equal(app.root.style.props["--app-header-h"], "180px");
  const web = loadTheme({ elements: { ".app-header": header, ".page-header-actions": { append() {} } }, windowExtra: { ResizeObserver } });
  assert.equal(web.root.style.props["--app-header-h"], undefined, "the web header scrolls with the page");
});
