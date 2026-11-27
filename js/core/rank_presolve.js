// Exact presolve for the rank of a sketch Jacobian (the degrees-of-freedom
// count), after SolidCraft's constructive elimination.
//
// A row with a single nonzero entry pins its variable: a fixed coordinate, or
// the other end of a horizontal line once its first end is pinned, or a width
// once both its line's y values are pinned. Eliminating that row with its
// column changes no other entry (only that column's values in other rows are
// cleared, and the column is gone), so
//     rank(J) = 1 + rank(J without that row and that column)
// exactly. Clearing the column can leave other rows with a single nonzero
// entry, so the elimination cascades through constraint chains and a sketch
// dimensioned from a fixed corner collapses to nothing; only what is left goes
// to the full elimination (`rankOfRest`).
//
// Only row singletons are taken, and only when the entry is clearly nonzero
// next to the row's own largest entry. A row that becomes a singleton during
// the cascade keeps its original value there, which can be round-off (1e-17)
// beside a large entry already eliminated: the full elimination, which scales
// each row by its peak, drops it under the tolerance, so it must not pin
// anything. Such a row, and anything borderline, is left to `rankOfRest`.
// A row that starts as a singleton is its own peak and always qualifies.
// Column singletons are left alone for the same reason.

// Index the nonzeros of J once; `rank(keep)` then ranks any subset of its rows
// (all of them by default) in time proportional to their nonzeros plus
// whatever the cascade leaves for `rankOfRest`.
export function pinnedRankPlan(J) {
  const rows = J.length, columns = J[0]?.length || 0;
  const rowColumns = new Array(rows), columnRows = Array.from({ length: columns }, () => []), peak = new Float64Array(rows);
  for (let i = 0; i < rows; i++) {
    const row = J[i], nonzero = [];
    for (let j = 0; j < columns; j++) if (row[j] !== 0) { nonzero.push(j); columnRows[j].push(i); peak[i] = Math.max(peak[i], Math.abs(row[j])); }
    rowColumns[i] = nonzero;
  }
  function rank(tolerance, rankOfRest, keep = null) {
    // An entry at or under tolerance x its row's largest entry is what the full
    // elimination, which scales each row by that entry, treats as zero: the
    // presolve treats it as zero too (a horizontal line's distance row carries
    // ~1e-12 in y). A pin must stand well clear of the tolerance.
    const noise = tolerance > 0 ? tolerance : 0, minimum = Math.max(1e-6, noise * 1e3);
    const active = keep || Array.from({ length: rows }, (_, i) => i);
    if (!active.length || !columns) return active.length ? rankOfRest(active.map(i => J[i]), tolerance) : 0;
    const fallback = () => rankOfRest(keep ? active.map(r => J[r]) : J, tolerance);
    const inSet = new Uint8Array(rows), count = new Int32Array(rows), queue = [];
    const significant = new Array(rows), byColumn = new Map();
    for (const i of active) {
      inSet[i] = 1;
      const list = rowColumns[i].filter(j => Number.isFinite(J[i][j]) && Math.abs(J[i][j]) > noise * peak[i]);
      if (list.length !== rowColumns[i].filter(j => !Number.isFinite(J[i][j])).length + list.length) return fallback();
      significant[i] = list; count[i] = list.length;
      for (const j of list) { if (!byColumn.has(j)) byColumn.set(j, []); byColumn.get(j).push(i); }
      if (count[i] === 1 && Math.abs(J[i][list[0]]) > minimum * peak[i]) queue.push(i);
    }
    if (!queue.length) return fallback();
    const rowGone = new Uint8Array(rows), columnGone = new Uint8Array(columns);
    let pinned = 0;
    while (queue.length) {
      const r = queue.pop();
      if (rowGone[r] || count[r] !== 1) continue;
      let c = -1;
      for (const j of significant[r]) if (!columnGone[j]) { c = j; break; }
      if (c < 0 || !(Math.abs(J[r][c]) > minimum * peak[r])) continue;
      rowGone[r] = 1; columnGone[c] = 1; pinned += 1;
      for (const i of byColumn.get(c) || []) {
        if (!inSet[i] || rowGone[i]) continue;
        count[i] -= 1;
        if (count[i] === 0) rowGone[i] = 1;          // nothing significant left: adds no rank
        else if (count[i] === 1) queue.push(i);
      }
    }
    const keptColumns = [];
    for (let j = 0; j < columns; j++) if (!columnGone[j]) keptColumns.push(j);
    const rest = [];
    if (keptColumns.length) for (const i of active) if (!rowGone[i]) {
      const keepSet = new Set(significant[i]);
      const values = keptColumns.map(j => (keepSet.has(j) ? J[i][j] : 0));
      // The full elimination scales a row by its largest entry. If that entry
      // sat in a removed column, the rest of the row would be scaled up and
      // what is under the tolerance could count as rank, so the exact identity
      // no longer carries over to the floating-point answer: rank the whole
      // matrix as before instead.
      let restPeak = 0;
      for (const value of values) restPeak = Math.max(restPeak, Math.abs(value));
      if (restPeak < peak[i]) return fallback();
      rest.push(values);
    }
    return pinned + (rest.length ? rankOfRest(rest, tolerance) : 0);
  }
  return { rank };
}

export function pinnedRank(J, tolerance, rankOfRest) {
  if (!J.length || !(J[0]?.length)) return rankOfRest(J, tolerance);
  return pinnedRankPlan(J).rank(tolerance, rankOfRest);
}
