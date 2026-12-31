/* Mirror or quarter-turn the whole plan as one command. js/plan_transform.js
   holds the geometry; js/ui_plan_transform.js the dialog and the redraw. */
import { canEditPlan, S } from "../state.js";
import { ensureFloors } from "../floors.js";
import { wallDimSide } from "../geometry.js";
import { PLAN_OPS, keepMeasuredFaces, planIsometry, sceneBox, transformScene, transformView } from "../plan_transform.js";

const clone = (v) => JSON.parse(JSON.stringify(v));

/* The compass and the site picture are settings of the drawing, outside the
   undo snapshots, so their values are noted in the workspace, which is inside
   every snapshot. Returns the note as text. */
export function noteCompass() {
  const { groundRot, offX, offZ } = S.site || {};
  S.workspace.compass = { north: S.northAngle || 0, groundRot: groundRot || 0, offX: offX || 0, offZ: offZ || 0 };
  return JSON.stringify(S.workspace.compass);
}
const otherStoreys = (all) => (all ? ensureFloors().filter((f) => f.id !== S.workspace.activeFloor && f.scene) : []);
const boxOf = (all) => sceneBox([S, ...otherStoreys(all).map((f) => f.scene)]);

export const planTransformCommand = Object.freeze({
  id: "document.transform_plan",
  failureCodes: Object.freeze(["INVALID_ENVIRONMENT", "INVALID_TRANSFORM", "VIEW_ONLY", "PROTECTED_STRUCTURE", "EMPTY_PLAN"]),
  prepare(params, env) {
    if (!env || env.state !== S) return { ok: false, reason: "INVALID_ENVIRONMENT" };
    const op = params && params.op, allStoreys = params?.allStoreys !== false, north = params?.north !== false;
    if (!PLAN_OPS.includes(op)) return { ok: false, reason: "INVALID_TRANSFORM" };
    if (!canEditPlan()) return { ok: false, reason: "VIEW_ONLY" };
    if (S.lockStruct) return { ok: false, reason: "PROTECTED_STRUCTURE" };
    if (!boxOf(allStoreys)) return { ok: false, reason: "EMPTY_PLAN" };
    return { ok: true, plan: { command: "document.transform_plan", params: { op, allStoreys, north } } };
  },
  apply(plan) {
    const { op, allStoreys, north } = plan.params, ws = S.workspace;
    const others = otherStoreys(allStoreys), T = planIsometry(op, boxOf(allStoreys));
    // "Auto" reads the measured face off the drawing; where a mirrored drawing
    // reads differently (a tie), the wall keeps the face it is measured on.
    const sides = T.mirror ? S.walls.map((w) => (w.dimSide === undefined ? wallDimSide(w) : 0)) : [];
    transformScene(S, T, { north });
    keepMeasuredFaces(S.walls, sides, wallDimSide);
    (ws.constraints || []).forEach((c) => {
      if (c.type === "wallAngle" && Number.isFinite(c.value)) c.value = T.bearing(c.value);
      else if (T.swap && (c.type === "alignX" || c.type === "alignZ")) c.type = c.type === "alignX" ? "alignZ" : "alignX";
    });
    // undo shares a storey's stored scene, so it is replaced and never edited
    others.forEach((f) => { f.scene = transformScene(clone(f.scene), T, { north }); });
    // the saved views of the storeys that moved go on looking at the same things
    const moved = new Set([ws.activeFloor, ...others.map((f) => f.id)]);
    if (Array.isArray(ws.cameraViews)) ws.cameraViews = ws.cameraViews.map((v) => (!v.floor || moved.has(v.floor) ? transformView(v, T) : v));
    noteCompass();
    return { ok: true, created: [], changed: S.walls.map((w) => ({ kind: "wall", id: w.id })), effects: { dirty3D: true, refreshTree: true, refreshInspector: true } };
  },
});
