import assert from "node:assert/strict";
import test from "node:test";
import { checkCutterReach } from "../js/core/machining_review.js";

function pocket(type, points, entities, options = {}) {
  return {
    sketches: [{ id: "outline", points: points.map(([x, y], id) => ({ id, x, y })), entities }],
    features: [{ id: "pocket", type, params: {
      operation: "subtract", depth: 1.4, sketchId: "outline",
      profileEntityIds: entities.map(item => item.id), ...options,
    } }],
  };
}

const line = (id, a, b) => ({ id, type: "line", a, b });
const arc = (id, a, b, c) => ({ id, type: "arc", a, b, c });
const review = (doc, radiusMm = 2, fluteMm = 18) => checkCutterReach(doc, { radiusMm, fluteMm })[0];

test("both native ways of storing a rectangular blind pocket detect unmachinable internal corners", () => {
  for (const type of ["extrude", "extrudeCut"]) {
    const doc = pocket(type, [[0, 0], [4, 0], [4, 2], [0, 2]],
      [line("top", 2, 3), line("left", 0, 3), line("right", 2, 1), line("bottom", 0, 1)]);
    const row = review(doc, 3, 10);
    assert.equal(row.radiusMm, 0);
    assert.equal(row.depthMm, 14);
    assert.deepEqual(row.issues, ["radius", "depth"]);
  }
});

test("a slot measures its true arcs in either traversal direction without detecting corners at tangent joins", () => {
  const points = [[0, -1], [4, -1], [4, 1], [0, 1], [0, 0], [4, 0]];
  for (const bottom of [line("bottom", 0, 1), line("bottom", 1, 0)]) {
    const doc = pocket("extrudeCut", points, [bottom, arc("end", 1, 2, 5), line("top", 2, 3), arc("start", 3, 0, 4)]);
    assert.equal(review(doc, 10).radiusMm, 10);
    assert.equal(review(doc, 10).status, "reachable");
    assert.deepEqual(review(doc, 10.1).issues, ["radius"]);
    doc.features[0].params.profileEntityIds.push("missing-edge");
    assert.equal(review(doc).status, "unsupported");
  }
});

test("through holes, drill tips and multi-region pockets preserve unknowns when reach cannot be established", () => {
  const hole = params => ({ features: [{ id: "bore", type: "hole", params: { diameterMm: 8, depthMm: 24, ...params } }] });
  assert.equal(review(hole({})).status, "unsupported");
  assert.equal(review(hole({ endCondition: "blind", drillPointAngle: 118 })).status, "unsupported");
  assert.deepEqual(review(hole({ endCondition: "blind" }), 4, 12).issues, ["depth"]);
  assert.equal(review(hole({ holeType: "counterbore", endCondition: "blind" })).status, "unsupported");
  const doc = pocket("extrudeCut", [[0, 0]], [{ id: "hole", type: "circle", c: 0, r: 2 }], { holeProfileEntityIds: [["island"]] });
  assert.equal(review(doc).status, "unsupported");
});
