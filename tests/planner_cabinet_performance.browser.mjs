import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../tools/browser_harness.mjs';

const gpu = process.env.MF_BROWSER_GPU === '1' ? { timeout: 90000 } : { skip: 'Run with MF_BROWSER_GPU=1 for hardware rendering' };

test('cabinet canvas reuse preserves every projection and thumbnail pixel across repeated draws', async () => {
  const page = await openPage({ width: 1365, height: 901, lang: 'en' });
  try {
    const results = await page.eval(async () => {
      // Chrome can round antialiased edges differently across two fresh GPU
      // draws. Use software rasterization for the exact pixel comparison.
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, attributes) {
        if (type === '2d' && this.matches('#cbCanvas, #cbElevThumb canvas')) {
          return getContext.call(this, type, { ...attributes, willReadFrequently: true });
        }
        return getContext.call(this, type, attributes);
      };
      const { S } = await import('/js/state.js'), { makeSpec } = await import('/js/cabinet.js');
      const { openCabinet } = await import('/js/ui_cabinet.js'), { E, AXES } = await import('/js/ui_cabinet_ctx.js');
      const { draw, sizeCanvas, setAxis, setMode, drawElevThumb } = await import('/js/ui_cabinet_view.js');
      const item = { id: 'canvas-reuse', type: 'cabsys', x: 0, z: 0, rot: 0, w: 137.3, h: 241.7, d: 61.2,
        cab: makeSpec('w_classic', 137.3, 241.7, 61.2), runtimeState: { cabinetOpen: .43 } };
      S.items = [item]; openCabinet(item); await document.fonts.ready;
      const results = [];
      for (const dpr of [1, 1.25, 2]) {
        Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
        for (const axis of Object.keys(AXES)) {
          setAxis(axis); sizeCanvas(); draw();
          // Repeated draws must not depend on the context reset caused by a
          // same-size width assignment, including state left by another axis.
          for (let repeat = 0; repeat < 3; repeat++) { sizeCanvas(); draw(); }
          const image = E.cv.toDataURL(), dimensions = [E.cv.width, E.cv.height];
          E.cv.width = E.cv.width; sizeCanvas(); draw();
          results.push({ axis, dpr, exact: image === E.cv.toDataURL(), dimensions });
        }
        setMode('3d'); drawElevThumb(); drawElevThumb();
        const thumb = E.host.querySelector('#cbElevThumb canvas'), image = thumb.toDataURL();
        thumb.width = thumb.width; drawElevThumb();
        results.push({ axis: 'thumbnail', dpr, exact: image === thumb.toDataURL(), dimensions: [thumb.width, thumb.height] });
      }
      return results;
    });
    assert.ok(results.length > 20);
    assert.ok(results.every(result => result.exact), JSON.stringify(results.filter(result => !result.exact)));
    assert.ok(results.every(result => result.dimensions.every(value => Number.isInteger(value) && value > 0)));
  } finally { await page.close(); }
});

