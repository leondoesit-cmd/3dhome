// Section properties of everything one plane cuts, with the cut outline, its
// centroid and its axes drawn in the view.
import { ANALYSIS_COLORS } from "../core/analysis_colors.js";
import { axisNormal, sectionFrame } from "../core/evaluate_document.js";
import { E } from "../modeler.js";
import { btn } from "./editor_dom.js";
import { showMarks } from "./evaluate_overlay.js";
import { evaluationDeflection, evaluationDocument, isExploded, lengthInput, lengthText, lengthValue, noteLine, numberField, openEvaluateTool, powerText, resolvedBodies, resultRow, runEvaluate, scopeField, scopedBodies, selectField, selectedFaceFrame } from "./evaluate_session.js";
import { evalText } from "./evaluate_strings.js";
import { assemblyBounds, defBounds } from "./library_store.js";
import { modelLengthUnit } from "./sketch_workflow.js";

const middle = (axis) => { const b = (E.docType === "assembly" ? assemblyBounds() : defBounds(E.def)) || {}; return ((b[axis + "0"] || 0) + (b[axis + "1"] || 0)) / 2; };
export const planePoint = (frame, p) => ({ x: frame.origin[0] + frame.u[0] * p.u + frame.v[0] * p.v, y: frame.origin[1] + frame.u[1] * p.u + frame.v[1] * p.v, z: frame.origin[2] + frame.u[2] * p.u + frame.v[2] * p.v });

/* The rows of the result card, in the document's units. */
export function sectionRows(s, frame) {
  const c = planePoint(frame, s.centroid), pair = (a, b, power) => powerText(a, power) + " / " + powerText(b, power);
  return [
    [evalText("area"), powerText(s.area, 2)], [evalText("perimeter"), lengthText(s.perimeter)], [evalText("centroid"), [c.x, c.y, c.z].map((v) => lengthText(Math.abs(v) < 1e-9 ? 0 : v)).join(", ")],
    [evalText("ix"), powerText(s.ix, 4)], [evalText("iy"), powerText(s.iy, 4)], [evalText("ixy"), powerText(Math.abs(s.ixy) < 1e-9 * (s.ix + s.iy) ? 0 : s.ixy, 4)],
    [evalText("i1"), powerText(s.i1, 4)], [evalText("i2"), powerText(s.i2, 4)], [evalText("angle"), Number(s.angle.toFixed(2)) + "°"],
    [evalText("radii"), lengthText(s.rx) + " / " + lengthText(s.ry)], [evalText("sx"), pair(s.sxTop, s.sxBottom, 3)], [evalText("sy"), pair(s.syLeft, s.syRight, 3)],
    ...(s.torsion ? [[evalText("torsion"), powerText(s.torsion.j, 4, 3)]] : []), [evalText("islands"), s.regionCount + " / " + s.holeCount],
  ];
}

export function openSectionProperties() {
  const tool = openEvaluateTool("sectionprops"); if (!tool) return;
  const { body } = tool, { bodies } = evaluationDocument();
  if (!bodies.length) { noteLine(body, evalText("noBodies")); return; }
  const view = E.section?.enabled, start = view ? "view" : selectedFaceFrame() ? "face" : "y";
  const scope = scopeField(body, bodies);
  const plane = selectField(body, evalText("plane"), [["x", evalText("axisX")], ["y", evalText("axisY")], ["z", evalText("axisZ")], ["view", evalText("currentView")], ["face", evalText("fromFace")]], start);
  const offset = numberField(body, evalText("offset", { unit: modelLengthUnit() }), lengthInput(middle("y")));
  const sync = () => { const axis = "xyz".includes(plane.value) && plane.value; offset.closest("label").hidden = !axis; if (axis) offset.value = lengthInput(middle(axis)); };
  plane.addEventListener("change", sync); sync();
  body.append(tool.status, tool.result);
  if (isExploded()) noteLine(body, evalText("exploded"));

  const frame = () => {
    if (plane.value === "face") { const face = selectedFaceFrame(); if (!face) throw new RangeError(evalText("needFlat")); return { ...sectionFrame(face.origin, face.normal), face: true }; }
    const axis = plane.value === "view" ? E.section?.axis || "x" : plane.value, at = plane.value === "view" ? Number(E.section?.offset) || 0 : lengthValue(offset);
    if (!Number.isFinite(at)) throw new RangeError(evalText("badNumber"));
    const normal = axisNormal(axis); return sectionFrame(normal.map((v) => v * at), normal);
  };
  tool.actions.appendChild(btn('<i class="ph ph-play"></i> ' + evalText("run"), () => {
    let cut; try { cut = frame(); } catch (error) { if (!(error instanceof RangeError)) throw error; tool.status.textContent = error.message; return; }
    // A cut exactly on a face is ambiguous; just inside the body it is not.
    if (cut.face) cut.origin = cut.origin.map((v, k) => v - cut.normal[k] * 1e-5);
    runEvaluate(tool, async () => {
      const now = evaluationDocument();
      return { kind: "plane-section", sources: now.sources, bodies: await resolvedBodies(scopedBodies(now.bodies, scope)), frame: cut, deflection: evaluationDeflection() };
    }, ({ section, open }) => {
      if (!section) { noteLine(tool.result, evalText("noCut")); return; }
      const rows = sectionRows(section, cut), name = plane.selectedOptions[0].textContent + ("xyz".includes(plane.value) ? " · " + lengthText(lengthValue(offset)) : "");
      rows.forEach(([label, value]) => resultRow(tool.result, label, value));
      noteLine(tool.result, evalText("axesNote")); noteLine(tool.result, evalText(section.exact ? "exact" : "approximate"));
      if (open) noteLine(tool.result, evalText("openMesh"));
      if (section.torsionUnresolved) noteLine(tool.result, evalText("torsionThin"));
      const copy = btn('<i class="ph ph-copy"></i> ' + evalText("copy"), () => navigator.clipboard?.writeText([name, ...rows.map((row) => row.join("\t"))].join("\n")).then(() => { tool.status.textContent = evalText("copied"); }, () => {}));
      tool.result.appendChild(copy); drawCut(section, cut);
    });
  }));
}

function drawCut(section, frame) {
  const at = (p) => planePoint(frame, p), { centroid: c, reach } = section, arm = Math.max(reach.left, reach.right, reach.top, reach.bottom) * 1.15;
  const outline = section.loops.flatMap((region) => [region.outer, ...region.holes]).map((loop) => ({ points: loop.map(at), closed: true, color: ANALYSIS_COLORS.line }));
  showMarks({ lines: [...outline, { points: [at(c), at({ u: c.u + arm, v: c.v })], color: ANALYSIS_COLORS.bad }, { points: [at(c), at({ u: c.u, v: c.v + arm * 0.6 })], color: ANALYSIS_COLORS.good }], dots: [{ point: at(c), color: ANALYSIS_COLORS.line }] });
}
