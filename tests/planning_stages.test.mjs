import test from "node:test";
import assert from "node:assert/strict";
import { normalizeStages, stageStartPlan, nextStage } from "../js/planning_stages.js";
import { normalizePlanningGuide } from "../js/planning_guide.js";
import { planningGuideCommand } from "../js/commands/planning_guide.js";
import { executeCommand } from "../js/commands/executor.js";

const defaults = {
  status: { site: "todo", structure: "todo", services: "todo", interior: "todo", present: "todo" },
  siteDocs: [],
  siteNote: "",
};

function fixture() {
  const state = {
    nodes: [{ x: 0, z: 0 }, { x: 300, z: 0 }],
    walls: [{ id: "w1", a: 0, b: 1 }],
    items: [{ id: "i1", x: 100, z: 100 }],
    openings: [{ id: "o1", wall: "w1", s: 100 }],
    roomMeta: { room: { hid: "r1", name: "Study", roomType: "office" } },
    idc: 2,
    workspace: { id: "p", activeFloor: "f1", floors: [{ id: "f1" }, { id: "f2" }],
      guidance: normalizePlanningGuide({ intention: "recreate", rooms: [{ id: "study", type: "office" }] }) },
  };
  let snapshot, commits = 0;
  const env = { state, version: { current: () => commits },
    history: { current: () => commits, begin: () => { snapshot = structuredClone(state); return {}; },
      commit: () => { commits++; }, abort: () => { Object.assign(state, snapshot); } },
    services: { detectRooms: () => [{ key: "room" }] } };
  const edit = (params) => executeCommand(planningGuideCommand, params, env);
  return { state, edit, commits: () => commits };
}

test("missing and malformed stage data gets ordered defaults", () => {
  for (const value of [null, undefined, 12, "junk", { status: null, siteDocs: "survey", siteNote: 42 }]) {
    const stages = normalizeStages(value);
    assert.deepEqual(stages, defaults);
    assert.deepEqual(Object.keys(stages.status), Object.keys(defaults.status));
  }
});

test("normalization keeps known statuses and filters and orders site documents", () => {
  const stages = normalizeStages({
    status: { present: "skipped", interior: true, services: "finished", structure: null, site: "done", unknown: "done" },
    siteDocs: ["consultants", "survey", "junk", "photos", "survey", null, "zoning"],
    siteNote: "  Site visit scheduled. \n",
    active: "interior",
  });
  assert.deepEqual(stages, {
    status: { ...defaults.status, site: "done", present: "skipped" },
    siteDocs: ["survey", "zoning", "photos", "consultants"],
    siteNote: "Site visit scheduled.",
  });
  assert.deepEqual(Object.keys(stages.status), Object.keys(defaults.status));
});

test("site notes are trimmed and capped at 2,000 characters", () => {
  assert.equal(normalizeStages({ siteNote: "  " + "x".repeat(2100) + "\n" }).siteNote, "x".repeat(2000));
  assert.equal(normalizeStages({ siteNote: "x".repeat(1999) + " text" }).siteNote, "x".repeat(1999));
});

test("version 1 guides load without stages and round-trip with stages", () => {
  assert.deepEqual(normalizePlanningGuide(null).stages, defaults);
  const legacy = normalizePlanningGuide({
    version: 1, enabled: true, intention: "design", rooms: [{ id: "study", type: "office" }],
  });
  assert.deepEqual(legacy.stages, defaults);
  assert.equal(legacy.version, 1);
  assert.equal(legacy.enabled, true);
  assert.equal(legacy.rooms[0].type, "office");

  const withStages = normalizePlanningGuide({ ...legacy, stages: {
    status: { site: "done", structure: "skipped" },
    siteDocs: ["photos", "survey"],
    siteNote: "x".repeat(1999) + " text",
  } });
  assert.deepEqual(normalizePlanningGuide(withStages), withStages);
});

