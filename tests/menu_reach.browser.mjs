// Every command stays reachable, in every posture:
//   desktop, narrow windows and big touch screens — each catalog tool of an
//     editor is in one task of the rail or in a header menu, at most one group
//     away, visible, unobstructed and large enough;
//   phones — the same tasks along the foot and in More, with finger-sized rows.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";

const chrome = await findChrome();

/* A fresh profile opens on the first-run start dialog, which covers the
   ribbon on purpose; what is measured here is the ribbon behind it. */
const skipStart = (page) => page.eval(() => {
  const start = document.getElementById("start-screen");
  if (start) start.hidden = true;
});

/* In the page: open every task of one editor and look at each of its tools.
   Returns the problems found and the bindings that were seen. */
async function auditTasks(root, minTarget) {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const host = document.querySelector(root), problems = [], seen = new Set();
  const label = (b) => (b.getAttribute("aria-label") || b.textContent || "").trim();
  const check = (b, what) => {
    b.scrollIntoView({ block: "nearest" });
    const r = b.getBoundingClientRect();
    if (!r.width || r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) { problems.push(what + " is off-screen"); return; }
    if (r.height < minTarget) problems.push(what + " is " + Math.round(r.width) + "×" + Math.round(r.height) + "px");
    if (b.scrollWidth > b.clientWidth + 1) problems.push(what + " is cut off");
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !b.contains(hit)) problems.push(what + " is covered by " + (hit ? hit.tagName + "." + hit.className : "nothing"));
  };
  const walk = async (list, task) => {
    if (!list) { problems.push(task + " did not open"); return; }
    for (const box of list.querySelectorAll("details.st-more")) {
      box.open = true;
      await frame();
      for (const b of box.querySelectorAll(".st-tool")) { seen.add(b.dataset.proBind); check(b, task + " › " + label(b)); }
      box.open = false;
    }
    await frame();
    for (const b of list.querySelectorAll(".st-tool[data-pro-bind]")) if (!b.closest("details")) { seen.add(b.dataset.proBind); check(b, task + " › " + label(b)); }
  };
  for (const b of host.querySelectorAll(".st-rail [data-task]")) {
    check(b, label(b));
    const task = b.dataset.task;
    if (b.getAttribute("aria-expanded") !== "true") b.click();
    await frame();
    const list = host.querySelector(".st-dock .st-tools");
    if (list) await walk(list, task); // Layers has the parts column, no tools
    b.click();
  }
  await frame(); await frame(); // the closed panel resizes the drawing, which closes a menu
  for (const b of host.querySelectorAll(".st-head-menu")) {
    check(b, label(b));
    b.click();
    await frame();
    await walk(document.querySelector(".st-menu .st-tools"), label(b));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await frame();
  }
  return { problems, seen: [...seen] };
}
/* The catalog's own list for an editor. */
const catalog = (page, editor) => page.eval(async (ed) => [...new Set((await import("/js/pro_catalog.js")).proTools(ed).map((t) => t.bind || ""))], editor);

async function openModel(page) {
  await page.eval(() => window.__runAction("openModeler"));
  await page.waitUntil(() => [...document.querySelectorAll("#modeler .st-rail, #md-nav, #modeler .st-tabs")].some((e) => e.getBoundingClientRect().height > 0), { what: "the model editor" });
  await page.eval(() => { const x = document.querySelector("#mdWelcomeClose"); if (x && x.getBoundingClientRect().width) x.click(); });
  await page.waitUntil(() => document.querySelector("#modeler .st-rail, #modeler .st-tabs"), { what: "the model editor's tasks" });
}
async function openCabinet(page) {
  await page.eval(async () => {
    const { openCabinet } = await import("/js/ui_cabinet.js");
    const { S } = await import("/js/state.js");
    const item = { id: "menu-reach", type: "cabsys", x: 0, y: 0, z: 0, w: 120, h: 200, d: 60, rot: 0 };
    S.items.push(item);
    openCabinet(item);
  });
  await page.waitUntil(() => [...document.querySelectorAll("#cabdes .st-rail, #cabdes .st-tabs")].some((e) => e.getBoundingClientRect().height > 0), { what: "the cabinet designer" });
}

