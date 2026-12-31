import test from "node:test";
import assert from "node:assert/strict";
import { planeRevolveProjection, revolvePoint, revolveRecipe } from "../js/core/revolve_geometry.js";

const round = p => [p.x, p.y, p.z].map(value => Math.round(value * 1e6) / 1e6 + 0);

/* The exact history turns the drawn profile about the positive world axis,
   starting where it is drawn. A patterned or mirrored copy is rebuilt from the
   projection, so the projection has to describe that same turn. */
test("a part turn rebuilt from its projection starts where the sketch is and turns the same way", () => {
  const front = { plane: "front" };
  // [axis, sketch point, where it is at 0 degrees, where it is after a quarter turn]
  const cases = [
    ["y", { u: 7, v: 1 }, [7, 1, 0], [0, 1, -7]],
    ["y", { u: -7, v: 1 }, [-7, 1, 0], [0, 1, 7]],
    ["x", { u: 2, v: 5 }, [2, 5, 0], [2, 0, 5]],
  ];
  for (const [axis, point, start, quarter] of cases) {
    const turned = planeRevolveProjection(front, axis, [point]);
    const recipe = revolveRecipe({ pts: [...turned.points, { u: turned.points[0].u, v: turned.points[0].v + 1 }, { u: turned.points[0].u * 2, v: turned.points[0].v }], axis, axisBasis: turned.axisBasis, angle: 90 });
    assert.deepEqual(round(revolvePoint(recipe, recipe.points[0], 0)), start, axis);
    assert.deepEqual(round(revolvePoint(recipe, recipe.points[0], Math.PI / 2)), quarter, axis);
  }
  assert.equal(planeRevolveProjection(front, "z", [{ u: 1, v: 1 }]), null, "the sketch plane does not hold that axis");
});
