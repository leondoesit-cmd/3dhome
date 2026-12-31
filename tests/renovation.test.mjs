import test from "node:test";
import assert from "node:assert/strict";
import { markExisting, phaseCounts, toggleDemolition } from "../js/renovation.js";

test("starting a renovation marks the home as it stands, once", () => {
  const walls = [{ id: 1 }, { id: 2, phase: "new" }];
  assert.equal(markExisting(walls), true);
  assert.deepEqual(phaseCounts(walls), { existing: 2, demolition: 0, new: 0 });
  walls.push({ id: 3, phase: "new" });
  assert.equal(markExisting(walls), false);
  assert.equal(walls[2].phase, "new", "a wall drawn since is the renovation");
  assert.equal(markExisting([]), false);
});

test("demolishing the first wall starts the renovation, and a second press keeps the wall", () => {
  const walls = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(toggleDemolition(walls, [walls[1]]), { started: true, count: 1, demolish: true });
  assert.deepEqual(walls.map(w => w.phase), ["existing", "demolition", "existing"]);
  assert.deepEqual(toggleDemolition(walls, [walls[1], walls[2]]), { started: false, count: 2, demolish: true });
  assert.deepEqual(toggleDemolition(walls, [walls[1]]), { started: false, count: 1, demolish: false });
  assert.equal(walls[1].phase, "existing");
});

test("a new wall is not demolished", () => {
  const walls = [{ id: 1, phase: "existing" }, { id: 2, phase: "new" }];
  assert.deepEqual(toggleDemolition(walls, [walls[1]]), { started: false, count: 0, demolish: false });
  assert.equal(walls[1].phase, "new");
});