for (const [width, height, lang, editors] of [
  [1440, 900, "en", ["plan"]],
  [1280, 800, "en", ["plan", "model", "cab"]],
  [1024, 768, "en", ["plan", "model", "cab"]],
  [1024, 768, "he", ["plan", "model"]],
  [720, 800, "en", ["plan", "model"]],
]) {
  test(`desktop ${width}×${height} ${lang}: every tool is in a task or a header menu, in full view`, { skip: !chrome }, async () => {
    const page = await openPage({ width, height, lang, mobile: false, touch: false });
    try {
      await page.waitForBoot();
      await skipStart(page);
      for (const ed of editors) {
        if (ed === "model") await openModel(page);
        if (ed === "cab") await openCabinet(page);
        const out = await page.eval(auditTasks, ed === "plan" ? "body" : ed === "model" ? "#modeler" : "#cabdes", 24);
        assert.deepEqual(out.problems, [], ed + " at " + width + "px");
        assert.deepEqual((await catalog(page, ed)).filter((bind) => !out.seen.includes(bind)), [], ed + ": tools in no task");
        if (ed === "model") await page.eval(() => window.__runAction && window.__runAction("closeModeler"));
        if (ed === "cab") await page.eval(() => document.querySelector("#cbClose")?.click());
      }
    } finally {
      await page.close();
    }
  });
}

test("big touch screen 1366×1024: the desktop layout with finger-sized tasks and tools", { skip: !chrome }, async () => {
  const page = await openPage({ width: 1366, height: 1024, lang: "en", mobile: false, touch: true });
  try {
    await page.waitForBoot();
    await skipStart(page);
    const posture = await page.eval(() => ({ desk: document.body.classList.contains("studio"), touch: document.body.classList.contains("touch-desk"), compact: document.body.classList.contains("compact-nav") }));
    assert.deepEqual(posture, { desk: true, touch: true, compact: false });
    const out = await page.eval(auditTasks, "body", 40);
    assert.deepEqual(out.problems, []);
  } finally {
    await page.close();
  }
});

/* In the page: every task of the phone's foot, and every row of its More. */
async function auditPhone(editor, minTarget) {
  const pause = () => new Promise((r) => setTimeout(r, 60));
  const problems = [], seen = new Set();
  const tab = (id) => document.querySelector(`.st-tabs[data-editor="${editor}"] > [data-task="${id}"]`);
  const check = (b, what) => {
    b.scrollIntoView({ block: "nearest" });
    const r = b.getBoundingClientRect();
    if (r.height < minTarget) problems.push(what + " is " + Math.round(r.height) + "px high");
    if (!r.width || r.left < -1 || r.right > innerWidth + 1) problems.push(what + " is off-screen");
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !b.contains(hit)) problems.push(what + " is covered");
  };
  const walk = async (task) => {
    const sheet = document.querySelector(".st-sheet");
    if (!sheet) { problems.push(task + " did not open"); return; }
    for (const box of sheet.querySelectorAll("details.st-more")) {
      box.open = true;
      await pause();
      for (const b of box.querySelectorAll(".st-tool")) { seen.add(b.dataset.proBind); check(b, task + " › " + b.textContent); }
      box.open = false;
    }
    await pause();
    for (const b of sheet.querySelectorAll(".st-tool[data-pro-bind]")) if (!b.closest("details")) { seen.add(b.dataset.proBind); check(b, task + " › " + b.textContent); }
  };
  const tabs = [...document.querySelectorAll(`.st-tabs[data-editor="${editor}"] > button`)].filter((b) => b.offsetWidth).map((b) => b.dataset.task);
  for (const id of tabs) {
    check(tab(id), id);
    if (id === "more") continue;
    tab(id).click();
    await pause();
    await walk(id);
    document.querySelector(".st-sheet > header button:last-child")?.click();
    await pause();
  }
  // the tasks with no tab of their own open from More
  tab("more").click();
  await pause();
  const rows = document.querySelectorAll(".st-sheet [data-task]").length;
  for (let i = 0; i < rows; i++) {
    if (!document.querySelector(".st-sheet [data-task]")) { tab("more").click(); await pause(); }
    const row = document.querySelectorAll(".st-sheet [data-task]")[i], id = row.dataset.task;
    check(row, "More › " + id);
    row.click();
    await pause();
    await walk(id);
    document.querySelector(".st-sheet > header button:last-child")?.click();
    await pause();
  }
  return { problems, seen: [...seen] };
}

