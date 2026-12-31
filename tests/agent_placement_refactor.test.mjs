import test from "node:test";
import assert from "node:assert/strict";
import { sendAgentChat } from "../js/agent_transport.js";

globalThis.window = {
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  location: { href: "http://localhost/" },
};
globalThis.CustomEvent = class {
  constructor(type, init) { this.type = type; Object.assign(this, init || {}); }
};
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.document = {
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  createElement: () => ({
    getContext: () => null, style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, appendChild() {},
  }),
  addEventListener() {}, body: { classList: { add() {}, remove() {} } },
};

const { S } = await import("../js/state.js");
const { executeAgentTool, installAgentBridge, runAgentTurn } = await import("../js/agent_runtime.js");

test("a snapshot joins projected room, wall and item pages without copying unrelated geometry", async () => {
  const saved = { nodes: S.nodes, walls: S.walls, items: S.items, roomMeta: S.roomMeta, sel: S.sel, openings: S.openings };
  let copies = 0;
  try {
    S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
    S.walls = S.nodes.map((_, a) => ({ id: 21 + a, a, b: (a + 1) % 4, thickness: 10 }));
    S.openings = [{ id: 30, wall: 22, type: "door" }];
    S.roomMeta = { "21,22,23,24": { name: "Kitchen" } };
    S.items = [4, 5, 6].map((id) => ({ id, type: "chair", x: 50 * id, z: 50, w: 40, d: 40,
      custom: { toJSON() { copies++; return { data: id }; } } }));
    S.sel = { kind: "item", ref: S.items[0] };
    const queries = [
      { kind: "rooms" }, { kind: "walls", ids: ["22"], fields: ["id", "code", "from"] },
      { kind: "items", ids: [4, "6"], limit: 1, fields: ["id", "code", "missing"] },
      { kind: "nodes", offset: 3, fields: ["id", "x"] },
      { kind: "openings", fields: ["wallId", "code"] },
    ];
    const snapshot = executeAgentTool("get_plan_snapshot", { queries });
    assert.deepEqual(snapshot.selection, { kind: "item", id: 4 });
    assert.equal(snapshot.counts.rooms, 1);
    const [rooms, walls, items, nodes, openings] = snapshot.results;
    assert.ok(snapshot.results.every((r) => r.documentVersion === snapshot.documentVersion));
    const room = rooms.objects[0];
    assert.deepEqual([room.name, room.type, room.areaCm2, room.wallIds], ["Kitchen", "kitchen", 120000, [21, 22, 23, 24]]);
    room.pts[0].x = 999;
    assert.notEqual(executeAgentTool("query_objects", { kind: "rooms", ids: [room.id] }).objects[0].pts[0].x, 999);
    assert.deepEqual(walls.objects, [{ id: 22, code: "W22", from: { x: 400, z: 0 } }]);
    assert.deepEqual(nodes.objects, [{ id: 3, x: 0 }]);
    assert.deepEqual(openings.objects, [{ wallId: 22, code: "D30" }]);
    assert.deepEqual(items.objects, [{ id: 4, code: "F4" }]);
    assert.deepEqual([items.total, items.nextOffset, items.truncated], [2, 1, true]);
    const next = executeAgentTool("query_objects", { ...queries[2], offset: items.nextOffset });
    assert.deepEqual([next.objects, next.nextOffset], [[{ id: 6, code: "F6" }], null]);
    const program = await executeAgentTool("run_program", {
      code: "const s = await tools.get_plan_snapshot(args); return s.results.map(r => r.total)", args: { queries },
    });
    assert.deepEqual(program.value, [1, 1, 2, 4, 1]);
    assert.equal(copies, 0);
    const full = executeAgentTool("query_objects", { kind: "items", ids: [5] });
    assert.deepEqual(full.objects[0].custom, { data: 5 });
    assert.equal(copies, 1);
    assert.equal(executeAgentTool("get_plan_snapshot", { queries: [...queries, null] }).queryIndex, 5);
    assert.equal(executeAgentTool("get_plan_snapshot", { queries: Array(9).fill(queries[0]) }).ok, false);
    assert.equal(executeAgentTool("query_objects", { kind: "items", fields: [] }).reason, "INVALID_FIELDS");
  } finally { Object.assign(S, saved); }
});

test("AI cannot commit a new floor item inside another piece; a batch with a late collision rolls back", async () => {
  const { executePlannerProposal } = await import("../js/interaction/wall_edit.js");
  const before = structuredClone(S.items);
  try {
    S.items = [{ id: 801, type: "desk", x: 100, z: 100, w: 120, d: 60, h: 75, rot: 0 }];
    const preview = x => executeAgentTool("preview_model_command",
      { commandId: "item.place", params: { type: "chair", x, z: 100, rot: 0 } });
    const clear = preview(300), clash = preview(100);
    assert.ok(clear.ok);
    if (clash.ok) {
      const result = executePlannerProposal({ commands: [clear, clash] }, { ai: true });
      assert.equal(result.ok, false, "collision must refuse the transaction");
    }
    assert.deepEqual(S.items.map(it => it.id), [801]);
  } finally { S.items = before; }
});

function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

function modelReply(message) {
  return response({ choices: [{ message }] });
}

function moveCall(id, itemId, x) {
  return {
    id,
    type: "function",
    function: {
      name: "preview_model_command",
      arguments: JSON.stringify({ commandId: "item.move", params: { itemId, x } }),
    },
  };
}

