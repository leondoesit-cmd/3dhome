import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blueprintNotes, sizeNote } from "../js/blueprint_notes.js";
import { photoPlacement } from "../js/blueprint_preview.js";
import { STRAIGHTENED_WARNING } from "../js/blueprint_straighten.js";
import { WALL_MATERIAL_WARNING } from "../js/core/blueprint_raster.js";

test("a guessed scale leads, sizes that disagree are listed, the rest waits", () => {
  const n = blueprintNotes(["Scale is estimated from the fallback full-plan width (1000 cm); no consistent printed dimensions could be read.",
    "Printed 200 cm differs from reconstructed 210 cm; verify this span.", "No furniture was confidently recognized; no automatic furnishing was added.", "3 opening classifications were corrected from visible door swing symbols."]);
  assert.equal(n.check.length, 1);
  assert.deepEqual(n.sizes, [{ printed: 200, drawn: 210 }]);
  assert.equal(n.more.length, 2);
  assert.match(n.more[1], /3/);
  assert.match(sizeNote(n.sizes[0]), /200.*210/);
});

test("the recognisers' own sentences are all known, and an unknown one is kept", () => {
  const vision = readFileSync(new URL("../js/core/blueprint_vision.js", import.meta.url), "utf8");
  const sentences = [...vision.matchAll(/warnings\.push\('([A-Z][^']{20,})'\)/g)].map(m => m[1]);
  assert.ok(sentences.length >= 4);
  for (const s of [...sentences, STRAIGHTENED_WARNING, WALL_MATERIAL_WARNING]) {
    const n = blueprintNotes([s]);
    assert.ok(!n.more.includes(s), s);
  }
  assert.deepEqual(blueprintNotes(["Something new", "Something new"]).more, ["Something new"]);
});

test("the photo lies exactly under the walls read from it", () => {
  const size = { width: 800, height: 1200 }, bounds = { x0: 100, y0: 50, x1: 600, y1: 1000 };
  for (const cal of [undefined, { cmPerPx: 2, originX: -200, originZ: -100 }]) {
    const p = photoPlacement(bounds, size, { w: 1000 }, cal);
    // drawBlueprintRaster draws pixel (x, y) at origin + (x - width / 2, y - height / 2) * cmPerPx
    assert.equal(p.originX + (bounds.x0 - size.width / 2) * p.cmPerPx, 0);
    assert.equal(p.originZ + (bounds.y0 - size.height / 2) * p.cmPerPx, 0);
  }
});
