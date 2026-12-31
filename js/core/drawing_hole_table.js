/* The hole table of a drawing view: every hole seen face-on, its X and Y from
   a chosen origin, its size and how many there are of it. Read from the view's
   projection on every build, so the table follows the model; the document
   stores only the view, the origin and where the table sits. */
import { LINE_STYLES, TEXT_SIZES, circle, line, rect, text } from "../cad_sheet.js";
import { sheetTextWidth } from "../cad_sheet/title.js";
import { resolveDimAnchor } from "../cad_sheet/dims.js";
import { symbolArrow } from "./drawing_symbols.js";

const rimCache = new WeakMap();
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

/* A rim is a hole's when the wall that meets it faces the axis: a boss of the
   same size shows the same circle, but its wall faces away. Null when no wall
   triangle touches the rim, which leaves the question open. */
export function rimIsHole(body, rim) {
  const positions = body?.positions, origin = rim?.origin, axis = rim?.axis, radius = Number(rim?.radius);
  if (!positions?.length || !origin || !axis || !(radius > 0)) return null;
  let known = rimCache.get(body);
  if (!known) rimCache.set(body, known = new Map());
  const key = [origin.x, origin.y, origin.z, radius].join(",");
  if (known.has(key)) return known.get(key);
  const size = Math.hypot(axis.x, axis.y, axis.z) || 1, n = { x: axis.x / size, y: axis.y / size, z: axis.z / size };
  const tolerance = Math.max(1e-4, radius * 2e-3), count = positions.length / 3;
  const corner = (i) => { const k = i * 3; return { x: +positions[k], y: +positions[k + 1], z: +positions[k + 2] }; };
  const radial = (p) => {
    const d = { x: p.x - origin.x, y: p.y - origin.y, z: p.z - origin.z }, along = dot(d, n);
    const r = { x: d.x - n.x * along, y: d.y - n.y * along, z: d.z - n.z * along };
    return { r, length: Math.hypot(r.x, r.y, r.z), along };
  };
  let vote = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    const tri = [corner(i), corner(i + 1), corner(i + 2)], on = tri.map(radial);
    if (on.filter((p) => Math.abs(p.along) <= tolerance && Math.abs(p.length - radius) <= tolerance).length < 2) continue;
    if (!on.some((p) => Math.abs(p.along) > tolerance)) continue;       // the flat face around the rim
    const e = { x: tri[1].x - tri[0].x, y: tri[1].y - tri[0].y, z: tri[1].z - tri[0].z };
    const f = { x: tri[2].x - tri[0].x, y: tri[2].y - tri[0].y, z: tri[2].z - tri[0].z };
    const normal = { x: e.y * f.z - e.z * f.y, y: e.z * f.x - e.x * f.z, z: e.x * f.y - e.y * f.x };
    const centre = on.reduce((sum, p) => ({ x: sum.x + p.r.x, y: sum.y + p.r.y, z: sum.z + p.r.z }), { x: 0, y: 0, z: 0 });
    vote += Math.sign(dot(normal, centre));
  }
  const answer = vote ? vote < 0 : null;
  known.set(key, answer);
  return answer;
}

/** The holes of one projected view: concentric visible rims are one hole.
 * @returns [{u, v, radii: [small … large]}] */
export function viewHoles(projection) {
  const holes = [];
  for (const round of projection?.circles || []) {
    if (round.kind !== "round" || !round.visible || !(round.radius > 0)) continue;
    if (round.rim?.circle?.closed === false) continue;          // an open notch in an edge, not a hole
    if (round.rim && rimIsHole(round.rim.body, round.rim.circle) === false) continue;
    const tolerance = Math.max(1e-5, round.radius * 1e-3);
    let hole = holes.find((entry) => Math.hypot(entry.u - round.u, entry.v - round.v) <= tolerance);
    if (!hole) holes.push(hole = { u: round.u, v: round.v, radii: [] });
    if (!hole.radii.some((radius) => Math.abs(radius - round.radius) <= tolerance)) hole.radii.push(round.radius);
  }
  for (const hole of holes) hole.radii.sort((a, b) => a - b);
  return holes;
}

/* A hole a feature made is called what the feature calls it: at the feature's
   own seats, and where its patterns put the copies. A hole at neither place
   keeps its measured size, however much it looks like the seed. */
function nameHoles(holes, rows, basis) {
  for (const row of rows || []) {
    if (!basis || !row.axis || Math.abs(dot(basis.forward, row.axis)) < .95) continue;
    for (const point of [...(row.worldPoints || []), ...(row.copyPoints || [])]) {
      const u = dot(point, basis.right), v = dot(point, basis.up);
      const hole = holes.find((entry) => !entry.callout && Math.hypot(entry.u - u, entry.v - v) <= Math.max(1e-4, entry.radii[0] * .05));
      if (hole) { hole.callout = row.callout; hole.feature = row.id; }
    }
  }
}

/** The table's rows. One letter per size, numbered from the origin outwards:
 * A1, A2, B1 … Sizes are ordered from the most frequent to the least. */
