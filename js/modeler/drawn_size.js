/* A size typed right after a rectangle or circle was drawn belongs to that
   shape. "Drag, then type a size" is how the hint reads and how other CAD
   programs work; without this the digits were view shortcuts and the drawing
   turned away. The shape stays what it is while the numbers are typed: Enter
   gives it the dimensions, Escape leaves it as drawn. dimension_entry.js owns
   the fields, the box they show in and the solver; this is plain data. */
import { addSmartDimension } from "../sketch_dimensions.js";

/** Remember what was just drawn from two points, for a size typed next. */
export function rememberDrawn(state, tool, from, to, made) {
  const list = [].concat(made);
  state.drawnShape = tool === "srect" || tool === "scirc" ? { tool, from, to, ids: list.map(entity => entity.id) } : null;
}

/** The shape a typed size would go to: the last one drawn, until anything else
 *  is drawn, picked or chosen, or it is undone. */
export function drawnShape(state) {
  const drawn = state.drawnShape, chosen = state.ssel || [];
  if (!drawn || state.drag || state.tool !== drawn.tool || !state.sselAuto) return null;
  if (chosen.length !== drawn.ids.length || chosen.some((entity, i) => entity.id !== drawn.ids[i])) return null;
  const entities = (state.def?.sketches || []).flatMap(sketch => sketch.entities || []);
  return drawn.ids.every(id => entities.some(entity => entity.id === id)) ? drawn : null;
}

/** "60x40": the x (or ×, *, a comma, or the same key on a Hebrew keyboard)
 *  after a number goes on to the next size, as Tab does. */
export function sizeSeparator(key, input) {
  return /^[x\u00d7*,\u05e1]$/i.test(key) && /\d/.test(input?.values?.[input.field] || "");
}

/** Whether a sized shape runs off a w×h drawing area; `toPx` places a point. */
export function runsOff(sketch, drawn, toPx, w, h) {
  const ids = new Set(drawn.ids);
  return sketch.entities.filter(entity => ids.has(entity.id)).some(entity => {
    const at = id => sketch.points.find(point => point.id === id);
    const c = entity.type === "circle" && at(entity.c);
    const spots = c ? [[c.x - entity.r, c.y - entity.r], [c.x + entity.r, c.y + entity.r]] : [at(entity.a), at(entity.b)].map(p => [p.x, p.y]);
    return spots.some(([u, v]) => { const p = toPx(u, v); return !(p && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h); });
  });
}

/** Give the drawn shape its typed sizes ({width, height} or {diameter}, cm).
 *  The point it was drawn from stays put. `resolve` runs the sketch solver;
 *  `keep` false sets the size without leaving a dimension behind. */
export function sizeDrawnShape(sketch, drawn, typed, resolve, keep = true) {
  const first = sketch.entities.find(entity => entity.id === drawn.ids[0]);
  const anchor = sketch.points.find(point => point.id === (drawn.tool === "scirc" ? first.c : first.a));
  const before = new Set(sketch.constraints), fixed = anchor.fixed;
  anchor.fixed = true;
  if (typed.width != null) addSmartDimension(sketch, { type: "line", id: drawn.ids[0] }, typed.width);
  if (typed.height != null) addSmartDimension(sketch, { type: "line", id: drawn.ids[1] }, typed.height);
  if (typed.diameter != null) sketch.constraints.push({ id: "dim_" + drawn.ids[0], type: "diameter", entity: drawn.ids[0], value: typed.diameter, driven: false });
  resolve();
  if (fixed === undefined) delete anchor.fixed; else anchor.fixed = fixed;
  if (!keep) sketch.constraints = sketch.constraints.filter(constraint => before.has(constraint));
}