test('cabinet runtime preview retains meshes and materials with identical pixels and bounds', gpu, async () => {
  const page = await openPage({ width: 1440, height: 900, lang: 'en' });
  try {
    await page.goto('/?forceWebGL');
    await page.eval(async () => {
      const { S } = await import('/js/state.js'), { makeSpec } = await import('/js/cabinet.js');
      const { openCabinet } = await import('/js/ui_cabinet.js'), { E } = await import('/js/ui_cabinet_ctx.js');
      const { loadThree } = await import('/js/three_lazy.js'); await loadThree();
      const item = { id: 'cab-runtime-perf', type: 'cabsys', x: 0, z: 0, rot: 0, w: 120, d: 60, h: 240,
        variant: 'sage', cab: makeSpec('w_classic', 120, 240, 60), runtimeState: { cabinetOpen: .4 } };
      S.items = [item]; openCabinet(item);
      (await import('/js/ui_cabinet_view.js')).setMode('3d');
      window.cabPerf = { E, item };
    });
    await page.waitUntil(() => !!window.cabPerf?.E.pv?.rr?.initialized);
    const result = await page.eval(async () => {
      const { E, item } = window.cabPerf, { updatePreview } = await import('/js/ui_cabinet_view.js');
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const settle = async () => { await E.pv.rr.compileAsync(E.pv.sc, E.pv.cam); E.pv.render(); await frame(); E.pv.render(); };
      // Initial library bitmaps invalidate meshes built with fallback materials.
      // Establish the baseline after those loads, then measure only runtime motion.
      await (await import('/js/pbr_material.js')).pbrLoading();
      updatePreview();
      await settle();
      const meshes = []; E.pv.grp.traverse(object => { if (object.isMesh) meshes.push(object); });
      const geometries = meshes.map(mesh => mesh.geometry), materials = meshes.map(mesh => mesh.material);
      let disposals = 0, rebuilds = 0;
      for (const geometry of geometries) geometry.addEventListener('dispose', () => disposals++);
      const rebuild = E.pv.rebuild; E.pv.rebuild = function (fn) { rebuilds++; return rebuild(fn); };
      item.runtimeState.cabinetOpen = .45; item.cab.open = .45;
      updatePreview({ runtime: true }); await settle();
      const incremental = E.pv.rr.domElement.toDataURL('image/png');
      const current = new Set(); E.pv.grp.traverse(object => current.add(object));
      const retained = meshes.every((mesh, i) => current.has(mesh) && mesh.geometry === geometries[i] && mesh.material === materials[i]);
      const bounds = E.pv.pickBounds.toArray ? E.pv.pickBounds.toArray() : { center: E.pv.pickBounds.center.toArray(), radius: E.pv.pickBounds.radius };
      const incrementalWork = { rebuilds, disposals };
      updatePreview(); await settle();
      return { retained, count: meshes.length, incrementalWork, equalPixels: incremental === E.pv.rr.domElement.toDataURL('image/png'),
        bounds, rebuiltBounds: { center: E.pv.pickBounds.center.toArray(), radius: E.pv.pickBounds.radius }, draws: E.pv.rr.info.render.calls };
    });
    assert.ok(result.count > 20); assert.ok(result.draws > 0);
    assert.equal(result.retained, true, JSON.stringify(result)); assert.deepEqual(result.incrementalWork, { rebuilds: 0, disposals: 0 });
    assert.deepEqual(result.bounds, result.rebuiltBounds); assert.equal(result.equalPixels, true, JSON.stringify(result));
  } finally { await page.close(); }
});

