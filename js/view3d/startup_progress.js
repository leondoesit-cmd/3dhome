/* Progress through the planner's 3D startup, including the offscreen warmup. */
import { t } from "../i18n.js";

const phases = {
  engine: [0, "prepare3dEngine"],
  setup: [25, "prepare3dSetup"],
  graphics: [50, "prepare3dGraphics"],
  scene: [50, "prepare3dScene"],
  firstFrame: [75, "prepare3dFrame"],
  presenting: [90, "prepare3dPresent"],
  ready: [100, "prepare3dReady"],
};
const slowStartupMs = 4000;
const startupElement = id => document.getElementById(id);

export function showPlannerUnavailable(key, element = startupElement) {
  element("view-3d")?.classList.add("v3d-unavailable");
  const message = element("v3dUnavailableMessage");
  if (message) {
    message.setAttribute("data-i18n", key);
    message.textContent = t(key);
  }
  const unavailable = element("nothree");
  if (unavailable) unavailable.style.display = "flex";
}

export function createPlanner3DStartup({
  element = startupElement,
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  let phase = "engine", graphicsReady = false, sceneReady = false, failed = false, timer;

  function update(next) {
    cancel(timer);
    phase = next;
    const [percent, key] = phases[phase];
    const panel = element("v3dPrep");
    if (panel) {
      const caption = element("v3dPrepStage");
      caption.setAttribute("data-i18n", key);
      caption.textContent = t(key);
      element("v3dPrepProgress").value = percent;
      element("v3dPrepPercent").textContent = percent + "%";
      const slow = element("v3dPrepSlow");
      slow.hidden = true;
      panel.hidden = phase === "ready";
      if (!panel.hidden) timer = schedule(() => { slow.hidden = false; }, slowStartupMs);
    }
  }

  function fail(key = "nothree") {
    if (phase === "ready" || failed) return false;
    failed = true;
    cancel(timer);
    const panel = element("v3dPrep");
    if (panel) panel.hidden = true;
    showPlannerUnavailable(key, element);
    return true;
  }

  return {
    get sceneReady() { return sceneReady; },
    get failed() { return failed; },
    get loading() { return phase !== "ready" && !failed; },
    start() { if (phase === "engine" && !failed) update("engine"); },
    engineReady() { if (phase === "engine" && !failed) update("setup"); },
    graphicsReady() {
      if (graphicsReady || failed) return;
      graphicsReady = true;
      update(sceneReady ? "firstFrame" : "scene");
    },
    sceneBuilt() {
      if (sceneReady || failed) return;
      sceneReady = true;
      update(graphicsReady ? "firstFrame" : "graphics");
    },
    frameSubmitted(work, onFailure = () => fail("prepare3dFailed")) {
      if (phase !== "firstFrame" || failed) return;
      if (!work) {
        update("ready");
        return;
      }
      update("presenting");
      work.then(() => { if (!failed) update("ready"); }, onFailure);
    },
    fail,
  };
}

export const plannerStartup = createPlanner3DStartup();

/** The notice of picture_watch.js: "late" (a frame is on its way), "empty"
    (nothing helped, with buttons) or null. */
export function showPictureNotice(state, element = startupElement) {
  const box = element("v3dPicture");
  if (!box) return;
  box.hidden = !state;
  if (!state) return;
  box.classList.toggle("is-empty", state === "empty");
  const text = element("v3dPictureText"), key = state === "empty" ? "view3d_empty" : "view3d_late";
  text.setAttribute("data-i18n", key);
  text.textContent = t(key);
}
