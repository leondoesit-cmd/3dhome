/* The new layout's start page and first steps, in a real browser. */
import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

const opts = await findChrome() ? {} : { skip: "no Chrome found (set CHROME_PATH)" };

async function start(look = "studio") {
  const page = await openPage({ width: 1280, height: 800, lang: "en" });
  await page.waitUntil(() => document.body.classList.contains("pro-skin") && !!window.__plannerChrome, { what: "the desktop layout" });
  await page.eval(async look => {
    (await import("/js/studio_shell/look_menu.js")).chooseLook(look);
    window.__plannerChrome.openStartScreen();
  }, look);
  await page.waitUntil(() => document.querySelector(".st-start #stRoomForm")?.offsetWidth > 0, { what: "the start page" });
  return page;
}
const typeRoom = (page, width, depth) => page.eval((width, depth) => {
  const form = document.getElementById("stRoomForm");
  for (const [name, value] of [["width", width], ["depth", depth]]) {
    form.elements[name].value = value;
    form.elements[name].dispatchEvent(new Event("input", { bubbles: true }));
  }
  form.requestSubmit();
}, width, depth);
const step = page => page.eval(() => {
  const strip = document.getElementById("st-next");
  return strip && !strip.hidden ? strip.querySelector("strong").textContent : "";
});
const clickStep = (page, label) => page.eval(label => {
  const b = [...document.querySelectorAll("#st-next button")].find(b => b.textContent.trim() === label);
  if (!b) throw new Error("no step button " + label);
  b.click();
}, label);

test("a room made on the start page has the typed inside size, and a bad size says so", opts, async () => {
  const page = await start();
  try {
    await typeRoom(page, "420", "9");
    const bad = await page.eval(() => {
      const form = document.getElementById("stRoomForm");
      return [form.elements.depth.getAttribute("aria-invalid"), form.querySelector("[role=alert]").hidden, document.activeElement.name];
    });
    assert.deepEqual(bad, ["true", false, "depth"]);
    await typeRoom(page, "381", "3.5m");
    await page.waitUntil(() => document.getElementById("start-screen").hidden, { what: "the plan" });
    const room = await page.eval(async () => {
      const [{ S }, { detectRooms }, { roomMeasurements }] = await Promise.all([import("/js/state.js"), import("/js/geometry.js"), import("/js/room_summary.js")]);
      const rooms = detectRooms(), { interior } = roomMeasurements(S, rooms[0]);
      return { walls: S.walls.length, rooms: rooms.length, inside: [interior.width, interior.depth].map(Math.round) };
    });
    assert.equal(room.walls, 4);
    assert.equal(room.rooms, 1);
    assert.deepEqual(room.inside, [381, 350]);
    await page.waitUntil(() => { const s = document.getElementById("st-next"); return !!s && !s.hidden; }, { what: "the next step" });
    assert.match(await step(page), /room/i);
  } finally { await page.close(); }
});

test("the steps follow the plan: use, then door, and a skipped step stays away", opts, async () => {
  const page = await start("friendly");
  try {
    await typeRoom(page, "400", "300");
    await page.waitUntil(() => { const s = document.getElementById("st-next"); return !!s && !s.hidden; }, { what: "the next step" });
    await clickStep(page, "Bedroom");
    await page.waitUntil(() => document.getElementById("st-next").textContent.includes("Step 3"), { what: "the door step" });
    const named = await page.eval(async () => {
      const [{ S }, { detectRooms }] = await Promise.all([import("/js/state.js"), import("/js/geometry.js")]);
      return S.roomMeta[detectRooms()[0].key].name;
    });
    assert.equal(named, "Bedroom");
    const door = await step(page);
    await clickStep(page, "Skip");
    await page.waitUntil(() => document.getElementById("st-next").textContent.includes("Step 4"), { what: "the window step" });
    assert.notEqual(await step(page), door);
    await page.eval(() => document.querySelector("#st-next .st-icon").click());
    await page.waitUntil(() => document.getElementById("st-next").hidden, { what: "the strip closed" });
  } finally { await page.close(); }
});

test("a drawing file from the start page is read into the plan", opts, async () => {
  const page = await start("precision");
  try {
    await page.eval(() => {
      const line = (x1, y1, x2, y2) => ["0", "LINE", "8", "WALLS", "10", x1, "20", y1, "11", x2, "21", y2].join("\n");
      const box = (a, b, c, d) => [line(a, b, c, b), line(c, b, c, d), line(c, d, a, d), line(a, d, a, b)].join("\n");
      const dxf = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "5", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", box(0, 0, 500, 400), box(10, 10, 490, 390), "0", "ENDSEC", "0", "EOF"].join("\n");
      // the chooser is the browser's own window, so hand its input the file
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== "file") return click.call(this);
        HTMLInputElement.prototype.click = click;
        const files = new DataTransfer();
        files.items.add(new File([dxf], "flat.dxf"));
        this.files = files.files;
        this.dispatchEvent(new Event("change"));
      };
      [...document.querySelectorAll(".st-start-card")][1].querySelector(".st-start-actions button").click();
    });
    await page.waitUntil(() => document.getElementById("start-screen").hidden, { what: "the plan" });
    await page.waitUntil(() => /flat\.dxf|DXF/i.test([...document.querySelectorAll("[role=dialog], .modal, dialog, .toast")].filter(e => e.offsetWidth).map(e => e.textContent).join(" ")),
      { what: "the drawing import" });
  } finally { await page.close(); }
});

