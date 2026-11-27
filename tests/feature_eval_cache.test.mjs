// The worker's feature result cache (live native bodies + serialized ones)
// must never change what a rebuild produces: every step of an edit session on
// one warm executor is compared with the same document built from scratch.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCadWorkerExecutor} from '../js/core/cad_worker_runtime.js';

const memoryStore = () => { const map = new Map(); return {
  async get(key) { return map.get(key) || null; }, async put(key, payload) { map.set(key, payload); }, async remove(key) { map.delete(key); },
}; };

function part(overrides = {}) {
  const parameters = { w: { value: 24 }, r: { value: 1.2 }, holeR: { value: 2 }, ...overrides };
  const features = [{ id: 'plate', type: 'box', params: { w: '$w', h: 16, d: 2 }, inputs: [] }];
  let body = 'plate';
  for (let i = 0; i < 4; i++) {
    features.push({ id: 'boss' + i, type: 'cylinder', params: { r: '$r', h: 3, axis: 'z', x: 4 + i * 5, y: 8, z: 2 }, inputs: [] });
    features.push({ id: 'join' + i, type: 'union', params: {}, inputs: [body, 'boss' + i] });
    body = 'join' + i;
  }
  features.push({ id: 'hole', type: 'cylinder', params: { r: '$holeR', h: 10, axis: 'z', x: 12, y: 4, z: -2 }, inputs: [] });
  features.push({ id: 'cut', type: 'subtract', params: {}, inputs: [body, 'hole'] });
  features.push({ id: 'trim', type: 'box', params: { x: 20, y: -1, w: 10, h: 4, d: 10, z: -1 }, inputs: [] });
  features.push({ id: 'final', type: 'subtract', params: {}, inputs: ['cut', 'trim'] });
  return { features, sketches: [], references: [], parameters };
}

// What a rebuild hands back, without the run-specific parts (timings).
function outcome(result) {
  const [id, payload] = result.results.at(-1);
  return {
    ok: result.ok, head: id,
    volume: Math.round(payload.massProperties.volume * 1e6) / 1e6,
    area: Math.round(payload.massProperties.area * 1e6) / 1e6,
    faces: payload.topology.filter(item => item.kind === 'face').map(item => item.persistentId).sort(),
    edges: payload.topology.filter(item => item.kind === 'edge').length,
    bindings: (result.topologyBindings || []).map(binding => binding.persistentId || binding.reference?.persistentId || null),
    issues: result.issues.map(issue => issue.code || issue.message).sort(),
  };
}

async function rebuild(execute, document, head = 'final') {
  let recomputed = 0, restored = 0;
  const result = await execute({ kind: 'regenerate', document, head, massProperties: true }, event => {
    if (event?.stage === 'rebuild' && event.featureId) recomputed += 1;
    if (event?.stage === 'cache') restored += 1;
  });
  return { result, recomputed: recomputed - restored, restored };
}

test('every step of an edit session equals the same document built from scratch', async () => {
  const warm = createCadWorkerExecutor({ bodyStore: memoryStore() });
  const session = [
    ['build', part()],
    ['late edit', part({ holeR: { value: 2.5 } })],
    ['set back', part()],
    ['early edit', part({ w: { value: 26 } })],
    ['undo', part()],
    ['redo', part({ w: { value: 26 } })],
    ['middle edit', part({ w: { value: 26 }, r: { value: 1 } })],
    ['undo twice', part()],
  ];
  const counts = {};
  for (const [step, document] of session) {
    const cached = await rebuild(warm, document);
    const fresh = await rebuild(createCadWorkerExecutor({ bodyStore: memoryStore() }), structuredClone(document));
    assert.deepEqual(outcome(cached.result), outcome(fresh.result), step + ': cached rebuild equals a fresh one');
    assert.equal(fresh.restored, 0);
    counts[step] = cached.recomputed;
  }
  // Keys are cumulative: the hole and every feature after it (cut, trim box, final cut).
  assert.equal(counts['late edit'], 4, 'only the edited hole and the features after it recompute');
  assert.equal(counts['set back'], 0, 'setting a value back recomputes nothing');
  assert.equal(counts.undo, 0);
  assert.equal(counts.redo, 0);
  assert.equal(counts['undo twice'], 0);
});

test('an earlier head restores only its prefix and a later full rebuild still matches', async () => {
  const warm = createCadWorkerExecutor({ bodyStore: memoryStore() });
  await rebuild(warm, part());
  const early = await rebuild(warm, part({ r: { value: 1.4 } }), 'join1');
  const fresh = await rebuild(createCadWorkerExecutor({ bodyStore: memoryStore() }), part({ r: { value: 1.4 } }), 'join1');
  assert.deepEqual(outcome(early.result), outcome(fresh.result));
  const full = await rebuild(warm, part({ r: { value: 1.4 } }));
  const fullFresh = await rebuild(createCadWorkerExecutor({ bodyStore: memoryStore() }), part({ r: { value: 1.4 } }));
  assert.deepEqual(outcome(full.result), outcome(fullFresh.result), 'bodies restored for the early head feed the full one');
});

