import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { wallPointAt } from "../js/geometry.js";
import { addOpeningFromCorner, conCurrent, conSatisfied, consForWall } from "../js/wall_constraints.js";
import { relationMark, shownRelations, tagAt } from "../js/planner_3d_relations.js";

function room(cons = []) {
  S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }].map((n, i) => ({ ...n, vid: "v" + i }));
  S.walls = [[0, 1], [1, 2], [3, 2], [0, 3]].map(([a, b], i) => ({ id: i + 1, a, b, thickness: 20, height: 270 }));
  S.openings = [{ id: 21, wall: 1, s: 100, width: 80 }, { id: 22, wall: 3, s: 100, width: 80 }];
  S.markers = [];
  S.wallCons = cons;
}
const find = { wall: id => S.walls.find(w => w.id === id), opening: id => S.openings.find(o => o.id === id) };
const corner = i => ({ k: "node", id: "v" + i });
const mark = con => relationMark({ id: 9, ...con }, find, String);
const near = (p, x, z) => assert.ok(Math.hypot(p.x - x, p.z - z) < 1e-6, JSON.stringify(p));
const span = line => Math.hypot(line[0].x - line[1].x, line[0].z - line[1].z);

test("a distance runs face to face on the floor and never prints its side as a minus", () => {
  room();
  const m = mark({ type: "offset", wall: 3, ref: 1, value: -280, wallFace: -1, refFace: 1 });
  assert.equal(m.tags[0].text, "280");
  near(m.lines[0][0], 200, 10);
  near(m.lines[0][1], 200, 290);
  near(m.tags[0].at, 200, 150);
  assert.ok(m.lines[0].every(p => p.y < 5));
});

test("an angle is an arc through the side it measures", () => {
  room();
  for (const [w1, w2] of [[1, 2], [2, 1]]) {
    const m = mark({ type: "angle", joint: corner(1), w1, w2, value: 90 }), line = m.lines[0];
    assert.ok(line.every(p => Math.abs(Math.hypot(p.x - 400, p.z) - 45) < 1e-6));
    const inside = m.tags[0].at.x < 400 && m.tags[0].at.z > 0, turn = line.length > 20 ? 270 : 90;
    assert.equal(inside, turn === 90);
  }
});

test("a curved wall's angle starts along its tangent, not its chord", () => {
  room();
  S.walls[1].bulge = Math.tan(Math.PI / 8);
  const line = mark({ type: "angle", joint: corner(1), w1: 1, w2: 2, value: 90 }).lines[0];
  const bearing = p => Math.atan2(p.z, p.x - 400) * 180 / Math.PI;
  const chord = Math.abs(bearing(line.at(-1)) - 90);
  assert.ok(Math.abs(chord - 45) < 0.5, "turned " + chord + "° from the chord");
});

test("a line is as long as the number on it", () => {
  room();
  const diagonal = { a: corner(0), b: corner(2) };
  assert.equal(span(mark({ type: "dist", ...diagonal, value: 500 }).lines[0]), 500);
  const dx = mark({ type: "axisDistX", ...diagonal, value: 400 }), dz = mark({ type: "axisDistZ", ...diagonal, value: 300 });
  assert.equal(span(dx.lines[0]), 400);
  assert.equal(dx.tags[0].text, "ΔX 400");
  assert.equal(span(dz.lines[0]), 300);
  assert.equal(span(mark({ type: "pointWallDist", point: corner(2), ref: 1, refFace: 1, value: 290 }).lines[0]), 290);
});

const sector = (i, w1, w2) => ({ joint: corner(i), w1, w2 });
const EVERY = [
  { type: "offset", wall: 3, ref: 1, value: 300 }, { type: "pointWallDist", point: corner(2), ref: 1, value: 300 },
  { type: "angle", ...sector(1, 1, 2), value: 90 }, { type: "equalAngle", referenceAngle: sector(1, 1, 2), drivenAngle: sector(0, 4, 1) },
  { type: "equalAngle", report: true, referenceAngle: sector(1, 1, 2), drivenAngle: sector(0, 4, 1) },
  { type: "wallAngle", wall: 2, ref: 1, value: 90 }, { type: "dist", a: corner(0), b: corner(1), value: 400 },
  { type: "axisDistX", a: corner(0), b: corner(2), value: 400 }, { type: "axisDistZ", a: corner(0), b: corner(2), value: 300 },
  { type: "alignX", a: corner(0), b: corner(3) }, { type: "alignZ", a: corner(0), b: corner(1) },
  { type: "coincident", a: corner(0), b: corner(1) }, { type: "symmetric", a: corner(0), b: corner(1), axis: { k: "wall", id: 2 } },
  { type: "fixed", a: corner(0) }, { type: "midpoint", point: corner(2), ref: 1 }, { type: "pointOnLine", point: corner(2), ref: 1 },
  { type: "openCentre", opening: 21 }, { type: "openDist", opening: 21, end: "a", value: 100 },
  { type: "openAlign", a: 21, b: 22, axis: "x" }, { type: "openSpacing", openings: [21, 22, 21] },
  { type: "equalSpacing", walls: [1, 2, 3] }, { type: "equalLengthSet", walls: [1, 2, 3] },
  ...["parallel", "perpendicular", "collinear", "equalLength"].map(type => ({ type, wall: 1, ref: 3 })),
  ...["horizontal", "vertical"].map(type => ({ type, wall: 1 })),
].map((con, i) => ({ id: 100 + i, ...con }));

