import assert from "node:assert/strict";
import test from "node:test";
import { renderPlannerFrame, watchPlannerDevice } from "../js/view3d/render_recovery.js";

function setupFrame() {
  const renderer = {
    xr: { enabled: true }, opaque: true, transparent: true, contextNode: {},
    _callDepth: 0, _currentRenderContext: null, _currentRenderObjectFunction: null,
    _handleObjectFunction: null, _nodes: { nodeFrame: { renderId: 17 } }, target: null,
  };
  const scene = { background: {} };
  const camera = { view: null, aspect: 1.5, updateProjectionMatrix() { this.projectionUpdated = true; } };
  const rendererUtils = {
    saveRendererAndSceneState(r, s, saved) { saved.target = r.target; saved.background = s.background; },
    restoreRendererAndSceneState(r, s, saved) { r.target = saved.target; s.background = saved.background; },
  };
  return { renderer, scene, camera, rendererUtils };
}

test("a broken nested post pass restores the screen target and camera before drawing directly", () => {
  const { renderer, scene, camera, rendererUtils } = setupFrame();
  const background = scene.background, context = renderer.contextNode;
  const error = new Error("post pass failed");
  let directDraws = 0;
  const drawn = renderPlannerFrame(renderer, scene, camera, rendererUtils, true, () => {
    renderer.target = {};
    renderer.xr.enabled = false;
    renderer.contextNode = {};
    renderer._callDepth = 2;
    renderer._nodes.nodeFrame.renderId = 18;
    scene.background = null;
    camera.aspect = 2;
    camera.view = { enabled: true };
    throw error;
  }, cause => {
    assert.equal(cause, error);
    assert.equal(renderer.target, null);
    assert.equal(renderer.xr.enabled, true);
    assert.equal(renderer.contextNode, context);
    assert.equal(renderer._callDepth, 0);
    assert.equal(renderer._nodes.nodeFrame.renderId, 17);
    assert.equal(scene.background, background);
    assert.equal(camera.view, null);
    assert.equal(camera.aspect, 1.5);
    assert.equal(camera.projectionUpdated, true);
    directDraws++;
  }, assert.fail);
  assert.equal(drawn, true);
  assert.equal(directDraws, 1);
});

test("a failed direct render reports failure without counting a submitted frame", () => {
  const { renderer, scene, camera, rendererUtils } = setupFrame();
  const error = new Error("direct render failed"), errors = [];
  const drawn = renderPlannerFrame(renderer, scene, camera, rendererUtils, true, () => {
    throw new Error("post pass failed");
  }, () => { throw error; }, cause => errors.push(cause));
  assert.equal(drawn, false);
  assert.deepEqual(errors, [error]);
});

test("device loss still runs Three's own callback before reporting the unavailable view", () => {
  const info = { api: "WebGPU", reason: "unknown" }, events = [];
  const renderer = { onDeviceLost(cause) { this.lost = true; events.push(cause); } };
  watchPlannerDevice(renderer, () => events.push(renderer.lost));
  renderer.onDeviceLost(info);
  assert.deepEqual(events, [info, true]);
});
