import test from "node:test";
import assert from "node:assert/strict";
import { setLang } from "../js/i18n.js";
import { dateText } from "../js/date_text.js";

const nothing = new Proxy(function () {}, { get: (o, k) => k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === "forEach" ? () => {} : nothing, set: () => true, apply: () => nothing });
globalThis.document ??= nothing;

test("dates follow the app's language, not the computer's", async () => {
  await setLang("he");
  assert.equal(dateText(new Date(2026, 11, 26, 16, 25)), "\u206826.12.2026, 16:25\u2069");
  assert.equal(dateText(new Date(2026, 11, 26, 16, 25), { timeStyle: "short" }), "\u206816:25\u2069");
  assert.equal(dateText("no date"), "");
});
