/* The new layout on a phone: tasks along the foot, sheets, the selected
   object's sizes, search, and that every hidden header control has a home. */
import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

const opts = await findChrome() ? {} : { skip: "no Chrome found (set CHROME_PATH)" };

async function phone(lang) {
  const page = await openPage({ width: 390, height: 844, lang, mobile: true, touch: true });
  await page.waitUntil(() => document.body.classList.contains("pro-compact") && !!window.__plannerChrome && !!document.querySelector(".ps-dock"), { what: "the phone layout" });
  await page.eval(async () => {
    document.getElementById("start-screen").hidden = true;
    (await import("/js/studio_shell/look_menu.js")).chooseLook("studio");
    window.studioS = (await import("/js/state.js")).S;
    window.studioSelect = (await import("/js/ui_props.js")).select;
  });
  await page.waitUntil(() => !!document.querySelector("#center-canvas .st-tabs > button")?.offsetWidth, { what: "the tasks" });
  return page;
}
const press = async (page, selector) => {
  for (let left = 200; !await page.eval(s => !!document.querySelector(s)?.offsetWidth, selector); left--) {
    if (!left) throw new Error("timed out waiting for " + selector);
    await new Promise(done => setTimeout(done, 25));
  }
  const [x, y] = await page.eval(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, selector);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
};
const small = page => page.eval(() => [...document.querySelectorAll(".st-tabs button, .st-sheet button, .st-pick button, .st-find-open")]
  .filter(b => b.offsetWidth && (b.offsetWidth < 40 || b.offsetHeight < 40)).map(b => b.textContent || b.className));

test("a task's sheet arms its tool and leaves the drawing free", opts, async () => {
  const page = await phone("en");
  try {
    await press(page, "#center-canvas [data-task=draw]");
    await page.waitUntil(() => !!document.querySelector(".st-sheet .st-tool"), { what: "the Draw sheet" });
    assert.equal(await page.eval(() => document.activeElement.id), "st-phone-sheet");
    assert.equal(await page.eval(() => document.querySelector('.st-tabs [data-task="draw"]').getAttribute("aria-controls")), "st-phone-sheet");
    assert.deepEqual(await small(page), []);
    await press(page, ".st-sheet .st-tool");
    assert.equal(await page.eval(() => document.activeElement.dataset.task), "draw");
    await page.waitUntil(() => window.studioS.tool === "wall" && !document.querySelector(".st-sheet"), { what: "the wall tool" });
    await page.waitUntil(() => !!document.querySelector("#m-ctx").offsetWidth, { what: "the tool's own row" });
    await press(page, "#center-canvas [data-task=more]");
    const more = await page.eval(() => [...document.querySelectorAll(".st-sheet .st-tool")].map(b => b.textContent.trim()));
    for (const name of ["Measure", "Output", "Redo"]) assert.ok(more.includes(name), name + " is under More");
  } finally { await page.close(); }
});

test("the selected piece brings its actions and sizes, in Hebrew too", opts, async () => {
  const page = await phone("he");
  try {
    await page.eval(() => window.studioSelect({ kind: "item", ref: window.studioS.items.find(i => i.type === "sofa") }));
    await page.waitUntil(() => document.querySelectorAll(".st-pick-sizes input").length === 3, { what: "the sofa's sheet" });
    assert.equal(await page.eval(() => document.querySelector(".st-pick").dir), "rtl");
    assert.ok(await page.eval(() => [...document.querySelectorAll(".st-pick-sizes label")].every(label => label.lastElementChild.textContent)));
    assert.ok(await page.eval(() => document.querySelector(".st-pick-actions button:last-child").classList.contains("danger")));
    assert.deepEqual(await small(page), []);
    await press(page, ".st-pick-sizes input");
    await page.eval(() => document.activeElement.select());
    await page.send("Input.insertText", { text: "200" });
    await press(page, ".st-pick header h3");
    await page.eval(() => document.activeElement.blur());
    await page.waitUntil(() => Math.round(window.studioS.items.find(i => i.type === "sofa").w) === 200, { what: "the new width in the plan" });
    await page.eval(() => window.__runAction("undo"));
    await page.waitUntil(() => Math.round(window.studioS.items.find(i => i.type === "sofa").w) === 240, { what: "one undo takes the width back" });
    await page.eval(() => window.studioSelect({ kind: "item", ref: window.studioS.items.find(i => i.type === "sofa") }));
    await press(page, ".st-pick header .st-icon");
    await page.waitUntil(() => !window.studioS.sel && !document.querySelector(".st-pick"), { what: "the sheet put away" });
  } finally { await page.close(); }
});

