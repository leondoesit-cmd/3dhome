import assert from 'node:assert/strict';
import test from 'node:test';
import { createCadWorkerExecutor } from '../js/core/cad_worker_runtime.js';
import { createExactSaveCache } from '../js/core/exact_save_cache.js';
import { meshDataBounds } from '../js/core/kernel_body.js';
import { compileKernelFeatureTree } from '../js/core/kernel_feature_adapter.js';
import { historyEntryRolled } from '../js/core/parametric_document.js';
import { leavesInputStanding } from '../js/core/rebuild.js';
import { benchModels } from '../tools/bench_edit.mjs';
import { modelerFunctionTexts } from './helpers/modeler_source.mjs';
import { withSetters } from './helpers/source_function.mjs';
import { regenerateFeatures, releaseRegeneration } from '../js/cad_feature_tree.js';
import { shapeToMeshData, shapeMassProperties } from '../js/cad_kernel.js';
import { createParameter } from '../js/core/schema.js';

const [saveModelSource, resolverSource, publicationSource, overridesSource, carriesSource] = modelerFunctionTexts([
  'saveModel',
  'cutTargetFeatureId',
  'publishExactBodies',
  'modelParameterOverrides',
  'carriesFusedCopies',
]);

const saveSource = saveModelSource
  .replace('import("../ui_props.js")', 'Promise.resolve({fillProps(){}})');

const base = { id: 'base', type: 'box', params: { w: 2, h: 2, d: 2 }, inputs: [] };
const finish = { id: 'finish', type: 'fillet', params: { radius: 0.2 }, inputs: ['base'] };
const other = { ...base, id: 'other' };
const basePart = { id: 'part-a', featureId: 'base' };
const otherPart = { id: 'part-b', featureId: 'other' };
const compile = document => ({ ok: true, document, features: document.features });

function workerRun(features, heads, topologyBindings = []) {
  const results = new Map(features.map(({ id }) => {
    const topology = [{ persistentId: `${id}:face:1`, kind: 'face', ownerFeatureId: id }];
    const body = !heads || heads.includes(id)
      ? { topology, verifiedSerializedExact: true, workerMeshData: { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) } }
      : { topology, topologyOnly: true };
    return [id, body];
  }));
  return { ok: true, issues: [], results, topologyBindings };
}

function saveFixture({ parts = [basePart], features = [base, finish], repair, cachedHeads, deliverTopologyOnly, exact, live } = {}) {
  const def = structuredClone({ key: 'model', name: 'Model', parts, features });
  const E = { docType: 'part', def };
  if (exact) {
    def.parameters = { width: createParameter('width', 1) };
    def.parameterOverrides = { width: 2 };
    E.srcItem = { parameterOverrides: live };
  }
  const H = { generation: 1, editRevision: () => 1 };
  const requests = [], writes = [], reads = [], puts = [], reports = [], releases = [];
  const nativeMeshCalls = [], volumes = [];
  const cache = createExactSaveCache();
  if (cachedHeads) assert.equal(cache.put(def, compile(def), workerRun(features, cachedHeads), cachedHeads), true);
  const noop = () => {};
  const context = {
    E, H, currentHistoryNode: () => 0, partHistoryMarker: { savedEdit: 0 }, libraryOpenBaseline: def,
    root: { querySelector: () => ({ value: '', dataset: {} }) },
    t: key => key, tf: key => key, ensureSketchDoc: noop, hasSaveableModelContent: () => true,
    standardsGate: () => true, cloneData: structuredClone, cloneDomain: structuredClone,
    setDocumentDescription: noop, isCanonicalAuthoring: () => true, pruneAbandonedSketches: noop,
    rebindReplacedSketchProfiles: noop, pruneSketchTargetedBodyAppearances: noop, pruneSketchMaterialFields: noop,
    inferAuthoringMode: () => 'canonical', compileKernelFeatureTree: compile,
    exactSaveCache: {
      get(document, compiled, heads, overrides) { reads.push(heads); return cache.get(document, compiled, heads, overrides); },
      put(document, compiled, run, heads, overrides) { puts.push(heads); return cache.put(document, compiled, run, heads, overrides); },
    },
    saveProgress: noop, regenerateFeatures: async (document, options) => {
      requests.push(options);
      if (exact) {
        const run = await regenerateFeatures(document, options);
        volumes.push((await shapeMassProperties(run.results.get('base'))).volume);
        run.topologyBindings = requests.length === 1 ? [{ status: 'rebound' }] : [];
        return run;
      }
      return workerRun(document.features, options.meshHeads, repair && requests.length === 1 ? [{ status: 'rebound' }] : []);
    },
    releaseRegeneration: run => { releases.push(run); if (exact) releaseRegeneration(run); }, captureExactTopology: () => ({}),
    applyDocumentTopologyRebindings: (document, bindings) => {
      if (bindings.length) repair(document);
      return bindings;
    },
    activeParts: document => document.parts, historyEntryRolled, leavesInputStanding, meshDataBounds,
    shapeToMeshData: exact ? shapeToMeshData : body => { nativeMeshCalls.push(body); throw new Error('Unexpected native meshing'); },
    deliverTopologyOnly,
    rebuildParametricDocument: () => ({ ok: true }), externalizeAttachments: async doc => doc,
    saveLib: async doc => { writes.push(doc); return true; }, registerCustomModel: noop,
    S: { items: [] }, markPlannerDirty: noop, commitDefinition: () => ({ affected: [] }),
    refreshCatalogSelect: noop, refreshLib: noop, document: { getElementById: () => null }, render2D: noop,
    flash: noop, report: (_kicker, title, body) => reports.push({ title, body }),
    reconcileModelerDraft: noop, refreshSavedPartMeshes: noop, publishRebuildStatus: noop, refreshModelHistoryPane: noop,
    refreshParts: noop, syncCoach: noop, markDocumentClean: noop,
  };
  const save = new Function(...Object.keys(context), withSetters(`
    ${resolverSource}
    ${carriesSource}
    ${publicationSource}
    ${overridesSource}
    ${saveSource}
    if (deliverTopologyOnly) publishExactBodies = async (_parts, run, _document, meshOf) => {
      await meshOf(run.results.get(deliverTopologyOnly));
    };
    return saveModel;
  `))(...Object.values(context));
  return { save, requests, writes, reads, puts, reports, releases, nativeMeshCalls, volumes };
}

