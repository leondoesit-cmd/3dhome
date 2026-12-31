// Planner grip modes end to end: drag a selected wall's end, Tab to Rotate
// (length kept, far end fixed), Tab again to Move (both ends slide), with the
// mode chip at the pointer.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("Tab cycles a wall-end drag through Stretch, Rotate and Move", chrome ? { timeout: 180000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async () => {
      const start = document.getElementById("start-screen");
      if (start) start.hidden = true;
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { S } = await import("/js/state.js");
      const { select } = await import("/js/ui_props.js");
      const { sx, sz } = await import("/js/planner_input.js");
      const { render2D } = await import("/js/plan2d.js");
      S.workSet = "structure";
      // a lone wall, so nothing else at its corners pulls on it
      const wall = S.walls[0];
      wall.lock = false;
      S.lockStruct = false;
      S.walls = [wall];
      S.openings = [];
      S.wallCons = [];
      select({ kind: "wall", ref: wall });
      render2D(); await wait(100);
      const canvas = document.getElementById("plan"), rect = canvas.getBoundingClientRect();
      const B0 = { ...S.nodes[wall.b] };
      const toClient = p => ({ x: rect.left + sx(p.x), y: rect.top + sz(p.z) });
      const fire = (target, type, at) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: at.x, clientY: at.y }));
      const grab = toClient(B0);
      fire(canvas, "pointerdown", grab);
      const r = { action: S.action, dragWall: S.nodeDrag && S.nodeDrag.wall === wall.id };
      const { wx, wz } = await import("/js/planner_input.js");
      r.dbg = { walls: S.walls.length, tool: S.tool, lockStruct: S.lockStruct, grab, rect: [rect.left, rect.top, rect.width, rect.height], back: [wx(grab.x - rect.left, grab.y - rect.top), wz(grab.x - rect.left, grab.y - rect.top)], B0, sel: S.sel && S.sel.kind, workSet: S.workSet };
      // Stretch: a small move changes the wall's length
      fire(canvas, "pointermove", { x: grab.x + 6, y: grab.y + 4 });
      fire(canvas, "pointermove", { x: grab.x + 30, y: grab.y + 40 });
      await paint();
      const chip = document.querySelector(".plan-grip-mode");
      r.chipStretch = chip && !chip.hidden ? chip.textContent : null;
      const stretchedA = { ...S.nodes[wall.a] }, stretchedB = { ...S.nodes[wall.b] };
      const stretchedLength = Math.hypot(stretchedB.x - stretchedA.x, stretchedB.z - stretchedA.z);
      // Rotate
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      r.chipRotate = chip && chip.textContent;
      const pivot = toClient(stretchedA);
      fire(canvas, "pointermove", { x: pivot.x + 40, y: pivot.y - 120 });
      await paint();
      const A1 = { ...S.nodes[wall.a] }, B1 = { ...S.nodes[wall.b] };
      r.rotateLen = Math.hypot(B1.x - A1.x, B1.z - A1.z) - stretchedLength;
      r.pivotStill = Math.hypot(A1.x - stretchedA.x, A1.z - stretchedA.z);
      r.rotateTurned = Math.abs(Math.atan2(B1.z - A1.z, B1.x - A1.x) - Math.atan2(stretchedB.z - stretchedA.z, stretchedB.x - stretchedA.x));
      // Move
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      r.chipMove = chip && chip.textContent;
      fire(canvas, "pointermove", { x: grab.x + 80, y: grab.y + 60 });
      await paint();
      const A2 = { ...S.nodes[wall.a] }, B2 = { ...S.nodes[wall.b] };
      r.moveLen = Math.hypot(B2.x - A2.x, B2.z - A2.z) - stretchedLength;
      r.moveShiftA = { x: A2.x - A1.x, z: A2.z - A1.z };
      r.moveShiftB = { x: B2.x - B1.x, z: B2.z - B1.z };
      const corners = (a, b) => [a.x, a.z, b.x, b.z];
      r.preview = corners(A2, B2);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      fire(canvas, "pointerup", { x: grab.x + 80, y: grab.y + 60 });
      await paint();
      r.chipAfter = !chip || chip.hidden;
      r.actionAfter = S.action;
      const committed = S.walls.find(w => w.id === wall.id);
      r.released = corners(S.nodes[committed.a], S.nodes[committed.b]);
      return r;
    });
    console.log(JSON.stringify(out));
    assert.equal(out.action, "node");
    assert.equal(out.dragWall, true, "grabbing the selected wall's end edits that wall");
    assert.match(out.chipStretch || "", /^Stretch/);
    assert.match(out.chipRotate || "", /^Rotate/);
    assert.ok(Math.abs(out.rotateLen) < 1e-6, "rotate keeps the length: " + out.rotateLen);
    assert.ok(out.pivotStill < 1e-6, "and the far end");
    assert.ok(out.rotateTurned > 0.05, "and turns the wall");
    assert.match(out.chipMove || "", /^Move/);
    assert.ok(Math.abs(out.moveLen) < 1e-6, "move keeps the length");
    assert.ok(Math.hypot(out.moveShiftA.x, out.moveShiftA.z) > 1, "move slides the far end too");
    assert.ok(Math.hypot(out.moveShiftA.x - out.moveShiftB.x, out.moveShiftA.z - out.moveShiftB.z) < 1e-6,
      "Move translates both ends equally");
    assert.deepEqual(out.released, out.preview, "release after Tab keeps both moved corners");
    assert.equal(out.chipAfter, true, "the chip goes with the gesture");
  } finally { await page.close(); }
});