test("search opens over the drawing and puts itself away", opts, async () => {
  const page = await phone("en");
  try {
    await press(page, "#psPhoneHead .st-find-open");
    await page.waitUntil(() => document.activeElement?.closest(".ps-ask .st-find"), { what: "the search field" });
    await page.send("Input.insertText", { text: "door" });
    assert.ok(await page.eval(() => [...document.querySelectorAll(".st-find-row")].every(row => row.offsetHeight >= 44)));
    await page.eval(() => document.querySelector(".st-find-row").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", cancelable: true })));
    assert.ok(await page.eval(() => document.activeElement.closest(".st-find") && window.studioS.tool !== "door"));
    await press(page, ".st-find-list .st-find-row");
    await page.waitUntil(() => window.studioS.tool === "door" && !document.querySelector(".ps-ask"), { what: "the Door tool, the panel gone" });
  } finally { await page.close(); }
});

test("phone search opens tools, layers and all matching parts through their own drawers", opts, async () => {
  const page = await phone("en");
  try {
    const find = async query => {
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
      await page.waitUntil(() => document.activeElement?.closest(".ps-ask .st-find"), { what: "Ctrl+K search" });
      if (query) await page.send("Input.insertText", { text: query });
    };
    await find("");
    await press(page, ".st-find-row");
    await page.waitUntil(() => document.querySelector("#m-sheet.on [data-wall-preset], #m-sheet.on .m-grid-btn"), { what: "the tools grid" });
    await page.eval(() => document.querySelector("#m-sheet .m-sheet-x").click());
    await find("Layers");
    await press(page, ".st-find-row");
    await page.waitUntil(() => document.body.classList.contains("ps-layers-open"), { what: "layers" });
    await page.eval(() => document.getElementById("psLayersChip").click());
    await find("kitchen");
    const count = await page.eval(() => Number(document.querySelector(".st-find-row:has(.ph-list-magnifying-glass) span").textContent.match(/\d+/)[0]));
    await page.eval(() => document.querySelector(".st-find-row:has(.ph-list-magnifying-glass)").scrollIntoView({ block: "center" }));
    await press(page, ".st-find-row:has(.ph-list-magnifying-glass)");
    await page.waitUntil(() => document.body.classList.contains("show-left"), { what: "Add drawer" });
    assert.equal(await page.eval(() => document.querySelectorAll("#furnUI .furn-item").length), count);
  } finally { await page.close(); }
});

test("the phone sheet follows the original object and clears on a drawing hold and a drawer", opts, async () => {
  const page = await phone("en");
  try {
    await page.eval(() => {
      window.sofa = window.studioS.items.find(item => item.type === "sofa");
      window.other = window.studioS.items.find(item => item !== window.sofa);
      window.studioSelect({ kind: "item", ref: window.sofa });
    });
    await page.waitUntil(() => document.querySelector(".st-pick-sizes input"), { what: "the sofa width" });
    await page.eval(() => {
      const input = document.querySelector(".st-pick-sizes input");
      input.focus();
      input.value = "200";
      window.otherWidth = window.other.w;
      window.studioSelect({ kind: "item", ref: window.other });
      input.dispatchEvent(new Event("change"));
    });
    assert.ok(await page.eval(() => window.sofa.w === 200 && window.other.w === window.otherWidth && window.studioS.sel.ref === window.other));
    await page.waitUntil(() => document.querySelector(".st-pick-sizes input")?.value === document.getElementById("i_w").value, { what: "new selection" });
    const finger = (type, ...at) => page.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y]) => ({ x, y })) });
    await finger("touchStart", [200, 150]);
    for (let i = 1; i < 6; i++) await finger("touchMove", [200 + i * 8, 150 + i * 8]);
    assert.equal(await page.eval(() => !!document.querySelector(".st-pick")), false);
    await finger("touchEnd");
    await page.waitUntil(() => document.querySelector(".st-pick"), { what: "selection after release" });
    assert.equal(await page.eval(() => window.studioS.sel?.ref === window.other), true, "moving the drawing keeps the selection");
    await finger("touchStart", [200, 150]);
    await finger("touchEnd");
    await page.waitUntil(() => !window.studioS.sel, { what: "a tap on empty ground lets go" });
    await page.eval(() => window.studioSelect({ kind: "item", ref: window.other }));
    await page.waitUntil(() => document.querySelector(".st-pick"), { what: "the sheet again" });
    await page.eval(() => window.__mobileShowSheet("props"));
    await page.waitUntil(() => !document.querySelector(".st-pick"), { what: "the drawer takes over" });
  } finally { await page.close(); }
});

test("idle 3D keeps navigation, and overlays dismiss the phone sheets", opts, async () => {
  const page = await phone("en");
  try {
    await page.eval(() => {
      window.studioSelect(null);
      window.__setViewMode("3d");
    });
    await page.waitUntil(() => document.querySelector("#center-canvas .ps-dock-slot")?.offsetHeight >= 44 &&
      [...document.querySelectorAll("#m-ctx button")].some(button => button.offsetWidth), { what: "idle 3D navigation" });
    assert.equal(await page.eval(() => getComputedStyle(document.body).getPropertyValue("--ps-dock-h").trim()), "108px");
    await press(page, '#center-canvas .st-tabs [data-task="more"]');
    await page.eval(() => document.getElementById("start-screen").hidden = false);
    await page.waitUntil(() => !document.querySelector(".st-sheet") && !document.body.classList.contains("st-armed"), { what: "start page teardown" });
    await page.eval(() => document.getElementById("start-screen").hidden = true);
    await page.waitUntil(() => document.body.classList.contains("st-armed"), { what: "navigation restored" });
    await press(page, '#center-canvas .st-tabs [data-task="draw"]');
    await page.eval(() => window.__setViewMode("plan"));
    await page.waitUntil(() => !document.querySelector(".st-sheet"), { what: "view change teardown" });
  } finally { await page.close(); }
});

