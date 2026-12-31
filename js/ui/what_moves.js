/* The sentence under the picture of a wall edit: which walls move, how far and
   which way, as seen on the plan on screen. */
import { S } from "../state.js";
import { t } from "../i18n.js";
import { fmtMovement } from "../display_units.js";
import { wallById } from "../geometry.js";
import { rotatePx, sx, sz } from "../plan_view.js";
import { wallShift } from "../wall_map.js";

/** "Moves 60 cm left: W4. Nothing has changed yet." */
export function whatMoves(plan) {
  // the table under this names every wall that gets longer or shorter
  const next = S.nodes.map((n, i) => plan.nodes.find(m => m.index === i)?.to || n), groups = new Map(), said = [];
  const names = ids => "\u2068" + ids.map(id => "W" + id).join(", ") + "\u2069";
  for (const { id } of plan.walls) {
    const by = wallShift(wallById(id), S.nodes, next);
    if (!by) continue;
    const from = rotatePx(sx(0), sz(0)), to = rotatePx(sx(by.x), sz(by.z)), dx = to.x - from.x, dy = to.y - from.y;
    const way = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "wsl_goLeft" : "wsl_goRight") : dy < 0 ? "wsl_goUp" : "wsl_goDown";
    const d = fmtMovement(Math.hypot(by.x, by.z)), key = way + d;
    if (!groups.has(key)) groups.set(key, { way, d, ids: [] });
    groups.get(key).ids.push(id);
  }
  for (const { way, d, ids } of groups.values()) said.push(t(way, { d, walls: names(ids) }));
  if (!said.length) {
    const moved = plan.walls.filter(w => w.moved > 1e-9).map(w => w.id);
    return moved.length ? t("cw_squareMoves", { walls: names(moved), d: fmtMovement(plan.maxMove) }) : t("cw_squareStill");
  }
  return [...said, t("wsl_yet")].join(" ");
}
