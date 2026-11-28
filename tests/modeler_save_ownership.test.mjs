import assert from 'node:assert/strict';
import test from 'node:test';
import { modelerSource } from './helpers/modeler_source.mjs';
import { sourceFunctionText, withSetters } from './helpers/source_function.mjs';

const source = modelerSource();
const saveSource = sourceFunctionText(source, 'saveModel')
  .replace('import("../ui_props.js")', 'Promise.resolve({fillProps(){}})');
const overridesSource = sourceFunctionText(source, 'modelParameterOverrides');

function saveFixture({
  exactOK = true, validationOK = true, attachmentStore = async doc => doc,
  libraryWrite = async () => true, libraryConflict = false,
} = {}) {
  const def = { key: 'part-a', name: 'Part A', parameters: { depth: { value: 2 } }, parts: [] };
  const E = { docType: 'part', def, srcItem: { parameterOverrides: { depth: 4 } } };
  const exactRun = { ok: exactOK, issues: exactOK ? [] : [
    { code: 'regeneration-failed', severity: 'error', message: 'Exact rebuild failed' },
  ] };
  const validations = [], writes = [], releases = [], reports = [], refreshes = [], messages = [], flashes = [];
  const saveButton = { dataset: {} };
  let edit = 1, onProgress;
  const rebuild = Promise.withResolvers();
  const noop = () => {};
  const context = {
    E, H: { generation: 1, editRevision: () => edit }, currentHistoryNode: () => 0,
    partHistoryMarker: { savedEdit: 0 }, libraryOpenBaseline: def,
    root: { querySelector: selector => selector === '#mdSave' ? saveButton : { value: '' } },
    t: key => key, tf: (key, args) => `${key} ${args.name}`, ensureSketchDoc: noop,
    hasSaveableModelContent: () => true, standardsGate: () => true,
    cloneData: structuredClone, cloneDomain: structuredClone,
    setDocumentDescription: noop, isCanonicalAuthoring: () => true, pruneAbandonedSketches: noop,
    rebindReplacedSketchProfiles: noop, pruneSketchTargetedBodyAppearances: noop, pruneSketchMaterialFields: noop,
    inferAuthoringMode: () => 'canonical', compileKernelFeatureTree: document => ({ ok: true, document, features: [] }),
    exactSaveCache: { get: () => null, put: noop }, saveProgress: phase => messages.push(phase),
    regenerateFeatures: (_doc, options) => { onProgress = options.onProgress; return rebuild.promise; },
    releaseRegeneration: run => releases.push(run), captureExactTopology: () => ({}),
    applyDocumentTopologyRebindings: () => [], activeParts: doc => doc.parts, publishExactBodies: async () => {},
    rebuildParametricDocument: (doc, overrides) => {
      const run = { ok: validationOK, key: doc.key, depth: overrides.depth, issues: validationOK ? [] : [
        { severity: 'error', message: 'Parametric validation failed' },
      ] };
      validations.push(run);
      return run;
    },
    externalizeAttachments: attachmentStore,
    saveLib: async doc => { writes.push(doc); return libraryWrite(); },
    lastLibrarySaveConflict: libraryConflict, lastLibrarySaveError: null,
    registerCustomModel: noop, S: { items: [] }, markPlannerDirty: noop, commitDefinition: () => ({ affected: [] }),
    refreshCatalogSelect: noop, refreshLib: noop, document: { getElementById: () => null }, render2D: noop,
    flash: (message, _hold, opts) => flashes.push({ message, severity: opts?.severity }),
    report: (_kicker, title, body) => reports.push({ title, body }),
    reconcileModelerDraft: noop, refreshSavedPartMeshes: () => refreshes.push('meshes'),
    publishRebuildStatus: (doc, run) => { doc.lastRebuild = run; },
    refreshModelHistoryPane: () => refreshes.push('history'), refreshParts: () => refreshes.push('parts'),
    syncCoach: noop, markDocumentClean: () => refreshes.push('clean'),
  };
  const api = new Function(...Object.keys(context), withSetters(`${overridesSource}\n${saveSource}
    \nreturn {saveModel, replaceSession: () => { partHistoryMarker = {savedEdit: 0}; }};`))(...Object.values(context));

  function installEditorDiagnostics() {
    const coreRun = { key: E.def.key, depth: E.srcItem.parameterOverrides.depth };
    const diagnostics = { issues: ['current exact diagnostics'] };
    E.coreRun = coreRun;
    E.exactDiagnosticRun = diagnostics;
    E.def.lastRebuild = diagnostics;
    return () => {
      assert.equal(E.coreRun, coreRun, 'preserve the current editor’s core run');
      assert.equal(E.exactDiagnosticRun, diagnostics);
      assert.equal(E.def.lastRebuild, diagnostics);
      assert.deepEqual(refreshes, []);
    };
  }

  return {
    save: api.saveModel, replaceSession: api.replaceSession, E, def, exactRun, validations, writes, releases, reports, refreshes, messages, flashes,
    openB() {
      E.def = { key: 'part-b', parameters: { depth: { value: 20 } } };
      E.srcItem = { parameterOverrides: { depth: 40 } };
      api.replaceSession();
      return installEditorDiagnostics();
    },
    editA() {
      edit++; // Coalesced edit: the document and history node keep their identity.
      E.def.name = 'Edited A';
      E.srcItem.parameterOverrides.depth = 8;
      return installEditorDiagnostics();
    },
    finishRebuild() { rebuild.resolve(exactRun); },
    workerProgress() { onProgress({ name: 'extrude' }); },
    installEditorDiagnostics,
  };
}

