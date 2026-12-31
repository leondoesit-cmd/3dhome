/* The CAD editor's command search in a real page: each row shows the command's
   icon, its name with the typed letters bold, where it lives on the ribbon and
   its shortcut as key caps; a command run from it is listed first under
   Recent the next time the search opens empty. The ranking and the recent list
   themselves are tested in Node (tests/modeler_command_search.test.mjs).

   Skips itself when Chrome is absent — set CHROME_PATH to point at a binary. */
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";

const chrome = await findChrome();
const opts = chrome ? {} : { skip: "no Chrome found (set CHROME_PATH)" };

let page = null;
test.after(async () => { if (page) await page.close(); });

async function openEditor() {
  await page.eval(() => document.getElementById("openModelerTop").click());
  await page.waitUntil(() => {
    const el = document.getElementById("modeler");
    return !!el && getComputedStyle(el).display !== "none";
  }, { ms: 45000, what: "the model editor to open" });
  await page.waitUntil(() => {
    const welcome = document.getElementById("mdWelcome");
    if (welcome && !welcome.hidden && getComputedStyle(welcome).display !== "none") {
      const c = welcome.querySelector('[data-welcome-start="continue"]') || welcome.querySelector(".md-welcome-close");
      if (c) { c.click(); return false; }
    }
    return !document.getElementById("modeler")?.classList.contains("md-welcome-open");
  }, { what: "the welcome dialog to dismiss" });
}

function rows() {
  return page.eval(() => [...document.querySelectorAll("#mdCommandResults > *")].map((n) => n.classList.contains("md-command-section")
    ? { heading: n.textContent }
    : {
      id: n.dataset.command,
      icon: !!n.querySelector(".md-search-icon svg, .md-search-icon i, .md-search-icon img"),
      label: n.querySelector(".md-command-label")?.textContent,
      bold: [...n.querySelectorAll(".md-command-label b")].map((b) => b.textContent),
      boldWeight: Number(getComputedStyle(n.querySelector(".md-command-label b") || n).fontWeight),
      where: n.querySelector(".md-command-where")?.textContent,
      keys: [...n.querySelectorAll(".md-keycaps kbd")].map((k) => k.textContent),
    }));
}

async function search(text) {
  await page.eval(`() => {
    const input = document.getElementById("mdCommandSearchInput");
    input.value = ${JSON.stringify(text)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }`);
}

test("CAD command search: highlighted matches, ribbon place, key caps, recent commands", opts, async () => {
  page = await openPage({ width: 1280, height: 800, lang: "en", mobile: false, touch: false });
  await page.eval(() => localStorage.removeItem("mf.cadRecentCommands"));
  await openEditor();

  await page.eval(() => document.getElementById("mdCommandSearchBtn").click());
  await page.waitUntil(() => !document.getElementById("mdCommandSearch").hidden, { what: "the command search to open" });
  let list = await rows();
  assert.ok(list.length > 0 && list.every((r) => !r.heading), "no recent commands yet: a plain list, no headings");

  await search("line");
  list = await rows();
  const line = list.find((r) => r.id === "wall");
  assert.ok(line, "Line found: " + JSON.stringify(list));
  assert.equal(line.icon, true);
  assert.equal(line.label, "Connected sketch line");
  assert.deepEqual(line.bold, ["line"], "the typed letters, as the label spells them");
  assert.ok(line.boldWeight >= 700, "matched letters are bold: " + line.boldWeight);
  // the place on the ribbon the default layout shows (the pro ribbon)
  assert.equal(line.where, "Sketch"); // a main tool of the task
  assert.deepEqual(line.keys, ["L"]);

  await search("extru");
  list = await rows();
  assert.equal(list[0].id, "extrude", "a name that starts with the query ranks first");
  assert.deepEqual(list[0].bold, ["Extru"]);

  /* run Line from the search, then open the search again, empty, with "/"
     (Ctrl+K opens the app-wide Every command panel in the default layout) */
  await search("line");
  await page.eval(() => document.querySelector('#mdCommandResults [data-command="wall"]').click());
  assert.deepEqual(await page.eval(() => JSON.parse(localStorage.getItem("mf.cadRecentCommands"))), ["wall"]);
  await page.eval(() => document.getElementById("mdCommandSearchClose").click());
  for (const type of ["keyDown", "keyUp"])
    await page.send("Input.dispatchKeyEvent", { type, key: "/", code: "Slash", text: type === "keyDown" ? "/" : undefined, windowsVirtualKeyCode: 191 });
  await page.waitUntil(() => !document.getElementById("mdCommandSearch").hidden, { what: "/ to reopen the search" });
  list = await rows();
  assert.deepEqual(list[0], { heading: "Recent" });
  assert.equal(list[1].id, "wall");
  assert.deepEqual(list[1].bold, [], "nothing typed, nothing bold");
  assert.ok(list.slice(2).some((r) => r.heading === "Commands"));

  // storage that throws leaves the search working
  await page.eval(() => {
    Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  });
  await search("");
  list = await rows();
  assert.ok(list.length > 0 && list.every((r) => !r.heading), "unreadable storage: the plain list");
  assert.deepEqual(page.consoleErrors.filter((m) => /command|recent|localStorage/i.test(m)), []);
});
