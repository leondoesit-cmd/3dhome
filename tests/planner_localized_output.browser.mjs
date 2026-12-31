import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

const options = { skip: !await findChrome() };

test("Hebrew key events frame and save the plan while text inputs keep their letters", options, async t => {
  const page = await openPage({ width: 1100, height: 800, lang: "he" });
  t.after(() => page.close());
  const result = await page.eval(async () => {
    const { S } = await import("/js/state.js");
    const { loadLocalProject } = await import("/js/core/project_store.js");
    const key = (target, code, letter, ctrlKey = false) => target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code, key: letter, ctrlKey }));
    document.getElementById("start-screen").hidden = true;
    document.activeElement.blur();
    S.OX = -12345;
    key(document, "KeyF", "כ");
    const framed = S.OX !== -12345;
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    S.OX = -23456;
    const textInputFree = key(input, "KeyF", "כ") && S.OX === -23456;
    input.remove();
    S.workspace.name = "saved with Hebrew layout";
    key(document, "KeyS", "ד", true);
    const deadline = performance.now() + 2000;
    do {
      const raw = await loadLocalProject();
      if (raw && JSON.parse(raw).workspace?.name === S.workspace.name)
        return { framed, textInputFree, saved: true };
      await new Promise(resolve => setTimeout(resolve, 25));
    } while (performance.now() < deadline);
    return { framed, textInputFree, saved: false };
  });
  assert.deepEqual(result, { framed: true, textInputFree: true, saved: true });
});

test("the PNG export localizes its title block and keeps a long title within one cell", options, async t => {
  const page = await openPage({ width: 830, height: 730, mobile: false });
  t.after(() => page.close());
  for (const language of ["en", "he"]) {
    const result = await page.eval(async language => {
      const { S } = await import("/js/state.js");
      const { runAction } = await import("/js/ui/run_action.js");
      const { setLang } = await import("/js/i18n.js");
      await setLang(language);
      async function exportFooter(name) {
        S.workspace.name = name;
        const calls = [], proto = CanvasRenderingContext2D.prototype, write = proto.fillText;
        proto.fillText = function (text, ...args) {
          calls.push({ canvas: this.canvas, text: String(text) });
          return write.call(this, text, ...args);
        };
        try { await runAction("png2d"); } finally { proto.fillText = write; }
        const dialog = document.querySelector("dialog.export-delivery[open]");
        const image = await createImageBitmap(await (await fetch(dialog.querySelector("a").href)).blob());
        dialog.close();
        const footer = document.createElement("canvas");
        footer.width = image.width;
        footer.height = image.height - document.getElementById("plan").height;
        const ctx = footer.getContext("2d");
        ctx.drawImage(image, 0, footer.height - image.height);
        const pixels = ctx.getImageData(0, 0, footer.width, footer.height).data;
        const texts = calls.filter(c => c.canvas.height === image.height && c.canvas.width === image.width)
          .map(c => c.text);
        image.close();
        return { pixels, texts, width: footer.width };
      }
      const title = language === "he" ? "תוכנית" : "Plan";
      const first = await exportFooter(title), second = await exportFooter((title + " ").repeat(80));
      let xMin = first.width, xMax = -1;
      for (let i = 0; i < first.pixels.length; i += 4) {
        if ([0, 1, 2].every(k => first.pixels[i + k] === second.pixels[i + k])) continue;
        const x = (i / 4) % first.width;
        xMin = Math.min(x, xMin); xMax = Math.max(x, xMax);
      }
      return { width: first.width, xMin, xMax, words: first.texts.filter(word => word !== title) };
    }, language);
    assert.ok(result.xMax > result.xMin, "changing the title changes the rendered footer");
    assert.ok(result.xMax < result.width * 0.5 || result.xMin > result.width * 0.5,
      "the differing title pixels stay on one side of the sheet");
    if (language === "he") {
      assert.ok(result.words.some(word => /[א-ת]/u.test(word)), "Hebrew footer labels");
      assert.ok(!result.words.includes("SCALE"));
    } else {
      assert.ok(result.words.some(word => /scale/i.test(word)), "English footer labels");
    }
  }
});