test('switching to B during Save validates and writes A with A’s overrides', async () => {
  const f = saveFixture();
  const pending = f.save();
  const assertCurrentEditor = f.openB();
  f.finishRebuild();
  await pending;

  assert.deepEqual(f.validations.map(({ key, depth }) => ({ key, depth })), [{ key: 'part-a', depth: 4 }]);
  assert.deepEqual(f.writes.map(doc => doc.key), ['part-a']);
  assert.deepEqual(f.releases, [f.exactRun]);
  assertCurrentEditor();
  assert.deepEqual(f.reports, []);
  assert.deepEqual(f.flashes.map(({ message }) => message), ['✓ savedNamed Part A']);
});

test('editing A during rebuild preserves the newer run and still writes the saved snapshot', async () => {
  const f = saveFixture();
  const pending = f.save();
  const assertCurrentEditor = f.editA();
  f.workerProgress();
  f.finishRebuild();
  await pending;

  assertCurrentEditor();
  assert.equal(f.validations[0].depth, 4);
  assert.deepEqual(f.writes.map(doc => doc.name), ['Part A']);
  assert.equal(f.E.def.name, 'Edited A');
  assert.deepEqual(f.messages, ['saveRebuilding']);
  assert.deepEqual(f.releases, [f.exactRun]);
  assert.deepEqual(f.reports, []);
  assert.deepEqual(f.flashes.map(({ message }) => message), ['✓ savedNamed Part A']);
});

test('an exact rebuild failure names A after switching to B and releases the run', async () => {
  const f = saveFixture({ exactOK: false });
  const pending = f.save();
  const assertCurrentEditor = f.openB();
  f.finishRebuild();
  await pending;

  assert.deepEqual(f.releases, [f.exactRun]);
  assert.deepEqual(f.validations, []);
  assert.deepEqual(f.writes, []);
  assertCurrentEditor();
  assert.deepEqual(f.reports, []);
  assert.deepEqual(f.flashes, [{ message: 'saveFailedNamed Part A', severity: 'error' }]);
});

test('an exact rebuild failure still reports after a newer edit in A', async () => {
  const f = saveFixture({ exactOK: false });
  const pending = f.save();
  const assertCurrentEditor = f.editA();
  f.finishRebuild();
  await pending;

  assert.deepEqual(f.releases, [f.exactRun]);
  assert.deepEqual(f.validations, []);
  assert.deepEqual(f.writes, []);
  assertCurrentEditor();
  assert.deepEqual(f.flashes, []);
  assert.deepEqual(f.reports, [{ title: 'saveRebuildFailed', body: 'Exact rebuild failed' }]);
});

