// Diagonal section hatching, before the ordinary hatch / stair filter.
// Work in the faces' frame. A repeat is evidence only where BOTH ends
// land on real outlines and the band isn't subdivided into tiles.
import { byDirection, dot, levelIndex, strongFaces, styleKey, unionFind } from "./vector_plan.js";

function faceAt(lines, index, c, t, width) {
  const tol = Math.min(1, 0.09 * width);
  let best = -1;
  index.each(c - tol, c + tol, t - tol, t + tol, (i) => {
    const l = lines[i];
    if (l.L < 2.5 * width || !(l.lineWidth > 0)) return;
    if (best < 0 || l.lineWidth > lines[best].lineWidth) best = i;
  });
  return best;
}

// At a supplied scale there may be no dimension labels to identify the
// annotations. A dimension string can have exactly the same length as
// the wall. The short slashes centred on its ends can use a heavier pen.
function dimensionTest(lines) {
  let centres;
  const tick = (l, p) => {
    for (let x = Math.floor(p.x - 0.4); x <= p.x + 0.4; x++) {
      for (let y = Math.floor(p.y - 0.4); y <= p.y + 0.4; y++) {
        for (const s of centres.get(x + "," + y) || []) {
          const cos = Math.abs(dot(l.u, s.u));
          if (cos < 0.25 || cos > 0.92 || s.L > l.L / 3 || !(s.lineWidth > 0)) continue;
          if (Math.hypot(s.a.x + s.b.x - 2 * p.x, s.a.y + s.b.y - 2 * p.y) < 0.8) return true;
        }
      }
    }
    return false;
  };
  return (l) => {
    if (l.annotation) return true;
    if (!centres) {
      centres = new Map();
      for (const s of lines) {
        const key = Math.floor((s.a.x + s.b.x) / 2) + "," + Math.floor((s.a.y + s.b.y) / 2);
        if (!centres.has(key)) centres.set(key, []);
        centres.get(key).push(s);
      }
    }
    return tick(l, l.a) && tick(l, l.b);
  };
}

// Thin finishes share the core's ends. Take the outside of the stack,
// excluding counter and window lines that run on or stop short.
function outerFace(lines, index, side, face, width, excluded) {
  let best = face;
  const reach = 0.6 * width;
  index.each(face.c - reach, face.c + reach, face.t0, face.t1, (i) => {
    const l = lines[i], d = side * (l.c - face.c);
    if (d <= 0.3 || side * (l.c - best.c) <= 0 || !(l.lineWidth > 0)) return;
    if (Math.max(Math.abs(l.t0 - face.t0), Math.abs(l.t1 - face.t1)) > 0.15 * width) return;
    if (!excluded(l)) best = l;
  });
  return best;
}

// Index perpendicular strokes once per face direction. In this frame
// their offset is distance along the band and their extent is across it.
function crossIndex(lines, u, n) {
  const items = [];
  for (const line of lines) {
    if (!(line.lineWidth > 0) || line.annotation || Math.abs(dot(line.u, u)) > 0.02) continue;
    const a = dot(line.a, n), b = dot(line.b, n);
    items.push({ line, c: (dot(line.a, u) + dot(line.b, u)) / 2, t0: Math.min(a, b), t1: Math.max(a, b) });
  }
  items.sort((a, b) => a.c - b.c);
  return { items, ...levelIndex(items, items.map((_, i) => i)) };
}

// Diagonals in adjacent tiles join into convincing full-width hatching.
// A long interior seam rules out fill alone. Regular cross lines also
// identify grid edges that would otherwise pair as unfilled walls.
function gridLines(lines, index, cross, lo, hi, t0, t1) {
  const inside = [], across = [];
  const tol = Math.min(1, 0.09 * (hi.c - lo.c));
  index.each(lo.c + tol, hi.c - tol, t0, t1, (i) => {
    const l = lines[i];
    if (l.lineWidth > 0 && !l.annotation && Math.min(t1, l.t1) - Math.max(t0, l.t0) >= 0.75 * (t1 - t0)) inside.push(l);
  });
  cross.each(t0 - tol, t1 + tol, lo.c, hi.c, (i) => {
    const l = cross.items[i];
    if (l.t0 <= lo.c + tol && l.t1 >= hi.c - tol) across.push(l);
  });
  if (across.length >= 5 && across.at(-1).c - across[0].c >= 0.75 * (t1 - t0)) {
    const gaps = across.slice(1).map((l, i) => l.c - across[i].c).sort((a, b) => a - b);
    const pitch = gaps[gaps.length >> 1];
    if (gaps.filter((d) => Math.abs(d - pitch) < 0.18 * pitch).length >= 0.75 * gaps.length) {
      // Keep lines extending beyond the paving.
      return [lo, ...inside, hi].filter((l) => l.t0 >= t0 - tol && l.t1 <= t1 + tol)
        .concat(across.filter((l) => l.t0 >= lo.c - tol && l.t1 <= hi.c + tol).map((l) => l.line));
    }
  }
  return inside.length ? [] : null;
}

