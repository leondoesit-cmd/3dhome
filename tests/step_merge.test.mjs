import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { modelerFunctionTexts } from './helpers/modeler_source.mjs';
import * as kernel from '../js/cad_kernel.js';
import { regenerateFeatures, releaseRegeneration } from '../js/cad_feature_tree.js';
import { createHistory } from '../js/edit_history.js';
import { draftHasContent } from '../js/modeler_draft.js';
import { createPartDocument, ensureParametricDocument, insertHistoryEntry, historyEntryRolled } from '../js/core/parametric_document.js';
import { sampleBodies } from '../js/core/sample_bodies.js';
import { createParameter } from '../js/core/schema.js';
import { compileKernelFeatureTree } from '../js/core/kernel_feature_adapter.js';
import { createImportedDefinition, detectStepLengthUnit, normalizeImportedGeometry, stepUnitCorrection } from '../js/core/import_normalization.js';
import { encodeBinaryPayload } from '../js/core/binary_payload.js';
import { inferAuthoringMode } from '../js/core/authoring_mode.js';
import { evaluateMassProperties } from '../js/cad_mass_properties.js';
import { captureExactTopology } from '../js/core/exact_topology_cache.js';
import { synchronizeExtrusionProjections } from '../js/core/extrusion_projection.js';
import { meshDataBounds } from '../js/core/kernel_body.js';
import { mergeSmoothTopology, resolveMergedTopology } from '../js/core/topology.js';
import { topologyReferenceFromEntry } from '../js/modeler_pick_geometry.js';
import { meshCircleEntries, holeAndCutEdges } from '../js/modeler_mesh_geometry.js';
import { structuredStepTree } from '../js/core/evaluate_document.js';
import { createCadWorkerExecutor } from '../js/core/cad_worker_runtime.js';

const names = ['importStepDocument', 'modelParameterOverrides', 'rebuildFailureMessage', 'exactRunStamp',
  'exactRunIsCurrent', 'cutTargetFeatureId', 'carriesFusedCopies', 'massBodyKey', 'publishExactBodies',
  'topologyEntriesForPart', 'rawTopologyPickCandidate', 'pickOwnerChain', 'pickPartsFor', 'liftToTopComponent'];

async function merge(def, overrides = {}) {
  const E = { docType: 'part', def, srcItem: { parameterOverrides: overrides } };
  const H = createHistory({ get: () => JSON.stringify(E.def), set: s => { E.def = JSON.parse(s); } }).seed();
  const messages = [];
  const deps = {
    ...kernel, E, H, regenerateFeatures, releaseRegeneration, compileKernelFeatureTree, historyEntryRolled,
    captureExactTopology, synchronizeExtrusionProjections, meshDataBounds,
    mergeSmoothTopology, resolveMergedTopology, topologyReferenceFromEntry, fin: Number.isFinite,
    topologyMergeCache: new WeakMap(), meshCircleEntries, holeAndCutEdges,
    draftHasContent, createImportedDefinition, detectStepLengthUnit, normalizeImportedGeometry, stepUnitCorrection,
    encodeBinaryPayload, ensureParametricDocument, insertHistoryEntry, inferAuthoringMode, cloneData: structuredClone,
    document: { createElement: () => ({ addEventListener() {} }) }, root: { querySelector: () => null },
    activeParts: d => d.parts, uid: () => 'new', documentDirty: () => false,
    documentOwnership: () => ({}), documentStillOwned: () => true, currentHistoryNode: () => H.length(),
    flash: message => messages.push(message), t: k => k, tf: k => k, sizeInMillimetres() {},
    pushUndo: label => H.push(label), releaseExactRun() {}, scheduleModelerDraft() {},
    syncHead() {}, refreshAll() {}, setMode() {}, fitPreview() {},
  };
  const editor = Function(...Object.keys(deps), modelerFunctionTexts(names).join('\n') +
    ';return {importStepDocument,exactRunIsCurrent,massBodyKey,cutTargetFeatureId,rawTopologyPickCandidate} ')(...Object.values(deps));
  const box = await kernel.makeBrepPrimitive({ type: 'box', x: 0, y: 0, z: 0, w: 1, h: 2, d: 3 });
  try {
    const bytes = await kernel.exportStep(box);
    await editor.importStepDocument({ name: 'box.step', size: bytes.length, arrayBuffer: async () => bytes });
  } finally { kernel.disposeBrep(box); }
  assert.ok(E.brepRun, messages.at(-1));
  return { E, H, editor };
}