test('cabinet slider coalesces a burst and updates only its planner item without authoring history', async () => {
  const page = await openPage({ width: 1280, height: 900, lang: 'en' });
  try {
    const result = await page.eval(async () => {
      const { S } = await import('/js/state.js'), { makeSpec } = await import('/js/cabinet.js');
      const { openCabinet, closeCabinet } = await import('/js/ui_cabinet.js'), { E } = await import('/js/ui_cabinet_ctx.js');
      const { itemVSpan, knownVSpan, seedVSpan, vSpanKeyOf } = await import('/js/furniture_api.js');
      await (await import('/js/three_lazy.js')).loadThree();
      const item = { id: 'slider-coalesce', type: 'cabsys', x: 0, z: 0, rot: 0, w: 120, d: 60, h: 240, cab: makeSpec('w_classic', 120, 240, 60) };
      const sofa = { id: 'span-control', type: 'sofa', x: 240, z: 160, rot: 0, w: 173, d: 83, h: 80 };
      const other = { id: 'other-cabinet', type: 'cabsys', x: 240, z: 180, rot: 0, w: 110, d: 60, h: 240,
        cab: makeSpec('w_classic', 110, 240, 60) };
      S.items = [item, sofa, other];
      const sofaSpan = itemVSpan(sofa);
      openCabinet(item);
      const sofaSurvivedOpen = knownVSpan(sofa) === sofaSpan;
      // The cabinet body span is available immediately. Probe mesh cache
      // eviction independently by seeding the key for the final slider pose.
      const otherKey = vSpanKeyOf(other);
      const editKey = vSpanKeyOf({ ...item, runtimeState: { cabinetOpen: .6 } });
      const probe = { lo: 12, hi: 13 };
      seedVSpan(otherKey, probe);
      seedVSpan(editKey, probe);
      let rebuilds = 0, frames = 0;
      E.pv = { grp: {}, frame() { frames++; }, rebuild() { rebuilds++; } };
      S.dirty3D = false; S.items3D.clear();
      // The planner's renderer can drain the queue before the test resumes.
      const operations = new Map(), enqueue = S.items3D.set;
      S.items3D.set = function (id, action) {
        operations.set(id, action);
        return enqueue.call(this, id, action);
      };
      const definition = JSON.stringify(S.parametric.definitions[item.definitionId]);
      const undo = document.querySelector('#cbUndo').disabled;
      const input = document.querySelector('#cbOpen');
      for (let value = 40; value <= 60; value++) { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
      const beforeFrame = rebuilds;
      const cabinetInvalidated = vSpanKeyOf(item) === editKey && seedVSpan(editKey, probe);
      const cabinetSpan = knownVSpan(item);
      const unrelatedSpansRetained = knownVSpan(sofa) === sofaSpan && !seedVSpan(otherKey, probe);
      await new Promise(resolve => requestAnimationFrame(resolve));
      const result = { beforeFrame, rebuilds, frames, fullSceneDirty: S.dirty3D, operations: [...operations],
        opening: item.runtimeState.cabinetOpen, unchangedDefinition: definition === JSON.stringify(S.parametric.definitions[item.definitionId]),
        unchangedUndo: undo === document.querySelector('#cbUndo').disabled,
        sofaSurvivedOpen, cabinetInvalidated, cabinetSpan, otherSpan: knownVSpan(other), unrelatedSpansRetained };
      const height = document.querySelector('#cbH');
      height.value = '230 cm';
      height.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#cbSizeDlg:not([hidden]) #cbSizeDlgChoices button')?.click();
      result.heightAfterEdit = item.h;
      result.otherCabinetInvalidated = seedVSpan(otherKey, probe);
      result.editedSpan = knownVSpan(item);
      result.sofaSurvivedEdit = knownVSpan(sofa) === sofaSpan;
      const rebuildsBeforeClose = rebuilds;
      input.value = 100; input.dispatchEvent(new Event('input', { bubbles: true }));
      closeCabinet(); await new Promise(resolve => requestAnimationFrame(resolve));
      result.rebuildsAfterClose = rebuilds - rebuildsBeforeClose;
      return result;
    });
    assert.equal(result.beforeFrame, 0); assert.equal(result.rebuilds, 1); assert.equal(result.frames, 1);
    assert.equal(result.fullSceneDirty, false); assert.deepEqual(result.operations, [['slider-coalesce', 'build']]);
    assert.equal(result.opening, .6); assert.equal(result.unchangedDefinition, true); assert.equal(result.unchangedUndo, true);
    assert.equal(result.sofaSurvivedOpen, true); assert.equal(result.unrelatedSpansRetained, true);
    assert.equal(result.cabinetInvalidated, true);
    assert.deepEqual(result.cabinetSpan, { lo: 0, hi: 240 });
    assert.deepEqual(result.otherSpan, { lo: 0, hi: 240 });
    assert.deepEqual(result.editedSpan, { lo: 0, hi: 230 });
    assert.equal(result.heightAfterEdit, 230); assert.equal(result.otherCabinetInvalidated, true); assert.equal(result.sofaSurvivedEdit, true);
    assert.equal(result.rebuildsAfterClose, 0);
  } finally { await page.close(); }
});

test('planner cabinet motion and unchanged item updates retain structure and match rebuilt geometry exactly', gpu, async () => {
  const page = await openPage({ width: 1280, height: 900, lang: 'en' });
  try {
    await page.goto('/?forceWebGL');
    await page.eval(async () => {
      const { S } = await import('/js/state.js'), { makeSpec } = await import('/js/cabinet.js');
      S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
      S.walls = S.nodes.map((_, i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 10, height: 270 }));
      S.openings = []; S.roomMeta = {}; S.sel = null;
      const cabinet = { id: 'planner-runtime-cab', type: 'cabsys', x: 100, z: 80, rot: 12, w: 120, h: 240, d: 60,
        cab: makeSpec('w_classic', 120, 240, 60), variant: 'white', runtimeState: { cabinetOpen: .4 } };
      const sofa = { id: 'planner-unchanged-sofa', type: 'sofa', x: 220, z: 180, rot: 0, w: 180, d: 80, h: 80 };
      S.items = [cabinet, sofa]; S.dirty3D = true;
      const view = await import('/js/view3d.js'); await view.init3D();
      await (await import('/js/gpu.js')).ready(view.getRenderer());
      window.plannerPerf = { S, view, cabinet, sofa };
    });
    await page.waitUntil(() => !window.plannerPerf.S.dirty3D && !!window.plannerPerf.view.getDynGroup()?.children.some(group => group.userData.layerRoot === 'furniture'));
    const result = await page.eval(async () => {
      const { S, view, cabinet, sofa } = window.plannerPerf, { touchItem3D } = await import('/js/state.js');
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await (await import('/js/pbr_material.js')).pbrLoading();
      view.rebuild3D();
      await frame(); await frame();
      const furniture = view.getDynGroup().children.find(group => group.userData.layerRoot === 'furniture');
      const structure = view.getDynGroup().children.find(group => group.userData.layerRoot === 'structure');
      const cabGroup = furniture.children.find(group => group.userData.item?.id === cabinet.id);
      const sofaGroup = furniture.children.find(group => group.userData.item?.id === sofa.id);
      const geometries = []; view.getDynGroup().traverse(object => { if (object.geometry) geometries.push(object.geometry); });
      let disposals = 0; geometries.forEach(geometry => geometry.addEventListener('dispose', () => disposals++));
      window.dispatchEvent(new CustomEvent('customTextureLoaded'));
      cabinet.runtimeState.cabinetOpen = .45; cabinet.cab.open = .45;
      touchItem3D(cabinet, 'build'); touchItem3D(sofa, 'build');
      await frame(); await frame();
      const snapshot = group => {
        group.updateWorldMatrix(true, true);
        const meshes = [];
        group.traverse(object => { if (object.isMesh) meshes.push({ matrix: object.matrixWorld.toArray(),
          positions: Array.from(object.geometry.attributes.position.array), normals: Array.from(object.geometry.attributes.normal?.array || []),
          color: object.material.color?.toArray(), roughness: object.material.roughness, metalness: object.material.metalness,
          opacity: object.material.opacity, transparent: object.material.transparent, castShadow: object.castShadow }); });
        return JSON.stringify(meshes);
      };
      const retained = furniture.children.includes(cabGroup) && furniture.children.includes(sofaGroup) && structure.parent === view.getDynGroup();
      const runtimeSnapshot = snapshot(cabGroup), work = { disposals, fullSceneDirty: S.dirty3D, queued: S.items3D.size };
      const { THREE } = await import('/js/three_lazy.js'), { buildItem } = await import('/js/furniture.js');
      const rebuiltCab = new THREE.Group();
      rebuiltCab.position.copy(cabGroup.position); rebuiltCab.quaternion.copy(cabGroup.quaternion); rebuiltCab.scale.copy(cabGroup.scale);
      buildItem(rebuiltCab, cabinet); view.getDynGroup().add(rebuiltCab);
      const exactGeometry = runtimeSnapshot === snapshot(rebuiltCab);
      view.getDynGroup().remove(rebuiltCab); (await import('/js/primitives.js')).clearGroup(rebuiltCab);
      return { retained, work, exactGeometry, meshCount: JSON.parse(runtimeSnapshot).length };
    });
    assert.ok(result.meshCount > 20); assert.equal(result.retained, true, JSON.stringify(result));
    assert.deepEqual(result.work, { disposals: 0, fullSceneDirty: false, queued: 0 }); assert.equal(result.exactGeometry, true);
  } finally { await page.close(); }
});

