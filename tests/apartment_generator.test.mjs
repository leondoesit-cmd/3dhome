import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { apartmentGenerateCommand } from "../js/generator.js";
import { executeCommand } from "../js/commands/executor.js";
import { detectRooms, pointInPoly } from "../js/geometry.js";
import { planApartment, turnLayout } from "../js/generator/plans.js";
import { roomFurnishCommand, replaceable } from "../js/generator/room_tools.js";
import { scoreApartment } from "../js/generator/quality.js";
import { GEN_TEXT } from "../js/apartment_gen_strings.js";

const env = { domain: "planner", state: S };
const generate = params => executeCommand(apartmentGenerateCommand, { size: "random", replace: true, replaceInfrastructure: true, infrastructure: false, ...params }, env, { history: false });
const scene = () => JSON.stringify([S.nodes, S.walls, S.openings, S.items, S.roomMeta]);
const area = layout => layout.rooms.filter(r => r.roomType !== "balcony").reduce((n, r) => n + (r.x1 - r.x0 - 10) * (r.z1 - r.z0 - 10), 0) / 10000;

test("one seed and brief give one apartment, another seed another", () => {
  const brief = { bedrooms: 2, balcony: true };
  assert.ok(generate({ seed: 5, brief }).ok);
  const first = scene();
  generate({ seed: 6, brief });
  assert.notEqual(scene(), first);
  generate({ seed: 5, brief });
  assert.equal(scene(), first);
});

test("plans keep to the brief over many seeds", () => {
  const shapes = new Set(), kinds = new Set();
  for (let seed = 1; seed <= 60; seed++) for (const brief of [{ bedrooms: 0 }, { bedrooms: 1, kitchen: "closed" }, { bedrooms: 2, area: 80, kitchen: "open" }, { bedrooms: 3, bathrooms: 2, office: true }]) {
    const plan = planApartment(brief, seed);
    assert.ok(plan, JSON.stringify(brief) + " " + seed);
    const count = (...types) => plan.rooms.filter(r => types.includes(r.roomType)).length;
    if (brief.bedrooms) assert.equal(count("masterBedroom", "bedroom", "kidsRoom"), brief.bedrooms);
    if (brief.kitchen) assert.equal(count("livingKitchen"), brief.kitchen === "open" ? 1 : 0);
    if (brief.area) assert.ok(Math.abs(area(plan) - brief.area) < brief.area * 0.2, seed + ": " + area(plan));
    if (brief.office) assert.equal(count("office") === 0, plan.missing.includes("office"), "an unmet wish is reported");
    for (const a of plan.rooms) for (const b of plan.rooms) if (a !== b)
      assert.ok(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) < 1 || Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) < 1, "rooms overlap");
    assert.equal(new Set(plan.rooms.map(r => r.name)).size, plan.rooms.length);
    kinds.add(plan.archetype);
    shapes.add(JSON.stringify(plan.rooms.map(r => [r.roomType, Math.round(r.x0 / 100), Math.round(r.z0 / 100)])));
  }
  assert.ok(kinds.size >= 7, [...kinds].join());
  assert.ok(shapes.size > 200, String(shapes.size));
});

test("turning a plan keeps its size and its doors on the walls they join", () => {
  const plan = planApartment({ bedrooms: 2 }, 3);
  for (let turn = 0; turn < 8; turn++) {
    const t = turnLayout(plan, turn);
    assert.ok(Math.abs(area(t) - area(plan)) < 1e-6);
    for (const door of t.doors) {
      const room = t.rooms.find(r => r.name === door.to), { x, z } = door.at;
      assert.ok(x >= room.x0 - 1 && x <= room.x1 + 1 && z >= room.z0 - 1 && z <= room.z1 + 1);
    }
  }
});

test("furnished apartments keep a high measured quality with no rule errors", () => {
  let sum = 0;
  for (let seed = 101; seed <= 112; seed++) {
    assert.ok(generate({ seed }).ok);
    const score = scoreApartment(S);
    assert.equal(score.errors, 0, seed + ": " + score.violations.filter(v => v.severity === "error").map(v => v.message).join());
    assert.ok(score.total > 85, seed + " scores " + score.total);
    sum += score.total;
  }
  assert.ok(sum / 12 > 93, "average " + sum / 12);
});

