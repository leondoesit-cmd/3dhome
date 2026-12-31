import test from "node:test";
import assert from "node:assert/strict";
import { UX_TEXT } from "../js/ux_strings.js";
import { t, setLang } from "../js/i18n.js";
import { readField } from "../js/pro_dialog.js";
import { readFileSync } from "node:fs";

test("a feature's own strings answer t() and the page markup in both languages", async () => {
  for (const [key, pair] of Object.entries(UX_TEXT)) assert.ok(pair.length === 2 && pair.every(s => s.trim()), key);
  await setLangQuiet("he"); assert.equal(t("ux_design"), UX_TEXT.ux_design[1]);
  await setLangQuiet("en"); assert.equal(t("ux_design"), UX_TEXT.ux_design[0]);
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const [, key] of html.matchAll(/data-i18n(?:-\w+)?="(ux_\w+)"/g)) assert.ok(UX_TEXT[key], key);
});
async function setLangQuiet(l) {
  globalThis.document ??= { documentElement: {}, querySelectorAll: () => [] };
  await setLang(l);
}

test("dialog fields read units, limits and choices", () => {
  const width = { key: "w", value: 60, min: 30, max: 120, length: true };
  assert.equal(readField(width, "0.6 m").value, 60);
  assert.ok(readField(width, "").error); assert.ok(readField(width, "5").error);
  assert.equal(readField({ options: [["a", "A"]] }, "a").value, "a");
  assert.ok(readField({ min: 1, max: 30, value: 3 }, "31").error);
});