test("every relation type draws a line and a label, all finite and on the floor", () => {
  room();
  for (const con of EVERY) {
    const m = mark(con);
    assert.ok(m?.lines.length && m.tags.length, con.type);
    assert.ok([...m.lines.flat(), ...m.tags.map(t => t.at)].every(p => Number.isFinite(p.x) && Number.isFinite(p.z) && p.y < 5), con.type);
    assert.ok(m.tags.every(t => t.text && !/NaN|undefined|-/.test(t.text)), con.type + " " + m.tags.map(t => t.text));
  }
});

test("nothing selected leaves the model clear; a wall brings all the relations it owns", () => {
  room(EVERY);
  assert.deepEqual(shownRelations(null, null), []);
  for (const wall of S.walls) {
    const shown = shownRelations({ kind: "wall", ref: wall }, null), listed = consForWall(wall);
    const missing = listed.filter(con => !shown.includes(con));
    assert.ok(missing.every(con => con.type === "angle" && con.w1 !== wall.id && con.w2 !== wall.id), "wall " + wall.id);
  }
  const both = shownRelations({ kind: "walls", refs: [1, 4] }, null);
  assert.equal(both.length, new Set([1, 4].flatMap(id => shownRelations({ kind: "wall", ref: find.wall(id) }, null))).size);
});

test("an opening or the relation itself shows it; a switched-off one only when picked", () => {
  room(EVERY);
  const align = EVERY.find(c => c.type === "openAlign");
  assert.ok(shownRelations({ kind: "opening", ref: S.openings[1] }, null).includes(align));
  assert.deepEqual(shownRelations({ kind: "con", ref: align }, null), [align]);
  assert.deepEqual(shownRelations(null, align.id), [align]);
  room([{ ...align, off: true }]);
  assert.equal(shownRelations({ kind: "opening", ref: S.openings[1] }, null).length, 0);
  assert.equal(shownRelations({ kind: "con", ref: align }, null).length, 1);
});

test("an opening's distance is drawn as long as the solver measures it", () => {
  room();
  addOpeningFromCorner(21, "a");
  const con = S.wallCons[0], drawn = () => span(relationMark(con, find, String).lines[0]);
  assert.ok(conSatisfied(con));
  assert.ok(Math.abs(drawn() - con.value) < 1e-6, drawn() + " for " + con.value);
  // the wall is split between the corner and the opening: the measure stays whole
  S.nodes.push({ x: 40, z: 0, vid: "v4" });
  S.walls.push({ id: 5, a: 0, b: 4, thickness: 20, height: 270 });
  S.walls[0].a = 4;
  S.openings[0].s = 60;
  assert.ok(Math.abs(drawn() - Math.abs(conCurrent(con))) < 1e-6);
  assert.ok(drawn() > 80, String(drawn()));
});

test("on a curved wall an opening's relation ends at the opening itself", () => {
  room();
  S.walls[0].bulge = Math.tan(Math.PI / 8);
  const o = S.openings[0], at = wallPointAt(S.walls[0], o.s);
  near(mark({ type: "openCentre", opening: 21 }).tags[0].at, at.x, at.z);
  for (const [end, x] of [["a", 0], ["b", 400]]) {
    const line = mark({ type: "openDist", opening: 21, end, value: 90 }).lines[0];
    near(line[0], x, 0);
    near(line.at(-1), at.x, at.z);
  }
  near(mark({ type: "openAlign", a: 21, b: 22, axis: "x" }).lines[0][0], at.x, at.z);
  // turned round, the wall's ends swap letters; the measure keeps its corner
  addOpeningFromCorner(21, "b");
  Object.assign(S.walls[0], { a: 1, b: 0, bulge: -S.walls[0].bulge });
  near(relationMark(S.wallCons[0], find, String).lines[0][0], 400, 0);
});

test("a click takes the label painted under it, then the nearest", () => {
  const stack = [{ id: "up", x: 100, y: 375, w: 40 }, { id: "low", x: 100, y: 399, w: 40 }], pair = [{ id: "right", x: 100, y: 100, w: 18 }, { id: "left", x: 80, y: 100, w: 18 }];
  assert.equal(tagAt(stack, 100, 388.5).id, "low");
  assert.equal(tagAt(pair, 88, 100).id, "left");
  assert.equal(tagAt(pair, 100, 113).id, "right");
  assert.equal(tagAt(pair, 100, 130), null);
});
