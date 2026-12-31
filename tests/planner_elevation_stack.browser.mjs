import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("track heads stay outside the plaster and below the ceiling after free placement and a lift", async t => {
  const page = await openPage({ width: 1100, height: 800 });
  if (!page) return t.skip("Chrome required");
  try {
    const { gap, top, height } = await page.eval(async () => {
      const { S } = await import("/js/state.js"), { applyData } = await import("/js/ui.js");
      const three = await import("/js/three_lazy.js");
      await three.loadThree();
      const { buildItem, itemVSpan, mkItem } = await import("/js/furniture.js");
      const { moveItemTo } = await import("/js/interaction/layout_drag.js");
      const { drag3DItemElev } = await import("/js/interaction/view3d_edit.js");
      const nodes = [{x:0,z:0}, {x:400,z:0}, {x:400,z:300}, {x:0,z:300}];
      const walls = nodes.map((_, a) => ({ id:a+1, a, b:(a+1)%4, height:240, thickness:12 }));
      const track = Object.assign(mkItem("trackLight", 180, 50, 0), { id:10, elev:180, rotUser:1 });
      await applyData({idc:20,nodes,walls,items:[track],openings:[],roomMeta:{}});
      const it = S.items.find(item => item.id === 10);
      S.orientHold = true;
      moveItemTo(it, 180, 1);
      drag3DItemElev(it, 400);
      const group = new three.THREE.Group();
      buildItem(group, it);
      group.rotation.y = -(it.rot || 0) * Math.PI / 180;
      group.position.set(it.x, 0, it.z);
      const box = new three.THREE.Box3().setFromObject(group, true);
      return { gap: box.min.z - walls[0].thickness/2, top: itemVSpan(it).hi, height: walls[0].height };
    });
    assert.ok(gap >= -1e-4 && gap < 0.5, `physical track head clearance was ${gap} cm`);
    assert.ok(Math.abs(top - height) < 1e-4, `fixture top ${top} vs ceiling ${height}`);
    assert.deepEqual(page.consoleErrors, []);
  } finally { await page.close(); }
});

