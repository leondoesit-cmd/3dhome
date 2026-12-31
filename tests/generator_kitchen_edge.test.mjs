// Generator edge cases: a studio corner that only takes a fridge must not
// stop the home, and a big kitchen gets its island with stools.
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { FURN } from "../js/furniture.js";
import { executeCommand } from "../js/commands/executor.js";
import { apartmentGenerateCommand } from "../js/generator.js";
import { detectRooms, pointInPoly } from "../js/geometry.js";

const generate = (size, seed) => executeCommand(apartmentGenerateCommand,
  { size, seed, replace: true, replaceInfrastructure: true, infrastructure: false },
  { domain: "planner", state: S, itemCatalog: FURN }, { history: false });

test("a home whose tiny kitchen only takes a fridge is still generated", () => {
  const result = generate("random", 47);
  assert.equal(result.ok, true, result.message || result.reason);
  assert.ok(S.items.length > 5);
});

test("the showcase kitchen has an island with stools beside it", () => {
  assert.equal(generate("showcase", 1).ok, true);
  const island = S.items.find((it) => it.type === "island");
  assert.ok(island, "island");
  const stools = S.items.filter((it) => it.type === "barstool" && Math.hypot(it.x - island.x, it.z - island.z) < 130);
  assert.ok(stools.length >= 2, "stools: " + stools.length);
});

test("a living room with doors on nearly every wall still gets a sofa facing a TV", () => {
  assert.equal(generate("random", 6013).ok, true);
  const room = detectRooms().find((r) => S.roomMeta[r.key]?.roomType === "living");
  const types = S.items.filter((it) => pointInPoly(it.x, it.z, room.pts)).map((it) => it.type);
  assert.ok(types.includes("sofa") && types.includes("tv"), types.join());
});
