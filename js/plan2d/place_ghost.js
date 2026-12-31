/* What a click on the plan would put down, drawn before the click: a library
   piece where it would really land (turned to face the room, flush to its
   wall), and a door, window or passage in its wall. The geometry is the 3D
   pane's own (js/build3d_ghost.js, js/build3d_pose.js), so both views promise
   the same thing and the click keeps it. */
import { ghostSpecs, openingGhost, slabPreviewTone } from "../build3d_ghost.js";
import { placementPose } from "../build3d_pose.js";
import { t } from "../i18n.js";
import { fmtLen } from "../display_units.js";
import { FURN } from "../furniture.js";
import { openingDrawDefaults } from "../opening_draw_defaults.js";
import { snapOpeningStation } from "../opening_snap.js";
import { S } from "../state.js";
import { roomDraftBounds } from "../commands/room_create.js";
import { sx, sz } from "../plan_view.js";
import { label } from "./constraints.js";
import { drawGhostWall } from "./overlays.js";
import { resolveWallDrawDefaults, touchDrawing } from "../wall_draw.js";

const TONES = {
  ok: { line: "rgba(79,70,229,.95)", fill: "rgba(79,70,229,.16)" },
  blocked: { line: "rgba(217,78,58,.95)", fill: "rgba(217,78,58,.18)" },
  edit: { line: "rgba(79,70,229,.95)", fill: "rgba(79,70,229,.95)" },
};

const deps = {
  catalog: FURN,
  placePose: placementPose,
  openingDefaults: openingDrawDefaults,
  openingStation: (wall, s, width, def) => snapOpeningStation(wall, s, width, S, 8 / S.SC, def),
};

function footprint(pc, box, dashed) {
  const tone = TONES[box.tone] || TONES.ok;
  pc.save();
  pc.translate(sx(box.cx), sz(box.cz));
  pc.rotate(-box.rotY);
  pc.strokeStyle = tone.line;
  pc.fillStyle = tone.fill;
  pc.lineWidth = 1.5;
  if (dashed) pc.setLineDash([4, 3]);
  const w = box.w * S.SC, d = box.d * S.SC;
  pc.beginPath();
  pc.rect(-w / 2, -d / 2, w, d);
  pc.fill();
  pc.stroke();
  pc.restore();
}

/** The four walls of a rectangle being drawn. Centred walls run through the
 *  corners one way and stop short the other, as the built corner does: ended
 *  at the corner points, they left a notch in every one. */
export function drawGhostRect(x0, z0, x1, z1, pc) {
  if (S.tool === "slabvoid") {
    const w = x1 - x0, d = z1 - z0;
    footprint(pc, { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w, d, rotY: 0, tone: slabPreviewTone(w, d) === "blocked" ? "blocked" : "ok" }, true);
    return {x0,z0,x1,z1,width:w,depth:d};
  }
  const spec = resolveWallDrawDefaults(), half = (Number(spec.thickness) || 0) / 2;
  const bounds = roomDraftBounds(S,S.rectDraft,S.previewPt,spec);
  if (bounds?.pending) {
    pc.save();
    pc.setLineDash([4,3]);
    pc.strokeStyle = TONES.ok.line;
    pc.strokeRect(sx(x0),sz(z0),(x1-x0)*S.SC,(z1-z0)*S.SC);
    pc.restore();
    return;
  }
  if (!bounds || bounds.reason || S.previewPt.roomRefused) { // where it was asked for, in the colour of a refusal
    footprint(pc, { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, rotY: 0, tone: "blocked" }, true);
    return;
  }
  ({x0,z0,x1,z1} = bounds);
  const room = Math.min(x1 - x0, z1 - z0) > half * 2;
  const e = room && spec.kind !== "roomDivider" && spec.loc !== "face" ? half : 0;
  for (const part of bounds.parts.flat()) {
    const {from,to} = part;
    const dx = Math.sign(to.x-from.x)*e, dz = Math.sign(to.z-from.z)*e;
    drawGhostWall(from.x-dx,from.z+dz,to.x+dx,to.z-dz,{...spec,...part});
  }
  return bounds;
}

/** Draws the armed tool's ghost; returns false when nothing is armed. */
export function drawPlaceGhost(pc) {
  const opening = openingGhost(S, deps);
  if (opening) {
    footprint(pc, opening.box, false);
    if (touchDrawing()) return true; // the finger covers it; the lens reads the size
    const { cx, cz, w, d, rotY } = opening.box, off = d / 2 + 16 / S.SC, ux = Math.cos(rotY), uz = -Math.sin(rotY);
    const print = (along, cm, color) => label(cx + ux * along - uz * off, cz + uz * along + ux * off, (along ? t("op_clearGap") + " " : "") + fmtLen(cm, { suffix: false }), color);
    print(0, opening.width, opening.ok ? "#4f46e5" : "#c4412f");
    // the clear distance left on each side, in the middle of its stretch
    const [before, after] = opening.gaps;
    if (before * S.SC > 26) print(-(w + before) / 2, before, "#b35f19");
    if (after * S.SC > 26) print((w + after) / 2, after, "#b35f19");
    return true;
  }
  if (!S.placeType || !S.previewPt) return false;
  for (const box of ghostSpecs({ placeType: S.placeType, tool: S.tool, previewPt: S.previewPt }, deps))
    footprint(pc, box, box.tone !== "edit");
  return true;
}
