/* The studio layout in a real browser (js/studio_shell.js, css/studio_shell.css):
 * off by default, seven tasks on the rail, a panel that steps aside for the
 * drawing, the selected object's own actions, all three looks, and a clean way
 * back to today's layout. Skips itself without Chrome (set CHROME_PATH). */
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";

const opts = await findChrome() ? {} : { skip: "no Chrome found (set CHROME_PATH)" };

async function studio(page, look = "studio") {
  await page.waitUntil(() => document.body.classList.contains("pro-skin"), { what: "the desktop layout" });
  await page.eval(async look => {
    const start = document.getElementById("start-screen");
    if (start) start.hidden = true;
    (await import("/js/studio_shell/look_menu.js")).chooseLook(look);
  }, look);
  await page.waitUntil(() => document.body.classList.contains("studio") && !!document.querySelector(".st-rail button"), { what: "the studio layout" });
}
const press = (page, selector) => page.eval(s => document.querySelector(s).click(), selector);
const state = page => page.eval(() => {
  const shown = s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().width > 0; };
  return {
    dock: shown(".st-dock"), side: shown("#left-sidebar"), details: shown("#right-inspector"),
    bar: shown(".st-selbar"), open: document.querySelector(".st-dock").dataset.open, tasks: document.querySelectorAll(".st-rail [data-task]").length,
  };
});

test("a new visitor gets the friendly look: the rail, no fixed columns, two header menus", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await page.waitUntil(() => document.body.classList.contains("studio") && !!document.querySelector(".st-rail button"), { what: "the desktop layout" });
    assert.equal(await page.eval(() => document.documentElement.dataset.look), "friendly");
    await studio(page);
    const on = await state(page);
    assert.deepEqual([on.side, on.details, on.tasks], [false, false, 8]);
    assert.equal(await page.eval(() => document.querySelectorAll("#topbar .st-head-menu").length), 2);
  } finally { await page.close(); }
});

test("a task opens a short panel, a tool arms, and work on the plan closes it", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await studio(page);
    await press(page, '[data-task="draw"]');
    assert.equal(await page.eval(() => document.querySelectorAll(".st-dock .st-tools > .st-tool").length), 8);
    await press(page, '.st-dock [data-pro-bind="tool:wall"]');
    await page.waitUntil(() => document.querySelector('[data-task="draw"]').classList.contains("armed"), { what: "the armed task" });
    await page.eval(() => document.getElementById("plan").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 })));
    assert.equal((await state(page)).dock, false);
    // the library belongs to Furnish, which stays open beside the plan
    await press(page, '[data-task="furnish"]');
    const furnish = await state(page);
    assert.deepEqual([furnish.dock, furnish.side, furnish.open], [true, true, "furnish"]);
  } finally { await page.close(); }
});

test("a selected piece brings its own actions and its details, in every look", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    for (const look of ["studio", "precision", "friendly"]) {
      await studio(page, look);
      await page.eval(async () => {
        const [{ S }, { select }] = await Promise.all([import("/js/state.js"), import("/js/ui_props.js")]);
        select(null);
        select({ kind: "item", ref: S.items.find(item => item.type === "sofa") || S.items[0] });
        (await import("/js/plan2d.js")).render2D();
      });
      await page.waitUntil(() => { const b = document.querySelector(".st-selbar"); return b && !b.hidden && b.offsetWidth > 0; }, { what: look + ": the selection bar" });
      const now = await state(page);
      assert.equal(now.details, true, look);
      await page.waitUntil(() => {
        const r = s => document.querySelector(s).getBoundingClientRect(), bar = r(".st-selbar"), side = r("#right-inspector"), rail = r(".st-rail");
        return bar.right <= side.left && bar.left >= rail.right && side.right <= innerWidth + 1;
      }, { what: look + ": the bar clear of the rail and Details" });
    }
  } finally { await page.close(); }
});

const barVisible = page => page.waitUntil(() => {
  const bar = document.querySelector(".st-selbar");
  return bar && !bar.hidden && bar.offsetWidth > 0;
}, { what: "the selection bar" });

async function planPage(page) {
  await studio(page);
  await page.eval(() => window.__setViewMode("plan"));
  await page.waitUntil(() => {
    const canvas = document.querySelector("#plan");
    return canvas.clientWidth > 600 && canvas.clientHeight > 300;
  }, { what: "a full-sized plan" });
  await page.eval(async () => {
    const [{ S }, { select }, { setTool }, { mkItem }, plan] = await Promise.all([
      import("/js/state.js"), import("/js/ui_props.js"), import("/js/interaction.js"),
      import("/js/furniture_api.js"), import("/js/plan2d.js"),
    ]);
    select(null);
    setTool("select");
    S.items = [mkItem("sofa", 0, 0, 0)];
    S.wallCons = [];
    S.roomCons = [];
    S.roomMeta = {};
    S.slabOpenings = [];
    S.annotations = [];
    S.markers = [];
    S.openings = [];
    S.walls = [];
    S.nodes = [];
    S.planRot = 0;
    plan.sizeCanvas();
    S.SC = 1;
    S.OX = S.CW / 2;
    S.OY = S.CH / 2;
    plan.render2D();
    window.studioTest = { S, select, plan };
  });
}