test("Tab moves from width to depth, wall thickness, the measuring choice and then to Create this room", opts, async () => {
  const page = await start();
  try {
    await page.waitUntil(() => document.activeElement.name === "width", { what: "width focus" });
    for (const expected of ["depth", "thickness", "button", "button", "submit"]) {
      for (const type of ["keyDown", "keyUp"]) {
        await page.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      }
      assert.equal(await page.eval(() => document.activeElement.name || document.activeElement.type), expected);
    }
    assert.equal(await page.eval(() => document.activeElement.form?.id), "stRoomForm");
  } finally { await page.close(); }
});

test("cancelled tracing closes Start and preserves both the plan and undo position", opts, async () => {
  const page = await start();
  try {
    const snapshot = () => page.eval(async () => {
      const { S } = await import("/js/state.js");
      const { currentHistoryId } = await import("/js/history.js");
      return { key: S.workspace.documentKey, walls: S.walls, items: S.items, history: currentHistoryId() };
    });
    const before = await snapshot();
    assert.ok(before.walls.length);
    await page.eval(() => {
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== "file") return click.call(this);
        HTMLInputElement.prototype.click = click;
        const image = document.createElement("canvas");
        image.toBlob(blob => {
          const files = new DataTransfer();
          files.items.add(new File([blob], "scan.png", { type: "image/png" }));
          this.files = files.files;
          this.dispatchEvent(new Event("change"));
        });
      };
      document.querySelector("#stStart-bring ~ .st-start-actions button").click();
    });
    await page.waitUntil(() => document.querySelector(".bp-trace-modal canvas:not([hidden])"), { what: "the tracing preview" });
    assert.ok(await page.eval(() => document.getElementById("start-screen").hidden));
    await page.eval(() => document.querySelector(".bp-trace-modal .bp-btnrow button").click());
    assert.deepEqual(await snapshot(), before);
  } finally { await page.close(); }
});

test("a millimetre room replaces both floors and one undo restores the original document", opts, async () => {
  const page = await start();
  try {
    const original = await page.eval(async () => {
      const { S } = await import("/js/state.js");
      const { addFloor } = await import("/js/floors.js");
      const { saveUnitSettings } = await import("/js/unit_settings.js");
      const { currentHistoryId } = await import("/js/history.js");
      const { setBlueprintReference } = await import("/js/blueprint_trace.js");
      const { ensureMEP } = await import("/js/mep.js");
      window.__plannerChrome.openStartScreen();
      document.querySelector(".st-start-close").click();
      addFloor("Upper", 300, true);
      S.annotations = [{ id: 7000, kind: "text", text: "upstairs", x: 20, z: 20 }];
      S.markers = [{ id: 7001, x: 10, z: 10 }];
      S.workspace.cameraViews = [{ name: "Upstairs" }];
      ensureMEP().nodes = [{ id: 7002, sys: "power", k: "socket", x: 30, z: 40 }];
      setBlueprintReference({ dataUrl: document.createElement("canvas").toDataURL(), width: 300, height: 150, cmPerPx: 1 });
      saveUnitSettings({ overrides: { rooms: { unit: "mm", digits: 0 } } });
      window.__plannerChrome.openStartScreen();
      return { key: S.workspace.documentKey, floor: S.workspace.activeFloor, count: S.workspace.floors.length, history: currentHistoryId() ?? 0 };
    });
    assert.equal(original.count, 2);
    await page.waitUntil(() => document.querySelector("#stRoomForm input")?.getAttribute("aria-label").includes("mm"), { what: "millimetres" });
    await typeRoom(page, "4200", "3500");
    const fresh = await page.eval(async () => {
      const { S } = await import("/js/state.js");
      const { detectRooms } = await import("/js/geometry.js");
      const { roomMeasurements } = await import("/js/room_summary.js");
      const { interior } = roomMeasurements(S, detectRooms()[0]);
      return [Math.round(interior.width), Math.round(interior.depth), S.workspace.floors.length,
        S.annotations.length, S.markers.length, S.mep.nodes.length, !!S.blueprintTrace, !!S.workspace.cameraViews?.length];
    });
    assert.deepEqual(fresh, [420, 350, 1, 0, 0, 0, false, false]);
    const restored = await page.eval(async () => {
      const { S } = await import("/js/state.js");
      const { undo, currentHistoryId } = await import("/js/history.js");
      undo();
      return { key: S.workspace.documentKey, floor: S.workspace.activeFloor, count: S.workspace.floors.length,
        history: currentHistoryId(), annotations: S.annotations.length, markers: S.markers.length,
        services: S.mep.nodes.length, blueprint: !!S.blueprintTrace, views: S.workspace.cameraViews.length };
    });
    assert.deepEqual(restored, { ...original, annotations: 1, markers: 1, services: 1, blueprint: true, views: 1 });
  } finally { await page.close(); }
});