test('cutaway and mounting read the first scene build and the updated cabinet pivots', gpu, async () => {
  const page = await openPage({ width: 1280, height: 900, lang: 'en' });
  try {
    await page.goto('/?forceWebGL');
    const result = await page.eval(async () => {
      const { S, touchItem3D } = await import('/js/state.js');
      const { makeBlankSpec } = await import('/js/cabinet.js');
      const { buildItem, clearVSpanCache, invalidateItemVSpan, knownVSpan } = await import('/js/furniture_api.js');
      const { FURN } = await import('/js/furniture.js');
      const { THREE } = await import('/js/three_lazy.js');
      const { clearGroup } = await import('/js/primitives.js');
      const { applyItemOps } = await import('/js/view3d/items_layers.js');
      const view = await import('/js/view3d.js');
      S.items = [];
      await view.init3D();
      await (await import('/js/gpu.js')).ready(view.getRenderer());
      S.nodes = [{ x: 0, z: 0 }, { x: 550, z: 0 }, { x: 550, z: 400 }, { x: 0, z: 400 }];
      S.walls = S.nodes.map((_, i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 10, height: 270 }));
      S.openings = []; S.roomMeta = {}; S.sel = null; S.cutaway = { on: true, height: 160, cap: 'white' };
      const item = { id: 'lift', type: 'cabsys', w: 80, d: 60, h: 78, rot: 38, x: 220, z: 90, elev: 132,
        cab: makeBlankSpec('free', 80, 78, 60), runtimeState: { cabinetOpen: .3 } };
      item.cab.cols[0].secs[0].t = 'shelves';
      item.cab.cols[0].door.t = 'lift';
      item.cab.elev = 48;
      const pendant = { id: 'mounted', type: 'pendant', w: 36, d: 36, h: 10, rot: 36, x: 260, z: 240,
        configuration: { ceilingTop: 246 } };
      const sofa = { id: 'standing', type: 'sofa', w: 146, d: 80, h: 82, rot: 12, x: 390, z: 150 };
      S.items = [item, pendant, sofa];
      function freshSpan(piece) {
        const object = new THREE.Group();
        buildItem(object, piece);
        const { min, max } = new THREE.Box3().setFromObject(object);
        clearGroup(object);
        const y = piece.elev != null ? piece.elev - min.y : piece.configuration?.ceilingTop != null
          ? piece.configuration.ceilingTop - max.y : 0;
        return { lo: min.y + y, hi: max.y + y, y };
      }
      const before = S.items.map(freshSpan);
      clearVSpanCache();
      const counts = {};
      for (const piece of S.items) {
        const build = FURN[piece.type].build;
        counts[piece.type] = 0;
        FURN[piece.type].build = function (...args) { counts[piece.type]++; return build.apply(this, args); };
      }
      view.rebuild3D();
      const root = view.getDynGroup().children.find(group => group.userData.layerRoot === 'furniture');
      const groups = S.items.map(piece => root.children.find(group => group.userData.item === piece));
      const matches = (span, expected, group) => !!span &&
        Math.abs(span.lo - expected.lo) < 1e-10 && Math.abs(span.hi - expected.hi) < 1e-10 &&
        Math.abs(group.position.y - expected.y) < 1e-10;
      const mountMatches = S.items.every((piece, index) => matches(knownVSpan(piece), before[index], groups[index]));
      const initialBuilds = { ...counts };
      item.runtimeState.cabinetOpen = .9;
      invalidateItemVSpan(item);
      touchItem3D(item, 'build');
      applyItemOps();
      const runtimeSpan = knownVSpan(item);
      const sameGroup = root.children.includes(groups[0]);
      const pivotMoved = groups[0].children.some(group => group.isGroup && Math.abs(group.rotation.x) > 1);
      const runtimeBuilds = counts.cabsys - initialBuilds.cabsys;
      const runtimeMatches = matches(runtimeSpan, freshSpan(item), groups[0]);
      return { mountMatches, initialBuilds, sameGroup, pivotMoved, runtimeBuilds, runtimeMatches,
        cutaway: [groups[0].userData.cutHid === true, groups[1].userData.fixtureCut === true, groups[2].visible] };
    });
    assert.deepEqual(result, {
      mountMatches: true, initialBuilds: { cabsys: 1, pendant: 1, sofa: 1 }, sameGroup: true,
      pivotMoved: true, runtimeBuilds: 0, runtimeMatches: true, cutaway: [true, true, true],
    });
  } finally { await page.close(); }
});

