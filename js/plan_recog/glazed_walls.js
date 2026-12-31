// Glazed facades. Where a row of windows fills the whole span between two
// walls that do not share a line (a thin glass front between deep piers, a
// balcony door running into a side wall), there is no wall line with a gap to
// find: only the window's rails, drawn from wall to wall. Two or more such
// rails side by side, with the open air on one side, are an outside wall
// that is all window.

const MIN_CM = 60, MAX_CM = 800, DEPTH_MAX_CM = 40, REACH_CM = 8;
// floor tiles are ruled in a pale pen, a window in a dark one (luminance)
const PEN_MAX = 180;

const along = (p, w) => p.x * w.u.x + p.y * w.u.y;
const across = (p, w) => p.x * w.n.x + p.y * w.n.y - w.c;

// p lies on w's band, or within `slack` of it
const onBand = (p, w, slack) => {
  const t = along(p, w);
  return Math.abs(across(p, w)) <= w.thickness / 2 + slack && t >= w.t0 - slack && t <= w.t1 + slack;
};

// nothing solid stands between p and the far outside, that way
function openAir(p, dir, solids) {
  return !solids.some((w) => {
    const step = dir.x * w.n.x + dir.y * w.n.y, off = across(p, w), half = w.thickness / 2;
    let s;
    if (Math.abs(step) < 1e-6) {
      if (Math.abs(off) > half) return false;
      const t = along(p, w), way = dir.x * w.u.x + dir.y * w.u.y;
      return way > 0 ? w.t1 > t : w.t0 < t;
    }
    s = -off / step;
    if (s <= 0) return false;
    const t = along({ x: p.x + dir.x * s, y: p.y + dir.y * s }, w);
    return t >= w.t0 && t <= w.t1;
  });
}

/**
 * walls: the wall lines found so far ({ u, n, c, t0, t1, thickness, filled }).
 * lines: the sheet's lines, in the same form. k: cm per unit.
 * toneAt(p): tone of the fill at p, null on paper (vector_plan.js fillIndex).
 * Returns the missing walls, each with `glazed` set.
 */
export function glazedWalls(walls, lines, k, toneAt) {
  const solids = walls.filter((w) => w.filled);
  if (solids.length < 4) return [];
  const at = (l, t, c = l.c) => ({ x: l.u.x * t + l.n.x * c, y: l.u.y * t + l.n.y * c });
  const slack = REACH_CM / k, tones = new Set();
  for (const w of solids) for (const f of [0.3, 0.7]) {
    const v = toneAt(at(w, w.t0 + (w.t1 - w.t0) * f));
    if (v != null) tones.add(Math.round(v / 8));
  }
  // a rail ends on a wall: on its band, or on its ink where a corner pier is
  // no plain band
  const onWall = (l, t, way) => solids.some((w) => onBand(at(l, t), w, slack)) || [0.4, 1].some((f) => {
    const v = toneAt(at(l, t + way * f * slack));
    return v != null && tones.has(Math.round(v / 8));
  });
  const groups = new Map();
  for (const l of lines) {
    if (l.fill || l.annotation || l.hatched || !(l.lineWidth > 0) || l.strokeInk > PEN_MAX || l.L * k < MIN_CM || l.L * k > MAX_CM) continue;
    // not along a wall already there, nor the sill just beside it
    const beside = walls.some((w) => w.th === l.th && Math.abs(w.c - l.c) <= w.thickness / 2 + 15 / k &&
      Math.min(w.t1, l.t1) - Math.max(w.t0, l.t0) > 0.3 * l.L);
    if (beside || [0.2, 0.5, 0.8].some((f) => walls.some((w) => onBand(at(l, l.t0 + l.L * f), w, 0)))) continue;
    if (!onWall(l, l.t0, -1) || !onWall(l, l.t1, 1)) continue;
    if (!groups.has(l.th)) groups.set(l.th, []);
    groups.get(l.th).push(l);
  }
  const found = [];
  for (const list of groups.values()) {
    list.sort((p, q) => p.c - q.c);
    const same = (a, b) => Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0) >= 0.8 * Math.max(a.t1 - a.t0, b.t1 - b.t0);
    const rows = [], used = new Set();
    for (const first of list) {
      if (used.has(first)) continue;
      const row = list.filter((l) => !used.has(l) && l.c >= first.c && (l.c - first.c) * k <= DEPTH_MAX_CM && same(l, first));
      row.forEach((l) => used.add(l));
      rows.push({ row, c0: first.c, c1: row[row.length - 1].c, t0: Math.min(...row.map((l) => l.t0)), t1: Math.max(...row.map((l) => l.t1)) });
    }
    for (const r of rows) {
      const { row, c0, c1 } = r;
      if (row.length < 2 || (c1 - c0) * k < 2) continue;
      // boards, tiles, drying lines: the same span ruled over and over
      if (rows.filter((o) => o !== r && same(o, r) && Math.min(Math.abs(o.c0 - c1), Math.abs(c0 - o.c1)) * k < 80).length >= 2) continue;
      const w = { th: row[0].th, u: row[0].u, n: row[0].n, c: (c0 + c1) / 2, t0: r.t0, t1: r.t1, thickness: Math.max(c1 - c0, 10 / k), filled: false, glazed: true, styles: [] };
      const air = (sign) => [0.2, 0.5, 0.8].filter((f) => openAir(at(w, w.t0 + (w.t1 - w.t0) * f), { x: sign * w.n.x, y: sign * w.n.y }, solids)).length >= 2;
      if (air(1) === air(-1)) continue;
      // run on through the pier to the wall line behind it
      for (const [key, way] of [["t0", -1], ["t1", 1]]) {
        for (let s = 0; s * k <= 50; s += 2 / k) {
          if (!solids.some((o) => onBand(at(w, w[key] + way * s), o, 1 / k))) continue;
          w[key] += way * s;
          break;
        }
      }
      // glass set to one side of its pier: the wall is the pier's line
      const pier = solids.find((o) => o.th === w.th && o.thickness * k <= DEPTH_MAX_CM && Math.abs(o.c - w.c) <= o.thickness / 2 &&
        Math.max(o.t0 - w.t1, w.t0 - o.t1) * k <= REACH_CM);
      if (pier) Object.assign(w, { c: pier.c, thickness: pier.thickness });
      found.push(w);
    }
  }
  return found;
}
