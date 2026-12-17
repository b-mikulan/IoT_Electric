// Croatian or English interface. The Croatian text in the code is the key; en.js
// holds the English one, and a text without a translation stays Croatian.
//
// The choice is a cookie, so the server already sends the page in that language
// (lib/http/language.js) and adds en.js before this file. Load it in <head>
// before theme.js. On the server `t` is always Croatian: API messages are shared
// by all clients and translated in the browser with t(payload.error).
(function () {
  "use strict";
  const LANGUAGE_COOKIE = "iot_dashboard_lang";
  const TRANSLATED_ATTRIBUTES = "aria-label|title|placeholder|content|alt";
  const squash = (text) => text.replace(/\s+/g, " ").trim();
  const escapeHtml = (text) => text.replace(/[&<>"]/g, (mark) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[mark]);
  const fill = (text, values) => text.replace(/\{(\d)\}/g, (mark, index) => (index in values ? String(values[index]) : mark));

  function createI18n(lang = "hr", messages = null) {
    const has = (key) => Boolean(messages) && Object.hasOwn(messages, key);
    let patterns = null;
    // A finished server message with values in it ("Odabrana grana: X") is
    // recognised by its template; the template with the most text of its own wins.
    function matchTemplate(text) {
      patterns ||= Object.keys(messages).filter((key) => /\{\d\}/.test(key))
        .map((key) => ({ key, size: key.replace(/\{\d\}|[^\p{L}]/gu, "").length, order: [...key.matchAll(/\{(\d)\}/g)].map((match) => match[1]),
          expression: new RegExp(`^${key.split(/\{\d\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`) }))
        .filter((entry) => entry.size >= 4)
        .sort((a, b) => b.size - a.size);
      for (const { key, order, expression } of patterns) {
        const match = expression.exec(text);
        if (match) return fill(messages[key], Object.fromEntries(order.map((index, at) => [index, match[at + 1]])));
      }
      return text;
    }

    // t("Tekst"), t`Pronađeno: ${n}.` (key "Pronađeno: {0}.") or t(payload.error).
    function t(text, ...values) {
      if (Array.isArray(text)) {
        const key = text.reduce((joined, part, index) => `${joined}{${index - 1}}${part}`);
        return fill(has(key) ? messages[key] : key, values);
      }
      if (!messages || typeof text !== "string" || !text) return text;
      return has(text) ? messages[text] : matchTemplate(text);
    }

    // 1, 21… / 2–4, 22–24… / everything else, with 11–14 in the last group; English has only one and many.
    // Pass the words through t(): plural(n, t("točka"), t("točke"), t("točaka")).
    function plural(count, one, few, many) {
      const ones = count % 10, tens = count % 100;
      if (lang === "en") return count === 1 ? one : many;
      return ones === 1 && tens !== 11 ? one : ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? few : many;
    }

    // Static markup only: whole text nodes and attributes, so markup with user data in it must not pass through here.
    function html(markup) {
      if (!messages) return markup;
      const translate = (text) => {
        const key = squash(text);
        return key && t(key) !== key ? text.replace(/\S[\s\S]*\S|\S/, () => escapeHtml(t(key))) : text;
      };
      return markup.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>|<[^>]+>|[^<]+/g, (part) => {
        if (part.startsWith("<!--") || /^<(script|style)\b/.test(part)) return part;
        if (!part.startsWith("<")) return translate(part);
        return part.replace(new RegExp(`(\\s(?:${TRANSLATED_ATTRIBUTES})=")([^"]*)"`, "g"), (match, start, value) => `${start}${translate(value)}"`);
      });
    }

    return Object.freeze({ lang, locale: lang === "en" ? "en-GB" : "hr-HR", t, plural, html });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { ...createI18n(), createI18n, LANGUAGE_COOKIE };
    return;
  }
  const english = globalThis.document?.documentElement?.lang === "en" && globalThis.IoTEnglish;
  const i18n = english ? createI18n("en", english) : createI18n();
  globalThis.IoTI18n = i18n;

  function choose(lang) {
    if (lang === i18n.lang) return;
    document.cookie = `${LANGUAGE_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax`;
    // A plain navigation: reloading the answer to a failed sign-in would offer to send the form again.
    if (location.href.includes("#")) location.reload();
    else location.replace(location.href);
  }

  // Show full language names in My settings and compact buttons below the sign-in panel.
  function mount() {
    const settings = document.querySelector("#my-settings-language-section");
    const host = settings || (document.querySelector(".dashboard-auth-panel") && document.body);
    if (!host || document.querySelector(".lang-switch")) return;
    const group = document.createElement("div");
    group.className = "lang-switch";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", i18n.t("Jezik"));
    for (const [lang, name] of [["hr", "Hrvatski"], ["en", "English"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "lang-option";
      button.lang = lang;
      button.textContent = settings ? name : lang.toUpperCase();
      button.title = name;
      button.setAttribute("aria-label", name);
      button.setAttribute("aria-pressed", String(lang === i18n.lang));
      button.addEventListener("click", () => choose(lang));
      group.append(button);
    }
    host.append(group);
  }
  if (!globalThis.document?.addEventListener) return;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
})();
