import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";
import { installCadWorkerBootstrap } from "../js/cad_worker.js";
import { createCadWorkerClient } from "../js/core/cad_worker_client.js";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";

const [
  finishPreviewCaptionSource,
  exactFinishPreviewBodySource,
  queueExactFeaturePreviewSource,
  finishPreviewUsesWorkerSource,
  showFinishCatchUpSource,
  sameFinishPreviewTargetSource,
  finishPreviewHistorySignatureSource,
  adoptExactFinishPreviewSource,
  finishPreviewIsLiveSource,
  clearFeaturePreviewSource,
] = modelerFunctionTexts([
  "finishPreviewCaption",
  "exactFinishPreviewBody",
  "queueExactFeaturePreview",
  "finishPreviewUsesWorker",
  "showFinishCatchUp",
  "sameFinishPreviewTarget",
  "finishPreviewHistorySignature",
  "adoptExactFinishPreview",
  "finishPreviewIsLive",
  "clearFeaturePreview",
]);


test("the catching-up caption selects Hebrew only for Hebrew and falls back to English", () => {
  const captions = { catchingUp: ["התצוגה מתעדכנת", "Catching up…"] };
  const makeCaption = new Function("getLang", "finishPreviewText",
    finishPreviewCaptionSource + "\nreturn finishPreviewCaption;");
  for (const [lang, expected] of [["he", captions.catchingUp[0]], ["en", "Catching up…"], ["fr", "Catching up…"]]) {
    assert.equal(makeCaption(() => lang, captions)("catchingUp"), expected);
  }
});

function virtualClock() {
  let now = 0, nextId = 0;
  const timers = new Map();
  function setTimer(run, delay) {
    const id = ++nextId;
    timers.set(id, { run, at: now + delay });
    return id;
  }
  async function advanceTo(time) {
    await settle();
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > time) break;
      const [id, timer] = next;
      now = timer.at;
      timers.delete(id);
      timer.run();
      await settle();
    }
    now = time;
  }
  return { setTimer, clearTimer: id => timers.delete(id), advanceTo };
}