test('all cabinet presets preserve fresh-build geometry and invalidate runtime reuse conservatively', gpu, async () => {
  const page = await openPage({ width: 1280, height: 900, lang: 'en' });
  try {
    const result = await page.eval(async () => {
      const { loadThree, THREE } = await import('/js/three_lazy.js'); await loadThree();
      const { makeSpec, PRESETS } = await import('/js/cabinet.js');
      const { buildItem } = await import('/js/furniture.js');
      const { cabinetMeshNeedsTextureRefresh, updateCabinetRuntimeMesh } = await import('/js/cabinet_mesh.js');
      const { clearGroup } = await import('/js/primitives.js');
      const { pbrLoading, pictureMaterialLoads } = await import('/js/pbr_material.js');
      const snapshot = group => {
        group.updateWorldMatrix(true, true);
        const meshes = [];
        group.traverse(object => { if (object.isMesh) meshes.push({ matrix: object.matrixWorld.toArray(),
          attributes: Object.fromEntries(Object.entries(object.geometry.attributes).map(([key, value]) => [key, Array.from(value.array)])),
          index: Array.from(object.geometry.index?.array || []), groups: object.geometry.groups,
          color: object.material.color?.toArray(), roughness: object.material.roughness, metalness: object.material.metalness,
          opacity: object.material.opacity, transparent: object.material.transparent, castShadow: object.castShadow, receiveShadow: object.receiveShadow }); });
        return JSON.stringify(meshes);
      };
      const presets = [];
      for (const preset of PRESETS) {
        const name = preset.id;
        const item = { id: name, type: 'cabsys', x: 0, z: 0, rot: 0, w: 120, h: 240, d: 60,
          variant: 'white', cab: makeSpec(name, 120, 240, 60), runtimeState: { cabinetOpen: .4 } };
        const group = new THREE.Group(); buildItem(group, item);
        item.runtimeState.cabinetOpen = .5; item.cab.open = .5;
        const reused = updateCabinetRuntimeMesh(group, item);
        if (!reused) { clearGroup(group); buildItem(group, item); }
        const fresh = new THREE.Group(); buildItem(fresh, item);
        presets.push({ name, reused, exact: snapshot(group) === snapshot(fresh) });
        clearGroup(group); clearGroup(fresh);
      }
      const item = { id: 'guard', type: 'cabsys', x: 0, z: 0, rot: 0, w: 120, h: 240, d: 60,
        cab: makeSpec('w_classic', 120, 240, 60), runtimeState: { cabinetOpen: .4 } };
      const group = new THREE.Group();
      const rebuild = () => { clearGroup(group); buildItem(group, item); };
      rebuild(); item.runtimeState.cabinetOpen = .1; item.cab.open = .1;
      const topologyRejected = !updateCabinetRuntimeMesh(group, item); rebuild();
      item.w += 1e-10; const dimensionRejected = !updateCabinetRuntimeMesh(group, item); rebuild();
      const { S } = await import('/js/state.js');
      S.parametric.definitions[item.definitionId].revision++;
      const definitionRejected = !updateCabinetRuntimeMesh(group, item); rebuild();
      window.dispatchEvent(new CustomEvent('catalogUpdated'));
      const catalogRejected = !updateCabinetRuntimeMesh(group, item);
      await pbrLoading(); rebuild();
      window.dispatchEvent(new CustomEvent('customTextureLoaded'));
      const unrelatedTextureRetained = updateCabinetRuntimeMesh(group, item);
      const finish = document.createElement('canvas');
      finish.width = finish.height = 4;
      const paint = finish.getContext('2d'); paint.fillStyle = '#693814'; paint.fillRect(0, 0, 4, 4);
      item.texParts = { body: finish.toDataURL() };
      const finishChangeRejected = !updateCabinetRuntimeMesh(group, item);
      const loaded = pictureMaterialLoads(rebuild);
      await loaded;
      const fallbackRejected = cabinetMeshNeedsTextureRefresh(group) && !updateCabinetRuntimeMesh(group, item);
      rebuild();
      let readyCustomFinish = false;
      group.traverse(object => { if (object.material?.map?.image?.src === item.texParts.body) readyCustomFinish = true; });
      item.cab.open = item.runtimeState.cabinetOpen = .12;
      const readyCustomFinishRetained = readyCustomFinish && updateCabinetRuntimeMesh(group, item);
      const texturedFresh = new THREE.Group(); buildItem(texturedFresh, item);
      const exactCustomGeometry = snapshot(group) === snapshot(texturedFresh);
      clearGroup(texturedFresh);
      clearGroup(group); const clearedMeshRejected = !updateCabinetRuntimeMesh(group, item);
      return { presets, topologyRejected, dimensionRejected, definitionRejected, catalogRejected,
        unrelatedTextureRetained, finishChangeRejected, fallbackRejected, readyCustomFinishRetained, exactCustomGeometry, clearedMeshRejected };
    });
    assert.ok(result.presets.length > 10); assert.ok(result.presets.some(preset => preset.reused));
    assert.ok(result.presets.every(preset => preset.exact), JSON.stringify(result.presets));
    for (const [key, value] of Object.entries(result)) if (key !== 'presets') assert.equal(value, true, key);
  } finally { await page.close(); }
});
