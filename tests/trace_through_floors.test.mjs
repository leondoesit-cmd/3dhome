import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { drawBlueprintLinework, tracingPicture } from "../js/blueprint_trace.js";

const room = { pts: [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }] };
function draw(ref, rooms) {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (o, k) => k in o ? o[k] : (...a) => { calls.push([k, ctx.globalCompositeOperation, ...a]); },
    set: (o, k, v) => { o[k] = v; return true; },
  });
  globalThis.Image = class { complete = true; naturalWidth = 10; };
  S.SC = 1;
  S.blueprintTrace = ref;
  drawBlueprintLinework(ctx, x => x, z => z, rooms);
  return calls;
}
const picture = { dataUrl: "data:image/png;base64,AAAA", width: 10, height: 10, cmPerPx: 1, opacity: 0.55 };

test("a traced picture is multiplied back over the floors of closed rooms, inside them only", () => {
  const calls = draw(picture, [room]), names = calls.map(c => c[0]);
  assert.ok(names.indexOf("clip") >= 0 && names.indexOf("clip") < names.indexOf("drawImage"));
  assert.equal(calls.find(c => c[0] === "drawImage")[1], "multiply");
});

test("nothing is drawn over the plan without rooms, or while the picture is hidden", () => {
  assert.deepEqual(draw(picture, []), []);
  assert.deepEqual(draw(picture, undefined), []);
  assert.deepEqual(draw({ ...picture, visible: false }, [room]), []);
});

test("the lawn is left out only while a picture is being traced", () => {
  for (const [ref, on] of [[null, false], [picture, true], [{ ...picture, visible: false }, false], [{ ...picture, vector: {} }, false]]) {
    S.blueprintTrace = ref;
    assert.equal(tracingPicture(), on);
  }
});
