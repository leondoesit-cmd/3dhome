/* Every task's menu fits the screen it opens on: phone, phone on its side,
   tablet and laptop, in both reading directions and all three looks. */
import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

const opts = await findChrome() ? {} : { skip: "no Chrome found (set CHROME_PATH)" };
const ready = async (page, compact) => {
  await page.waitUntil(compact ? () => document.body.classList.contains("pro-compact") && !!document.querySelector("#center-canvas .st-tabs > button")?.offsetWidth
    : () => document.body.classList.contains("studio") && !!document.querySelector(".st-rail button"), { what: "the layout" });
  await page.eval(() => { document.getElementById("start-screen").hidden = true; });
};

for (const [name, width, height, lang] of [["narrow phone", 360, 780, "he"], ["phone on its side", 844, 390, "en"], ["tablet", 768, 1024, "he"]])
  test(`${name}: each task's tools fit, read whole and leave the tasks in reach`, opts, async () => {
    const page = await openPage({ width, height, lang, mobile: true, touch: true });
    try {
      await ready(page, true);
      const wrong = await page.eval(async () => {
        const out = [], rest = ms => new Promise(r => setTimeout(r, ms)), { chooseLook } = await import("/js/studio_shell/look_menu.js");
        for (const look of ["friendly", "studio", "precision"]) {
          chooseLook(look);
          await rest(120);
          const tabs = [...document.querySelectorAll("#center-canvas .st-tabs > button")].filter(b => b.offsetWidth);
          for (const tab of tabs) {
            tab.click();
            await rest(60);
            const sheet = document.querySelector(".st-sheet"), at = look + "/" + tab.dataset.task;
            if (!sheet) { out.push(at + ": no sheet"); continue; }
            for (const d of sheet.querySelectorAll("details")) d.open = true;
            const box = sheet.getBoundingClientRect(), foot = tab.getBoundingClientRect(), body = sheet.querySelector(".st-sheet-body");
            if (box.left < 0 || box.right > innerWidth || box.top < 0) out.push(at + ": off the screen");
            if (box.bottom > foot.top + 1) out.push(at + ": over the tasks");
            if (body.scrollWidth > body.clientWidth + 1) out.push(at + ": wider than its sheet");
            if (innerWidth > innerHeight && box.width > innerWidth / 2) out.push(at + ": hides the drawing");
            for (const b of sheet.querySelectorAll(".st-tool")) {
              if (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1) out.push(at + ": cut " + b.textContent.trim());
              if (b.offsetHeight < 60) out.push(at + ": squeezed " + b.textContent.trim());
            }
            tab.click();
          }
        }
        return [...new Set(out)];
      });
      assert.deepEqual(wrong, []);
    } finally { await page.close(); }
  });

test("a phone's services drawer can be scrolled to its last control", opts, async () => {
  const page = await openPage({ width: 390, height: 844, lang: "en", mobile: true, touch: true });
  try {
    await ready(page, true);
    // software graphics compile the 3D shaders on the page's own thread just after start
    const left = await page.evalWithTimeout(120000, async () => {
      (await import("/js/pro_ribbon.js")).runProBinding("reveal:#mepPanel");
      await new Promise(r => setTimeout(r, 600));
      const drawer = document.getElementById("left-sidebar");
      drawer.scrollTop = 1e6;
      const last = [...drawer.querySelectorAll("#mepPanel :is(button, input, select)")].filter(e => e.offsetWidth).at(-1);
      last.scrollIntoView({ block: "nearest" });
      const a = last.getBoundingClientRect(), b = drawer.getBoundingClientRect();
      return { open: b.top < innerHeight, below: Math.round(a.bottom - b.bottom), above: Math.round(b.top - a.top) };
    });
    assert.equal(left.open, true);
    assert.ok(left.below <= 0 && left.above <= 0, JSON.stringify(left));
  } finally { await page.close(); }
});