test('the live cache stays bounded over a long run of distinct edits and keeps answering correctly', async () => {
  const warm = createCadWorkerExecutor({ bodyStore: memoryStore() });
  const features = part().features.length;
  let last = null;
  for (let i = 0; i < 32; i++) {
    const document = part({ holeR: { value: 1 + i * 0.05 } });
    last = await rebuild(warm, document);
    assert.equal(last.result.ok, true, 'edit ' + i);
  }
  const stats = warm.cacheStats();
  // Every edit makes 4 new bodies (hole, cut, trim, final); the 9 before the
  // hole never change. 8 runs of new bodies plus that prefix is the ceiling.
  const unchanged = 9, perEdit = features - unchanged;
  assert.ok(stats.liveBodies <= unchanged + perEdit * 8, 'live bodies are evicted (holds ' + stats.liveBodies + ')');
  assert.ok(stats.liveBodies < unchanged + perEdit * 32, 'far fewer than one set per edit');
  const fresh = await rebuild(createCadWorkerExecutor({ bodyStore: memoryStore() }), part({ holeR: { value: 1 + 31 * 0.05 } }));
  assert.deepEqual(outcome(last.result), outcome(fresh.result), 'after 32 edits and evictions the answer is still exact');
});

test('a finish preview on a live head body leaves that body usable for the next rebuild', async () => {
  const warm = createCadWorkerExecutor({ bodyStore: memoryStore() });
  const document = part();
  await rebuild(warm, document);
  const head = (await warm({ kind: 'topology', document, head: 'final' })).topology;
  assert.ok(head.length > 0);
  const again = await rebuild(warm, document);
  assert.equal(again.recomputed, 0, 'the topology request reused, and did not release, the live bodies');
  const fresh = await rebuild(createCadWorkerExecutor({ bodyStore: memoryStore() }), structuredClone(document));
  assert.deepEqual(outcome(again.result), outcome(fresh.result));
});

// A sketch-driven part through the editor's canonical path: two profile
// extrusions joined, a third cut out. Extrusions record resolvedExtrusions.
import {createPartDocument, createFeatureDefinition, recordSketchInHistory} from '../js/core/parametric_document.js';
function sketchedPart({ t = 2, bossH = 3, holeR = 1.5 } = {}) {
  const doc = createPartDocument({ name: 'Sketched', units: { length: 'mm' }, metadata: { authoringSystem: 'parametric-v1' } });
  const circle = (id, x, y, r) => ({ id, name: id, plane: 'top', offset: 0, points: [{ id: 1, x, y }], entities: [{ id: 2, type: 'circle', c: 1, r }], constraints: [] });
  recordSketchInHistory(doc, { id: 'plateSketch', name: 'Plate', plane: 'top', offset: 0,
    points: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 20, y: 0 }, { id: 3, x: 20, y: 12 }, { id: 4, x: 0, y: 12 }],
    entities: [{ id: 5, type: 'line', a: 1, b: 2 }, { id: 6, type: 'line', a: 2, b: 3 }, { id: 7, type: 'line', a: 3, b: 4 }, { id: 8, type: 'line', a: 4, b: 1 }],
    constraints: [] });
  createFeatureDefinition(doc, 'extrude', { id: 'plate', name: 'Plate', references: { sketches: ['plateSketch'] },
    params: { sketchId: 'plateSketch', profileEntityIds: [5, 6, 7, 8], depth: t } });
  recordSketchInHistory(doc, circle('bossSketch', 6, 6, 2));
  createFeatureDefinition(doc, 'extrude', { id: 'boss', name: 'Boss', inputs: ['plate'], references: { sketches: ['bossSketch'], features: ['plate'] },
    params: { sketchId: 'bossSketch', profileEntityIds: [2], depth: bossH, operation: 'add' } });
  recordSketchInHistory(doc, circle('holeSketch', 15, 6, holeR));
  createFeatureDefinition(doc, 'extrudeCut', { id: 'hole', name: 'Hole', inputs: ['boss'], references: { sketches: ['holeSketch'], features: ['boss'] },
    params: { sketchId: 'holeSketch', profileEntityIds: [2] } });
  return doc;
}
const extrusions = result => [...(result.resolvedExtrusions || [])].map(([id, params]) => [id, JSON.stringify(params)]).sort();

test('sketch-driven extrusions are restored with their resolved parameters and equal a fresh build', async () => {
  const warm = createCadWorkerExecutor({ bodyStore: memoryStore() });
  const session = [['build', {}], ['late sketch edit', { holeR: 2 }], ['set back', {}], ['early edit', { t: 3 }], ['undo', {}], ['redo', { t: 3 }]];
  const counts = {};
  for (const [step, values] of session) {
    const request = document => ({ kind: 'regenerate', canonical: true, document, massProperties: true });
    let recomputed = 0, restored = 0;
    const cached = await warm(request(sketchedPart(values)), event => {
      // Sketch features only mark their sketch (no body), so they are not counted.
      if (event?.stage === 'rebuild' && event.featureId && !String(event.featureId).startsWith('feature:sketch:')) recomputed += 1;
      if (event?.stage === 'cache') restored += 1;
    });
    const fresh = await createCadWorkerExecutor({ bodyStore: memoryStore() })(request(sketchedPart(values)));
    assert.equal(fresh.ok, true, step);
    assert.deepEqual(outcome(cached), outcome(fresh), step + ': body, names and issues');
    assert.deepEqual(extrusions(cached), extrusions(fresh), step + ': resolved extrusions replayed exactly');
    assert.deepEqual([...cached.boundaryUpdates].map(([id]) => id).sort(), [...fresh.boundaryUpdates].map(([id]) => id).sort(), step);
    counts[step] = recomputed - restored;
  }
  assert.ok(counts['late sketch edit'] > 0 && counts['late sketch edit'] < counts.build, 'a late sketch edit recomputes only the end of the history');
  assert.equal(counts['set back'], 0);
  assert.equal(counts.undo, 0);
  assert.equal(counts.redo, 0);
});
