import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("planner styles resolve panel borders, hover colors, shadows, caption insets and spinner keyframes", async t => {
  const page = await openPage({ width: 1200, height: 900 });
  if (!page) return t.skip("Chrome unavailable");
  t.after(() => page.close());
  const actual = await page.eval(async () => {
    const frame = document.createElement("iframe");
    const ready = new Promise(resolve => { frame.onload = resolve; });
    const sheets = Array.from(document.querySelectorAll('link[href^="css/styles_"]'), link => link.outerHTML).join("");
    frame.srcdoc = sheets + '<main id="modeler"><div class="md-dependency-panel"></div><div class="md-dependency-callouts"></div><div class="md-topology-ref"></div></main>' +
      '<div class="cb-production-convention"></div><div id="nothree"></div><div id="v3dPrep"></div>' +
      '<div class="tex-hover-preview" data-name="Oak"></div><div class="roomscan-capability pending"><i></i></div>' +
      '<div class="agent-choice-overflow"></div><div class="furn-cat"></div>';
    document.body.append(frame);
    await ready;
    const doc = frame.contentDocument;
    const css = (selector, pseudo) => frame.contentWindow.getComputedStyle(doc.querySelector(selector), pseudo);
    const rules = Array.from(doc.styleSheets).flatMap(sheet => Array.from(sheet.cssRules));
    const button = doc.querySelector(".furn-cat");
    button.style.transition = "none";
    button.style.background = rules.find(rule => rule.selectorText === ".furn-cat:hover").style.background;
    doc.documentElement.style.setProperty("--btn-bg-hover", "rgb(4, 5, 6)");
    doc.documentElement.style.setProperty("--text-muted", "rgb(1, 2, 3)");
    const caption = css(".tex-hover-preview", "::after");
    return {
      borders: [".md-dependency-panel", ".md-dependency-callouts", ".md-topology-ref", ".cb-production-convention"].map(s => css(s).borderTopStyle),
      shadows: ["#nothree", "#v3dPrep"].map(s => css(s).boxShadow !== "none"),
      insets: [caption.insetInlineStart, caption.insetInlineEnd],
      spins: doc.querySelector(".pending i").getAnimations().some(a => a.effect.getKeyframes().length > 0),
      muted: css(".agent-choice-overflow").color, hover: css(".furn-cat").backgroundColor
    };
  });
  assert.deepEqual(actual, {
    borders: Array(4).fill("solid"), shadows: [true, true], insets: ["0px", "0px"],
    spins: true, muted: "rgb(1, 2, 3)", hover: "rgb(4, 5, 6)"
  });
});