test('failed parametric validation names A by key when B is open and A has no name', async () => {
  const f = saveFixture({ validationOK: false });
  f.def.name = '';
  const pending = f.save();
  const assertCurrentEditor = f.openB();
  f.finishRebuild();
  await pending;

  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.releases, [f.exactRun]);
  assertCurrentEditor();
  assert.deepEqual(f.reports, []);
  assert.deepEqual(f.flashes, [{ message: 'saveFailedNamed part-a', severity: 'error' }]);
});

test('failed parametric validation reports its issues without replacing the newer run in A', async () => {
  const f = saveFixture({ validationOK: false });
  const pending = f.save();
  const assertCurrentEditor = f.editA();
  f.finishRebuild();
  await pending;

  assertCurrentEditor();
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.flashes, []);
  assert.deepEqual(f.reports, [{ title: 'saveRebuildFailed', body: ['• Parametric validation failed'] }]);
});

test('an attachment failure names A after switching to B during attachment storage', async () => {
  const storing = Promise.withResolvers();
  const attachment = Promise.withResolvers();
  const f = saveFixture({ attachmentStore: () => { storing.resolve(); return attachment.promise; } });
  const pending = f.save();
  f.finishRebuild();
  await storing.promise;
  const assertCurrentEditor = f.openB();
  attachment.reject(new Error('Attachment store unavailable'));
  await pending;

  assertCurrentEditor();
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.reports, []);
  assert.deepEqual(f.flashes, [{ message: 'saveFailedNamed Part A', severity: 'error' }]);
});

for (const libraryConflict of [false, true]) {
  test(`a library ${libraryConflict ? 'conflict' : 'write failure'} names A after switching to B`, async () => {
    const writing = Promise.withResolvers();
    const write = Promise.withResolvers();
    const f = saveFixture({ libraryConflict, libraryWrite: () => { writing.resolve(); return write.promise; } });
    const pending = f.save();
    f.finishRebuild();
    await writing.promise;
    const assertCurrentEditor = f.openB();
    write.resolve(false);
    await pending;

    assertCurrentEditor();
    assert.deepEqual(f.writes.map(doc => doc.key), ['part-a']);
    assert.deepEqual(f.reports, []);
    assert.deepEqual(f.flashes, [{ message: 'saveFailedNamed Part A', severity: 'error' }]);
  });
}

test('a replacement session cannot publish A’s completed validation', async () => {
  const f = saveFixture();
  const pending = f.save();
  f.replaceSession();
  const assertCurrentEditor = f.installEditorDiagnostics();
  f.finishRebuild();
  await pending;

  assertCurrentEditor();
  assert.deepEqual(f.writes.map(doc => doc.key), ['part-a']);
  assert.deepEqual(f.reports, []);
});

test('a successful Save publishes diagnostics and marks the still-current edit clean', async () => {
  const f = saveFixture();
  f.installEditorDiagnostics();
  const pending = f.save();
  f.finishRebuild();
  await pending;

  assert.equal(f.E.coreRun, f.validations[0]);
  assert.equal(f.def.lastRebuild, f.E.coreRun);
  assert.equal(f.E.exactDiagnosticRun, null);
  assert.deepEqual(f.refreshes, ['meshes', 'history', 'parts', 'clean']);
  assert.deepEqual(f.writes.map(doc => doc.key), ['part-a']);
  assert.deepEqual(f.releases, [f.exactRun]);
});

test('a failed exact rebuild still reports to its owning edit and releases the run', async () => {
  const f = saveFixture({ exactOK: false });
  const pending = f.save();
  f.finishRebuild();
  await pending;

  assert.deepEqual(f.reports, [{ title: 'saveRebuildFailed', body: 'Exact rebuild failed' }]);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.releases, [f.exactRun]);
});
