import { settleBeforeRead } from "../js/wall_protection.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sourceFunctionText } from './helpers/source_function.mjs';
import { FURN } from '../js/furniture_models.js';
import { registerMeshModel, attachMeshModels, registerProjectMeshModels } from '../js/mesh_models.js';
function load(file, name, globals) {
  return runInNewContext('(' + sourceFunctionText(readFileSync('js/'+file+'.js','utf8'),name) + ')',globals);
}
const item = (id, type = 'table') => ({id,type,x:50,z:80,w:100,d:60,h:75,rot:0});
function plan() {
  return {idc:42,workspace:{id:'p',documentKey:'a',activeFloor:'g',role:'owner'},
    nodes:[{x:0,z:0},{x:400,z:0}], walls:[{id:1,a:0,b:1}], openings:[], slabOpenings:[],
    items:[item(2)],roomMeta:{},mep:{nodes:[{id:3,x:50,z:0,wall:1,s:50},{id:4,x:300,z:0,wall:1,s:300}],
      runs:[{id:5,a:3,b:4,pts:[{x:50,z:0},{x:300,z:0}]}]}};
}
function mesh(t) {
  const key = 'mesh_abc123';
  const part = {pos:Buffer.alloc(18).toString('base64'),nrm:Buffer.alloc(9).toString('base64'),idx:'AAABAAIA'};
  assert.equal(registerMeshModel({key,name:'triangle',w:100,d:60,h:75,parts:[part]}),key);
  t.after(() => delete FURN[key]);
  return key;
}

test('4. Recovery from a presentation includes the mesh needed in a fresh library', t => {
  const key = mesh(t), state = plan();
  state.items = [item(42,key)];
  const sceneObject = load('ui','sceneObject',{settleBeforeRead,S:state,attachMeshModels,exportSpatialProject:s=>({instances:s.items}),
    CLEAR_RULE:1, snapshotSmart:()=>({}),ensureSmartHome:()=>({}),usedCustomModels:()=>[],projectBoards:()=>[],
    exportParametricProject:()=>({})});
  state.workspace.floors = [{id:'g',scene:sceneObject(false)},{id:'u'}];
  state.workspace.activeFloor = 'u';
  state.items = [];
  state.presentationCapture = {workspace:state.workspace,visiting:'u',floor:'g'};
  const saved = JSON.parse(JSON.stringify(sceneObject(true)));
  delete FURN[key];
  assert.equal(saved.workspace.activeFloor,'g');
  registerProjectMeshModels(saved.meshModels);
  assert.ok(FURN[saved.spatial.instances[0].type]?.meshModel);
});

test('13. Escape restores selection by identity after a peer removes the preceding item', () => {
  const state = plan();
  state.items.push(item(6),item(7));
  const checkpoint = load('history','checkpointSelection',{S:state});
  const saved = checkpoint({kind:'items',refs:state.items.slice(0,2)},false);
  state.items = structuredClone(state.items.slice(1));
  assert.deepEqual(Array.from(checkpoint(saved,true).refs,it=>it.id),[6]);
});