test("stage start plans select the preset and apply the phase view in renovation", () => {
  const expected = [
    ["site", "build", "existing"],
    ["structure", "build", "all"],
    ["services", "services", "new"],
    ["interior", "furnish", "new"],
    ["present", "present", "new"],
  ];
  for (const [stage, preset, phaseView] of expected) {
    assert.deepEqual(stageStartPlan(stage, true), { stage, preset, phaseView });
    assert.deepEqual(stageStartPlan(stage, false), { stage, preset, phaseView: null });
  }
  assert.equal(stageStartPlan("unknown", true), null);
  assert.equal(stageStartPlan("toString", false), null);
});

test("next stage is the first normalized todo stage", () => {
  assert.equal(nextStage(defaults), "site");
  assert.equal(nextStage({ status: { site: "done", structure: "skipped", services: "junk" } }), "services");
  assert.equal(nextStage({ status: {
    site: "done", structure: "done", services: "done", interior: "done", present: "done",
  } }), "");
});

test("each stage edit changes only stage data and commits once", () => {
  const f = fixture();
  const edits = [
    [{ action: "stage", stage: "structure", status: "skipped" }, { status: { ...defaults.status, structure: "skipped" } }],
    [{ action: "site_doc", doc: "photos", checked: true }, { siteDocs: ["photos"] }],
    [{ action: "site_doc", doc: "survey", checked: true }, { siteDocs: ["survey", "photos"] }],
    [{ action: "site_doc", doc: "photos", checked: false }, { siteDocs: ["survey"] }],
    [{ action: "site_note", note: "  " + "x".repeat(2100) + "\n" }, { siteNote: "x".repeat(2000) }],
  ];
  const geometry = ["nodes", "walls", "items", "openings"].map((key) => [key, f.state[key]]);
  for (const [params, patch] of edits) {
    const expected = structuredClone(f.state);
    Object.assign(expected.workspace.guidance.stages, patch);
    const before = f.commits();
    assert.equal(f.edit(params).ok, true, params.action);
    assert.equal(f.commits(), before + 1, params.action);
    assert.deepEqual(f.state, expected);
    for (const [key, array] of geometry) assert.equal(f.state[key], array);
  }
});

test("invalid stage edits leave state and history untouched", () => {
  const f = fixture();
  const before = structuredClone(f.state);
  const invalid = [
    [{ action: "stage", stage: "unknown", status: "done" }, "INVALID_STAGE"],
    [{ action: "stage", stage: "site", status: "unknown" }, "INVALID_STAGE"],
    [{ action: "site_doc", doc: "unknown", checked: true }, "INVALID_SITE_DOC"],
    [{ action: "site_doc", doc: "survey" }, "INVALID_SITE_DOC"],
    [{ action: "site_doc", doc: "survey", checked: "false" }, "INVALID_SITE_DOC"],
    [{ action: "site_note", note: 42 }, "INVALID_SITE_NOTE"],
  ];
  for (const [params, reason] of invalid) {
    assert.deepEqual(f.edit(params), { ok: false, reason });
    assert.deepEqual(f.state, before);
    assert.equal(f.commits(), 0);
  }
});

test("viewers cannot edit stage data", () => {
  const f = fixture();
  f.state.workspace.role = "viewer";
  const before = structuredClone(f.state);
  for (const params of [
    { action: "stage", stage: "site", status: "done" },
    { action: "site_doc", doc: "survey", checked: true },
    { action: "site_note", note: "Survey received" },
  ]) {
    assert.deepEqual(f.edit(params), { ok: false, reason: "READ_ONLY" });
    assert.deepEqual(f.state, before);
    assert.equal(f.commits(), 0);
  }
});

test("the note cap never splits a character made of two UTF-16 units", () => {
  const note = normalizeStages({ siteNote: "a".repeat(1999) + "🏠🏠" }).siteNote;
  assert.equal(note, "a".repeat(1999) + "🏠");
});