function readFamily(family, runs) {
  const { lo, hi, marks } = family;
  const width = hi.c - lo.c;
  marks.sort((a, b) => a.t - b.t);
  const gaps = marks.slice(1).map((m, i) => m.t - marks[i].t).sort((a, b) => a - b);
  const median = gaps[gaps.length >> 1];
  if (median > 1.6 * width || median < 0.06 * width) return;
  // A hatch of paired strokes has two pitches. The quartiles estimate
  // them without depending on which half of a pair the jamb clipped.
  const short = gaps[gaps.length >> 2], long = gaps[(3 * gaps.length) >> 2];
  const twoPitches = short >= 0.06 * width && long <= 1.6 * width && short <= 0.75 * long;
  // Allow a missed stroke, but never carry a fill across an opening.
  for (let i = 0, j; i < marks.length; i = j) {
    let regular = 0, alternating = twoPitches, expected;
    for (j = i + 1; j < marks.length; j++) {
      const d = marks[j].t - marks[j - 1].t;
      const sameRun = Math.abs(marks[j].run - marks[i].run) < 0.08 * width;
      if (alternating) {
        expected ??= d < (short + long) / 2 ? short : long;
        if (d > 2.2 * long) break;
        alternating = sameRun && Math.abs(d - expected) < 0.18 * expected;
        expected = expected === short ? long : short;
      }
      if (!alternating && d > 2.2 * median) break;
      if (sameRun && Math.abs(d - median) < 0.18 * median) regular++;
    }
    if (j - i < 5) continue;
    // Require three complete cycles in order. Use the larger gap for
    // both end padding and the physical pitch limit at the chosen scale.
    const paired = alternating && j - i >= 7;
    if (!paired && regular < 0.75 * (j - i - 1)) continue;
    const pitch = paired ? long : median;
    const pad = pitch + marks[i].run / 2;
    const t0 = Math.max(lo.t0, hi.t0, marks[i].t - pad);
    const t1 = Math.min(lo.t1, hi.t1, marks[j - 1].t + pad);
    if (t1 - t0 < 3 * width) continue;
    runs.push({ lo, hi, width, pitch, t0, t1, strokes: marks.slice(i, j).map((m) => m.line) });
  }
}

// Once per sheet, not per competing scale. Use the dominant directions
// of long strokes as possible faces, including rotated drawings.
export function hatchBands(lines) {
  const groups = byDirection(lines), out = [];
  const dimension = dimensionTest(lines);
  const candidates = [];
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    let weight = 0;
    for (const i of ids) if (lines[i].lineWidth > 0) weight += lines[i].L ** 2;
    if (weight) candidates.push({ ids, weight });
  }
  candidates.sort((a, b) => b.weight - a.weight);
  for (const { ids } of candidates.slice(0, 6)) {
    const { u, n } = lines[ids[0]];
    const families = new Map();
    let index;
    for (const strokes of groups.values()) {
      if (strokes.length < 5) continue;
      const slant = Math.abs(dot(lines[strokes[0]].u, u));
      if (slant < 0.32 || slant > 0.93) continue;
      index ??= levelIndex(lines, ids);
      for (const s of strokes) {
        const l = lines[s];
        if (!(l.lineWidth > 0) || l.fill || l.annotation) continue;
        const ca = dot(l.a, n), cb = dot(l.b, n), width = Math.abs(cb - ca);
        const ta = dot(l.a, u), tb = dot(l.b, u);
        const a = faceAt(lines, index, ca, ta, width);
        if (a < 0) continue;
        const b = faceAt(lines, index, cb, tb, width);
        if (b < 0 || b === a) continue;
        const [i, j] = ca < cb ? [a, b] : [b, a];
        // Rounding to the PDF coordinate grid can put alternating
        // strokes in two angle clusters. Check their runs together.
        const key = i + "/" + j + "/" + Math.sign((ta - tb) * (ca - cb)) + "/" + styleKey(l);
        if (!families.has(key)) families.set(key, { lo: lines[i], hi: lines[j], marks: [] });
        families.get(key).marks.push({ line: l, t: (ta + tb) / 2, run: Math.abs(tb - ta) });
      }
    }
    const runs = [];
    for (const f of families.values()) if (f.marks.length >= 5) readFamily(f, runs);
    if (!runs.length) continue;
    // Identify paving before looking for plaster on adjacent walls.
    const cross = crossIndex(lines, u, n), paving = new Set();
    for (const run of runs) {
      run.grid = gridLines(lines, index, cross, run.lo, run.hi, run.t0, run.t1);
      if (run.grid) for (const l of run.grid) paving.add(l);
    }
    const excluded = (l) => paving.has(l) || dimension(l);
    const point = (t, c) => ({ x: t * u.x + c * n.x, y: t * u.y + c * n.y });
    for (const run of runs) {
      if (run.grid) {
        if (run.grid.length) out.push(run);
        continue;
      }
      const { lo, hi, width, t0, t1 } = run;
      const left = outerFace(lines, index, -1, lo, width, excluded);
      const right = outerFace(lines, index, 1, hi, width, excluded);
      out.push({ ...run, left, right,
        ring: [point(t0, left.c), point(t1, left.c), point(t1, right.c), point(t0, right.c)] });
    }
  }
  return out;
}

