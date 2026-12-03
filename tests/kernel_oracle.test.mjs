// Analytic reference suite (K3, after SolidCraft's oracle): every case in
// tests/oracle/analytic_cases.json is replayed through the exact CAD worker
// and compared with values worked out by hand. Volume to 1e-6 relative, centre
// of mass and bounding box to 1e-6 of the part's size. A case may be listed in
// tests/oracle/known_failing.json (the list may only shrink): it must still
// fail, so a fix has to take it off the list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCadWorkerExecutor } from '../js/core/cad_worker_runtime.js';

const read = name => JSON.parse(readFileSync(new URL('./oracle/' + name, import.meta.url), 'utf8'));
const { cases } = read('analytic_cases.json');
const knownFailing = new Set(read('known_failing.json').cases || []);
const store = { async get() { return null; }, async put() {}, async remove() {} };

function compare(expected, measured) {
  const problems = [];
  const size = Math.max(...expected.bounds.max.map((value, i) => value - expected.bounds.min[i]));
  const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
  if (!near(measured.volume, expected.volume, Math.abs(expected.volume) * 1e-6)) problems.push(`volume ${measured.volume} != ${expected.volume}`);
  for (const axis of ['x', 'y', 'z']) if (!near(measured.centerOfMass[axis], expected.centerOfMass[axis], size * 1e-6))
    problems.push(`centre ${axis} ${measured.centerOfMass[axis]} != ${expected.centerOfMass[axis]}`);
  const bounds = measured.bounds || {};
  const min = Array.isArray(bounds.min) ? bounds.min : [bounds.x0 ?? bounds.min?.x, bounds.y0 ?? bounds.min?.y, bounds.z0 ?? bounds.min?.z];
  const max = Array.isArray(bounds.max) ? bounds.max : [bounds.x1 ?? bounds.max?.x, bounds.y1 ?? bounds.max?.y, bounds.z1 ?? bounds.max?.z];
  // OCCT bounding boxes may be enlarged by the shape's tolerance; allow 1e-4 of the size.
  for (let i = 0; i < 3; i++) {
    if (!near(min[i], expected.bounds.min[i], size * 1e-4)) problems.push(`bounds min[${i}] ${min[i]} != ${expected.bounds.min[i]}`);
    if (!near(max[i], expected.bounds.max[i], size * 1e-4)) problems.push(`bounds max[${i}] ${max[i]} != ${expected.bounds.max[i]}`);
  }
  return problems;
}

test('every reference case states its formula and the known-failing list names real cases', () => {
  assert.ok(cases.length >= 8);
  for (const item of cases) assert.ok(item.id && item.formula && item.document && item.expected, item.id);
  for (const id of knownFailing) assert.ok(cases.some(item => item.id === id), 'known failing ' + id + ' is a case');
});

for (const item of cases) test(`oracle ${item.id}: ${item.formula}`, async () => {
  const execute = createCadWorkerExecutor({ bodyStore: store });
  const result = await execute({ kind: 'regenerate', document: structuredClone(item.document), head: item.head, massProperties: true });
  const payload = result.results.find(([id]) => id === item.head)?.[1];
  const measured = payload?.massProperties;
  const problems = !result.ok || !measured ? ['did not build: ' + JSON.stringify(result.issues)] : compare(item.expected, measured);
  if (knownFailing.has(item.id)) assert.ok(problems.length > 0, item.id + ' now passes: take it off tests/oracle/known_failing.json');
  else assert.deepEqual(problems, [], item.id);
});