test("elevation drags and nudges preserve depth, stack membership and relative positions", async t => {
  const page = await openPage({width:1450,height:960,mobile:false,touch:false});
  if (!page) return t.skip("Chrome required");
  try {
    await page.eval(async () => {
      const {S} = await import("/js/state.js"), ui = await import("/js/ui.js");
      const {render2DNow} = await import("/js/plan2d.js"), elev = await import("/js/elevation.js");
      const {attach,topOf} = await import("/js/stack.js");
      document.querySelector("#start-screen").hidden = true;
      window.__setViewMode("plan");
      window.resetStackTest = async () => {
        const items = [
          {id:1,type:"table",x:125,z:90,w:90,d:50,h:75},
          {id:2,type:"plant",x:130,z:95,w:25,d:25,h:40},
          {id:3,type:"chair",x:245,z:105,w:45,d:45,h:80}
        ];
        await ui.applyData({idc:10,nodes:[],walls:[],openings:[],items,roomMeta:{}});
        S.viewAxis = "front"; S.workSet = "furniture"; S.tool = "select"; S.layers.furniture.locked = false;
        const [table,plant] = S.items;
        attach(plant,table); render2DNow();
        const f = elev.elevItemGrab(table,0,0).frame;
        const x = f.ox + table.x*f.sc, y = f.y0-35*f.sc;
        const hit = elev.elevationHit(x,y), r = document.getElementById("plan").getBoundingClientRect();
        window.stackTest = {S,ui,pose:() => S.items.map(it=>[it.x,it.z,it.elev||0,it.on??null]),topOf,render2DNow};
        return {x:r.left+x,y:r.top+y,picked:hit?.ref?.id,sc:f.sc};
      };
    });
    const traces = [];
    for (const count of [1,6,18]) {
      const p = await page.eval(()=>resetStackTest());
      assert.equal(p.picked,1);
      // the last piece's action bar has to be off the canvas before the next press
      await page.waitUntil(`() => document.elementFromPoint(${p.x},${p.y})?.id === "plan"`, { what: "a clear canvas" });
      const down = {x:p.x,y:p.y,button:"left",buttons:1,clickCount:1};
      await page.send("Input.dispatchMouseEvent",{type:"mousePressed",...down});
      for (let i=1;i<=count;i++) {
        await page.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:p.x+64*i/count,y:p.y-16*i/count,buttons:1});
        await page.eval(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      }
      await page.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:p.x+64,y:p.y-16,button:"left",buttons:0,clickCount:1});
      const pose = await page.eval(()=>stackTest.pose());
      assert.ok(pose[0][0]>125);
      assert.ok(Math.abs(pose[1][0]-pose[0][0]-5)<0.001); assert.equal(pose[1][3],1);
      assert.equal(pose[0][1],90); assert.equal(pose[1][1],95);
      traces.push(pose);
    }
    for (const trace of traces.slice(1)) for (let i=0;i<trace.length;i++) {
      for (let axis=0;axis<3;axis++) assert.ok(Math.abs(traces[0][i][axis]-trace[i][axis])<1e-7);
      assert.equal(traces[0][i][3],trace[i][3]);
    }
    const keys = await page.eval(async () => {
      await resetStackTest(); const {S,ui,pose,topOf}=stackTest;
      ui.select({kind:"items",refs:S.items.slice()});
      const press = key => window.dispatchEvent(new KeyboardEvent("keydown",{key,shiftKey:true,bubbles:true}));
      const before=pose(); press("ArrowUp"); const up=pose(); press("ArrowRight"); const right=pose();
      ui.select({kind:"item",ref:S.items[1]}); press("ArrowUp"); const detached=pose();
      return {before,up,right,detached,hostTop:topOf(S.items[0])};
    });
    for (let i=0;i<3;i++) {
      assert.equal(keys.up[i][2],keys.before[i][2]+10);
      assert.equal(keys.up[i][1],keys.before[i][1]); assert.equal(keys.right[i][1],keys.before[i][1]);
      assert.equal(keys.right[i][0],keys.before[i][0]+10);
    }
    assert.equal(keys.up[1][3],1); assert.equal(keys.detached[1][3],null);
    assert.equal(keys.detached[1][2],keys.hostTop+10);
    const batches = await page.eval(async () => {
      const {S,ui}=stackTest, {settleGroupKeeps}=await import("/js/item_keep_edit.js");
      async function run(alt) {
        const nodes = [{x:0,z:0},{x:0,z:1000}];
        const wallKeep = {axis:{x:-1,z:0},ref:{kind:"wall",id:90,side:-1},value:100};
        const follow = {axis:{x:-1,z:0},ref:{kind:"item",id:1},value:50};
        const items = Array.from({length:68},(_,i)=>({id:i+1,type:"chair",x:i===0?130:600+i,z:i<32?100+i*20:100,w:10,d:10,h:10,rot:0}));
        items[0].keep=[wallKeep]; items[32].keep=[follow]; items[33].keep=[follow]; items[33].locked=true;
        items[34].keep=[{...wallKeep,ref:{kind:"wall",id:999}}];
        for (let i=35;i<68;i++) items[i].keep=[wallKeep];
        await ui.applyData({nodes,walls:[{id:90,a:0,b:1,height:240,thickness:10}],items,roomMeta:{},openings:[],idc:100});
        S.conOverride=alt; const roots=S.items.slice(0,32), selectedX=roots[0].x, lockedX=S.items[33].x;
        const unrelated=S.items.slice(35).map(it=>it.x);
        const moved=settleGroupKeeps(roots); S.conOverride=false;
        const saved=ui.serialize(), data=typeof saved==="string"?JSON.parse(saved):saved;
        const poses = Object.fromEntries(S.items.map(it=>[it.id,it.x]));
        await ui.applyData(data);
        return {root:poses[1],dependent:poses[33],locked:poses[34]===lockedX,altUnchanged:poses[1]===selectedX,
          stale:S.items.find(it=>it.id===35).keep?.length||0,moved:moved.map(o=>o.id),
          unrelated:unrelated.every((x,i)=>poses[i+36]===x),reload:S.items.every(it=>it.x===poses[it.id])};
      }
      return [await run(false),await run(true)];
    });
    const [normal,alt]=batches;
    assert.ok(Math.abs(normal.root-110)<1e-6); assert.ok(Math.abs(normal.dependent-170)<1e-6);
    assert.equal(alt.altUnchanged,true); assert.ok(Math.abs(alt.dependent-190)<1e-6);
    for(const r of batches) {assert.equal(r.locked,true);assert.equal(r.stale,0);assert.equal(r.unrelated,true);assert.equal(r.reload,true);}
  } finally { await page.close(); }
});