async function mouse(page, type, x, y, buttons) {
  await page.send("Input.dispatchMouseEvent", {
    type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: 1,
  });
}
async function key(page, key, code = key) {
  for (const type of ["keyDown", "keyUp"])
    await page.send("Input.dispatchKeyEvent", { type, key, code, ...(key === "Enter" ? { windowsVirtualKeyCode: 13, text: "\r" } : {}) });
}
async function center(page, selector) {
  return page.eval(s => {
    const r = document.querySelector(s).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, selector);
}

test("Duplicate survives a held press and undo clears the inspector", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await planPage(page);
    await page.eval(() => {
      const { S, select } = window.studioTest;
      select({ kind: "item", ref: S.items[0] });
    });
    await barVisible(page);
    const at = await center(page, '.st-selbar button[title="Duplicate"]');
    await mouse(page, "mousePressed", ...at, 1);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal((await state(page)).bar, true);
    await mouse(page, "mouseReleased", ...at, 0);
    await page.waitUntil(() => window.studioTest.S.items.length === 2, { what: "one duplicate" });
    assert.equal((await state(page)).details, true);
    await page.eval(async () => (await import("/js/history.js")).undo());
    await page.waitUntil(() => !window.studioTest.S.sel && !document.querySelector(".st-selbar").offsetWidth,
      { what: "the selection cleared by undo" });
    assert.equal((await state(page)).details, false);
    assert.equal(await page.eval(() => window.studioTest.S.items.length), 1);
  } finally { await page.close(); }
});

test("More actions takes keyboard focus without nudging the sofa", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await planPage(page);
    await page.eval(() => {
      const { S, select } = window.studioTest;
      select({ kind: "item", ref: S.items[0] });
    });
    await barVisible(page);
    await page.eval(() => document.querySelector(".st-sel-more").focus());
    await key(page, "Enter");
    await page.waitUntil(() => document.activeElement === document.querySelector("#ctx-menu button"),
      { what: "focus on the first menu action" });
    await key(page, "ArrowDown");
    assert.equal(await page.eval(() => document.activeElement === document.querySelectorAll("#ctx-menu button")[1]), true);
    assert.equal(await page.eval(() => window.studioTest.S.items[0].z), 0);
    await key(page, "Escape");
    assert.equal(await page.eval(() => document.activeElement.matches(".st-sel-more")), true);
  } finally { await page.close(); }
});

test("a sofa near the right edge moves with the pointer before Details pans the plan", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await planPage(page);
    const start = await page.eval(() => {
      const { S, plan } = window.studioTest;
      const rect = document.querySelector("#plan").getBoundingClientRect();
      const sofa = S.items[0];
      sofa.x = S.CW / 2 - 110;
      plan.render2D();
      return { x: rect.left + plan.sx(sofa.x), y: rect.top + plan.sz(sofa.z), ox: S.OX, oy: S.OY, initial: sofa.x };
    });
    await mouse(page, "mousePressed", start.x, start.y, 1);
    await page.waitUntil(() => window.studioTest.S.action === "item", { what: "the sofa drag" });
    await mouse(page, "mouseMoved", start.x - 90, start.y, 1);
    await page.eval(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const during = await page.eval(() => {
      const { S } = window.studioTest;
      return { x: S.items[0].x, ox: S.OX, oy: S.OY };
    });
    assert.deepEqual([during.ox, during.oy], [start.ox, start.oy]);
    assert.ok(Math.abs(during.x - start.initial + 90) < 12, `the sofa follows the pointer: moved ${during.x - start.initial} for -90`);
    await mouse(page, "mouseReleased", start.x - 90, start.y, 0);
    await barVisible(page);
    assert.ok(await page.eval(ox => window.studioTest.S.OX < ox, start.ox));
  } finally { await page.close(); }
});

