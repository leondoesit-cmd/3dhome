/* The new layout's single search field, in a real browser. */
import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

const opts = await findChrome() ? {} : { skip: "no Chrome found (set CHROME_PATH)" };

const press = async (page, key, extra = {}) => {
  for (const type of ["keyDown", "keyUp"])
    await page.send("Input.dispatchKeyEvent", { type, key, code: key, ...(key === "Enter" ? { windowsVirtualKeyCode: 13, text: "\r" } : {}), ...extra });
};
async function search(page, text) {
  await press(page, "k", { code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
  await page.waitUntil(() => document.activeElement?.closest(".st-find"), { what: "the search field" });
  await page.send("Input.insertText", { text });
}
const rows = page => page.eval(() => [...document.querySelectorAll(".st-find-list:not([hidden]) .st-find-row")]
  .map(row => ({ text: row.querySelector("span").textContent, on: row.getAttribute("aria-selected") === "true" })));

test("one field finds tools, parts and pieces of the home, and names the assistant", opts, async () => {
  const page = await openPage({ width: 1280, height: 800, lang: "en" });
  try {
    await page.waitUntil(() => document.body.classList.contains("pro-skin") && !!window.__plannerChrome, { what: "the desktop layout" });
    await page.eval(async () => {
      document.getElementById("start-screen").hidden = true;
      (await import("/js/studio_shell/look_menu.js")).chooseLook("studio");
      window.studioS = (await import("/js/state.js")).S;
    });
    await search(page, "widnow");
    assert.deepEqual((await rows(page))[0], { text: "Window", on: true });
    await press(page, "Enter");
    await page.waitUntil(() => window.studioS.tool === "window", { what: "the Window tool" });
    assert.equal(await page.eval(() => document.querySelector(".st-find input").value), "");

    await press(page, "Escape");
    await search(page, "sofa");
    const found = (await rows(page)).map(row => row.text);
    assert.equal(found[0], "Sofa");
    assert.ok(found.filter(text => text === "Sofa").length >= 2, "the part and the one in this home");
    await press(page, "Enter");
    await page.waitUntil(() => window.studioS.placeType === "sofa" && window.studioS.tool === "select", { what: "the sofa ready to place" });

    await search(page, "make the kitchen brighter please");
    const asked = await rows(page);
    assert.match(asked[0].text, /assistant.*make the kitchen/i);
    await press(page, "Escape");
    assert.equal(await page.eval(() => document.querySelector(".st-find input").value), "");
    const recent = (await rows(page)).map(row => row.text);
    assert.equal(recent[0], "Window");
    await press(page, "Escape");
    assert.equal(await page.eval(() => document.querySelector(".st-find-list").hidden), true);

    await page.eval(async () => {
      const shell = await import("/js/pro_shell.js");
      shell.setAiOn(false);
      window.asked = [];
      shell.registerShell({ askAssistant: text => window.asked.push(text) });
    });
    await search(page, "unmatched xyzzy");
    assert.equal((await rows(page)).some(row => row.on), false);
    assert.equal(await page.eval(() => document.querySelector(".st-find-list .st-find-head").textContent), "No tool or part by that name");
    await press(page, "Enter");
    assert.equal(await page.eval(async () => (await import("/js/pro_shell.js")).aiOn()), false);
    await press(page, "Escape");
    await search(page, "Delete");
    await page.eval(() => document.querySelector(".st-find-group.ask .st-find-row").click());
    assert.deepEqual(await page.eval(() => window.asked), ["Delete"]);
    assert.equal(await page.eval(async () => (await import("/js/pro_shell.js")).aiOn()), true);

    await search(page, "half wall");
    await press(page, "Enter");
    assert.equal(await page.eval(async () => (await import("/js/wall_draw.js")).activeWallPresetId()), "half");
    await search(page, "Layers");
    await press(page, "Enter");
    assert.equal(await page.eval(() => document.querySelector("#left-sidebar").dataset.psLeft), "layers");
  } finally { await page.close(); }
});