function finishFixture({ failedRadii = [], delayedMeshes = new Map() } = {}) {
  const clock = virtualClock();
  const jobs = [], cancelled = [], rendered = [], warnings = [];
  let starts = 0;
  const client = createCadWorkerClient(() => {
    starts++;
    let terminated = false;
    const worker = {
      postMessage: data => queueMicrotask(() => { if (!terminated) scope.onmessage({ data }); }),
      terminate: () => { terminated = true; },
    };
    const scope = {
      postMessage: data => queueMicrotask(() => { if (!terminated) worker.onmessage({ data }); }),
    };
    installCadWorkerBootstrap(scope, async () => ({
      createCadWorkerExecutor: () => async (request, progress, { signal }) => {
        if (request.kind !== "finish") {
          if (request.delay) await new Promise(resolve => clock.setTimer(resolve, request.delay));
          return { ok: true };
        }
        const { radius } = request.params;
        jobs.push(radius);
        progress({ stage: "start" });
        await new Promise(resolve => clock.setTimer(resolve, 145));
        if (signal.aborted) cancelled.push(radius);
        signal.throwIfAborted();
        if (failedRadii.includes(radius)) throw Error("Radius refused");
        return { body: { radius, topology: [] } };
      },
    }));
    return worker;
  }, { setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  const attributes = new Map();
  const badge = {
    classList: { add() {}, remove() {}, toggle() {} },
    style: { removeProperty(name) { delete this[name]; } },
    setAttribute: (key, value) => attributes.set(key, value),
    getAttribute: key => attributes.get(key),
  };
  const form = {};
  const E = { def: { features: [], sketches: [] }, authoring: { featurePreviewState: form } };
  const bindings = {
    E, finishPreviewRequests: new WeakMap(), finishPreviewSessions: new WeakMap(),
    finishPreviewCaption: () => "Catching up…", t: key => key,
    cancelCadWorkerWork: scope => client.cancel(scope), cutTargetFeatureId: () => "head",
    isCanonicalAuthoring: () => true, cadWorkerAvailable: () => true,
    finishInCadWorker: async (_doc, _head, type, operation, { coalesceKey, onProgress }) =>
      (await client.request({ kind: "finish", type, params: operation.params, coalesceKey }, { scope: "finish", onProgress })).body,
    shapeToMeshData: async ({ radius }) => {
      await delayedMeshes.get(radius);
      return { radius, positions: [0, 0, 0] };
    },
    cloneData: structuredClone, disposeBrep() {}, syncContextActions() {},
    refreshLivePreview() {},
    renderPreview() {
      const part = E.authoring.previewParts[0];
      rendered.push({ radius: part.meshData?.radius, proof: part.verifiedProof?.token,
        status: E.authoring.finishPreviewStatus, badge: badge.getAttribute("data-preview-state") });
    },
    console: { warn: (...args) => warnings.push(args) },
    finishRefusal: () => null, modelLengthUnit: () => "cm", activeFilletParams: () => null,
    cancelAnimationFrame() {}, setTimeout: clock.setTimer, clearTimeout: clock.clearTimer,
  };
  const functions = [exactFinishPreviewBodySource, queueExactFeaturePreviewSource, finishPreviewUsesWorkerSource, showFinishCatchUpSource, sameFinishPreviewTargetSource, finishPreviewHistorySignatureSource, adoptExactFinishPreviewSource, finishPreviewIsLiveSource, clearFeaturePreviewSource];
  const { queueExactFeaturePreview, clearFeaturePreview } = new Function(...Object.keys(bindings),
    functions.join("\n") + "\nreturn {queueExactFeaturePreview,clearFeaturePreview};")(...Object.values(bindings));
  function request(radius, target = "edge") {
    const previous = E.authoring.previewParts?.[0];
    const preview = { id: "body", exactOperations: [{ amount: radius, params: { radius }, targets: [target] }] };
    E.authoring.pendingExactPreview = preview;
    E.authoring.approxFinishPreview = [{ approximate: true }];
    E.authoring.previewParts = E.authoring.approxFinishPreview;
    queueExactFeaturePreview(preview, "fillet", badge, previous);
    return preview;
  }
  return { ...clock, E, badge, jobs, rendered, cancelled, warnings, request, client,
    starts: () => starts, close: () => clearFeaturePreview(false) };
}

test("a 20-step scrub publishes intermediate meshes but verifies only the last input", async t => {
  const f = finishFixture(), previews = [];
  for (let i = 0; i < 20; i++) {
    await f.advanceTo(i * 30);
    previews.push(f.request(i + 1));
  }
  await f.advanceTo(1100);
  t.diagnostic(`Worker starts ${f.starts()}, restarts ${f.starts() - 1}, jobs run ${f.jobs.length}`);
  assert.equal(f.starts(), 1);
  assert.deepEqual(f.jobs, [1, 5, 10, 15, 20]);
  assert.deepEqual(f.rendered, [
    ...[1, 5, 10, 15].map(radius => ({ radius, proof: undefined, status: "pending", badge: "catching-up" })),
    { radius: 20, proof: 20, status: "ready", badge: "exact" },
  ]);
  assert.ok(previews.slice(0, -1).every(preview => !preview.verifiedProof));
  assert.equal(previews.at(-1).verifiedProof.params.radius, 20);
  assert.deepEqual(f.cancelled, []);
});

test("a late tessellation cannot replace a newer exact preview", async () => {
  const delayed = Promise.withResolvers();
  const f = finishFixture({ delayedMeshes: new Map([[1, delayed.promise]]) });
  const first = f.request(1);
  await f.advanceTo(30);
  f.request(2);
  await f.advanceTo(300);
  assert.deepEqual(f.rendered.map(frame => frame.radius), [2]);
  const ready = f.E.authoring.previewParts[0];
  f.request(3, "other-edge"); // removes the currently displayed preview
  f.request(4);
  delayed.resolve();
  await f.advanceTo(310);
  assert.deepEqual(f.rendered.map(frame => frame.radius), [2]);
  assert.equal(first.verifiedProof, undefined);
  assert.equal(ready.verifiedProof.params.radius, 2);
  await f.advanceTo(650);
  assert.equal(f.E.authoring.finishPreviewStatus, "ready");
  assert.equal(f.E.authoring.previewParts[0].verifiedProof.params.radius, 4);
});

test("a refusal from an older radius is ignored while the latest is pending", async () => {
  const f = finishFixture({ failedRadii: [1] });
  f.request(1);
  await f.advanceTo(30);
  f.request(2);
  await f.advanceTo(160);
  assert.equal(f.E.authoring.finishPreviewStatus, "pending");
  assert.deepEqual(f.warnings, []);
  assert.deepEqual(f.rendered, []);
  await f.advanceTo(300);
  assert.equal(f.E.authoring.finishPreviewStatus, "ready");
});

test("a finish still queued behind a save is coalesced before it starts", async () => {
  const f = finishFixture();
  const save = f.client.request({ kind: "regenerate", delay: 250 }, { scope: "save" });
  f.request(1);
  await f.advanceTo(30);
  f.request(2);
  await f.advanceTo(450);
  assert.deepEqual(await save, { ok: true });
  assert.deepEqual(f.jobs, [2]);
  assert.deepEqual(f.rendered.map(frame => frame.radius), [2]);
  assert.equal(f.E.authoring.finishPreviewStatus, "ready");
});

test("a refusal from the latest radius clears the catching-up preview", async () => {
  const f = finishFixture({ failedRadii: [2] });
  f.request(1);
  await f.advanceTo(30);
  const latest = f.request(2);
  await f.advanceTo(160);
  assert.equal(f.badge.getAttribute("data-preview-state"), "catching-up");
  await f.advanceTo(300);
  assert.equal(f.badge.getAttribute("data-preview-state"), "error");
  assert.equal(f.E.authoring.finishPreviewStatus, "error");
  assert.equal(f.E.authoring.previewParts[0], latest);
  assert.equal(latest.verifiedProof, undefined);
});

test("closing the command cancels the active finish and drops its waiting input", async () => {
  const f = finishFixture();
  const first = f.request(1);
  await f.advanceTo(30);
  const latest = f.request(2);
  const save = f.client.request({ kind: "regenerate" }, { scope: "save" });
  f.close();
  await f.advanceTo(900);
  assert.deepEqual(await save, { ok: true });
  assert.deepEqual(f.cancelled, [1]);
  assert.deepEqual(f.jobs, [1]);
  assert.deepEqual(f.rendered, []);
  assert.equal(first.verifiedProof, undefined);
  assert.equal(latest.verifiedProof, undefined);
  assert.deepEqual(f.client.activity(), []);
  assert.equal(f.starts(), 1);
});
