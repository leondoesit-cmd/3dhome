// Minimum distance between two bodies, faces or reference meshes: two clicks,
// one line in the view, and the gap along X, Y and Z.
import { ANALYSIS_COLORS } from "../core/analysis_colors.js";
import { facingTriangles } from "../core/flat_faces.js";
import { resolveComponentPath } from "../core/assembly_structure.js";
import { displayFaceTriangles, highlightIdsFor } from "../modeler_mesh_geometry.js";
import { btn, el } from "./editor_dom.js";
import { showMarks } from "./evaluate_overlay.js";
import { authoredBox, bodyOfHit, evaluationDeflection, evaluationDocument, isExploded, lengthText, noteLine, openEvaluateTool, placedTriangles, resolvedBodies, resultRow, runEvaluate } from "./evaluate_session.js";
import { evalText } from "./evaluate_strings.js";
import { pickOwnerChain, resolveTopologyPick } from "./topology_pick.js";
import { referenceMeshHit } from "./reference_mesh_ui.js";

let lastMode = "bodies";

/* The clicked point and normal in the body's own space, whatever moved it. */
function clickInBody(hit, view) {
  const { group } = pickOwnerChain(hit.object, view.grp), normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld), point = hit.point.clone();
  if (group) { point.applyMatrix4(group.matrixWorld.clone().invert()); normal.transformDirection(group.matrixWorld.clone().invert()); }
  return { point: point.toArray(), normal: normal.toArray() };
}

/* What a click means: { body, request extras, label } or null. */
function pickSide(event, view, mode) {
  const found = resolveTopologyPick(event, view, { prefer: mode === "faces" ? "face" : "all" }) || {}, hits = found.hits || [];
  const solid = hits.find((hit) => hit.object?.isMesh && hit.object.userData.cadPart), mesh = referenceMeshHit(event, view, solid);
  const { bodies } = evaluationDocument();
  if (mesh) {
    const body = bodies.find((item) => item.meshId === mesh.entry.id); if (!body) return null;
    return { key: body.key + (mode === "faces" ? "#" + mesh.face : ""), bodyKey: body.key, extra: mode === "faces" ? { triangle: mesh.triangle } : {}, label: body.label + (mode === "faces" ? " · " + evalText("meshFace") : "") };
  }
  const body = solid && bodyOfHit(solid.object, bodies); if (!body) return null;
  if (mode !== "faces") return { key: body.key, bodyKey: body.key, extra: {}, label: body.label };
  // A body measured on its triangles has no faces the kernel could look up: the
  // picked face is the group of triangles the click landed in.
  if (body.kind !== "exact") {
    const prefix = body.path.slice(1).map((id) => id + "/").join(""), ids = highlightIdsFor(found.reference).map((id) => id.startsWith(prefix) ? id.slice(prefix.length) : id);
    const box = authoredBox(solid.object), face = box ? facingTriangles(box, solid.face.normal.toArray()) : displayFaceTriangles(solid.object, solid.faceIndex, ids, found.reference?.descriptor?.surface); if (!face) return { error: "faceUnknown" };
    const { group, partId } = pickOwnerChain(solid.object, view.grp);
    return { key: body.key + "#" + partId + ":" + Math.min(...face), bodyKey: body.key, extra: { positions: placedTriangles(solid.object, group, body.placement, new Set(face)), open: true }, label: body.label + " · " + evalText("oneFace") };
  }
  const reference = found.reference; if (reference?.kind !== "face") return null;
  // Inside a sub-assembly the pick is named and placed on its top component;
  // the body itself knows the face by its own id.
  const nested = body.path.length > 1, id = nested ? resolveComponentPath(found.component, reference.persistentId)?.localId : reference.persistentId;
  return { key: body.key + "#" + id, bodyKey: body.key, extra: { face: { persistentId: id, descriptor: nested ? null : reference.descriptor, near: clickInBody(solid, view) } }, label: body.label + " · " + String(reference.descriptor?.semantic || reference.semantic || evalText("oneFace")).replace(/[:_-]+/g, " ") };
}

export function openDistance(mode = lastMode) {
  lastMode = mode;
  const picks = [], tool = openEvaluateTool("distance", {
    pick(event, view) {
      const side = pickSide(event, view, mode);
      if (!side || side.error) { tool.status.textContent = evalText(side?.error || "nothing"); return; }
      if (picks.length === 2) picks.length = 0;
      if (picks.length && picks[0].key === side.key) { tool.status.textContent = evalText("same"); return; }
      picks.push(side); showMarks(); draw();
      tool.status.textContent = ""; tool.result.replaceChildren();
      if (picks.length === 2) measurePicks();
    },
    stale() { picks.length = 0; draw(); },
  });
  if (!tool) return;
  const hint = noteLine(tool.body, evalText(mode === "faces" ? "pickFaces" : "pickBodies")), sides = el("div", "md-evaluate-result");
  hint.className = "md-note"; tool.body.append(sides, tool.status, tool.result);
  if (isExploded()) noteLine(tool.body, evalText("exploded"));
  const draw = () => { sides.replaceChildren(); ["first", "second"].forEach((key, i) => resultRow(sides, evalText(key), picks[i]?.label || evalText("waiting"))); };
  draw();
  ["bodies", "faces"].forEach((key) => { const button = btn("", () => openDistance(key), key === mode ? "on" : ""); button.textContent = evalText(key); button.setAttribute("aria-pressed", key === mode); tool.actions.appendChild(button); });
  tool.actions.appendChild(btn('<i class="ph ph-arrow-counter-clockwise"></i> ' + evalText("reset"), () => openDistance(mode)));

  function measurePicks() {
    return runEvaluate(tool, async () => {
      const { sources, bodies } = evaluationDocument(), side = async (pick) => (await resolvedBodies([bodies.find((body) => body.key === pick.bodyKey)])).map((request) => ({ ...request, ...pick.extra }));
      return { kind: "body-distance", sources, deflection: evaluationDeflection(), a: await side(picks[0]), b: await side(picks[1]) };
    }, ({ distance, overlap, exact, pointA, pointB }) => {
      if (overlap) { noteLine(tool.result, evalText("overlapping")); return; }
      const row = resultRow(tool.result, evalText("result"), lengthText(distance, 7)); row.dataset.distance = distance;
      if (distance < 1e-7) noteLine(tool.result, evalText("touching"));
      else ["x", "y", "z"].forEach((axis) => resultRow(tool.result, "Δ" + axis.toUpperCase(), lengthText(Math.abs(pointB[axis] - pointA[axis]), 7)));
      noteLine(tool.result, evalText(exact ? "exact" : "approximate"));
      showMarks({ lines: [{ points: [pointA, pointB], color: ANALYSIS_COLORS.line }], dots: [pointA, pointB].map((point) => ({ point, color: ANALYSIS_COLORS.line })) });
    });
  }
}
