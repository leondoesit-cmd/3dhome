/* Restores Three's render state when a nested post pass throws. */
const savedPassState = {};

function restorePlannerPass(renderer, scene, camera, rendererUtils, state) {
  rendererUtils.restoreRendererAndSceneState(renderer, scene, savedPassState);
  renderer.xr.enabled = state.xr;
  renderer.opaque = state.opaque;
  renderer.transparent = state.transparent;
  renderer.contextNode = state.contextNode;
  renderer._callDepth = state.callDepth;
  renderer._currentRenderContext = state.renderContext;
  renderer._currentRenderObjectFunction = state.renderObject;
  renderer._handleObjectFunction = state.handleObject;
  renderer._nodes.nodeFrame.renderId = state.renderId;
  camera.view = state.view;
  camera.aspect = state.aspect;
  camera.updateProjectionMatrix();
}

export function renderPlannerFrame(renderer, scene, camera, rendererUtils, usePost, draw, drawDirect, fail) {
  let state;
  if (usePost) {
    rendererUtils.saveRendererAndSceneState(renderer, scene, savedPassState);
    // Three restores this state at the end of its render functions, so an
    // exception in AO/TRAA or the nested scene pass can leave a target bound,
    // the camera jittered and the renderer partway through a render tree.
    state = {
      xr: renderer.xr.enabled, opaque: renderer.opaque, transparent: renderer.transparent,
      contextNode: renderer.contextNode, callDepth: renderer._callDepth,
      renderContext: renderer._currentRenderContext, renderObject: renderer._currentRenderObjectFunction,
      handleObject: renderer._handleObjectFunction, renderId: renderer._nodes.nodeFrame.renderId,
      view: camera.view && { ...camera.view }, aspect: camera.aspect,
    };
  }
  try {
    draw();
    return true;
  } catch (error) {
    if (state) {
      try {
        restorePlannerPass(renderer, scene, camera, rendererUtils, state);
        drawDirect(error);
        return true;
      } catch (fallbackError) {
        fail(fallbackError);
        return false;
      }
    }
    fail(error);
    return false;
  }
}

export function watchPlannerDevice(renderer, fail) {
  const onDeviceLost = renderer.onDeviceLost;
  renderer.onDeviceLost = function (info) {
    try { onDeviceLost.call(this, info); }
    finally { fail(); }
  };
}
