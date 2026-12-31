import test from "node:test";
import assert from "node:assert/strict";
import { wallCardFacts, wallCardWords } from "../js/studio_shell/wall_card_text.js";
import { planWallEdit, wallEditCurrent } from "../js/wall_solve_plan.js";

const local = { unresolved: { after: [700] } };
const plan = { ok: true, walls: [{ id: 652, moved: 7.7 }, { id: 654, moved: 3 }, { id: 9, moved: 0 }], unresolved: { after: [] } };

test("the wall card names what the wider edit moves, and offers it only when it helps", () => {
  const facts = wallCardFacts({ plan, local });
  assert.deepEqual(facts.others.map(w => w.id), [652, 654]);
  assert.equal(facts.maxMove, 7.7);
  assert.equal(facts.canMove, true);
  assert.equal(wallCardFacts({ plan: { ...plan, unresolved: { after: [700] } }, local }).canMove, false);
  assert.equal(wallCardFacts({ plan: { ...plan, ok: false }, local }).canMove, false);
});

test("the wall card has its words, and says what cannot be moved", () => {
  const words = wallCardWords(wallCardFacts({ plan, local }), v => v + " cm");
  assert.match(words.detail, /W652, W654.*7\.7 cm/);
  assert.doesNotMatch(wallCardWords(wallCardFacts({ plan: { ...plan, ok: false }, local })).detail, /W652/);
});

test("C17. A half-millimetre correction still counts as a proposed move", () => {
  const facts = wallCardFacts({plan:{...plan,walls:[{id:652,moved:0.05}]},local});
  assert.equal(facts.canMove,true);
  assert.equal(facts.maxMove,0.05);
});

test("an offer outlives the save counter, but not a change of the plan", () => {
  const state = { nodes: [{ x: 0, z: 0 }, { x: 100, z: 0 }], walls: [{ id: 1, a: 0, b: 1, thickness: 10 }],
    spatial: { revision: 4, surveyFeatures: [] } };
  const offer = planWallEdit(state, { move: [{ node: 1, x: 110, z: 0 }] });
  state.spatial.revision = 7;
  assert.equal(wallEditCurrent(offer), true);
  state.nodes[1].x = 120;
  assert.equal(wallEditCurrent(offer), false);
});
