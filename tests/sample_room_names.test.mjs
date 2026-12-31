import "./helpers/israel_region.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generationPlan } from "../js/generation_layout.js";
import { localRoomNames } from "../js/generator/room_names.js";
import { setRoomName } from "../js/room_types.js";
import { roomName } from "../js/geometry.js";
import { exportSpatialProject, importSpatialProject } from "../js/core/spatial_project.js";
import { diffPlans, readPlan } from "../js/plan_sync/changes.js";
import { projectStoreys, roomFacts } from "../js/quant/facts.js";
import { getDirtyRevision, isDirty } from "../js/persist.js";
import { roomDetailsCommand } from "../js/commands/room_details.js";
import { drawingSnapshot, sheetSnapshot } from "../js/drawing_snapshot.js";
import { clientSnapshot } from "../js/client_capture.js";
import { defaultApartment } from "../js/demo_house.js";
import { S } from "../js/state.js";
import { setLang } from "../js/i18n.js";
import { fmtAreaM2, parseAreaM2 } from "../js/display_units.js";

const nothing = new Proxy(function () {}, { get: (o, k) => k === Symbol.toPrimitive ? () => "" : k === Symbol.iterator ? () => [][Symbol.iterator]() : k === "forEach" ? () => {} : k === "then" ? undefined : nothing, set: () => true, apply: () => nothing });
globalThis.document ??= nothing; // the language switch rewrites the page's fixed texts
globalThis.window ??= nothing;
const { currentHistoryId } = await import("../js/history.js");
const { serialize } = await import("../js/ui.js");
const { planSnapshot, projectAgentContext } = await import("../js/agent_context.js");
const { wireHistoryAndTools } = await import("../js/ui/inspector_wiring.js");
const { wireItemAndRoomInputs } = await import("../js/ui/wall_inputs.js");
const homes = () => ({ metas: Object.values(S.roomMeta).map((m) => [m.name, m.roomType]), items: S.items.map((i) => [i.type, i.x, i.z, i.rot]) });

test("the home the app opens on is the same home in Hebrew, with Hebrew room names", async () => {
  await setLang("en"); defaultApartment(); const en = homes();
  await setLang("he"); defaultApartment(); const he = homes();
  await setLang("en");
  assert.deepEqual(he.items, en.items);
  assert.deepEqual(he.metas.map((m) => m[1]), en.metas.map((m) => m[1]));
  assert.ok(en.metas.some((m) => m[0] === "Living Room"));
  for (const [name] of he.metas) assert.match(name, /^[\u0590-\u05ff][^A-Za-z]*$/);
});
test("a viewer's language switch leaves the saved project, history, dirty state and shared plan untouched", async () => {
  await setLang("en");
  defaultApartment();
  S.nodes.forEach((node, i) => { node.vid = "v" + (i + 1); });
  const workspace = S.workspace;
  S.workspace = { ...workspace, role: "viewer", activeFloor: "ground", floors: [{ id: "ground" }] };
  try {
    const saved = serialize();
    const before = readPlan(S);
    const dirty = [isDirty(), getDirtyRevision(), currentHistoryId()];
    await setLang("he");
    assert.deepEqual([isDirty(), getDirtyRevision(), currentHistoryId()], dirty);
    assert.deepEqual(diffPlans(before, readPlan(S)).map(change => change.kind), []);
    assert.ok(serialize() === saved, "serialized project changed");
  } finally {
    S.workspace = workspace;
    await setLang("en");
  }
});

