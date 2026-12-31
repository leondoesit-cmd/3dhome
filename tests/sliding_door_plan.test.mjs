import test from "node:test";
import assert from "node:assert/strict";
import { slideFixes, slideSpace } from "../js/slide_space.js";

const patio = { isSliding: true, mat: "glass", width: 235 };
test("a wide glass balcony door needs no free wall; a plain sliding leaf still does", () => {
  assert.equal(slideSpace(patio, 180, 360).inFrame, true);
  assert.equal(slideSpace(patio, 180, 360).blocked, false);
  assert.equal(slideSpace(patio, 130, 600).inFrame, false, "room for the whole leaf");
  assert.equal(slideSpace({ ...patio, mat: "wood" }, 180, 360).blocked, true);
  assert.equal(slideSpace({ ...patio, width: 90 }, 60, 120).blocked, true);
  assert.equal(slideSpace({ ...patio, isPocket: true }, 180, 360).blocked, true);
});
test("every offered fix clears the mark it stands beside", () => {
  for (const [door, s, length, key] of [
    [{ isSliding: true, width: 235 }, 192, 360, "slide_glass"],
    [{ isSliding: true, width: 90, slideDir: "-1" }, 60, 400, "slide_other"],
    [{ isPocket: true, width: 90, slideDir: "1" }, 340, 400, "slide_other"],
    [{ isSliding: true, width: 90 }, 60, 120, "slide_hinged"],
  ]) {
    const fixes = slideFixes(door, slideSpace(door, s, length));
    assert.deepEqual(fixes.map(f => f.key), [key]);
    const fixed = { ...door, ...fixes[0].set };
    if (fixed.isSliding || fixed.isPocket) assert.equal(slideSpace(fixed, s, length).blocked, false);
  }
  assert.deepEqual(slideFixes(patio, slideSpace(patio, 180, 360)), []);
});
