// Renovation views are a display preference over the active floor's walls.
import { S } from "./state.js";
import { wallPhase } from "./wall_types.js";

export const PHASE_VIEWS = ["all", "existing", "demolition", "new"];

export function phaseWallShown(phase, view) {
  if (view === "existing" || view === "demolition") return phase !== "new";
  if (view === "new") return phase !== "demolition";
  return true;
}

export function phaseWallDemolish(phase, view) {
  return phase === "demolition" && (view === "all" || view === "demolition");
}

export function isRenovation(walls = S.walls) {
  return walls.some(wall => wallPhase(wall) !== "new");
}

export function effectivePhaseView(view, walls) {
  if (view === "all" || !PHASE_VIEWS.includes(view) || !isRenovation(walls)) return "all";
  return view;
}

/* The walls that stand in a view. Walls on screen join with these only: one
   the view leaves out must not cut or fill the corners of the others. */
export function phaseWalls(walls = S.walls, view = S.phaseView) {
  const effective = effectivePhaseView(view, walls);
  return effective === "all" ? walls : walls.filter(wall => phaseWallShown(wallPhase(wall), effective));
}

export function phaseHiddenWalls(walls, view, into) {
  const effective = effectivePhaseView(view, walls);
  if (effective === "all") return;
  for (const wall of walls) {
    if (wall && !phaseWallShown(wallPhase(wall), effective)) into[wall.id] = 1;
  }
}