test("a door takes its width from the armed command and gets opening actions", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await planPage(page);
    await page.eval(async () => {
      const { S, plan } = window.studioTest;
      S.items = [];
      (await import("/js/wall_types.js")).ensureWallTypes(S);
      S.nodes = [{ x: -250, z: 0 }, { x: 250, z: 0 }];
      S.walls = [{ id: S.idc++, a: 0, b: 1, thickness: 15, height: 270 }];
      plan.render2D();
    });
    await press(page, '[data-task="draw"]');
    await press(page, '.st-dock [data-pro-bind="tool:door"]');
    await page.waitUntil(() => document.querySelector("#workflow-opening-width").offsetWidth > 0,
      { what: "the door size controls" });
    await page.eval(async () => {
      const input = document.querySelector("#workflow-opening-width");
      const { fmtLen } = await import("/js/display_units.js");
      input.value = fmtLen(105, { domain: "openings", suffix: false, digits: 2 });
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const at = await page.eval(() => {
      const { plan } = window.studioTest, r = document.querySelector("#plan").getBoundingClientRect();
      return [r.left + plan.sx(0), r.top + plan.sz(0)];
    });
    assert.equal(await page.eval(([x, y]) => document.elementFromPoint(x, y).id, at), "plan", "the size bar leaves the wall free");
    await mouse(page, "mousePressed", ...at, 1);
    await mouse(page, "mouseReleased", ...at, 0);
    await page.waitUntil(() => window.studioTest.S.openings.length === 1, { what: "a door on the wall" });
    assert.equal(await page.eval(() => window.studioTest.S.openings[0].width), 105);
    await press(page, "#workflowDone");
    await mouse(page, "mousePressed", ...at, 1);
    await mouse(page, "mouseReleased", ...at, 0);
    await barVisible(page);
    assert.equal(await page.eval(() => window.studioTest.S.sel.kind), "opening");
    assert.equal(await page.eval(() => !!document.querySelector('.st-selbar [title="Flip"]')), true);
  } finally { await page.close(); }
});

test("Project History opens its own pane, and Hebrew reverses the rail arrows", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await studio(page);
    if ((await state(page)).dock) await press(page, ".st-dock-head button:last-child");
    await press(page, ".st-head-project");
    await press(page, '.st-menu [data-pro-bind="pro:history"]');
    await page.waitUntil(() => document.querySelector('[data-ps-pane="history"]').offsetWidth > 0,
      { what: "History inside the open dock" });
    await page.eval(async () => (await import("/js/i18n.js")).setLang("he"));
    await press(page, ".st-head-project");
    assert.deepEqual(await page.eval(() => [
      document.documentElement.dir, ...[".st-rail", ".st-dock", ".st-menu", ".st-insp-bar"].map(s => document.querySelector(s).dir),
    ]), ["ltr", "rtl", "rtl", "rtl", "rtl"]);
    await key(page, "Escape");
    assert.equal(await page.eval(() => document.activeElement.matches(".st-head-project")), true);
    await page.eval(() => document.querySelector(".st-rail [data-task]").focus());
    await key(page, "ArrowLeft");
    assert.equal(await page.eval(() => document.activeElement === document.querySelectorAll(".st-rail [data-task]")[1]), true);
    await key(page, "ArrowRight");
    assert.equal(await page.eval(() => document.activeElement === document.querySelector(".st-rail [data-task]")), true);
  } finally { await page.close(); }
});

test("the list of looks follows the language, and shows a colour chosen elsewhere", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await studio(page);
    await page.eval(async () => {
      await (await import("/js/i18n.js")).setLang("he");
      document.querySelector("#moreMenu .dropdown-trigger").click();
    });
    await page.waitUntil(() => !!document.querySelector(".ps-look"), { what: "the looks in More" });
    assert.equal(await page.eval(() => document.querySelector(".ps-look h4").textContent), "עיצוב");
    await page.eval(async () => (await import("/js/i18n.js")).setLang("en"));
    for (const theme of ["light", "dark"]) {
      await page.eval(theme => window.dispatchEvent(new CustomEvent("choose-theme", { detail: { theme } })), theme);
      const menu = await page.eval(() => ({
        choices: [...document.querySelectorAll('.ps-look h4:nth-of-type(2) ~ [aria-checked="true"]')].map(b => b.innerText.trim()),
      }));
      assert.deepEqual(menu.choices, theme === "light" ? ["Light"] : ["Dark"]);
    }
  } finally { await page.close(); }
});

test("the model editor and the cabinet designer wear the same rail", opts, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: "en" });
  try {
    await studio(page);
    await page.eval(async () => { (await import("/js/pro_shell.js")).switchEditor("model"); });
    await page.waitUntil(() => document.querySelectorAll("#modeler .st-rail button").length === 7, { what: "the model editor's seven tasks", timeout: 30000 });
    const model = await page.eval(() => {
      document.querySelector("#mdWelcomeClose")?.click();
      document.querySelector('#modeler [data-task="features"]').click();
      return {
        tree: document.getElementById("mdLeftPanel").offsetWidth > 100,
        rows: document.querySelectorAll("#modeler .st-dock .st-tools > .st-tool").length,
        menus: [...document.querySelectorAll("#modeler .st-head-menu")].map(b => b.innerText.trim()),
      };
    });
    assert.deepEqual(model, { tree: true, rows: 8, menus: ["New model", "View"] });
    // the form of a picked tool opens in the tree's column: the panel leaves it free
    await press(page, "#modeler .st-dock .st-tool");
    assert.equal(await page.eval(() => document.querySelector("#modeler .st-dock").hidden), true);
  } finally { await page.close(); }
});