export function holeTableRows(projection, origin, { rows, format } = {}) {
  const holes = viewHoles(projection);
  nameHoles(holes, rows, projection?.basis);
  const groups = new Map();
  for (const hole of holes) {
    const size = hole.callout || hole.radii.map((radius) => "⌀" + format(radius * 2)).join(" / ");
    if (!groups.has(size)) groups.set(size, []);
    groups.get(size).push(hole);
  }
  const letters = [..."ABCDEFGHJKLMNPRTUVWXY"], letter = (i) => (i < letters.length ? "" : letters[Math.floor(i / letters.length) - 1]) + letters[i % letters.length];
  return [...groups].sort((a, b) => b[1].length - a[1].length || a[1][0].radii[0] - b[1][0].radii[0] || (a[0] < b[0] ? -1 : 1))
    .flatMap(([size, members], group) => members
      .map((hole) => ({ ...hole, x: hole.u - origin.u, y: hole.v - origin.v }))
      .sort((a, b) => a.x - b.x > 1e-6 ? 1 : b.x - a.x > 1e-6 ? -1 : a.y - b.y)
      .map((hole, i) => ({ tag: letter(group) + (i + 1), u: hole.u, v: hole.v, radius: hole.radii.at(-1), x: hole.x, y: hole.y,
        size, quantity: members.length, first: i === 0 })));
}

/** Where the origin is now: its named corner if it has one, else the corner
 * of the view it was picked on, else the point it was picked at. */
export function holeTableOrigin(origin, index, projection) {
  if (origin?.pid) {
    const at = resolveDimAnchor(origin, index, projection?.basis);
    if (at) return { ...at, dangling: false };
    if (index) return { u: origin.u, v: origin.v, dangling: true, missing: [origin.pid] };
  }
  const bounds = projection?.sourceBounds || projection?.bounds;
  if (origin?.corner && bounds) return { u: bounds["u" + origin.corner[0]], v: bounds["v" + origin.corner[1]], dangling: false };
  return { u: Number(origin?.u) || 0, v: Number(origin?.v) || 0, dangling: false };
}

/** "01" and the like when a pick is the view's own corner, so an origin on
 * unnamed geometry still follows the part when it changes size. */
export function boundsCorner(point, projection) {
  const b = projection?.sourceBounds || projection?.bounds;
  if (!b) return null;
  const near = (p, q) => Math.abs(p - q) <= Math.max(1e-5, (b.u1 - b.u0 + b.v1 - b.v0) * 1e-4);
  const u = near(point.u, b.u0) ? 0 : near(point.u, b.u1) ? 1 : null, v = near(point.v, b.v0) ? 0 : near(point.v, b.v1) ? 1 : null;
  return u === null || v === null ? null : "" + u + v;
}

const ROW = 5.4, COLUMNS = ["TAG", "X", "Y", "SIZE", "QTY"];

/** The table with its top-left corner at (x, y). Without its origin the
 * coordinates mean nothing, so they print as "?" wherever the table goes. */
export function holeTableItems(rows, x, y, format, { lost = false } = {}) {
  const place = (value) => (lost ? "?" : format(value));
  const size = TEXT_SIZES.dim, cells = rows.map((row) => [row.tag, place(row.x), place(row.y), row.size, row.first ? String(row.quantity) : ""]);
  const widths = COLUMNS.map((caption, column) => Math.max(sheetTextWidth(caption, size), ...cells.map((row) => sheetTextWidth(row[column], size))) + 3);
  const w = widths.reduce((sum, width) => sum + width, 0), h = ROW * (rows.length + 1);
  const items = [rect(x, y, w, h, "frame", { fill: "#ffffff" })];
  let left = x;
  widths.forEach((width, column) => {
    if (column) items.push(line(left, y, left, y + h, "frame"));
    items.push(text(left + 1.5, y + ROW - 1.6, COLUMNS[column], { size: TEXT_SIZES.meta, weight: "600", color: LINE_STYLES.thin.color }));
    cells.forEach((row, i) => { if (row[column]) items.push(text(left + 1.5, y + ROW * (i + 2) - 1.5, row[column], { size })); });
    left += width;
  });
  // The quantity belongs to the whole size, so its cell spans that size's rows.
  rows.forEach((row, i) => items.push(line(x, y + ROW * (i + 1), i && !row.first ? x + w - widths[4] : x + w, y + ROW * (i + 1), i ? "thin" : "frame")));
  return { items, w, h };
}

/** Tags beside the holes and the X/Y mark at the origin, for the view. */
export function holeTagItems(rows, origin, place) {
  const items = [], taken = [], size = TEXT_SIZES.dim;
  const zero = place.toSheet(origin);
  if (zero) {
    items.push(circle(zero.x, zero.y, .9, "dim"), line(zero.x, zero.y, zero.x + 9, zero.y, "dim"), symbolArrow(zero.x + 9, zero.y, 1, 0),
      line(zero.x, zero.y, zero.x, zero.y - 9, "dim"), symbolArrow(zero.x, zero.y - 9, 0, -1),
      text(zero.x + 9.8, zero.y + 1, "X", { size, color: LINE_STYLES.dim.color }), text(zero.x, zero.y - 10, "Y", { size, anchor: "middle", color: LINE_STYLES.dim.color }));
    taken.push({ x: zero.x - 1, y: zero.y - 13, w: 13, h: 15 });
  }
  for (const row of rows) {
    const at = place.toSheet(row);
    if (!at) continue;
    const w = sheetTextWidth(row.tag, size), r = row.radius * place.k * Math.SQRT1_2 + .8;
    const spots = [[r, -r], [-r - w, -r], [r, r + size * .75], [-r - w, r + size * .75]].map(([dx, dy]) => ({ x: at.x + dx, y: at.y + dy - size * .75, w, h: size }));
    const clash = (s) => taken.filter((o) => s.x < o.x + o.w && o.x < s.x + s.w && s.y < o.y + o.h && o.y < s.y + s.h).length;
    const spot = spots.reduce((best, s) => (clash(s) < clash(best) ? s : best));
    taken.push(spot);
    items.push(text(spot.x, spot.y + size * .75, row.tag, { size, weight: "600", color: LINE_STYLES.dim.color }));
  }
  return items;
}
