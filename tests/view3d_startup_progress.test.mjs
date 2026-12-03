import test from "node:test";
import assert from "node:assert/strict";
import { createPlanner3DStartup } from "../js/view3d/startup_progress.js";

function startupHarness() {
  const nodes = new Map();
  const timers = new Map();
  let timerId = 0;
  const element = id => {
    if (!nodes.has(id)) {
      nodes.set(id, {
        hidden: false,
        style: {},
        classList: new Set(),
        setAttribute(key, value) { this[key] = value; },
      });
    }
    return nodes.get(id);
  };
  const startup = createPlanner3DStartup({
    element,
    schedule(callback) {
      timers.set(++timerId, callback);
      return timerId;
    },
    cancel(id) { timers.delete(id); },
  });
  const status = () => ({
    progress: element("v3dPrepProgress").value,
    percent: element("v3dPrepPercent").textContent,
    stage: element("v3dPrepStage")["data-i18n"],
    hidden: element("v3dPrep").hidden,
    slow: !element("v3dPrepSlow").hidden,
  });
  return {
    startup, element, status, timers,
    runTimers() {
      const pending = [...timers.values()];
      timers.clear();
      for (const callback of pending) callback();
    },
  };
}

test("3D startup advances by completed work and waits for the submitted frame", async () => {
  const { startup, status, timers, runTimers } = startupHarness();
  startup.start();
  assert.deepEqual(status(), { progress: 0, percent: "0%", stage: "prepare3dEngine", hidden: false, slow: false });
  startup.engineReady();
  assert.equal(status().progress, 25);
  assert.equal(status().stage, "prepare3dSetup");
  runTimers();
  assert.equal(status().slow, true);
  assert.equal(status().progress, 25, "a slow step holds its percentage");

  startup.graphicsReady();
  assert.equal(status().progress, 50);
  assert.equal(status().stage, "prepare3dScene");
  assert.equal(status().slow, false);
  startup.sceneBuilt();
  assert.equal(status().progress, 75);
  assert.equal(status().stage, "prepare3dFrame");
  const gpu = Promise.withResolvers();
  startup.frameSubmitted(gpu.promise);
  assert.equal(status().progress, 90);
  assert.equal(status().hidden, false);
  gpu.resolve();
  await gpu.promise;
  assert.deepEqual(status(), { progress: 100, percent: "100%", stage: "prepare3dReady", hidden: true, slow: false });
  assert.equal(timers.size, 0);
});

test("a scene can finish before graphics and a warmed pane keeps its indicator hidden", () => {
  const { startup, status } = startupHarness();
  startup.start();
  startup.engineReady();
  startup.sceneBuilt();
  assert.equal(startup.sceneReady, true);
  assert.equal(status().progress, 50);
  assert.equal(status().stage, "prepare3dGraphics");
  startup.graphicsReady();
  assert.equal(status().progress, 75);
  startup.frameSubmitted();
  assert.equal(status().hidden, true);
  startup.start();
  startup.sceneBuilt();
  startup.graphicsReady();
  startup.frameSubmitted();
  assert.equal(status().progress, 100);
  assert.equal(status().hidden, true);
});

test("failure replaces startup progress and cancels the slow hint", async () => {
  const { startup, element, status, timers } = startupHarness();
  startup.start();
  startup.engineReady();
  startup.graphicsReady();
  startup.sceneBuilt();
  const gpu = Promise.withResolvers();
  startup.frameSubmitted(gpu.promise);
  gpu.reject(new Error("device lost"));
  await assert.rejects(gpu.promise);
  assert.equal(startup.failed, true);
  assert.equal(status().hidden, true);
  assert.equal(status().progress, 90);
  assert.ok(element("view-3d").classList.has("v3d-unavailable"));
  assert.equal(element("nothree").style.display, "flex");
  assert.equal(element("v3dUnavailableMessage")["data-i18n"], "prepare3dFailed");
  assert.equal(timers.size, 0);
});
