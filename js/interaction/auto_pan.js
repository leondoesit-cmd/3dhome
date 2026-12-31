/* The plan view's edge auto-pan while dragging, lifted out of initInteraction,
   split out of js/interaction.js. It shares the editor's state through live
   imports from ../interaction.js. */
import { WALL_NODE_COINCIDENT_CM } from "../constraint_engine.js";
import { wallGeom, wallProject } from "../geometry.js";
import { weldNodes } from "../interaction/layout_drag.js";
import { apActive, apAxis } from "../interaction/pointer_down.js";
import { splitIntersectionWalls, splitWallAt } from "../interaction/wall_edit.js";
import { render2DViewport } from "../plan2d.js";
import { planRotRad } from "../planner_input.js";
import { S, clamp, fin } from "../state.js";
import { pinnedNodes } from "../wall_constraints.js";
import { interactionLocals } from "../interaction.js";

function apStep(now) {
  interactionLocals.apRAF = 0;
  if (!interactionLocals.apPtr || !apActive() || !(S.CW > 0 && S.CH > 0)) return;
  var dpx = apAxis(interactionLocals.apPtr.x, S.CW),
    dpy = apAxis(interactionLocals.apPtr.y, S.CH);
  if (!dpx && !dpy) return;
  // ease in over AP_RAMP ms so a momentary brush past the edge nudges the
  // view instead of throwing it, and scale by real elapsed time so the speed
  // doesn't depend on the frame rate
  var ramp = 0.25 + 0.75 * clamp((now - interactionLocals.apT0) / interactionLocals.AP_RAMP, 0, 1);
  var dt = clamp((now - interactionLocals.apLast) / 16.7, 0.5, 2);
  interactionLocals.apLast = now;
  dpx *= ramp * dt;
  dpy *= ramp * dt;
  // the shift is in screen space; the stored offset lives in the base frame
  var pa = -planRotRad();
  S.OX -= dpx * Math.cos(pa) - dpy * Math.sin(pa);
  S.OY -= dpx * Math.sin(pa) + dpy * Math.cos(pa);
  // replay the pointer so the drag/preview follows the scrolled view
  (0, interactionLocals.planMove)(interactionLocals.apPtr.event);
  render2DViewport();
  interactionLocals.apRAF = requestAnimationFrame(apStep);
}
function autoPanFrom(e) {
  interactionLocals.apPtr = { x: e.offsetX, y: e.offsetY, event: {
    offsetX:e.offsetX, offsetY:e.offsetY, clientX:e.clientX, clientY:e.clientY,
    pointerType:e.pointerType, pointerId:e.pointerId, buttons:e.buttons, button:e.button,
    shiftKey:e.shiftKey, altKey:e.altKey, ctrlKey:e.ctrlKey, metaKey:e.metaKey
  } };
  if (!interactionLocals.apRAF && apActive() && (apAxis(interactionLocals.apPtr.x, S.CW) || apAxis(interactionLocals.apPtr.y, S.CH))) {
    // each time the cursor re-enters the band the ramp starts over
    interactionLocals.apT0 = interactionLocals.apLast = performance.now();
    interactionLocals.apRAF = requestAnimationFrame(apStep);
  }
}
function stopAutoPan() {
  if (interactionLocals.apRAF) cancelAnimationFrame(interactionLocals.apRAF);
  interactionLocals.apRAF = 0;
  interactionLocals.apPtr = null;
}

/* The split and its trial solve can rewrite existing records as well as append
   walls and vertices. Restore the original records in place on rejection so
   the active selection and drag references are still valid. */
function checkpointCornerLanding() {
  const arrays = [S.nodes, S.walls, S.openings, S.wallCons, S.mep?.nodes];
  const records = arrays.map(array => array?.map(record => [record, record &&
    (array === S.wallCons ? structuredClone(record) : { ...record })]));
  const { idc, jointsReleased, planVars, roomCons } = S;
  return function () {
    arrays.forEach(function (array, index) {
      if (!array) return;
      array.length = records[index].length;
      records[index].forEach(function ([record, saved], i) {
        array[i] = record;
        if (!record) return;
        for (const key of Object.keys(record)) if (!Object.hasOwn(saved, key)) delete record[key];
        Object.assign(record, saved);
      });
    });
    [S.nodes, S.walls, S.openings, S.wallCons] = arrays;
    Object.assign(S, { idc, jointsReleased, planVars, roomCons });
  };
}

  /* Finish a corner that was dragged onto a wall: split the host where the
     corner has come to rest and merge the two into one shared joint. Called
     once, from the end of the gesture — see the note in the drag handler about
     why doing it per frame tore the host wall to pieces. Returns whichever
     corner index survives, which is the one the drag now owns. */
function landNodeOnWall(ni, host, active, crossing) {
  var n = S.nodes[ni];
  if (pinnedNodes()[ni] || n?.locked) return ni;
  if (!n || (!crossing && (!host || host.a === ni || host.b === ni))) return ni;
  var pr = crossing ? null : wallProject(host, n.x, n.z);
  if (!crossing && (!pr || !fin(pr.s) || pr.s <= 1 || pr.s >= wallGeom(host).L - 1)) return ni;
  const restore = checkpointCornerLanding();
  let welded = false;
  try {
    const mid = crossing ? splitIntersectionWalls(crossing) : splitWallAt(host, pr.s);
    if (mid == null || mid === ni) return ni;
    S.nodes[ni].x = S.nodes[mid].x;
    S.nodes[ni].z = S.nodes[mid].z;
    const from = S.nodes[ni], to = S.nodes[mid];
    if (Math.hypot(from.x - to.x, from.z - to.z) > WALL_NODE_COINCIDENT_CM) return ni;
    weldNodes(mid, ni);
    welded = true;
    return mid;
  } finally {
    if (!welded) restore();
  }
}

export { autoPanFrom, landNodeOnWall, stopAutoPan };
