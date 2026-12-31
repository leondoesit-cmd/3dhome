/* The CAD editor's forms are written in English and looked up on their way to the screen. */
import test from "node:test";
import assert from "node:assert/strict";
globalThis.document ??= { documentElement: { setAttribute() {}, classList: { toggle() {} }, style: {}, dataset: {} }, querySelectorAll: () => [], getElementById: () => null, querySelector: () => null, dispatchEvent() {}, addEventListener() {} };
const { setLang } = await import("../js/i18n.js");
import { hebrewForm, hebrewText } from "../js/modeler/hebrew_texts.js";
import { HEBREW_FORMS } from "../js/modeler/hebrew_form_texts.js";

test("editor texts: Hebrew when the app is in Hebrew, as written otherwise", async () => {
  await setLang("en");
  assert.equal(hebrewText("Print setup"), "Print setup");
  await setLang("he");
  try {
    assert.equal(hebrewText("Print setup"), "הגדרות הדפסה");
    assert.equal(hebrewText("Point coordinates"), "קואורדינטות נקודה", "the whole text wins over the start \"Point \"");
    assert.equal(hebrewText("New from Bracket"), "חדש מתוך Bracket", "a name after the start stays");
    assert.equal(hebrewText("My own part"), "My own part");
    assert.equal(hebrewText("Top Plane sketch"), "סקיצה על מישור עליון");
    assert.equal(hebrewText("Leg sketch"), "Leg sketch");
    const form = hebrewForm({ title: "Sphere", hint: "x", fields: [{ key: "d", label: "Diameter" }, { key: "p", label: "Base plane", choices: [{ value: "a", label: "Top (X · Z)" }, "b"] }] });
    assert.deepEqual([form.title, form.fields[0].label, form.fields[1].choices[0].label, form.fields[1].choices[1]], ["כדור", "קוטר", "עליון (X · Z)", "b"]);
  } finally { await setLang("en"); }
});

test("every Hebrew text keeps the spacing its longer texts rely on", () => {
  for (const [english, hebrew] of Object.entries(HEBREW_FORMS)) {
    assert.ok(/[\u0590-\u05ff]/.test(hebrew) , english);
    assert.equal(/ $/.test(english), / $/.test(hebrew), english);
  }
});