test("two readers of the same saved rooms see their own language on both floors", async () => {
  await setLang("en");
  defaultApartment();
  const saved = JSON.stringify(exportSpatialProject(S));
  for (const meta of Object.values(S.roomMeta)) assert.equal("last" in meta.sampleName, false);
  const open = () => {
    const state = { workspace: { activeFloor: "a", floors: [
      { id: "a" }, { id: "b", elevation: 300, scene: { spatial: JSON.parse(saved) } },
    ] } };
    importSpatialProject(state, JSON.parse(saved));
    return state;
  };
  const labels = state => projectStoreys(state).map(({scene}) => roomFacts(scene).map(r => r.name));
  const first = open();
  const english = labels(first);
  assert.ok(english[0].includes("Living Room"));
  assert.deepEqual(english[0], english[1]);
  // An independent app instance has its own language and reads the same bytes.
  const peer = execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { readFileSync } from "node:fs";
    import { setLang } from "./js/i18n.js";
    import { sceneFromStored, roomFacts } from "./js/quant/facts.js";
    globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
    await setLang("he");
    const scene = sceneFromStored({ spatial: JSON.parse(readFileSync(0, "utf8")) });
    console.log(JSON.stringify(roomFacts(scene).map(r => r.name)));
  `], { cwd: new URL("..", import.meta.url), input: saved, encoding: "utf8" });
  assert.deepEqual(labels(first), english);
  await setLang("he");
  const second = open();
  const hebrew = labels(second);
  assert.deepEqual(hebrew[0], JSON.parse(peer));
  assert.deepEqual(hebrew[0], hebrew[1]);
  for (const name of hebrew[0]) assert.match(name, /[\u0590-\u05ff]/);
  assert.deepEqual(labels(first), hebrew);
  await setLang("en");
  assert.deepEqual(labels(second), english);
  assert.deepEqual(exportSpatialProject(second), JSON.parse(saved));
});

test("drawing, client and agent labels follow the current language on detached records", async () => {
  await setLang("en");
  defaultApartment();
  const workspace = S.workspace;
  const stored = exportSpatialProject(S);
  S.workspace = { ...workspace, activeFloor: "a", floors: [
    { id: "a" }, { id: "b", elevation: 300, scene: { spatial: stored } },
  ] };
  try {
    await setLang("he");
    const expected = Object.keys(S.roomMeta).map(roomName).sort();
    for (const snapshot of [drawingSnapshot(), sheetSnapshot(), ...clientSnapshot(S).floors]) {
      assert.deepEqual(snapshot.rooms.map(r => r.name).sort(), expected);
    }
    const context = projectAgentContext({ compact: true, includeAttention: false });
    for (const rooms of [context.projectSettings.roomMeta, context.workspace.floors[1].scene.spatial.rooms]) {
      assert.deepEqual(Object.values(rooms).map(m => m.name).sort(), expected);
    }
    assert.deepEqual(exportSpatialProject(S), stored);
    assert.ok(Object.values(stored.rooms).some(m => m.name === "Living Room"));
  } finally {
    S.workspace = workspace;
    await setLang("en");
  }
});

test("inspector focus and blur preserve the automatic name, actual input pins it", async () => {
  await setLang("en");
  defaultApartment();
  const key = Object.keys(S.roomMeta)[0];
  const field = new EventTarget();
  const document = globalThis.document;
  const selection = S.sel;
  try {
    S.sel = { kind: "room", ref: key };
    globalThis.document = new Proxy(document, {
      get: (_, key) => key === "getElementById" ? id => id === "r_name" ? field : nothing : nothing,
    });
    wireHistoryAndTools();
    wireItemAndRoomInputs();
    field.value = roomName(key);
    const saved = structuredClone(S.roomMeta[key]);
    field.dispatchEvent(new Event("focus"));
    field.dispatchEvent(new Event("blur"));
    assert.deepEqual(S.roomMeta[key], saved);
    field.dispatchEvent(new Event("focus"));
    field.dispatchEvent(new Event("input"));
    field.dispatchEvent(new Event("blur"));
    assert.equal(S.roomMeta[key].sampleName, undefined);
    assert.equal(S.roomMeta[key].name, field.value);
  } finally {
    globalThis.document = document;
    S.sel = selection;
  }
});

test("AM records display in the current language without migrating last or overwriting custom names", async () => {
  await setLang("he");
  defaultApartment();
  const key = Object.keys(S.roomMeta).find(k => S.roomMeta[k].sampleName.english === "Living Room");
  const meta = S.roomMeta[key];
  meta.sampleName.last = meta.name;
  const saved = JSON.stringify(meta);
  await setLang("en");
  assert.equal(roomName(key), "Living Room");
  assert.equal(JSON.stringify(meta), saved);
  meta.name = "My room";
  assert.equal(roomName(key), "My room");
  assert.ok(meta.sampleName);
});

test("an explicit rename to the displayed text pins it, including through room.details", async () => {
  await setLang("en");
  defaultApartment();
  const [first, second] = Object.keys(S.roomMeta);
  await setLang("he");
  const labels = [roomName(first), roomName(second)];
  setRoomName(S.roomMeta[first], labels[0]);
  roomDetailsCommand.apply({ params: { roomKey: second, changes: { name: labels[1] } } }, { state: S });
  await setLang("en");
  assert.deepEqual([roomName(first), roomName(second)], labels);
  for (const key of [first, second]) assert.equal(S.roomMeta[key].sampleName, undefined);
});

test("live sample names follow language, custom and legacy names stay put", async () => {
  await setLang("en");
  defaultApartment();
  const rooms = Object.values(S.roomMeta);
  const original = rooms.map(m => m.name);
  setRoomName(rooms[0], "My room");
  setRoomName(rooms[1], original[1]);
  S.roomMeta.old = { name: "Living Room", roomType: "living" };
  await setLang("he");
  assert.equal(rooms[0].name, "My room");
  assert.equal(S.roomMeta.old.name, "Living Room");
  assert.equal(rooms[1].name, original[1]);
  assert.equal(roomName("old"), "Living Room");
  for (const key of Object.keys(S.roomMeta).slice(2, -1)) assert.match(roomName(key), /[\u0590-\u05ff]/);
  assert.deepEqual(rooms.slice(1).map(m => m.name), original.slice(1));
  await setLang("en");
  assert.deepEqual(rooms.slice(1).map(m => m.name), original.slice(1));
});
test("every room of a generated plan keeps its own name", async () => {
  await setLang("he");
  for (const size of ["small", "large", "showcase"]) {
    const layout = generationPlan(size, true, S, 1, {}), names = Object.values(localRoomNames(layout));
    assert.equal(new Set(names).size, layout.rooms.length, size + ": " + names);
  }
  await setLang("en");
});
test("an area in Hebrew is written in Hebrew units and read back", async () => {
  await setLang("he"); const text = fmtAreaM2(15.21); await setLang("en");
  assert.equal(text, '15.21 מ"ר');
  assert.equal(parseAreaM2(text), 15.21);
  assert.equal(fmtAreaM2(15.21), "15.21 m²");
});

test("an agent's snapshot reports the role the plan really allows", t => {
  const before = S.workspace;
  t.after(() => { S.workspace = before; S.sharedViewOnly = false; });
  S.workspace = { ...before, role: "owner" };
  assert.equal(planSnapshot().workspace.role, "owner");
  S.sharedViewOnly = true;
  assert.equal(planSnapshot().workspace.role, "viewer");
});
