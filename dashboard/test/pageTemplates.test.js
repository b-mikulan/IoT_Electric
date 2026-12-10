const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createApp } = require("../app");
const { composePage, renderSections } = require("../lib/http/pageTemplates");

const flags = (...names) => new Set(names);

test("a section is kept only when the including page sets its flag", () => {
  const source = '<button class="btn{{#appTheme}} filled{{/appTheme}}">';
  assert.equal(renderSections(source, flags("appTheme")), '<button class="btn filled">');
  assert.equal(renderSections(source, flags()), '<button class="btn">');
});

test("an inverted section is kept only when the flag is absent", () => {
  const source = "{{#appTheme}}themed{{/appTheme}}{{^appTheme}}classic{{/appTheme}}";
  assert.equal(renderSections(source, flags("appTheme")), "themed");
  assert.equal(renderSections(source, flags()), "classic");
});

test("markers and notes alone on a line leave no blank line behind", () => {
  const source = "{{! Shared markup. }}\n<div>\n  {{#wrap}}\n  <section>\n  {{/wrap}}\n  text\n</div>\n";
  assert.equal(renderSections(source, flags("wrap")), "<div>\n  <section>\n  text\n</div>\n");
  assert.equal(renderSections(source, flags()), "<div>\n  text\n</div>\n");
});

test("a Windows checkout with CRLF line endings composes without stray lines", () => {
  const partial = "{{! Note. }}\r\n  {{#wrap}}\r\n  <section>\r\n  {{/wrap}}\r\n  text\r\n";
  assert.equal(composePage("<main>\r\n  {{> part wrap}}\r\n</main>\r\n", () => partial), "<main>\r\n  <section>\r\n  text\r\n</main>\r\n");
  assert.equal(composePage("<main>\r\n  {{> part}}\r\n</main>\r\n", () => partial), "<main>\r\n  text\r\n</main>\r\n");
});

test("an include line is replaced by the partial rendered with the flags it lists", () => {
  const partials = { dialogs: '<dialog class="{{#appTheme}}themed{{/appTheme}}{{^appTheme}}classic{{/appTheme}}"></dialog>\n' };
  const read = (name) => partials[name];
  assert.equal(composePage("<main></main>\n    {{> dialogs appTheme}}\n<footer></footer>\n", read), '<main></main>\n<dialog class="themed"></dialog>\n<footer></footer>\n');
  assert.equal(composePage("<main></main>\n    {{> dialogs}}\n<footer></footer>\n", read), '<main></main>\n<dialog class="classic"></dialog>\n<footer></footer>\n');
});

test("page flags reach every included partial alongside the include's own flags", () => {
  const read = () => "{{#admin}}A{{/admin}}{{#devices}}D{{/devices}}\n";
  assert.equal(composePage("{{> sidebar devices}}\n", read, new Set(["admin"])), "AD\n");
  assert.equal(composePage("{{> sidebar devices}}\n", read), "D\n");
});

test("a page that includes a missing partial is rejected", () => {
  assert.throws(() => composePage("{{> dialogs}}\n", () => undefined), /dialogs/);
});