test("server HTTP 504 is classified as a timeout rather than a generic failure", async () => {
  await assert.rejects(
    sendAgentChat(
      { provider: "server" },
      [{ role: "user", content: "move it" }],
      [],
      { fetch: async () => response({ error: "Agent request timed out" }, 504) },
    ),
    (error) => error && error.name === "TimeoutError" && error.message === "AGENT_REQUEST_TIMEOUT",
  );
});

test("preview_item_snap resolves late live items and returns one normalized proposal to every tool host", async () => {
  const previousItems = S.items;
  const previousModelContext = globalThis.document.modelContext;
  try {
    S.items = Array.from({ length: 90 }, (_, index) => ({
      id: 10_000 + index,
      type: "chair",
      x: 1000 + index * 100,
      z: 2000,
      w: 50,
      d: 50,
      h: 90,
      rot: 0,
    }));
    const target = S.items[89];
    const args = { itemId: target.id, face: "west" };
    const direct = executeAgentTool("preview_item_snap", args);

    assert.equal(direct.ok, true);
    assert.equal(direct.commandId, "item.move");
    assert.equal(direct.plan.params.itemId, target.id);
    assert.equal("moves" in direct, false, "raw resolver moves must not escape the tool adapter");

    const registered = new Map();
    globalThis.document.modelContext = {
      registerTool(definition, callback) { registered.set(definition.name, callback); },
    };
    installAgentBridge();
    const { proposalId, ...webMcp } = await registered.get("modelforge_preview_item_snap")(args);
    assert.match(proposalId, /^proposal-/, "an outside caller can wait for the answer");
    assert.deepEqual(webMcp, direct, "in-app and WebMCP callers receive the same proposal envelope");

    let modelCall = 0;
    const turn = await runAgentTurn(
      { provider: "openai", endpoint: "https://model.invalid/v1", model: "test", fullContext: true },
      [{ role: "user", content: "face the last chair west" }],
      { fetch: async () => modelCall++ === 0
        ? modelReply({ role: "assistant", content: "", tool_calls: [{
          id: "late-snap", type: "function",
          function: { name: "preview_item_snap", arguments: JSON.stringify(args) },
        }] })
        : modelReply({ role: "assistant", content: JSON.stringify({ mode: "propose", message: "", confidence: 1 }) }) },
    );
    assert.equal(turn.proposal.commandId, "item.move");
    assert.equal(turn.proposal.plan.params.itemId, target.id,
      "turn-start context truncation must not limit tool execution");
  } finally {
    S.items = previousItems;
    if (previousModelContext === undefined) delete globalThis.document.modelContext;
    else globalThis.document.modelContext = previousModelContext;
  }
});

test("a failed preview preserves the ready subset and labels the proposal incomplete", async () => {
  const previousItems = S.items;
  try {
    S.items = [
      { id: 20_001, type: "chair", x: 1000, z: 1000, w: 50, d: 50, h: 90, rot: 0 },
      { id: 20_002, type: "table", x: 1400, z: 1000, w: 100, d: 70, h: 75, rot: 0 },
    ];
    let call = 0;
    const fake = async () => call++ === 0
      ? modelReply({ role: "assistant", content: "", tool_calls: [
        moveCall("ready-a", 20_001, 1100),
        moveCall("missing", 99_999, 1200),
        moveCall("ready-b", 20_002, 1500),
      ] })
      : modelReply({ role: "assistant", content: JSON.stringify({ mode: "propose", message: "", confidence: 1 }) });

    const turn = await runAgentTurn(
      { provider: "openai", endpoint: "https://model.invalid/v1", model: "test", fullContext: true },
      [{ role: "user", content: "move the chair and table" }],
      { fetch: fake },
    );

    assert.equal(turn.proposal.commandId, "batch");
    assert.equal(turn.proposal.commands.length, 2);
    assert.equal(turn.proposal.incomplete, true);
    assert.deepEqual(turn.proposal.failures, [
      { callId: "missing", name: "preview_model_command", reason: "ITEM_SOURCE_NOT_FOUND" },
    ]);
  } finally {
    S.items = previousItems;
  }
});

test("choice overflow is capped at A-D and explicitly reported", async () => {
  const previousItems = S.items;
  try {
    S.items = [{ id: 30_001, type: "chair", x: 3000, z: 3000, w: 50, d: 50, h: 90, rot: 0 }];
    let call = 0;
    const fake = async () => call++ === 0
      ? modelReply({ role: "assistant", content: "", tool_calls: [0, 1, 2, 3, 4].map((index) =>
        moveCall("choice-" + index, 30_001, 3100 + index * 100)) })
      : modelReply({ role: "assistant", content: JSON.stringify({ mode: "propose", message: "", confidence: 1 }) });

    const turn = await runAgentTurn(
      { provider: "openai", endpoint: "https://model.invalid/v1", model: "test", fullContext: true },
      [{ role: "user", content: "show alternatives" }],
      { fetch: fake },
    );

    assert.equal(turn.proposal.commandId, "choices");
    assert.equal(turn.proposal.choices.length, 4);
    assert.equal(turn.proposal.totalChoices, 5);
    assert.equal(turn.proposal.truncatedChoices, 1);
  } finally {
    S.items = previousItems;
  }
});