test('Save publishes the overridden box after both the first build and topology repair', async () => {
  for (const live of [{}, { width: 4 }]) {
    const f = saveFixture({ exact: true, live, repair() {},
      features: [{ ...base, params: { x: 0, y: 0, z: 0, w: '$width', h: 2, d: 3 } }] });
    await f.save();
    assert.deepEqual(f.reports, []);
    const width = live.width ?? 2;
    assert.deepEqual(f.volumes, [6 * width, 6 * width]);
    const positions = f.writes[0].parts[0].meshData.positions;
    const xs = positions.filter((_, i) => i % 3 === 0);
    assert.equal(Math.max(...xs) - Math.min(...xs), width);
  }
});

test('Save requests its one publication head for both the cache miss and the repair rebuild', async () => {
  const f = saveFixture({ repair: doc => { doc.features[1].params.radius = 0.25; } });
  await f.save();

  assert.deepEqual(f.requests.map(({ meshHeads }) => meshHeads), [['finish'], ['finish']]);
  assert.deepEqual(f.reads, [['finish']]);
  assert.deepEqual(f.puts, [['finish']]);
  assert.equal(f.releases.length, 2);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].parts[0].meshData.topology[0].ownerFeatureId, 'finish');
});

test('Save requests one head for each distinct published body', async () => {
  const f = saveFixture({ parts: [basePart, otherPart, { ...basePart, id: 'part-c' }], features: [base, finish, other] });
  await f.save();

  assert.deepEqual(f.requests.map(({ meshHeads }) => meshHeads), [['finish', 'other']]);
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.writes[0].parts.map(part => part.meshData.topology[0].ownerFeatureId), ['finish', 'other', 'finish']);
});

for (const [name, parts] of [['an unresolved part', [basePart, { id: 'unresolved' }]], ['no active parts', []]]) {
  test(`Save uses full meshes and the legacy cache rule for ${name}`, async () => {
    const f = saveFixture({ parts, repair: () => {} });
    await f.save();

    assert.deepEqual(f.requests.map(options => [options.restoreMode, Object.hasOwn(options, 'meshHeads')]),
      [['mesh', false], ['mesh', false]]);
    assert.deepEqual(f.reads, [undefined]);
    assert.deepEqual(f.puts, [undefined]);
    assert.equal(f.writes.length, 1);
  });
}

test('Save aborts publication of a topology-only body before a library write', async () => {
  const f = saveFixture({ deliverTopologyOnly: 'base' });
  await f.save();

  assert.deepEqual(f.requests.map(({ meshHeads }) => meshHeads), [['finish']]);
  assert.deepEqual(f.reports, [{ title: 'saveRebuildFailed', body: 'Missing exact body mesh for base' }]);
  assert.deepEqual(f.nativeMeshCalls, []);
  assert.deepEqual(f.puts, []);
  assert.deepEqual(f.writes, []);
  assert.equal(f.releases.length, 1);
});

test('Save publishes every requested head from a covering cache entry without a rebuild', async () => {
  const f = saveFixture({ parts: [basePart, otherPart], features: [base, finish, other], cachedHeads: ['finish', 'other'] });
  await f.save();

  assert.deepEqual(f.reads, [['finish', 'other']]);
  assert.deepEqual(f.requests, []);
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.writes[0].parts.map(part => part.meshData.topology[0].ownerFeatureId), ['finish', 'other']);
});

test('the sketched plate Save meshes one publication head instead of 25 bodies', async () => {
  const { request: { document, head } } = benchModels().find(model => model.name === 'sketched-plate');
  const compiled = compileKernelFeatureTree(document);
  assert.equal(compiled.ok, true);
  const request = { kind: 'regenerate', document: { ...compiled.document, features: compiled.features }, meshOnly: true };
  const full = await createCadWorkerExecutor()(request);
  const selective = await createCadWorkerExecutor()({ ...request, meshHeads: [head] });
  const meshedIds = result => result.results.filter(([, body]) => body.meshData?.positions?.length).map(([id]) => id);

  assert.equal(full.ok, true);
  assert.equal(selective.ok, true);
  assert.equal(meshedIds(full).length, 25);
  assert.deepEqual(meshedIds(selective), [head]);
  assert.deepEqual(selective.results.map(([id]) => id), full.results.map(([id]) => id));
});
