const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createRuntime } = require("../server");
const i18n = require("../public/shared/i18n");
const messages = require("../public/shared/en");

const root = path.join(__dirname, "..");
const english = i18n.createI18n("en", messages);
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const scriptsIn = (folder) => fs.readdirSync(path.join(root, folder), { recursive: true })
  .filter((file) => file.endsWith(".js") && !/\b(i18n|en)\.js$/.test(file)).map((file) => `${folder}/${file.replaceAll("\\", "/")}`);

// Keys of the template literals in a source: `a ${x} b` is "a {0} b". Nested
// templates are found on their own because every backtick is tried as a start.
function templates(source, start) {
  const keys = [];
  for (const { index, 0: opening } of source.matchAll(start)) {
    let key = "", count = 0, at = index + opening.length;
    while (at < source.length && source[at] !== "`") {
      if (source.startsWith("${", at)) {
        key += `{${count++}}`;
        // Skip the expression, stepping over braces and templates inside it.
        const stack = ["{"];
        for (at += 2; stack.length; at += 1) {
          const inTemplate = stack.at(-1) === "`";
          if (source[at] === "`") inTemplate ? stack.pop() : stack.push("`");
          else if (inTemplate ? source.startsWith("${", at) : source[at] === "{") { stack.push("{"); if (inTemplate) at += 1; }
          else if (source[at] === "}" && !inTemplate) stack.pop();
        }
      } else key += source[at] === "\\" ? source[(at += 2) - 1] : source[at++];
    }
    keys.push(key);
  }
  return keys;
}
const strings = (source, expression) => [...source.matchAll(expression)].map((match) => JSON.parse(`"${match[1]}"`));

// Every text a markup looks up, recorded by a dictionary that has nothing.
function markupKeys(markup) {
  const seen = new Set();
  const recorder = new Proxy({}, { getOwnPropertyDescriptor(target, key) { seen.add(key); return undefined; } });
  i18n.createI18n("en", recorder).html(markup);
  return [...seen].filter((key) => /\p{L}{2}/u.test(key) && !key.startsWith("width=device-width"));
}

const pageTexts = [];
async function startDashboard(t) {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "dashboard-i18n-"));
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
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    database?.close();
    await fsp.rm(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  return (pathname, options) => fetch(`http://127.0.0.1:${server.address().port}${pathname}`, { redirect: "manual", ...options });
}

test("t translates texts, values and finished server messages, and keeps unknown ones", () => {
  const { t } = i18n.createI18n("en", { "Dodaj": "Add", "Grupa „{0}” · widgeta: {1}": "{1} widgets in “{0}”", "Odabrana grana: {0}": "Selected branch: {0}", "{0} od {1}": "{0} of {1}" });
  assert.equal(t("Dodaj"), "Add");
  assert.equal(t`Grupa „${"A {1} $&"}” · widgeta: ${3}`, "3 widgets in “A {1} $&”", "a value is never read as a placeholder");
  assert.equal(t("Odabrana grana: 1 od 2"), "Selected branch: 1 od 2", "the more specific template wins");
  assert.equal(t("Nepoznata poruka"), "Nepoznata poruka");
  assert.equal(t`Nova ${"x"}`, "Nova x");
  assert.equal(t("constructor"), "constructor");
  for (const empty of [undefined, null, ""]) assert.equal(t(empty), empty);
  assert.equal(i18n.t`Grupa „${"A"}” · widgeta: ${3}`, "Grupa „A” · widgeta: 3");
});

test("plural follows each language", () => {
  const words = (lang) => [1, 2, 5, 11, 21, 22, 112].map((count) => i18n.createI18n(lang).plural(count, "one", "few", "many"));
  assert.deepEqual(words("hr"), ["one", "few", "many", "many", "one", "few", "many"]);
  assert.deepEqual(words("en"), ["one", "many", "many", "many", "many", "many", "many"]);
});

test("html translates whole texts and attributes only", () => {
  const { html } = i18n.createI18n("en", { "Dodaj": "Add \"x\" & <y>", "class": "no" });
  assert.equal(html('<!-- Dodaj --><script>Dodaj</script><b class="Dodaj" title="Dodaj">\n  Dodaj\n</b> Dodaj sve'),
    '<!-- Dodaj --><script>Dodaj</script><b class="Dodaj" title="Add &quot;x&quot; &amp; &lt;y&gt;">\n  Add &quot;x&quot; &amp; &lt;y&gt;\n</b> Dodaj sve');
});

