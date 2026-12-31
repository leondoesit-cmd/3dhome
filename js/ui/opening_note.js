/* The words behind a door's red mark: what is in its way, and one press to clear it. */
import { S, canEditPlan } from "../state.js";
import { t } from "../i18n.js";
import { fmtLenText } from "../display_units.js";
import { flabel } from "../furniture.js";
import { protectedOpening } from "../wall_protection.js";
import { wallGeom } from "../geometry.js";
import { pushHistory } from "../history.js";
import { render2D } from "../plan2d.js";
import { slideFixes, slideSpace } from "../slide_space.js";
import { swingConflicts } from "../swing_clearance.js";
import { fillProps, select } from "../ui_props.js";

export function openingSlideSpace(o) {
  const wall = (o.isSliding || o.isPocket) && S.walls.find(w => w.id === o.wall);
  if (!wall) return null;
  const length = wallGeom(wall).L;
  return slideSpace(o, Math.max(o.width / 2, Math.min(length - o.width / 2, o.s)), length);
}

const slideText = space => t("slide_blocked", { need: fmtLenText(space.need), have: fmtLenText(space.dir === 1 ? space.right : space.left) });

/** Every sliding door the plan marks red, in the same words as its own panel. */
export const blockedSliders = () => S.openings.flatMap(o => {
  const space = o.type === "door" && openingSlideSpace(o);
  return space?.blocked ? [{ label: t("door") + " – " + slideText(space), value: "", run: () => { select({ kind: "opening", ref: o }); render2D(); } }] : [];
});

function noteFor(o) {
  const space = openingSlideSpace(o);
  if (space) return space.blocked && {
    text: slideText(space),
    acts: slideFixes(o, space).map(fix => ({ label: t(fix.key), run() {
      if (!canEditPlan() || protectedOpening(S, o)) return;
      pushHistory();
      Object.assign(o, fix.set);
      S.dirty3D = true;
      fillProps();
      render2D();
    } })),
  };
  const ids = new Set(swingConflicts(S).issues.filter(i => i.kind === "opening" && i.ref === o.id).map(i => i.itemId));
  const items = S.items.filter(it => ids.has(it.id));
  return items.length > 0 && {
    text: t("swing_blocked", { n: items.map(it => "\u2068" + (it.name || flabel(it.type)) + "\u2069").join(", ") }),
    acts: items.slice(0, 2).map(it => ({ label: t("swing_show", { n: it.name || flabel(it.type) }), run: () => select({ kind: "item", ref: it }) })),
  };
}

export function fillOpeningNote(o) {
  const box = document.getElementById("o_slide_warn");
  if (!box) return;
  const note = o.type === "door" && noteFor(o);
  box.style.display = note ? "" : "none";
  box.replaceChildren();
  if (!note) return;
  const p = document.createElement("p");
  p.textContent = note.text;
  box.append(p, ...note.acts.map(({ label, run }) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    b.addEventListener("click", run);
    return b;
  }));
}
