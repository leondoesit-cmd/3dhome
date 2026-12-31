// Numeric inspector inputs are evaluated inside the detached wall document.
import { S } from "./wall_context.js";
import { wallById, wallGeom, wallClearLength, wallDimSide } from "./geometry.js";
import { fitWallClearLength } from "./constraint_engine.js";
import { normalizeWall, wallLayers, setWallType } from "./wall_types.js";
import { captureWallArcs, carryWallArcs } from "./wall_curves.js";

function resize(w, { end, angle, length }, arcs) {
  const g = wallGeom(w);
  if (angle != null) {
    const radians = angle * Math.PI / 180;
    const dx = Math.cos(radians) * g.chord, dz = Math.sin(radians) * g.chord;
    const a = S.nodes[w.a], b = S.nodes[w.b];
    const x = end === "mid" ? (a.x + b.x - dx) / 2 : end === "a" ? b.x - dx : a.x;
    const z = end === "mid" ? (a.z + b.z - dz) / 2 : end === "a" ? b.z - dz : a.z;
    if (end !== "b") Object.assign(a, { x, z });
    if (end !== "a") Object.assign(b, { x: x + dx, z: z + dz });
  }
  if (length != null) {
    w.dimUser = 1;
    if (!carryWallArcs(S.walls,S.nodes,arcs) || fitWallClearLength(w,length,end) === false)
      return "squareBlocked";
    if (Math.abs(wallClearLength(w) - length) > 0.3) return false;
  }
  return true;
}

function thickness(w, spec, arcs) {
  const g = wallGeom(w), old = w.thickness, side = w.dimSide;
  const clear = wallClearLength(w);
  const catalogue = { walls: [w], wallTypes: S.wallTypes };
  if (spec.typeId != null) setWallType(w, spec.typeId, catalogue);
  else {
    normalizeWall(w, catalogue);
    const layers = wallLayers(w, catalogue).map(l => ({ ...l }));
    if (w.layersReversed) layers.reverse();
    const main = layers.find(l => l.main) || layers[0];
    const rest = layers.reduce((n, l) => n + l.thickness, 0) - main.thickness;
    w.thickness = Math.max(spec.thickness, rest + 0.1);
    main.thickness = w.thickness - rest;
    w.layers = layers;
  }
  if (w.loc !== "face" && !g.curve) {
    const d = (w.thickness - old) * side / 2;
    for (const n of [S.nodes[w.a], S.nodes[w.b]]) {
      n.x += g.uz * d;
      n.z -= g.ux * d;
    }
  }
  if (!carryWallArcs(S.walls,S.nodes,arcs)) return "squareBlocked";
  if (clear > 0 && fitWallClearLength(w,clear,spec.end) === false) return "squareBlocked";
  return true;
}

export function applyWallInput(spec) {
  const w = wallById(spec.id);
  if (!w || !["a", "b", "mid"].includes(spec.end)) return false;
  if (![1, 0, -1].includes(w.dimSide)) w.dimSide = wallDimSide(w);
  const arcs = captureWallArcs(S.walls,S.nodes);
  if (spec.thickness != null || spec.typeId != null) return thickness(w, spec, arcs);
  return resize(w, spec, arcs);
}