test("cabinet search scopes the picker and task tools open the correct side", opts, async () => {
  const page = await phone("en");
  try {
    await page.eval(async () => {
      const cab = await import("/js/ui_cabinet.js");
      cab.openCabinet(window.studioS.items.find(item => item.cab) || window.studioS.items[0]);
    });
    await page.waitUntil(() => document.querySelector("#cabdes .st-tabs button")?.offsetWidth, { what: "cabinet tasks" });
    await press(page, '#cabdes .st-tabs [data-task="more"]');
    assert.ok(await page.eval(() => document.querySelector(".st-sheet").textContent.includes("Cut plan & production")));
    await press(page, '#cabdes .st-tabs [data-task="fronts"]');
    await page.eval(() => [...document.querySelectorAll(".st-sheet .st-tool")].find(b => b.textContent.includes("Hardware")).click());
    await page.waitUntil(() => document.querySelector('#cabdes.cb-show-right [data-pane="hw"].on'), { what: "Hardware drawer" });
    await page.eval(() => document.querySelector('#cabdes [data-cbnav="props"]').click());
    await press(page, "#cabdes .st-find-open");
    await page.waitUntil(() => document.activeElement?.closest("#cabdes .st-find"), { what: "cabinet search" });
    const front = await page.eval(() => document.querySelector(".cb-front-styles .cb-type:enabled span").textContent);
    await page.send("Input.insertText", { text: front });
    assert.ok(await page.eval(text => [...document.querySelectorAll("#st-find-cab .st-find-group")].some(group =>
      group.querySelector(".st-find-head")?.textContent === "Fronts" && group.textContent.includes(text)), front));
    await page.eval(() => document.querySelector("#cabdes .ps-ask-x").click());
    await page.waitUntil(() => !document.querySelector("#cabdes .ps-ask"), { what: "closed search" });
    await press(page, '#cabdes .st-tabs [data-task="layout"]');
    await page.eval(() => [...document.querySelectorAll(".st-sheet .st-tool")].find(b => b.textContent.includes("Families")).click());
    await page.waitUntil(() => document.querySelector('#cabdes.cb-show-left [data-pane="fams"].on'), { what: "Design drawer" });
  } finally { await page.close(); }
});

test("the start page fills the phone and leads to a furnished room, one step at a time", opts, async () => {
  const page = await phone("en");
  try {
    await page.eval(() => { document.getElementById("start-screen").hidden = false; });
    await page.waitUntil(() => !!document.querySelector(".st-start-actions .primary")?.offsetWidth, { what: "the start page" });
    assert.deepEqual(await page.eval(() => { const s = document.getElementById("start-screen"); return [s.scrollWidth <= s.clientWidth, s.clientHeight === innerHeight]; }), [true, true]);
    await press(page, ".st-start-actions .primary");
    await page.waitUntil(() => document.querySelector(".st-next")?.offsetHeight && window.studioS.walls.length === 4, { what: "the room and its first step" });
    await press(page, ".st-next-actions button"); // living room
    await page.waitUntil(() => document.querySelector(".st-next-actions .primary")?.textContent === "Add a door", { what: "the door step" });
    await press(page, ".st-next-actions .primary");
    await page.waitUntil(() => window.studioS.tool === "door" && document.getElementById("plan-hint").offsetWidth > 0, { what: "the Door tool with its hint" });
    // the drawing moves up to make room for the hint: tap where the wall is once it stands still
    await page.waitUntil(() => {
      const S = window.studioS, at = [S.OX, S.OY, S.SC, document.getElementById("plan").offsetHeight].join();
      if (window.planAt?.at !== at) window.planAt = { at, since: performance.now() };
      return performance.now() - window.planAt.since > 500;
    }, { what: "the drawing standing still" });
    await page.eval(() => {
      const S = window.studioS, r = document.getElementById("plan").getBoundingClientRect(), mark = document.createElement("i");
      mark.id = "tapHere";
      mark.style.cssText = `position:fixed;pointer-events:none;width:2px;height:2px;left:${r.x + S.OX + 210 * S.SC - 1}px;top:${r.y + S.OY + 350 * S.SC - 1}px`;
      document.body.append(mark);
    });
    // held for as long as a person does: the step must not end the tool under the finger
    const [x, y] = await page.eval(() => { const r = document.getElementById("tapHere").getBoundingClientRect(); return [r.x + 1, r.y + 1]; });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await new Promise(done => setTimeout(done, 400));
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    await page.waitUntil(() => window.studioS.openings.length === 1 && window.studioS.tool === "select" && !!document.querySelector(".st-pick"), { what: "the door, selected" });
  } finally { await page.close(); }
});
