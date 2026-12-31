import { entityPoints, sketchJacobian } from "./numeric.js";

// Express each pivot coordinate in terms of the free coordinates. The
// auxiliary rows steer nonlinear convergence but add no physical constraint.
function nullSpace(J, columns) {
  const rows = J.map((row) => {
    const scale = row.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);
    return scale ? row.map((value) => value / scale) : row.slice();
  });
  const pivots = new Map(), free = [];
  for (let col = 0; col < columns; col++) {
    const rank = pivots.size;
    let best = rank;
    for (let i = rank + 1; i < rows.length; i++) {
      if (Math.abs(rows[i][col]) > Math.abs(rows[best][col])) best = i;
    }
    if (!rows[best] || Math.abs(rows[best][col]) <= 1e-9) { free.push(col); continue; }
    [rows[rank], rows[best]] = [rows[best], rows[rank]];
    const row = rows[rank], diagonal = row[col];
    for (let j = col; j < columns; j++) row[j] /= diagonal;
    for (let i = 0; i < rows.length; i++) {
      if (i === rank || !rows[i][col]) continue;
      const multiple = rows[i][col];
      for (let j = col; j < columns; j++) rows[i][j] -= row[j] * multiple;
    }
    pivots.set(col, row);
  }
  return free.map((col) => {
    const mode = Array(columns).fill(0);
    mode[col] = 1;
    for (const [pivot, row] of pivots) mode[pivot] = -row[col];
    const magnitude = mode.reduce((peak, value) => Math.max(peak, Math.abs(value)), 1);
    return mode.map((value) => value / magnitude);
  });
}

export function sketchMobility(sketch) {
  const { J, owners, variables } = sketchJacobian(sketch);
  const modes = nullSpace(J.filter((_, index) => !owners[index]?.auxiliary), variables.length);
  const coordinates = new Map();
  variables.forEach(({id, key}, index) => {
    if (!coordinates.has(id)) coordinates.set(id, {});
    coordinates.get(id)[key] = index;
  });
  const points = new Map((sketch.points || []).map((point) => {
    const { x, y } = coordinates.get(point.id) || {};
    const directions = [];
    for (const mode of modes) {
      const u = mode[x] || 0, v = mode[y] || 0, size = Math.hypot(u, v);
      if (size <= 1e-7) continue;
      directions.push({ u: u / size, v: v / size });
      if (directions.length === 1) continue;
      const [a, b] = directions;
      if (Math.abs(a.u * b.v - a.v * b.u) <= 1e-6) { directions.pop(); continue; }
      directions.splice(0, 2, {u: 1, v: 0}, {u: 0, v: 1});
      break;
    }
    return [point.id, directions];
  }));
  const entities = new Map((sketch.entities || []).map((entity) => {
    const scalars = Object.entries(coordinates.get(entity.id) || {})
      .filter(([, index]) => modes.some((mode) => Math.abs(mode[index]) > 1e-7))
      .map(([key]) => key);
    const movable = scalars.length > 0 || entityPoints(sketch, entity).some((point) => points.get(point.id)?.length);
    return [entity.id, { movable, scalars }];
  }));
  return { degreesOfFreedom: modes.length, points, entities };
}
