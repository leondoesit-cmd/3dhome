import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { pinnedRank } from '../js/core/rank_presolve.js';
import { rankOf, sketchJacobian, solveSketch } from '../js/sketch_solver.js';

function randomGenerator(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}

test('pinned rank equals the full elimination on sparse matrices full of singleton chains', () => {
  const random = randomGenerator(0x5eed);
  for (let sample = 0; sample < 400; sample++) {
    const rows = 1 + Math.floor(random() * 30), columns = 1 + Math.floor(random() * 30);
    const J = Array.from({ length: rows }, () => Array.from({ length: columns }, () => random() < 0.12 ? random() * 2 - 1 : 0));
    // plant pinned chains: singleton rows, and rows that become singletons once those go
    for (let k = 0; k < rows / 3; k++) {
      const i = Math.floor(random() * rows), j = Math.floor(random() * columns);
      J[i].fill(0); J[i][j] = random() < 0.5 ? 1 : -3.5;
    }
    if (rows > 2 && random() < 0.3) J[rows - 1] = J[0].slice();                  // exact duplicate
    if (rows > 2 && random() < 0.3) J[rows - 2] = J[1].map(v => v * -2);          // scaled duplicate
    // Tolerance 0 is left out on purpose: there the dense elimination counts
    // ~1e-17 round-off left in a duplicated row as rank, which the presolve
    // avoids by never doing that arithmetic. It can only report the same or
    // less there, never more.
    for (const tolerance of [1e-12, 1e-9, 1e-6])
      assert.equal(pinnedRank(J, tolerance, rankOf), rankOf(J, tolerance), `sample ${sample}, tolerance ${tolerance}`);
    assert.ok(pinnedRank(J, 0, rankOf) <= rankOf(J, 0));
  }
});

test('pinned rank handles empty, all-zero and fully pinned matrices', () => {
  assert.equal(pinnedRank([], 1e-9, rankOf), 0);
  assert.equal(pinnedRank([[0, 0], [0, 0]], 1e-9, rankOf), 0);
  assert.equal(pinnedRank([[1, 0], [1, 1], [0, 1]], 1e-9, rankOf), 2, 'a row emptied by the cascade adds nothing');
  assert.equal(pinnedRank([[2, 0, 0], [0, 0, 5], [1, 1, 0]], 1e-9, rankOf), 3);
});

// A grid of points, the origin corner fixed, rows horizontal, columns
// vertical, every edge a distance: one connected component, fully defined.
function gridSketch(n, { nudge = 0, extra = false } = {}) {
  const sketch = { points: [], entities: [], constraints: [] }, id = (i, j) => `p${i}_${j}`;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) sketch.points.push({ id: id(i, j), x: i * 10 + (i && j ? nudge : 0), y: j * 10 });
  sketch.constraints.push({ id: 'origin', type: 'fixed', point: id(0, 0), x: 0, y: 0 });
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    if (i < n) {
      const e = `h${i}_${j}`; sketch.entities.push({ id: e, type: 'line', a: id(i, j), b: id(i + 1, j) });
      sketch.constraints.push({ id: e + 'H', type: 'horizontal', entity: e }, { id: e + 'D', type: 'distance', entity: e, value: 10 });
    }
    if (j < n) {
      const e = `v${i}_${j}`; sketch.entities.push({ id: e, type: 'line', a: id(i, j), b: id(i, j + 1) });
      sketch.constraints.push({ id: e + 'V', type: 'vertical', entity: e }, { id: e + 'D', type: 'distance', entity: e, value: 10 });
    }
  }
  if (extra) sketch.constraints.push({ id: 'repeat', type: 'distance', entity: 'h0_0', value: 10 });
  return sketch;
}

test('a solved connected grid reports the same freedoms, redundancy and status as the global path', () => {
  for (const options of [{}, { nudge: 0.3 }, { extra: true }]) {
    const fast = solveSketch(gridSketch(6, options)), global = solveSketch(gridSketch(6, options), { cluster: false });
    for (const key of ['rank', 'degreesOfFreedom', 'redundancy', 'status', 'converged'])
      assert.deepEqual(fast[key], global[key], JSON.stringify(options) + ' ' + key);
    assert.deepEqual(fast.repeated.sort(), global.repeated.sort());
    assert.deepEqual(fast.conflicts.sort(), global.conflicts.sort());
  }
  const loose = gridSketch(4); loose.constraints = loose.constraints.filter(c => c.id !== 'origin');
  const fast = solveSketch(structuredClone(loose)), global = solveSketch(structuredClone(loose), { cluster: false });
  assert.equal(fast.degreesOfFreedom, global.degreesOfFreedom, 'nothing pinned: the presolve passes the whole matrix on');
  assert.equal(fast.degreesOfFreedom, 2);
});

test('the presolve collapses a fully dimensioned grid instead of eliminating it densely', () => {
  const J = sketchJacobian(gridSketch(14)).J;
  let restRows = null;
  const rank = pinnedRank(J, 1e-9, rows => { restRows = rows.length; return rankOf(rows, 1e-9); });
  assert.equal(rank, rankOf(J, 1e-9));
  assert.equal(restRows, null, 'every unknown is pinned one after another from the fixed corner');
  const time = fn => { const best = []; for (let k = 0; k < 3; k++) { const start = performance.now(); fn(); best.push(performance.now() - start); } return Math.min(...best); };
  const presolved = time(() => pinnedRank(J, 1e-9, rankOf)), dense = time(() => rankOf(J, 1e-9));
  console.log(JSON.stringify({ variables: J[0].length, rows: J.length, denseMs: Math.round(dense * 10) / 10, presolvedMs: Math.round(presolved * 10) / 10 }));
  assert.ok(presolved < dense, 'the presolve is faster than the dense elimination it replaces');
});
