const { createI18n, LANGUAGE_COOKIE } = require("../../public/shared/i18n");
const english = createI18n("en", require("../../public/shared/en"));
const choice = new RegExp(`(?:^|;\\s*)${LANGUAGE_COOKIE}=en(?:;|$)`);

// Pages are written in Croatian; with the English cookie the static markup is
// translated here and en.js is added for the texts the scripts write.
function localizePage(request, markup) {
  if (!choice.test(request?.get?.("Cookie") || "")) return markup;
  return english.html(markup)
    .replace('<html lang="hr"', '<html lang="en"')
    .replace('<script src="/i18n.js"></script>', '<script src="/en.js"></script>\n    $&');
}

module.exports = { localizePage };
