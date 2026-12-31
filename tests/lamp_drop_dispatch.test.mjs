import assert from "node:assert/strict";
import test from "node:test";
import { canEditPlan } from "../js/state.js";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { hideGripChipFor } from "./helpers/grip_chip.mjs";
import { queueTextureRefresh, takeTextureRefresh } from "../js/view3d/rebuild_hold.js";

// Run the planner controller's actual release branch. The DOM, history and
// network callbacks are sinks here. A true dirty3D makes the animation loop
// retire the structure, even when the transform queue has already drained.
const pointerRelease = moduleFunctionTexts("js/interaction.js", ["finishPlanItemDrag", "finishCornerDrag", "endAction"]).join("\n");
const [finishDrop] = moduleFunctionTexts("js/view3d.js", ["finishItemDrop3D"]);
function release({ movedBoundary, hidden, physics, alreadyDirty = false, fixture = true, geometryChanged, dependentChanged, missedTexture, structureTexture, mepPending=false, moved=true } = {}) {
  const lamp = { id: 1, type: fixture ? "floorLamp" : "sofa" };
  const S = { action: "item", sel: { kind: "item", ref: lamp }, items: [lamp], nodes: [], dirty3D: alreadyDirty, mep3D:mepPending };
  const rider = {id:2, on:lamp.id};
  S.items.push(rider);
  const noop = () => {};
  const plan = { classList: { remove: noop } };
  const services = {
    S, canEditPlan, plan, hideGripChip: hideGripChipFor(plan),
    interactionLocals: { cancelLongPress: noop, stopAutoPan: noop },
    dropDragProxy: () => moved, endSnapSession: noop, touchPrecisionTrialOwns: () => false,
    finalizeItemPlacement: noop, fillProps: noop, render2DItemSelection: noop, syncStairVoids: () => false,
    settleGroupKeeps: () => [], broadcastItemDrag: noop, refreshTree: noop,
    syncStructureIfChanged: noop, cancelPending: noop, disarmHistoryGesture: noop, finishGestureSave: noop,
    itemCache: new Map([[1, { g: { fixture }, sig: "initial", missedTexture }], [2, {sig:"initial"}]]),
    itemSig: it => (it===rider ? dependentChanged : geometryChanged) ? "changed" : "initial",
    missingStructureTexture: structureTexture, builtContentBounds: { minx: 0, maxx: 100, minz: 0, maxz: 100 },
    contentBounds: () => ({ minx: 0, maxx: movedBoundary ? 140 : 100, minz: 0, maxz: 100 }),
    hiddenSets: () => ({ items: hidden ? { 1: true } : {} }), isPhysicsEnabled: () => !!physics,
    extTick: null, gameRendererLock: false, updateSeeThrough: noop,
  };
  new Function(...Object.keys(services), finishDrop + '\n' + pointerRelease + '\nendAction({ type: "pointerup" });')(...Object.values(services));
  assert.equal(S.action, null);
  assert.equal(S.mep3D, mepPending, "release preserves queued service geometry");
  return S.dirty3D;
}

test("a settled lamp release leaves the warm scene in place", () => {
  assert.equal(release({ moved: false, movedBoundary: true }), false, "a stationary press does not settle the scene");
  assert.equal(release(), false);
  assert.equal(release({ movedBoundary: true }), true, "sun camera and ground bounds changed");
  assert.equal(release({ hidden: true }), true, "the fixture left the visible scene");
  assert.equal(release({ physics: true }), true, "physics owns the transforms");
  assert.equal(release({ alreadyDirty: true }), true, "another pending structural edit still lands");
  assert.equal(release({ fixture: false }), false, "a sofa inside unchanged bounds keeps the cached scene");
  assert.equal(release({ geometryChanged: true }), true, "changes to the mesh inputs require a rebuild");
  assert.equal(release({ dependentChanged: true }), true, "an unselected rider changed shape after its move queue drained");
  assert.equal(release({ missedTexture: true }), false, "waiting for a bitmap does not make it ready");
  assert.equal(release({ structureTexture: true }), false);
});

test("a decoded texture is still consumed by the render loop after an incremental drop", () => {
  let refreshed = false;
  queueTextureRefresh(() => { refreshed = true; });
  assert.equal(takeTextureRefresh(true), false);
  assert.equal(release({fixture:false,missedTexture:true,mepPending:true}), false);
  assert.equal(takeTextureRefresh(false), true);
  assert.equal(refreshed, true);
  assert.equal(takeTextureRefresh(false), false);
});