test("the cookie switches every page, and anything else stays Croatian", async (t) => {
  const request = await startDashboard(t);
  const signedIn = await request("/login", { method: "POST", body: new URLSearchParams({ username: "admin", password: "test-admin" }) });
  const session = signedIn.headers.get("set-cookie").split(";")[0];
  for (const page of ["/login", "/", "/technical.html", "/trends.html", "/transfer.html", "/admin"]) {
    const load = async (cookie) => (await request(page, { headers: { cookie: page === "/login" ? cookie : `${session}; ${cookie}` } })).text();
    const croatian = await load("other=1");
    assert.match(croatian, /<html lang="hr"/, page);
    assert.ok(!croatian.includes("/en.js"), page);
    assert.ok(croatian.indexOf('src="/i18n.js"') < croatian.indexOf('src="/theme.js"'), page);
    assert.equal(await load("iot_dashboard_lang=enx"), croatian, page);
    pageTexts.push(...markupKeys(croatian));

    const translated = await load("iot_dashboard_lang=en");
    assert.match(translated, /<html lang="en"/, page);
    for (const [markup, title] of [[croatian, "Jezik"], [translated, "Language"]]) {
      const dialog = /<dialog id="my-settings-dialog"[^>]*>([\s\S]*?)<\/dialog>/.exec(markup)?.[1];
      assert.equal(markup.split('id="my-settings-language-section"').length - 1, page === "/login" ? 0 : 1, page);
      if (page !== "/login") {
        assert.ok(dialog?.includes('id="my-settings-language-section"'), page);
        assert.ok(dialog.includes('<h3 id="my-settings-language-title">' + title + '</h3>'), page);
      }
    }
    assert.ok(translated.indexOf('src="/en.js"') > 0 && translated.indexOf('src="/en.js"') < translated.indexOf('src="/i18n.js"'), page);
    assert.doesNotMatch(translated.replace(/<!--[\s\S]*?-->/g, ""), /[čćžšđ]/i, page);
  }
  for (const asset of ["/i18n.js", "/en.js"]) assert.equal((await request(asset)).status, 200, `${asset} loads before sign-in`);
  const failed = await request("/login", { method: "POST", headers: { cookie: "iot_dashboard_lang=en" }, body: new URLSearchParams({ username: "admin", password: "x" }) });
  assert.match(await failed.text(), /The username or password is incorrect\./);

  // Server messages reach the browser in Croatian and are translated there. Text that never does is left out.
  const notShown = /pushDispatcher|deviceDemo|lib\/config\.js|adminPage|language\.js|alarmWatcher/;
  const croatianText = /[čćžšđ]|\b(nije|nisu|odaberi|neisprav\w+|nedostaj\w+)\b/i;
  const serverTexts = ["app.js", ...scriptsIn("lib")].filter((file) => !notShown.test(file)).flatMap((file) => {
    const source = read(file).replace(/^\s*\/\/.*$/gm, "");
    return [...strings(source, /"((?:[^"\\\n]|\\.)*)"/g), ...templates(source, /`/g)].filter((text) => croatianText.test(text) && / /.test(text) && !/[<>\n]/.test(text));
  });
  // Words the server only puts inside another message, or uses as a name it then stores.
  const inserted = ["Etaža {0}", "ID očitanja"];
  const scriptTexts = scriptsIn("public").flatMap((file) => [...strings(read(file), /\bt\("((?:[^"\\\n]|\\.)*)"\)/g), ...templates(read(file), /\bt`/g)]);
  const markup = /const markup = `([\s\S]*?)`;/.exec(read("public/shared/dashboardSettings.js"))[1];
  const needed = new Set([...scriptTexts, ...markupKeys(markup), ...pageTexts.filter((text) => english.t(text) === text), ...serverTexts]);
  assert.deepEqual([...needed].filter((key) => !Object.hasOwn(messages, key) && !inserted.includes(key)), [], "texts without an English version");

  // Reverse: a key must still be somewhere in the sources.
  const everything = [...scriptsIn("lib"), ...scriptsIn("public"), "app.js"].map(read).join("\n").replace(/\\"/g, '"').replace(/\s+/g, " ");
  const unused = Object.keys(messages).filter((key) => !needed.has(key) && !pageTexts.includes(key) && !key.split(/\{\d\}/).every((part) => everything.includes(part.trim())));
  // Composed by the server from a title, a kind or a label.
  const composed = /· IoT Electric$|^Jedina (zona|grupa rasvjete) u istoj prostoriji|^Neispravno polje: /;
  assert.deepEqual(unused.filter((key) => !composed.test(key)), [], "English texts nothing uses");
});

test("no browser script shows or compares a Croatian text outside t", () => {
  // Names the server stores, the collator's letter, and messages for the browser console only.
  const allowed = /^(đ|Zona \{0\}|Bez prostorije|Samostalna kartica|PLC vrijednosti?|SSE veza nije dostupna\.|Nepoznata greška\.|Veza preglednika s dashboard servisom je prekinuta; pokušavam ponovno\.|.*(osvježavanje|očitanja|dashboarda) (nije uspjel[oa]|ponovno radi|ponovno su dohvaćena)\.)$/i;
  const bare = scriptsIn("public").flatMap((file) => {
    const source = read(file).replace(/^\s*\/\/.*$/gm, "").replace(/const markup = `[\s\S]*?`;/, "");
    return [...strings(source, /(?<!\bt\()"((?:[^"\\\n]|\\.)*)"/g), ...templates(source, /(?<!\bt)`/g)]
      .filter((text) => !/[<>\n`]/.test(text) && (/[čćžšđ]/i.test(text) || Object.hasOwn(messages, text) && messages[text] !== text) && !allowed.test(text))
      .map((text) => `${file}: ${text}`);
  });
  assert.deepEqual(bare, []);
});

test("English texts keep the values and the surrounding spaces", () => {
  const values = (text) => [...new Set(text.match(/\{\d\}|_[A-Z]+_/g))].sort().join();
  const edges = (text) => [/^\s/.test(text), /\s$/.test(text)].join();
  for (const [key, text] of Object.entries(messages)) {
    assert.equal(values(text), values(key), key);
    assert.equal(edges(text), edges(key), key);
    assert.doesNotMatch(text, /[čćžšđ]/i, key);
  }
});

test("server messages with values arrive in English", () => {
  for (const [croatian, expected] of [
    ["Odabrana grana: Server 1/Kat 2", "Selected branch: Server 1/Kat 2"],
    ["Middleware radi, ali kontroler nije odgovorio ispravno: Žica", "The middleware works, but the controller did not answer correctly: Žica"],
    ["intervalMs: dopušten je cijeli broj od 1000 do 86400000.", "intervalMs: a whole number from 1000 to 86400000 is allowed."],
    ["Jedina zona u istoj prostoriji. To nije potvrda stvarnog članstva; označi samo ako želiš ovaj prikaz.", "The only zone in the same room. This does not confirm actual membership; mark it only if you want this view."],
    ["Zona 309", "Zone 309"],
  ]) assert.equal(english.t(croatian), expected);
});

test("the switch marks the current language, stores the other and loads the page again", () => {
  const load = (lang, href) => {
    const calls = [];
    const element = () => ({ attributes: {}, children: [], setAttribute(name, value) { this.attributes[name] = value; }, append(child) { this.children.push(child); }, addEventListener(type, run) { this[type] = run; } });
    const body = element(), settings = element();
    const login = href.endsWith("/login");
    const hosts = login ? { ".dashboard-auth-panel": element() } : { "#my-settings-language-section": settings, ".sidebar-footer": element() };
    const document = { body, documentElement: { lang }, readyState: "complete", addEventListener() {}, createElement: element, querySelector: selector => hosts[selector] || null };
    const location = { href, reload: () => calls.push("reload"), replace: (url) => calls.push(url) };
    vm.runInNewContext(read("public/shared/i18n.js"), { document, location, IoTEnglish: messages });
    const [group] = (login ? body : settings).children;
    assert.equal(group.attributes["aria-label"], lang === "en" ? "Language" : "Jezik");
    assert.equal(hosts[".sidebar-footer"]?.children.length ?? 0, 0);
    return { buttons: group.children, calls, document };
  };
  const { buttons, calls, document } = load("hr", "http://x/login");
  assert.deepEqual(buttons.map((button) => [button.textContent, button.attributes["aria-pressed"]]), [["HR", "true"], ["EN", "false"]]);
  buttons[0].click();
  assert.deepEqual(calls, [], "the current language does nothing");
  buttons[1].click();
  assert.match(document.cookie, /^iot_dashboard_lang=en; path=\/; max-age=31536000; samesite=lax$/);
  assert.deepEqual(calls, ["http://x/login"]);

  const anchored = load("en", "http://x/admin#users");
  assert.deepEqual(anchored.buttons.map(button => [button.lang, button.textContent]), [["hr", "Hrvatski"], ["en", "English"]]);
  assert.deepEqual(anchored.buttons.map((button) => button.attributes["aria-pressed"]), ["false", "true"]);
  anchored.buttons[0].click();
  assert.match(anchored.document.cookie, /^iot_dashboard_lang=hr;/);
  assert.deepEqual(anchored.calls, ["reload"], "the same address with an anchor would only scroll");
});