test("rooms can be named in the reader's language and appended beside a plan", () => {
  const plan = planApartment({ bedrooms: 1, kitchen: "open" }, 9), names = Object.fromEntries(plan.rooms.map((r, i) => [r.name, "חדר " + i]));
  assert.ok(generate({ seed: 9, brief: { bedrooms: 1, kitchen: "open" }, roomNames: names }).ok);
  const doors = S.openings.length, items = S.items.length;
  assert.ok(Object.values(S.roomMeta).every(m => m.name.startsWith("חדר ")));
  assert.ok(generate({ seed: 9, brief: { bedrooms: 1, kitchen: "open" }, replace: false }).ok);
  assert.equal(S.openings.length, doors * 2);
  assert.ok(Math.abs(S.items.length - items * 2) <= 2);
});

test("furnishing one room cycles arrangements, replaces only its own loose pieces and keeps locked ones", () => {
  assert.ok(generate({ seed: 5, brief: { bedrooms: 2 } }).ok);
  const room = detectRooms().find(r => S.roomMeta[r.key].roomType === "masterBedroom"), here = () => S.items.filter(it => pointInPoly(it.x, it.z, room.pts));
  const others = JSON.stringify(S.items.filter(it => !pointInPoly(it.x, it.z, room.pts)));
  const poses = new Set();
  for (let index = 0; index < 3; index++) {
    const result = executeCommand(roomFurnishCommand, { roomKey: room.key, index, style: "modern" }, env, { history: false });
    assert.ok(result.ok, result.reason);
    const bed = here().filter(it => it.type === "bed");
    assert.equal(bed.length, 1);
    poses.add(here().filter(it => it.type !== "plant").map(it => [it.type, Math.round(it.x), Math.round(it.z)].join()).sort().join(";"));
  }
  assert.ok(poses.size > 1, "arrangements differ");
  assert.equal(here().find(it => it.type === "bed").variant, "platform");
  assert.equal(JSON.stringify(S.items.filter(it => !pointInPoly(it.x, it.z, room.pts))), others, "other rooms are untouched");
  const wardrobe = here().find(it => it.type === "wardrobe");
  wardrobe.locked = true;
  const pose = [wardrobe.x, wardrobe.z];
  assert.ok(!replaceable(room).includes(wardrobe));
  assert.ok(executeCommand(roomFurnishCommand, { roomKey: room.key, index: 0 }, env, { history: false }).ok);
  assert.ok(S.items.includes(wardrobe));
  assert.deepEqual([wardrobe.x, wardrobe.z], pose);
  assert.equal(scoreApartment(S).violations.filter(v => v.rule === "overlap" && v.room === room.key).length, 0);
  assert.equal(executeCommand(roomFurnishCommand, { roomKey: "nope" }, env, { history: false }).reason, "ROOM_NOT_FOUND");
});

test("every string exists in English and Hebrew", () => {
  for (const [key, pair] of Object.entries(GEN_TEXT)) {
    assert.ok(pair.length === 2 && pair[0] && /[\u0590-\u05ff]/.test(pair[1]), key);
    assert.deepEqual((pair[0].match(/\{\w+\}/g) || []).sort(), (pair[1].match(/\{\w+\}/g) || []).sort(), key);
  }
});

test("The generator reports the missing TV and the apartment audit together", async () => {
  const {readFileSync} = await import("node:fs");
  const {sourceFunctionText} = await import("./helpers/source_function.mjs");
  const source = readFileSync("js/generator/dialog.js","utf8");
  const build = sourceFunctionText(source,"build");
  const messages = [];
  const noop = ()=>{};
  const bindings = {
    m:{picked:0},layouts:[{layout:{}}],startDocument:null,dlg:{close:noop},
    executeCommand:()=>({ok:true,results:[{warnings:[{reason:"missingTV",room:"Living"}]}]}),
    apartmentGenerateCommand:null,localRoomNames:noop,S:{},UI_COMMAND_HISTORY:null,currentHistoryId:noop,
    refreshMEPPanel:noop,selectPlannerObject:noop,render2D:noop,withoutRoomPrompts:noop,refreshTree:noop,fitView:noop,
    t:key=>key,genText:(key,{n})=>key+n,auditApartment:()=>({errors:2,warnings:1}),
    flash:(message,tone)=>messages.push([message,tone])
  };
  await new Function(...Object.keys(bindings),build+";return build();")(...Object.values(bindings));
  assert.deepEqual(messages,[["missingTV issues2","error"]]);
});
