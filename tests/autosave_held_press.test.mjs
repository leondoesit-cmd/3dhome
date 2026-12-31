import test from "node:test";
import assert from "node:assert/strict";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp({realSelection:true});
const {S} = app;

test("an autosave due during a held drag waits, and the piece stays in the hand",async t=>{
  const persist = await app.load("persist");
  const {pointerEdit} = await app.load("wall_protection");
  seed(S);
  Object.assign(S,{SC:1,OX:0,OY:0,planRot:0,tool:"select",workSet:"all",action:null,gsnap:false,wallCons:[]});
  S.nodes.push({x:0,z:200},{x:600,z:200});
  S.walls.push({id:2,a:2,b:3,thickness:10,height:270});
  let saves = 0;
  t.mock.method(globalThis,"BroadcastChannel",function (){ throw Error("offline"); });
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  persist.initPersistence({busy:()=>!!pointerEdit(S),serialize(){ saves++; return "{}"; },
    applyData:()=>true,importProject(){},flash(){},openModal(){}});
  const before = saves;
  app.pointer("pointerdown",300,200);
  app.pointer("pointermove",300,240);
  persist.markDirty();
  t.mock.timers.tick(4000);
  assert.ok(pointerEdit(S));
  assert.equal(saves,before);
  app.pointer("pointermove",300,260);
  app.pointer("pointerup",300,260);
  assert.equal(S.nodes[S.walls[1].a].z,260);
  t.mock.timers.tick(4000);
  assert.ok(saves > before);
});