export function hatchEvidence(bands, lines, scale) {
  const rings = [], faces = new Set(), marks = new Set();
  if (!bands.length) return { lines, rings };
  const k = scale.cmPerUnit, cut = strongFaces(lines, k);
  for (const b of bands) {
    if (scale.source !== "none" && (b.width * k < 6.5 || b.width * k > 45 || b.pitch * k > 21)) continue;
    if (!cut(b.lo) && !cut(b.hi)) continue;
    for (const l of b.grid || b.strokes) marks.add(l);
    if (b.grid) continue;
    rings.push(b.ring);
    faces.add(b.left).add(b.right);
  }
  // Paving can share an edge with an actual cut wall.
  for (const l of faces) marks.delete(l);
  if (marks.size) lines = lines.filter((l) => !marks.has(l)).map((l) => faces.has(l) ? { ...l, hatched: true, annotation: false } : l);
  return { lines, rings };
}

// Hatching (and stair treads) are families of close parallels drawn in one
// pen: lines are linked when they overlap, have similar lengths and lie
// within `maxSpacing` of each other (hatch pitch is a few cm on any sheet; a
// wall's two faces are one link, glazing makes four). A family of five or
// more is removed whole. Families interleave freely — two hatch directions
// that happen to be parallel near a 45° wall still form one family.
export function removeHatching(lines, maxSpacing = Infinity) {
  const uf = unionFind(lines.length);
  const groups = new Map();
  lines.forEach((l, i) => {
    const key = l.th + "/" + styleKey(l);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  for (const idx of groups.values()) {
    if (idx.length < 5) continue;
    idx.sort((p, q) => lines[p].c - lines[q].c);
    const index = levelIndex(lines, idx);
    for (const i of idx) {
      const a = lines[i];
      index.each(a.c + 0.3, a.c + Math.min(maxSpacing, 1.5 * a.L), a.t0, a.t1, (j) => {
        const b = lines[j], gap = b.c - a.c;
        if (Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0) <= 0.3 * Math.min(a.L, b.L)) return;
        if (Math.max(a.L, b.L) > 3 * Math.min(a.L, b.L) || gap > 1.5 * Math.min(a.L, b.L)) return;
        uf.union(i, j);
      });
    }
  }
  // a family is hatching when it has 5+ distinct strokes: lines under 1 unit
  // (a point of paper) apart are one stroke drawn more than once — a wall
  // face doubled by its fill's edge or drawn as a hairline strip — and a
  // stack of those is a layered wall, not a hatch. 8+ lines inside one such
  // stroke is shading drawn as lines, which goes too. A hatch is also drawn
  // at one pitch: most gaps between its strokes are near their median, where
  // the faces of a layered wall (lining, leaf, cavity, cladding) are not
  const offsets = new Map();
  lines.forEach((l, i) => {
    if (uf.size(i) < 5) return;
    const r = uf.find(i);
    if (!offsets.has(r)) offsets.set(r, []);
    offsets.get(r).push(l.c);
  });
  const hatch = new Set();
  for (const [r, cs] of offsets) {
    cs.sort((p, q) => p - q);
    let run = 1, dense = false;
    const at = [cs[0]];
    for (let i = 1; i < cs.length; i++) {
      if (cs[i] - cs[i - 1] > 1) { at.push(cs[i]); run = 1; } else if (++run >= 8) dense = true;
    }
    const gaps = at.slice(1).map((c, i) => c - at[i]).sort((p, q) => p - q);
    const median = gaps[gaps.length >> 1];
    const even = gaps.filter((g) => Math.abs(g - median) <= 0.25 * median).length >= 0.6 * gaps.length;
    if ((at.length >= 5 && even) || dense) hatch.add(r);
  }
  return lines.filter((_, i) => uf.size(i) < 5 || !hatch.has(uf.find(i)));
}