test("a laptop: a task opens at its first tool, More stays under its button, and the model panel ends at its column", opts, async () => {
  const page = await openPage({ width: 1280, height: 720, lang: "he" });
  try {
    await ready(page, false);
    const plan = await page.eval(async () => {
      const rest = ms => new Promise(r => setTimeout(r, ms)), task = id => document.querySelector(`.st-rail [data-task="${id}"]`).click();
      task("draw");
      await rest(80);
      for (const d of document.querySelectorAll(".st-dock details")) d.open = true;
      const scroller = [...document.querySelectorAll(".st-dock, .st-dock-body")].find(e => e.scrollHeight > e.clientHeight + 4);
      scroller.scrollTop = 400;
      const was = scroller.scrollTop;
      task("measure");
      await rest(80);
      const now = Math.max(document.querySelector(".st-dock").scrollTop, document.querySelector(".st-dock-body").scrollTop);
      const more = document.querySelector("#moreMenu .dropdown-trigger");
      more.click();
      const opened = [...document.querySelectorAll(".dropdown-menu.open")].at(-1);
      // it slides 10 px into place
      await rest(150);
      await Promise.all(opened.getAnimations().map(x => x.finished.catch(() => {})));
      const menu = opened.getBoundingClientRect(), b = more.getBoundingClientRect();
      return { was, now, under: menu.top >= b.bottom || menu.bottom <= b.top, fits: menu.bottom <= innerHeight };
    });
    assert.ok(plan.was > 0);
    assert.deepEqual([plan.now, plan.under, plan.fits], [0, true, true]);
    await page.eval(async () => { document.body.click(); (await import("/js/pro_shell.js")).switchEditor("model"); });
    await page.waitUntil(() => !!document.querySelector("#modeler .st-rail [data-task=features]")?.offsetWidth, { what: "the model editor" });
    const over = await page.eval(async () => {
      document.querySelector("#mdWelcome")?.remove();
      const dock = document.querySelector("#modeler .st-dock");
      if (dock.hidden || dock.dataset.open !== "features") document.querySelector("#modeler .st-rail [data-task=features]").click();
      await new Promise(r => setTimeout(r, 200));
      const a = dock.getBoundingClientRect(), mid = document.querySelector("#modeler .md-mid").getBoundingClientRect();
      return Math.round(Math.min(a.right, mid.right) - Math.max(a.left, mid.left));
    });
    assert.ok(over <= 1, `the panel hangs ${over} px over the model`);
  } finally { await page.close(); }
});

test("Escape closes the cabinet designer's tools sheet and stays in the designer; the sheet stands above the bar", opts, async () => {
  const page = await openPage({ width: 768, height: 1024, lang: "he", mobile: true, touch: true });
  try {
    await ready(page, true);
    await page.eval(async () => { await import("/js/ui_cabinet.js"); (await import("/js/pro_shell.js")).switchEditor("cab"); });
    await page.waitUntil(() => !!document.querySelector('#cabdes .st-tabs [data-task="more"]')?.offsetWidth, { what: "the cabinet designer" });
    const gap = await page.eval(async () => {
      const rest = ms => new Promise(r => setTimeout(r, ms));
      document.querySelector('#cabdes .st-tabs [data-task="more"]').click();
      await rest(80);
      [...document.querySelectorAll(".st-sheet .st-tool")].find(b => b.querySelector(".ph-squares-four")).click();
      await rest(450);
      const a = document.querySelector("#cabdes .cb-m-sheet.on").getBoundingClientRect(), b = document.querySelector("#cabdes .ps-dock").getBoundingClientRect();
      return b.top - a.bottom;
    });
    assert.ok(gap >= 0, `the sheet runs ${-gap} px behind the bar`);
    // a filled field in focus must not let Escape through to the designer
    await page.eval(() => [...document.querySelectorAll("#cabdes input")].find(e => e.offsetWidth && e.value && e.type !== "search")?.focus());
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    const after = await page.eval(() => [!!document.querySelector("#cabdes")?.offsetWidth, !!document.querySelector("#cabdes .cb-m-sheet.on")]);
    assert.deepEqual(after, [true, false]);
  } finally { await page.close(); }
});