test("an unclosed or misplaced marker is rejected instead of reaching the browser", () => {
  const read = (name) => ({ open: "{{#appTheme}}never closed\n", stray: "text{{/appTheme}}\n", plain: "text\n" })[name];
  assert.throws(() => composePage("{{> open}}\n", read), /\{\{#appTheme\}\}/);
  assert.throws(() => composePage("{{> stray}}\n", read), /\{\{\/appTheme\}\}/);
  assert.throws(() => composePage("<p>{{> plain}}</p>\n", read), /\{\{> plain\}\}/);
});

async function serve(t) {
  const poller = new EventEmitter();
  poller.getSnapshot = () => ({ widgets: [], status: "connected" });
  poller.writeValue = () => { throw new Error("Unexpected controller write"); };
  const app = createApp({ poller, config: { demoMode: true, widgets: [], intervalMs: 1000 }, deviceMetadata: { read() { throw new Error("Demo must not contact middleware"); } } });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

const sharedIds = [
  "discovery-dialog", "visibility-dialog", "group-clear-dialog", "group-rename-dialog",
  "device-settings-dialog", "rooms-dialog", "device-room-dialog", "settings-dialog",
  "discovery-item-template", "visibility-item-template",
];
const count = (text, part) => text.split(part).length - 1;

test("both dashboard pages are served with each shared dialog once and no template markers", async (t) => {
  const base = await serve(t);
  for (const url of ["/", "/index.html", "/technical.html"]) {
    const response = await fetch(base + url);
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get("cache-control"), "private, max-age=0", url);
    const html = await response.text();
    for (const id of sharedIds) assert.equal(count(html, `id="${id}"`), 1, `${url} ${id}`);
    assert.equal(html.includes("{{"), false, url);
  }
});

test("an encoded or doubled-slash spelling of a page URL is composed like the page itself", async (t) => {
  const base = await serve(t);
  for (const url of ["/%69ndex.html", "//index.html", "/technical%2Ehtml"]) {
    const html = await (await fetch(base + url)).text();
    assert.equal(count(html, 'id="rooms-dialog"'), 1, url);
    assert.equal(html.includes("{{"), false, url);
  }
});

test("shared dialogs keep the styling of the page that includes them", async (t) => {
  const base = await serve(t);
  const main = await (await fetch(`${base}/`)).text();
  const technical = await (await fetch(`${base}/technical.html`)).text();
  assert.match(main, /<button id="rooms-create" class="btn filled" type="submit">/);
  assert.match(main, /<details class="floor-management collapsible app-disclosure" id="floors-management">/);
  assert.match(technical, /<button id="rooms-create" class="btn" type="submit">/);
  assert.match(technical, /<details class="floor-management" id="floors-management">/);
  // Materialize keeps .collapsible-body closed unless dashboardTheme.css,
  // which the technical page does not load, overrides it.
  assert.doesNotMatch(technical, /collapsible-body/);
});

test("composed pages are private to the session that asked for them", async (t) => {
  const base = await serve(t);
  for (const url of ["/", "/technical.html", "/trends.html", "/transfer.html"]) {
    const response = await fetch(base + url);
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get("cache-control"), "private, max-age=0", url);
    assert.equal((await response.text()).includes("{{"), false, url);
  }
});

test("dialogs sit outside the page area the open drawer makes inert", async (t) => {
  const base = await serve(t);
  const depth = (html, end) => count(html.slice(0, end), "<div") - count(html.slice(0, end), "</div>");
  for (const url of ["/", "/technical.html"]) {
    const html = await (await fetch(base + url)).text();
    const layout = html.indexOf('class="app-layout"');
    // Moje postavke sits with the sidebar (tested on its own); the shared page dialogs follow the layout.
    const dialog = html.indexOf('<dialog id="discovery-dialog"');
    assert.ok(layout > 0 && dialog > layout, url);
    // At the first shared dialog the layout and the page area inside it are both closed again.
    assert.equal(depth(html, dialog), depth(html, layout) - 1, url);
  }
});

test("every page carries one sidebar with its own page marked current", async (t) => {
  const base = await serve(t);
  for (const url of ["/", "/technical.html", "/trends.html", "/transfer.html"]) {
    const html = await (await fetch(base + url)).text();
    const own = url === "/" ? "/" : url;
    assert.equal(count(html, 'id="app-sidebar"'), 1, url);
    assert.equal(count(html, 'id="sidebar-open"'), 1, url);
    assert.equal(count(html, 'aria-current="page"'), 1, url);
    assert.match(html, new RegExp(`<a [^>]*href="${own}"[^>]*aria-current="page"`), url);
    assert.equal(html.includes('id="sidebar-floors"'), url === "/", url);
    // Without sign-in there is no admin page, but transferring settings still works.
    assert.doesNotMatch(html, /href="\/admin/, url);
    assert.match(html, /href="\/transfer\.html"/, url);
    assert.doesNotMatch(html, /class="brand"[^>]*>[\s\S]{0,400}<h1/, `${url} keeps the brand out of the header`);
  }
});

test("no page outside the admin area carries the refresh settings or pause buttons", async (t) => {
  const base = await serve(t);
  for (const url of ["/", "/technical.html", "/trends.html", "/transfer.html"]) {
    const html = await (await fetch(base + url)).text();
    assert.equal(html.includes('id="general-settings-open"'), false, url);
    assert.equal(html.includes('id="refresh-pause"'), false, url);
    assert.equal(html.includes("general-shortcuts"), false, url);
    assert.equal(count(html, 'id="pause-bar"'), 1, url);
  }
});

test("the pause bar links admins to the admin area and gives the unsigned dashboard its settings", () => {
  const { readPartial } = require("../lib/http/staticAssets");
  const admin = renderSections(readPartial("pause-bar"), flags("manage", "admin", "signedIn"));
  assert.match(admin, /href="\/admin#system"/);
  assert.doesNotMatch(admin, /pause-bar-settings/);
  const unsigned = renderSections(readPartial("pause-bar"), flags("manage"));
  assert.match(unsigned, /id="pause-bar-settings"[^>]*>Postavke osvježavanja</);
  assert.doesNotMatch(unsigned, /\/admin/);
  assert.equal(renderSections(readPartial("pause-bar"), flags("signedIn")).trim(), "");
});

test("every page offers Moje postavke once, outside the page area", async (t) => {
  const base = await serve(t);
  for (const url of ["/", "/technical.html", "/trends.html", "/transfer.html"]) {
    const html = await (await fetch(base + url)).text();
    assert.equal(count(html, 'id="my-settings-open"'), 1, url);
    assert.equal(count(html, 'id="my-settings-dialog"'), 1, url);
    assert.equal(html.includes('class="sidebar-theme"'), false, url);
    assert.equal(html.includes('id="push-open"'), url === "/", url);
    assert.match(html, /<script src="\/mySettings\.js" defer><\/script>/, url);
    // The sidebar comes before the page area, which the open drawer makes inert.
    assert.ok(html.indexOf('id="my-settings-dialog"') < html.indexOf('class="app-main"'), `${url}: the dialog is outside .app-main`);
  }
});

test("edit mode markup reaches only those who manage, with page-specific tools", async (t) => {
  const { readPartial } = require("../lib/http/staticAssets");
  const has = (html, id) => html.includes(`id="${id}"`);
  const devicesAdmin = renderSections(readPartial("edit-bar"), flags("devices", "manage", "admin", "signedIn"));
  for (const id of ["edit-rooms", "edit-select", "edit-visibility", "edit-discovery"]) assert.ok(has(devicesAdmin, id), id);
  assert.equal(has(devicesAdmin, "edit-settings"), false);
  const technical = renderSections(readPartial("edit-bar"), flags("manage", "admin", "signedIn"));
  assert.equal(has(technical, "edit-rooms") || has(technical, "edit-select"), false);
  assert.ok(has(renderSections(readPartial("edit-bar"), flags("manage")), "edit-settings"));
  for (const name of ["edit-bar", "edit-toggle"]) assert.equal(renderSections(readPartial(name), flags("signedIn", "devices")).trim(), "", name);
  const base = await serve(t);
  for (const url of ["/", "/technical.html"]) {
    const html = await (await fetch(base + url)).text();
    assert.equal(count(html, 'id="layout-edit"'), 1, url);
    assert.equal(count(html, 'id="edit-bar"'), 1, url);
    assert.equal(html.includes('id="visibility-open"') || html.includes('id="discovery-open"'), false, url);
    assert.match(html, /<script src="\/editMode\.js" defer><\/script>\s*<script src="\/app\.js" defer><\/script>/, url);
  }
});

test("the pause announcement sits outside the hidden bar, and the edit bar is a labelled group", () => {
  const { readPartial } = require("../lib/http/staticAssets");
  const pause = renderSections(readPartial("pause-bar"), flags("manage", "admin", "signedIn"));
  assert.match(pause, /<p id="pause-announce" class="visually-hidden" role="status"><\/p>/);
  const bar = pause.slice(pause.indexOf('<div id="pause-bar"'));
  assert.doesNotMatch(bar, /role="status"|pause-announce/);
  const edit = renderSections(readPartial("edit-bar"), flags("manage", "admin", "signedIn", "devices"));
  assert.match(edit, /<div id="edit-bar" class="edit-bar" role="group" aria-label="Uređivanje rasporeda" hidden>/);
});
