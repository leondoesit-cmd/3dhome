// Exact measurements for Evaluate: the distance between two placed solids, and
// the plane section of a solid with its area, centroid and second moments.
import { loadCadKernel } from "../cad_kernel.js";

const xyz = (p) => { const out = { x: p.X(), y: p.Y(), z: p.Z() }; p.delete?.(); return out; };

export async function exactBodyDistance(a, b) {
  const oc = a.oc || await loadCadKernel(), owned = [], keep = (v) => { owned.push(v); return v; };
  try {
    const query = keep(new oc.BRepExtrema_DistShapeShape_2(a.shape, b.shape, oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad, keep(new oc.Message_ProgressRange_1())));
    if (!query.IsDone() || query.NbSolution() < 1) throw new Error("The distance between the bodies could not be measured");
    let distance = query.Value(), overlap = query.InnerSolution();
    // Extrema sees faces; crossing solids report 0 without saying they share volume.
    if (!overlap && distance < 1e-6) {
      const common = keep(new oc.BRepAlgoAPI_Common_3(a.shape, b.shape, keep(new oc.Message_ProgressRange_1()))), props = keep(new oc.GProp_GProps_1());
      if (common.IsDone()) { const shape = keep(common.Shape()); if (!shape.IsNull()) { oc.BRepGProp.VolumeProperties_1(shape, props, true, false, false); overlap = Math.abs(props.Mass()) > 1e-9; } }
    }
    return { distance: overlap ? 0 : distance, overlap, pointA: xyz(query.PointOnShape1(1)), pointB: xyz(query.PointOnShape2(1)), exact: true };
  } finally { owned.reverse().forEach((v) => v.delete?.()); }
}

/* frame: { origin:[x,y,z], u, v, normal }. Loops come back in (u, v) with curved
   edges sampled finely for drawing; the numbers are integrated on the faces. */
export async function exactPlaneSection(brep, frame, samples = 72) {
  const oc = brep.oc || await loadCadKernel(), owned = [], keep = (v) => { owned.push(v); return v; };
  const [ox, oy, oz] = frame.origin, N = frame.normal, U = frame.u, V = frame.v;
  const plane2 = (p) => { const x = p.X() - ox, y = p.Y() - oy, z = p.Z() - oz; return { u: x * U[0] + y * U[1] + z * U[2], v: x * V[0] + y * V[1] + z * V[2] }; };
  try {
    const box = keep(new oc.Bnd_Box_1()); oc.BRepBndLib.Add(brep.shape, box, false);
    const lo = keep(box.CornerMin()), hi = keep(box.CornerMax()), reach = 2 * (Math.hypot(hi.X() - lo.X(), hi.Y() - lo.Y(), hi.Z() - lo.Z()) + Math.hypot((lo.X() + hi.X()) / 2 - ox, (lo.Y() + hi.Y()) / 2 - oy, (lo.Z() + hi.Z()) / 2 - oz) + 1);
    const axes = keep(new oc.gp_Ax3_3(keep(new oc.gp_Pnt_3(ox, oy, oz)), keep(new oc.gp_Dir_4(...N)), keep(new oc.gp_Dir_4(...U))));
    const face = keep(keep(new oc.BRepBuilderAPI_MakeFace_9(keep(new oc.gp_Pln_2(axes)), -reach, reach, -reach, reach)).Face());
    const common = keep(new oc.BRepAlgoAPI_Common_3(brep.shape, face, keep(new oc.Message_ProgressRange_1())));
    if (!common.IsDone()) throw new Error("The section could not be cut");
    const shape = keep(common.Shape()), total = { area: 0, length: 0, su: 0, sv: 0, uu: 0, vv: 0, uv: 0 }, loops = [];
    const Shape = oc.TopAbs_ShapeEnum;
    for (const faces = keep(new oc.TopExp_Explorer_2(shape, Shape.TopAbs_FACE, Shape.TopAbs_SHAPE)); faces.More(); faces.Next()) {
      const item = keep(oc.TopoDS.Face_1(keep(faces.Current()))), props = keep(new oc.GProp_GProps_1());
      oc.BRepGProp.SurfaceProperties_1(item, props, false, false);
      const area = Math.abs(props.Mass()), centre = keep(props.CentreOfMass()), c = plane2(centre), inertia = keep(props.MatrixOfInertia());
      // Inertia tensor about the centre of mass: ∫u²dA = V·I·V for a flat face (the normal term is zero).
      const form = (a, b) => { let sum = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) sum += a[i] * inertia.Value(i + 1, j + 1) * b[j]; return sum; };
      total.area += area; total.su += area * c.u; total.sv += area * c.v;
      total.uu += form(V, V) + area * c.u * c.u; total.vv += form(U, U) + area * c.v * c.v; total.uv += -form(U, V) + area * c.u * c.v;
      for (const wires = keep(new oc.TopExp_Explorer_2(item, Shape.TopAbs_WIRE, Shape.TopAbs_SHAPE)); wires.More(); wires.Next()) {
        const wire = keep(oc.TopoDS.Wire_1(keep(wires.Current()))), points = [], length = keep(new oc.GProp_GProps_1());
        oc.BRepGProp.LinearProperties(wire, length, false, false); total.length += length.Mass();
        for (const edges = keep(new oc.BRepTools_WireExplorer_3(wire, item)); edges.More(); edges.Next()) {
          const edge = keep(edges.Current()), curve = keep(new oc.BRepAdaptor_Curve_2(edge)), from = curve.FirstParameter(), to = curve.LastParameter();
          const n = curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line ? 1 : samples, reversed = edge.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
          for (let i = 0; i < n; i++) { const t = reversed ? 1 - i / n : i / n; points.push(plane2(keep(curve.Value(from + (to - from) * t)))); }
        }
        if (points.length > 2) loops.push(points);
      }
    }
    if (!(total.area > 0)) return { loops: [], integrals: null };
    const u = total.su / total.area, v = total.sv / total.area;
    return { loops, integrals: { area: total.area, length: total.length, u, v, uu: total.uu - total.area * u * u, vv: total.vv - total.area * v * v, uv: total.uv - total.area * u * v } };
  } finally { owned.reverse().forEach((value) => value.delete?.()); }
}

/* Add up the sections of several bodies, about their common centroid. */
export function combineIntegrals(list) {
  const items = list.filter(Boolean); if (!items.length) return null;
  const area = items.reduce((s, i) => s + i.area, 0), u = items.reduce((s, i) => s + i.area * i.u, 0) / area, v = items.reduce((s, i) => s + i.area * i.v, 0) / area;
  const sum = (key, shift) => items.reduce((s, i) => s + i[key] + i.area * shift(i), 0);
  return { area, length: items.reduce((s, i) => s + i.length, 0), u, v, uu: sum("uu", (i) => (i.u - u) ** 2), vv: sum("vv", (i) => (i.v - v) ** 2), uv: sum("uv", (i) => (i.u - u) * (i.v - v)) };
}
