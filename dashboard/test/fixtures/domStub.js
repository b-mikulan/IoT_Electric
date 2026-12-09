"use strict";
// Every property and call answers with another stub, so a browser script can
// run in vm while a test watches only the few objects it supplies itself.
function stub() {
  const target = function () {};
  return new Proxy(target, {
    get: (object, key) => key === Symbol.toPrimitive ? () => "" : key === "elements" ? Object.assign([], { namedItem: () => stub() }) : key in object ? object[key] : (object[key] = stub()),
    apply: () => stub(),
    construct: () => stub(),
  });
}
module.exports = { stub };
