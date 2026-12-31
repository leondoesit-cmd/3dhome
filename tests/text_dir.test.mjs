import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { isRtlLang, keepSizes, rtlSentence, uiDir } from "../js/text_dir.js";

test("every right-to-left language gets the direction, with or without a region", () => {
  for (const lang of ["he", "ar", "fa", "ur", "ar-EG", "he_IL", "HE"]) assert.equal(uiDir(lang), "rtl", lang);
  for (const lang of ["en", "en-US", "ru", "", undefined, null]) assert.equal(isRtlLang(lang), false, String(lang));
});

test("a size keeps its order inside a right-to-left sentence and is untouched elsewhere", () => {
  assert.equal(keepSizes("עומק 2 cm · מישור חזית", "he"), "עומק \u20662 cm\u2069 · מישור חזית");
  assert.equal(keepSizes("נעול על 200 cm · 0°", "he"), "נעול על \u2066200 cm · 0°\u2069");
  assert.equal(keepSizes("Depth 2 cm", "en"), "Depth 2 cm");
  const once = keepSizes("לוח 18 mm", "he");
  assert.equal(keepSizes(once, "he"), once);
});

test("no style sheet aligns one language by name: direction rules read data-text-dir", () => {
  for (const file of readdirSync(new URL("../css/", import.meta.url)).filter(f => f.endsWith(".css"))) {
    const css = readFileSync(new URL("../css/" + file, import.meta.url), "utf8");
    for (const line of css.split("\n")) if (/lang="(he|ar|fa)"/.test(line)) assert.match(line, /content:/, file + ": " + line.trim().slice(0, 90));
  }
});

test("the frame is mirrored for right-to-left languages unless switched off, and never for others", async () => {
  const { applyTextDir, chooseMirror, mirrored } = await import("../js/text_dir.js");
  const saved = { document: globalThis.document, window: globalThis.window, localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage") };
  const attrs = {}, store = {};
  globalThis.document = { documentElement: { lang: "he", setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: k => attrs[k] } };
  globalThis.window = { dispatchEvent() {} };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } });
  try {
    applyTextDir("he"); assert.equal(mirrored(), true); assert.equal(attrs["data-text-dir"], "rtl");
    chooseMirror(false); assert.equal(mirrored(), false);
    applyTextDir("ar"); assert.equal(mirrored(), false, "the choice is kept"); assert.equal(attrs["data-text-dir"], "rtl", "text still reads from the right");
    chooseMirror(true); assert.equal(mirrored(), true);
    applyTextDir("en"); assert.equal(mirrored(), false); assert.equal(attrs["data-text-dir"], "ltr");
  } finally {
    globalThis.document = saved.document; globalThis.window = saved.window;
    if (saved.localStorage) Object.defineProperty(globalThis, "localStorage", saved.localStorage); else delete globalThis.localStorage;
  }
});

test("a right-to-left sentence that opens with a Latin word keeps its own direction", () => {
  assert.equal(rtlSentence("Google מציג תמונות", "he"), "\u200fGoogle מציג תמונות");
  assert.equal(rtlSentence("עוזר AI", "he"), "עוזר AI");
  assert.equal(rtlSentence("Home project", "he"), "Home project");
  assert.equal(rtlSentence("Google מציג", "en"), "Google מציג");
  assert.equal(rtlSentence("\u200fGoogle מציג", "he"), "\u200fGoogle מציג", "marked once");
});

test("a submenu opens onward in the reading direction and turns over when there is no room", async () => {
  const { submenuLeft } = await import("../js/dropdown_menus.js");
  assert.equal(submenuLeft({ left: 600, right: 800 }, 200, 1440, false), 804);
  assert.equal(submenuLeft({ left: 600, right: 800 }, 200, 1440, true), 396);
  assert.equal(submenuLeft({ left: 100, right: 300 }, 200, 1440, true), 304, "no room on the left");
  assert.equal(submenuLeft({ left: 1200, right: 1400 }, 200, 1440, false), 996, "no room on the right");
});
