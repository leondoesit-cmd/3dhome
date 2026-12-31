import test from "node:test";
import assert from "node:assert/strict";
import { roomIsWarm } from "../js/modeler/room_warm.js";

test("the room is drawn only once its shaders are ready, and compiled once", async () => {
  let finish, compiled = 0, drawn = 0;
  const view = { inRoom: true, cam: {}, rr: { initialized: true, compileAsync: () => { compiled++; return new Promise((r) => { finish = r; }); } } }, scene = {};
  const ask = () => roomIsWarm(view, scene, () => { drawn++; });
  assert.deepEqual([ask(), ask(), compiled], [false, false, 1]);
  finish(); await new Promise((r) => setTimeout(r));
  assert.deepEqual([ask(), compiled, drawn], [true, 1, 1]);
  assert.equal(roomIsWarm(view, {}, () => {}), false, "another home is compiled anew");
});

test("a failed warm-up still shows the room, and one that was switched off does not redraw", async (t) => {
  t.mock.method(console, "warn", () => {});
  let drawn = 0;
  const view = { inRoom: false, cam: {}, rr: { initialized: true, compileAsync: () => { throw new Error("lost"); } } }, scene = {};
  assert.equal(roomIsWarm(view, scene, () => { drawn++; }), false);
  await new Promise((r) => setTimeout(r));
  assert.deepEqual([roomIsWarm(view, scene, () => {}), drawn], [true, 0]);
});