for (const [width, height, lang] of [[375, 812, "en"], [390, 844, "he"]]) for (const ed of ["plan", "model", "cab"]) {
  test(`phone ${width}×${height} ${lang}, ${ed}: the tasks and More hold every tool, finger-sized`, { skip: !chrome }, async () => {
    const page = await openPage({ width, height, lang, mobile: true, touch: true });
    try {
      await page.waitForBoot();
      await skipStart(page);
      if (ed === "model") await openModel(page);
      if (ed === "cab") await openCabinet(page);
      await page.eval((e) => { window.auditing = e; }, ed);
      await page.waitUntil(() => !!document.querySelector(`.st-tabs[data-editor="${window.auditing}"] > button`)?.offsetWidth, { what: ed + "'s tasks" });
      const out = await page.eval(auditPhone, ed, 40);
      assert.deepEqual(out.problems, []);
      assert.deepEqual((await catalog(page, ed)).filter((bind) => !out.seen.includes(bind)), [], "tools in no sheet");
    } finally {
      await page.close();
    }
  });
}

/* More also leads to the tools sheet of all three editors and to the app menu. */
for (const lang of ["en", "he"]) {
  test(`phone ${lang}: More › Tools searches and holds every editor's tools; the app menu greys what needs a selection`, { skip: !chrome }, async () => {
    const page = await openPage({ width: 375, height: 812, lang, mobile: true, touch: true });
    try {
      await page.waitForBoot();
      await skipStart(page);
      await page.eval(() => {
        window.moreRow = (glyph) => {
          document.querySelector('.st-tabs[data-editor="plan"] > [data-task="more"]').click();
          document.querySelector(`.st-sheet .${glyph}`).closest("button").click();
        };
        window.moreRow("ph-squares-four");
      });
      await page.waitUntil(() => document.querySelector("#m-sheet .pro-sheet-search input")?.offsetHeight >= 36, { what: "the tools sheet and its search" });
      const sheet = await page.eval(async () => {
        const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
        const { proTools } = await import("/js/pro_catalog.js");
        const input = document.querySelector("#m-sheet .pro-sheet-search input");
        input.value = "smart dimension";
        input.dispatchEvent(new Event("input"));
        await frame();
        const found = [...document.querySelectorAll("#m-sheet .pro-sheet-results .m-grid-btn")].map((b) => b.getAttribute("aria-label"));
        input.value = "";
        input.dispatchEvent(new Event("input"));
        await frame();
        const seen = new Set();
        const chips = () => [...document.querySelectorAll("#m-sheet .pro-sheet > .pro-sheet-chips:not(.pro-sheet-tabs) .pro-chip")];
        for (let e = 0; e < chips().length; e++) {
          chips()[e].click();
          await frame();
          const tabs = () => [...document.querySelectorAll("#m-sheet .pro-sheet-tabs .pro-chip")];
          for (let t = 0; t < tabs().length; t++) {
            tabs()[t].click();
            await frame();
            document.querySelectorAll("#m-sheet .pro-sheet .m-grid-btn").forEach((b) => seen.add(e + "|" + b.dataset.proTool));
          }
        }
        const total = ["plan", "model", "cab"].reduce((n, ed) => n + new Set(proTools(ed).map((t) => t.label)).size, 0);
        document.querySelector("#m-sheet .m-sheet-x").click();
        await frame();
        return { found, seen: seen.size, total };
      });
      assert.ok(sheet.found.some((l) => /^(Smart dimension|מידה חכמה)/.test(l)), "searching finds the model editor's Smart dimension: " + sheet.found.join(", "));
      assert.equal(sheet.seen, sheet.total, "every tool of all three editors is on the sheet");

      await page.eval(async () => { (await import("/js/state.js")).S.sel = null; window.moreRow("ph-dots-three"); });
      await page.waitUntil(() => !!document.querySelector("#m-sheet .m-more-danger"), { what: "the app menu" });
      const more = await page.eval(() => {
        const body = document.querySelector("#m-sheet .m-sheet-body"), last = body.lastElementChild;
        return { resetLast: last.matches(".m-more-danger"), resetOnly: last.querySelectorAll(".m-list-btn").length,
          greyed: body.querySelectorAll(".m-list-btn:disabled").length, note: !!body.querySelector(".m-list-note")?.textContent };
      });
      assert.equal(more.resetLast, true, "Reset all closes the menu, in its own section");
      assert.equal(more.resetOnly, 1, "and nothing shares that section");
      assert.ok(more.greyed >= 3 && more.note, "selection actions are greyed, with the reason, when nothing is selected");
    } finally {
      await page.close();
    }
  });
}
