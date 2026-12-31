import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";

// Measured on screen: a style rule lost in a cleanup leaves the attributes right and the frame wrong.
test("a right-to-left language mirrors the planner's frame, and the switch puts it back", {
  skip: !(await findChrome()), timeout: 180000,
}, async t => {
  const page = await openPage({ width: 1440, height: 900, lang: "he", mobile: false, touch: false });
  t.after(() => page.close());
  await page.waitForBoot();
  const sides = () => page.eval(() => {
    document.getElementById("start-screen").hidden = true;
    const side = el => {
      const r = el.getBoundingClientRect();
      return r.left + r.width / 2 > innerWidth / 2 ? "right" : "left";
    };
    const share = [...document.querySelectorAll("button")].find(b => b.offsetWidth && b.textContent.trim() === "שיתוף");
    return { rail: side(document.querySelector(".st-rail")), share: side(share) };
  });
  assert.deepEqual(await sides(), { rail: "right", share: "left" });
  await page.eval(async () => (await import("/js/text_dir.js")).chooseMirror(false));
  assert.deepEqual(await sides(), { rail: "left", share: "right" });
});