test('merging STEP into Stepped tube keeps the cut and both exact bodies through one Undo', async () => {
  const sample = JSON.parse(readFileSync(new URL('../assets/cad-samples/stepped-tube.json', import.meta.url)));
  const def = createPartDocument({ ...sample, parts: sampleBodies(sample), metadata: { authoringSystem: 'parametric-v1' } });
  const before = JSON.stringify(def);
  const { E, H, editor } = await merge(def);
  try {
    assert.ok(editor.exactRunIsCurrent());
    assert.equal(E.def.parts.length, 2);
    const cut = def.features.at(-1).id;
    assert.equal(E.def.features.at(-2).type, 'extrudeCut');
    const compiled = compileKernelFeatureTree(E.def);
    assert.deepEqual([...E.brepRun.results.keys()], compiled.features.map(f => f.id));
    const mass = await evaluateMassProperties(E.def, {
      bodyKey: part => editor.massBodyKey(part, E.def),
      buildSolid: part => E.brepRun.results.get(editor.massBodyKey(part, E.def)),
      releaseSolid() {},
    });
    assert.equal(mass.accuracy, 'exact');
    assert.equal(mass.bodies.length, 2);
    const tubeVolume = Math.PI * (4 * 6 + 0.25 * 0.8 + 1.7 ** 2 * 1.2 - 1.2 ** 2 * 5.5);
    assert.ok(Math.abs(mass.bodies[0].volume - tubeVolume) < 1e-6);
    assert.ok(Math.abs(mass.bodies[1].volume - 6) < 1e-6);
    assert.ok(E.brepRun.results.get(cut).topology.some(entry => entry.kind === 'face' && entry.descriptor.radius === 1.2));
    for (const part of E.def.parts) {
      const head = editor.cutTargetFeatureId(part, E.def);
      const ranges = part.meshData.faceRanges;
      const face = E.brepRun.results.get(head).topology.find(entry =>
        entry.kind === 'face' && (head !== cut || entry.descriptor.radius === 1.2));
      const range = ranges.find(item => item.persistentId === face.persistentId);
      const picked = editor.rawTopologyPickCandidate({
        object: { userData: { cadPart: part.id, cadFaceRanges: ranges } },
        face: { normal: {} }, faceIndex: range.triangleStart,
      }, {});
      assert.equal(picked.reference.ownerFeatureId, face.ownerFeatureId);
      assert.equal(picked.reference.persistentId, face.persistentId);
      assert.ok(E.brepRun.results.get(head).subshapes.has(picked.reference.persistentId));
    }
    const request = structuredStepTree({
      docType: 'part', def: E.def, activeParts: d => d.parts, headOf: editor.cutTargetFeatureId,
    });
    const result = await createCadWorkerExecutor()({ kind: 'structured-step', ...request });
    assert.equal(result.bodies, 2);
    const read = await kernel.importStep(result.bytes);
    try {
      const exported = await kernel.shapeMassProperties(read);
      assert.equal(exported.solidCount, 2);
      assert.ok(Math.abs(exported.volume - mass.volumeCm3) < 1e-6);
    } finally { kernel.disposeBrep(read); }
    H.undo();
    assert.equal(JSON.stringify(E.def), before);
  } finally { releaseRegeneration(E.brepRun); }
});

test('STEP merge inserts an active body before the rolled-back cut and Undo restores the bar', async () => {
  const sample = JSON.parse(readFileSync(new URL('../assets/cad-samples/stepped-tube.json', import.meta.url)));
  const def = createPartDocument({ ...sample, parts: sampleBodies(sample), metadata: { authoringSystem: 'parametric-v1' } });
  def.rollbackIndex = def.history.length - 1;
  const cut = def.history.at(-1).targetId;
  const before = JSON.stringify(def);
  const { E, H } = await merge(def);
  try {
    const id = E.sel.featureId;
    assert.ok(E.brepRun.results.has(id));
    assert.equal((await kernel.shapeMassProperties(E.brepRun.results.get(id))).volume, 6);
    assert.equal(E.brepRun.results.has(cut), false);
    assert.equal(E.def.history[E.def.rollbackIndex].targetId, cut);
    assert.equal(E.def.history[E.def.rollbackIndex - 1].targetId, id);
    H.undo();
    assert.equal(JSON.stringify(E.def), before);
  } finally { releaseRegeneration(E.brepRun); }
});

for (const [label, live, volume] of [['saved', {}, 12], ['live', { width: 4 }, 24]]) {
  test('STEP merge uses the ' + label + ' override', async () => {
    const def = createPartDocument({
      metadata: { authoringSystem: 'parametric-v1' }, parameters: { width: createParameter('width', 1) },
      parts: [{ id: 'old', kind: 'box', featureId: 'base', x0: 0, y0: 0, z0: 0, x1: 1, y1: 2, z1: 3 }],
      features: [{ id: 'base', type: 'box', inputs: [], params: { x: 0, y: 0, z: 0, w: '$width', h: 2, d: 3 } }],
    });
    def.parameterOverrides = { width: 2 };
    const { E } = await merge(def, live);
    try {
      assert.equal((await kernel.shapeMassProperties(E.brepRun.results.get('base'))).volume, volume);
    } finally { releaseRegeneration(E.brepRun); }
  });
}
