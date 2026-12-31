import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exportSpatialProject, sceneDefaults } from '../js/core/spatial_project.js';
import { ensureWallTypes, wallThickness } from '../js/wall_types.js';
import { savedWallFinish } from '../js/item_finishes.js';
import { wallCurveGeom, wallHeights } from '../js/wall_curves.js';
import { getDirtyRevision, isDirty, markDirty, markSaved } from '../js/persist.js';

const [applyDataRequestSource] = moduleFunctionTexts("js/ui.js", ["applyDataRequest"]);

test('an asynchronous save cannot mark a newer edit clean', () => {
  markDirty();
  const savingRevision = getDirtyRevision();
  markDirty();
  markSaved(savingRevision);
  assert.equal(isDirty(), true);
  markSaved(getDirtyRevision());
  assert.equal(isDirty(), false);
});


test('the browser load mapper preserves an authored wall assembly after JSON export', () => {
  const state = { nodes: [{x:0,z:0},{x:542.29,z:0}], walls: [{id:1,a:0,b:1,height:270,
    wallTypeId:'generic', thickness:13.97, layers:[{id:'custom-core',thickness:13.97,main:true,material:'generic-masonry'}]}] };
  ensureWallTypes(state);
  const data = JSON.parse(JSON.stringify({spatial:exportSpatialProject(state)}));
  // Exercise the browser's actual sanitizing mapper without booting WebGL.
  const apply = applyDataRequestSource;
  const mapping = apply.slice(apply.indexOf('  S.walls = (d.walls || [])'), apply.indexOf('  S.openings = (d.openings || [])'));
  const loaded = {nodes:data.spatial.nodes,wallTypes:data.spatial.wallTypes};
  new Function('S','d','fin','uid','savedWallFinish','wallCurveGeom','wallHeights','sceneDefaults',mapping)(
    loaded,data.spatial,Number.isFinite,()=>99,savedWallFinish,wallCurveGeom,wallHeights,sceneDefaults);
  ensureWallTypes(loaded);
  assert.equal(wallThickness(loaded.walls[0],loaded),13.97);
  loaded.walls[0].layers[0].thickness=20;
  assert.equal(data.spatial.walls[0].layers[0].thickness,13.97);
});

test('browser load restores saved dimensional relationships and clears stale ones', () => {
  const applyData = applyDataRequestSource;
  const mapping = applyData.slice(applyData.indexOf('  S.wallCons = Array.isArray(d.wallCons)'),applyData.indexOf('  S.ignoredWarnings ='));
  const apply = new Function('S','d',mapping);
  const data={wallCons:[{id:2,type:'opening-center',opening:9}],roomCons:[{id:3,value:500}],planVars:[{id:4,value:250}]};
  const state={};apply(state,data);
  assert.deepEqual(state,data);
  assert.notEqual(state.wallCons,data.wallCons);
  apply(state,{});
  assert.deepEqual(state,{wallCons:[],roomCons:[],planVars:[]});
});
