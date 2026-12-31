/* Where the wall being typed will end: its X and Z, the corners nearby, and
   what it joins there, all shown before Enter. Part of the length entry on the
   plan (js/cad_hud.js). */
import { S } from "../state.js";
import { t } from "../i18n.js";
import { displayUnit, fmtLen, parseLen } from "../display_units.js";
import { previewWallPoint } from "../interaction/mep_tools.js";

const NEARBY = 8;

export function drawRefusal(reason) {
  const messages = {
    OPENING_BLOCKED: "de_blocked",
    HOST_WALL_LOCKED: "wall_cut_locked",
    WALL_OVERLAP: "de_overlap",
    LANDING_CHANGED: "wall_opening_blocked"
  };
  return t(messages[reason] || "wall_edit_blocked");
}

export function drawnEnd(p) {
  return previewWallPoint(p);
}

/** The existing corners, nearest first, leaving out the one drawn from. */
export function nearbyCorners(point) {
  const used = new Set(S.walls.flatMap(w => [w.a, w.b]));
  used.delete(S.drawFrom);
  return [...used].map(node => ({ node, x: S.nodes[node].x, z: S.nodes[node].z }))
    .sort((a, b) => Math.hypot(a.x - point.x, a.z - point.z) - Math.hypot(b.x - point.x, b.z - point.z))
    .slice(0, NEARBY);
}

/** @param {{redraw: () => void, keydown: (e: KeyboardEvent) => void}} hooks */
export function drawEndField({ redraw, keydown }) {
  const el = document.createElement("div");
  el.className = "cad-e-end";
  const field = () => {
    const label = document.createElement("label"), caption = document.createElement("span"), input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    label.append(caption, input);
    el.append(label);
    input.addEventListener("focus", () => input.select());
    input.addEventListener("keydown", keydown);
    input.addEventListener("input", () => {
      const at = { x: parseLen(x.input.value, "plan"), z: parseLen(z.input.value, "plan") };
      const validX = Number.isFinite(at.x), validZ = Number.isFinite(at.z);
      x.input.toggleAttribute("aria-invalid", !validX);
      z.input.toggleAttribute("aria-invalid", !validZ);
      if (!validX || !validZ) {
        pick = end = null;
        says.textContent = "";
        return;
      }
      pick = at;
      redraw();
    });
    return { caption, input };
  };
  const x = field(), z = field();
  const near = document.createElement("button");
  near.type = "button";
  const says = document.createElement("p");
  says.setAttribute("role", "status");
  el.append(near, says);

  let pick = null, end = null, ring = null, at = 0;
  const write = (box, cm) => { if (document.activeElement !== box.input) box.input.value = fmtLen(cm, { domain: "plan", suffix: false }); };
  /** Step through the corners around the end as it stood when stepping began. */
  function step(by) {
    if (!ring) { ring = nearbyCorners(S.previewPt); at = by > 0 ? -1 : 0; }
    if (!ring.length) return;
    at = (at + by + ring.length) % ring.length;
    pick = ring[at];
    x.input.removeAttribute("aria-invalid");
    z.input.removeAttribute("aria-invalid");
    redraw();
    x.input.value = fmtLen(pick.x, { domain: "plan", suffix: false });
    z.input.value = fmtLen(pick.z, { domain: "plan", suffix: false });
  }
  near.addEventListener("pointerdown", e => e.preventDefault()); // the field keeps the keyboard
  near.addEventListener("keydown", e => e.stopPropagation());
  near.addEventListener("click", () => step(1));

  return {
    el, step, fields: [x.input, z.input],
    pick: () => pick,
    end: () => end,
    invalid: () => x.input.hasAttribute("aria-invalid") || z.input.hasAttribute("aria-invalid"),
    clear() {
      pick = end = ring = null;
      says.textContent = "";
      x.input.removeAttribute("aria-invalid");
      z.input.removeAttribute("aria-invalid");
    },
    show(point) {
      if (pick && pick.node == null) ring = null;
      end = drawnEnd(point);
      write(x, end.x);
      write(z, end.z);
      const names = end.walls.map(id => "W" + id).join(", ");
      says.textContent = end.kind === "blocked" ? drawRefusal(end.reason)
        : t("de_" + end.kind, { walls: "\u2068" + names + "\u2069" });
      says.classList.toggle("bad", end.kind === "blocked");
    },
    label() {
      const unit = " (" + t("guide_unit_" + displayUnit("plan")) + ")";
      x.caption.textContent = "X" + unit;
      z.caption.textContent = "Z" + unit;
      near.textContent = t("de_near");
      near.title = "↓ ↑";
      says.textContent = "";
    },
  };
}
