// Grip modes for a selected wall's end (AutoCAD-style, from the Craft review):
// while dragging the grabbed end, Tab cycles Stretch (the plain corner drag,
// unchanged), Rotate (the wall keeps its length and turns about its far end)
// and Move (the whole wall slides with the pointer). A chip at the pointer
// names the mode. The geometry and strings are in js/core/grip_math.js.
import { captureClear, captureLock, enforceLocks, snapshotNodes } from "../constraint_engine.js";
import { auditDragProxy } from "../interaction/layout_drag.js";
import { dragSolve } from "../interaction/auto_pan.js";
import { broadcastPlanOp } from "../plan_sync.js";
import { plan, render2D } from "../plan2d.js";
import { S, SNAP_GRID } from "../state.js";
import { fillProps } from "../ui.js";
import { pinnedNodes } from "../wall_constraints.js";
import { gripMove, gripRotate, gripText, nextGripMode } from "../core/grip_math.js";


function gripWall(drag) {
  return drag && drag.wall ? S.walls.find(function (w) { return w.id === drag.wall; }) : null;
}

function snapshotGrip(drag, wall) {
  const a = S.nodes[wall.a], b = S.nodes[wall.b], grabbed = S.nodes[drag.node];
  if (!a || !b || !grabbed) return;
  const pointer = drag.lastPointer || grabbed;
  return { a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z }, pointer: { x: pointer.x, z: pointer.z } };
}

function syncGripChip(e, mode) {
  const host = plan && plan.parentElement;
  if (!host) return;
  let chip = host.querySelector(".plan-grip-mode");
  if (!mode) { if (chip) chip.hidden = true; return; }
  if (!chip) {
    chip = document.createElement("span");
    chip.className = "plan-grip-mode";
    chip.setAttribute("role", "status");
    host.appendChild(chip);
  }
  chip.textContent = gripText(mode) + " · " + gripText("hint");
  if (e && Number.isFinite(e.clientX)) {
    chip.style.left = (e.clientX + 18) + "px";
    chip.style.top = (e.clientY + 18) + "px";
  }
  chip.hidden = false;
}

/* Tab during a wall-end drag: the next mode. True when the key was used. */
export function gripModeKey(e) {
  const drag = S.action === "node" ? S.nodeDrag : null;
  const wall = gripWall(drag);
  if (!wall || e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return false;
  e.preventDefault();
  drag.grip = nextGripMode(drag.grip || "stretch");
  drag.gripStart = snapshotGrip(drag, wall);
  syncGripChip(drag.lastEvent, drag.grip);
  return true;
}

/* One pointer move of a wall-end drag in Rotate or Move. False hands the move
   back to the plain corner drag (Stretch, a bare corner, a wall that went). */
export function gripModeMove(e, px, pz) {
  const drag = S.nodeDrag, wall = gripWall(drag);
  if (!wall) return false;
  drag.lastEvent = { clientX: e && e.clientX, clientY: e && e.clientY };
  drag.lastPointer = { x: px, z: pz };
  const a = S.nodes[wall.a], b = S.nodes[wall.b];
  if (!a || !b || !S.nodes[drag.node]) return false;
  syncGripChip(drag.lastEvent, drag.grip || "stretch");
  const mode = drag.grip || "stretch";
  if (mode === "stretch") return false;
  const pins = pinnedNodes();
  if (pins[drag.node] || (mode === "move" && (pins[wall.a] || pins[wall.b]))) return true;
  const before = snapshotNodes(), start = drag.gripStart || snapshotGrip(drag, wall);
  const far = drag.node === wall.a ? wall.b : wall.a;
  let moved;
  if (mode === "rotate") {
    const grabbedIsA = drag.node === wall.a, pivot = grabbedIsA ? start.b : start.a;
    const end = gripRotate(pivot, grabbedIsA ? start.a : start.b, { x: px, z: pz });
    const node = S.nodes[drag.node];
    node.x = end.x; node.z = end.z;
    moved = [drag.node];
  } else {
    const next = gripMove(start.a, start.b, start.pointer, { x: px, z: pz }, SNAP_GRID);
    if (next.a.x === a.x && next.a.z === a.z && next.b.x === b.x && next.b.z === b.z) return true;
    a.x = next.a.x; a.z = next.a.z; b.x = next.b.x; b.z = next.b.z;
    moved = [wall.a, wall.b];
  }
  drag.landOn = null;
  S.jointsReleased += enforceLocks(before, [wall.id]);
  dragSolve(moved);
  const settled = S.nodes[far];
  if (settled && (settled.x !== before[far].x || settled.z !== before[far].z)) drag.gripFarMoved = true;
  auditDragProxy(before);
  S.dirty3D = true;
  fillProps();
  render2D();
  return true;
}

/* The far-end walls also keep their new measurements after a Move. */
export function finishGripDrag() {
  const drag = S.nodeDrag, wall = gripWall(drag);
  if (!wall || !drag.gripFarMoved) return;
  const far = drag.node === wall.a ? wall.b : wall.a;
  S.walls.forEach(function (w) {
    if (w.a === far || w.b === far) { captureLock(w); captureClear(w); }
  });
  return far;
}

export function publishGripNodes(drag, far) {
  for (const index of new Set([drag.node, far])) {
    const n = S.nodes[index];
    if (n) broadcastPlanOp({ type: "nodeMove", index, n: S.nodes.length, x: n.x, z: n.z });
  }
}

export function hideGripChip() {
  syncGripChip(null, null);
}
