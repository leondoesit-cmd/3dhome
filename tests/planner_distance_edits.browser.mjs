import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("Plan distance controls use the displayed reference, group and work set", async t => {
  const page = await openPage({ width: 1450, height: 960, mobile: false });
  if (!page) return t.skip("Chrome required");
  try {
    const result = await page.evalWithTimeout(60000, async () => {
      const { S } = await import("/js/state.js"), ui = await import("/js/ui.js");
      const { render2DNow } = await import("/js/plan2d.js");
      const { sx, sz, rotatePx } = await import("/js/plan_view.js");
      const { hitPill, pillsOf } = await import("/js/distance_pills.js");
      const { openDistanceEditor, closeDistanceEditor } = await import("/js/distance_edit.js");
      const { setDistance } = await import("/js/item_keep_edit.js");
      const nodes = [], walls = [];
      function room(x, height) {
        const start = nodes.length;
        nodes.push({x,z:0}, {x:x+520,z:0}, {x:x+520,z:400}, {x,z:400});
        for (let j = 0; j < 4; j++) walls.push({ id:start+j+1, a:start+j, b:start+(j+1)%4, thickness:10, height });
      }
      room(0,240); room(650,320);
      const piece = (id, type, x, z, w, d, h) => ({ id, type, x, z, w, d, h, rot:0 });
      await ui.applyData({ idc:500, nodes, walls, openings:[], roomMeta:{}, items:[
        { ...piece(101,"chair",260,200,48,45,55), elev:35 },
        piece(102,"table",110,290,100,60,75), { ...piece(103,"plant",110,290,25,25,40), elev:75, on:102 },
        piece(104,"wardrobe",450,290,45,45,200)
      ] });
      document.querySelector("#start-screen").hidden = true;
      window.__setViewMode("plan");
      S.tool = "select"; S.workSet = "furniture"; S.layers.furniture.locked = false;
      S.SC = 0.65; S.OX = S.CW/2 - 170; S.OY = S.CH/2 - 130;
      const [chair,table,plant,wardrobe] = S.items;
      // a piece at rest shows one distance a side; under the cursor, all of them
      function select(sel) { ui.select(sel); S.hoverItem = sel?.kind === "item" ? sel.ref : null; render2DNow(); }
      const getPill = fn => pillsOf("2d").find(p => fn(p.src));
      function edit(pill, value) {
        if (!pill || !openDistanceEditor("2d", pill)) throw new Error("Distance field did not open for " + JSON.stringify(pill));
        const input = document.getElementById("i_dist"), before = Number(input.value);
        input.value = String(value); input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
        closeDistanceEditor(); return before;
      }
      select({kind:"item",ref:chair});
      const up = getPill(h => h.kind === "ceiling"), down = getPill(h => h.kind === "floor");
      const center = rotatePx(sx(chair.x),sz(chair.z));
      const hits = [false,true].map(touch => hitPill(pillsOf("2d"),center.x,center.y,{touch})?.src || null);
      const covered = [];
      for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) {
        const p = rotatePx(sx(chair.x+x*5),sz(chair.z+z*5));
        const hit = hitPill(pillsOf("2d"),p.x,p.y,{touch:true});
        if (hit) covered.push([x,z,hit.src.kind,hit.src.dir]);
      }
      const picked = [up,down].map(p => hitPill(pillsOf("2d"),p.x,p.y,{touch:true})?.src.kind);
      const floorValue = edit(down,45), raised = chair.elev;
      select({kind:"item",ref:wardrobe});
      const ceilValue = edit(getPill(h => h.kind === "ceiling"),20), top = wardrobe.elev + wardrobe.h;
      select({kind:"items",refs:[chair,table]});
      const group = getPill(h => h.id === 2 && h.kind === "wall" && h.groupIds);
      const lead = [chair,table].find(it => it.id===group.itemId);
      const member = lead === chair ? table : chair;
      const canvas = document.getElementById("plan"), rect = canvas.getBoundingClientRect();
      function pressGroup(locked) {
        member.locked = locked;
        let passed = false;
        const intercept = e => { passed = true; e.stopImmediatePropagation(); };
        canvas.addEventListener("pointerdown",intercept,true);
        const pointer = {bubbles:true,cancelable:true,pointerType:"mouse",button:0,pointerId:9,
          clientX:rect.left+group.x,clientY:rect.top+group.y};
        canvas.dispatchEvent(new PointerEvent("pointerdown",{...pointer,buttons:1}));
        canvas.removeEventListener("pointerdown",intercept,true);
        if (!passed) canvas.dispatchEvent(new PointerEvent("pointerup",pointer));
        const opened = !!document.getElementById("i_dist");
        closeDistanceEditor();
        return [passed,opened];
      }
      const lockedPress = pressGroup(true), editablePress = pressGroup(false);
      const oldGap = chair.x-table.x, shown = group?.src.gap;
      const groupValue = edit(group,100), newGap = chair.x-table.x;
      const attained = (await import("/js/measure_cache.js")).liveGroupClearances([chair,table]).hits.find(h => h.kind==="wall" && h.id===2)?.gap;
      const west = { axis:{x:-1,z:0}, sign:1, ref:{kind:"wall",id:4,side:1} };
      const {measureKeep} = await import("/js/item_keep.js");
      const {keepItem,keepScene} = await import("/js/item_keep_scene.js");
      const {settleGroupKeeps} = await import("/js/item_keep_edit.js");
      const keepAtCurrent = (it,k) => ({...k,value:measureKeep(k,keepItem(it),keepScene())});
      member.keep = [keepAtCurrent(member,west)];
      const poses = () => [chair,table,plant].map(it => [it.x,it.z,it.elev]);
      const beforeRefusal = JSON.stringify([poses(),member.keep,lead.keep]);
      const conflict = setDistance(lead,group.src,85,{group:[chair,table]});
      const directKeep = setDistance(lead,group.src,85,{group:[chair,table],keep:true});
      const refusedCleanly = beforeRefusal === JSON.stringify([poses(),member.keep,lead.keep]);
      member.keep = [keepAtCurrent(member,{axis:{x:Math.sign(lead.x-member.x),z:0},
        sign:1,ref:{kind:"item",id:lead.id}})];
      const internalGap = member.keep[0].value;
      const rigid = setDistance(lead,group.src,85,{group:[chair,table]});
      const afterRigid = JSON.stringify(poses());
      settleGroupKeeps([chair,table]);
      const stableRigid = afterRigid === JSON.stringify(poses()) && chair.x-table.x === oldGap &&
        measureKeep(member.keep[0],keepItem(member),keepScene()) === internalGap;
      const anchor = piece(199,"chair",Math.max(lead.x,member.x)+180,Math.max(lead.z,member.z)+180,20,20,60);
      S.items.push(anchor);
      const to = (ref,x,z) => ({axis:{x,z},ref:{kind:"item",id:ref.id}});
      anchor.keep = [keepAtCurrent(anchor,to(lead,-1,-1))];
      member.keep = [keepAtCurrent(member,to(anchor,0,1))];
      const beforeChain = JSON.stringify([poses(),anchor]);
      const chainConflict = setDistance(lead,group.src,70,{group:[chair,table]});
      const untouchedChain = beforeChain === JSON.stringify([poses(),anchor]);
      anchor.keep = [keepAtCurrent(anchor,to(lead,-1,0))];
      member.keep = [keepAtCurrent(member,to(anchor,1,0))];
      const chainRigid = setDistance(lead,group.src,70,{group:[chair,table]});
      const afterChain = [anchor,chair,table].map(it=>it.x);
      settleGroupKeeps([chair,table]);
      const stableChain = [anchor,chair,table].every((it,i)=>Math.abs(it.x-afterChain[i])<1e-6);
      S.items.splice(S.items.indexOf(anchor),1);
      delete member.keep;
      select({kind:"item",ref:plant});
      const supportEdit = setDistance(plant,west,50);
      const plantOn = plant.on ?? null, plantElev = plant.elev || 0;
      const { loadUnitSettings, saveUnitSettings } = await import("/js/unit_settings.js");
      const { fmtLen } = await import("/js/display_units.js");
      const settings = loadUnitSettings();
      saveUnitSettings({ ...settings, overrides:{...settings.overrides,furniture:{unit:"in",digits:1}}, showSuffix:true });
      const labels = [], painter = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text,...args) {
        labels.push(text); return painter.call(this,text,...args);
      };
      try { select({kind:"item",ref:chair}); } finally { CanvasRenderingContext2D.prototype.fillText = painter; }
      const imperial = getPill(h => h.kind==="wall");
      const expectedLabel = fmtLen(imperial.src.gap,{domain:"furniture"});
      openDistanceEditor("2d",imperial);
      const imperialEdit = Number(document.getElementById("i_dist").value); closeDistanceEditor();
      const matchingUnits = labels.some(text => text.includes(expectedLabel)) && Math.abs(imperialEdit-imperial.src.gap/2.54)<0.06;
      S.layers.furniture.locked = true;
      const start = chair.x, refused = setDistance(chair,west,80);
      return { hits,covered,picked,floorValue,raised,ceilValue,top,groupValue,shown,oldGap,newGap,attained,matchingUnits,
        lockedPress,editablePress,conflict:conflict.error,directKeep:directKeep.error,refusedCleanly,
        rigid:rigid.ok,stableRigid,internalGap,chainConflict:chainConflict.error,untouchedChain,
        chainRigid:chainRigid.ok,stableChain,
        supportEdit:supportEdit.ok,plantOn,plantElev,refused:refused.error,same:chair.x===start };
    });
    assert.deepEqual(result.hits,[null,null]);
    assert.deepEqual(result.covered,[]);
    assert.deepEqual(result.picked,["ceiling","floor"]);
    assert.equal(result.floorValue,35); assert.equal(result.raised,45);
    assert.ok(Math.abs(result.ceilValue-40)<2); assert.ok(Math.abs(result.top-220)<2);
    assert.ok(Math.abs(result.groupValue-result.shown)<1);
    assert.equal(result.oldGap,result.newGap);
    assert.deepEqual(result.lockedPress,[true,false]);
    assert.deepEqual(result.editablePress,[false,true]);
    assert.equal(result.conflict,"parallel-conflict"); assert.equal(result.directKeep,"invalid");
    assert.equal(result.refusedCleanly,true); assert.ok(result.internalGap>0);
    assert.equal(result.rigid,true); assert.equal(result.stableRigid,true);
    assert.equal(result.chainConflict,"parallel-conflict"); assert.equal(result.untouchedChain,true);
    assert.equal(result.chainRigid,true); assert.equal(result.stableChain,true);
    assert.ok(Math.abs(result.attained-100)<0.1);
    assert.equal(result.matchingUnits,true);
    assert.equal(result.supportEdit,true); assert.equal(result.plantOn,null); assert.equal(result.plantElev,0);
    assert.equal(result.refused,"locked"); assert.equal(result.same,true);
    if (process.env.MF_BROWSER_GPU === "1") {
      const perspective = await page.evalWithTimeout(80000, async () => {
        const { S } = await import("/js/state.js"), ui = await import("/js/ui.js"), view = await import("/js/view3d.js");
        const { pillsOf } = await import("/js/distance_pills.js"), { openDistanceEditor,closeDistanceEditor } = await import("/js/distance_edit.js");
        const { loadUnitSettings,saveUnitSettings } = await import("/js/unit_settings.js");
        const settings = loadUnitSettings();
        saveUnitSettings({ ...settings, overrides:{...settings.overrides,furniture:{unit:"cm",digits:1}} });
        const nodes = [{x:0,z:0},{x:520,z:0},{x:520,z:400},{x:0,z:400}];
        const walls = nodes.map((_,i) => ({id:i+1,a:i,b:(i+1)%4,height:250,thickness:10}));
        walls[0].geometry = {type:"arc",bulge:-0.5};
        await ui.applyData({idc:120,nodes,walls,items:[{id:101,type:"chair",x:260,z:200,w:48,d:40,h:75,rot:0},
          {id:102,type:"table",x:360,z:260,w:60,d:45,h:80,rot:0}],openings:[],roomMeta:{}});
        window.__setViewMode("3d"); await view.init3D();
        S.workSet = "furniture"; S.layers.furniture.locked = false; S.tool = "select";
        async function pill(selection, id) {
          ui.select(selection); view.requestRender();
          for (let i=0;i<180;i++) {
            await new Promise(requestAnimationFrame);
            const p = pillsOf("3d").find(p => p.src.kind==="wall" && p.src.id===id &&
              (!!p.src.groupIds === (selection.kind==="items")));
            if (p) return p;
          }
          throw new Error("No perspective clearance control for wall "+id+" and "+selection.kind);
        }
        function opened(p) {
          if (!openDistanceEditor("3d",p)) throw new Error("Perspective distance field did not open");
          const n = Number(document.getElementById("i_dist").value); closeDistanceEditor(); return n;
        }
        const [chair,table] = S.items, arc = await pill({kind:"item",ref:chair},1), arcValue = opened(arc);
        const group = await pill({kind:"items",refs:[chair,table]},2);
        return { arc:arc.src.gap,arcValue,group:group.src.gap,groupValue:opened(group) };
      });
      assert.equal(perspective.arc,45); assert.equal(perspective.arcValue,45);
      assert.ok(Math.abs(perspective.group-perspective.groupValue)<0.1);
    }
  } finally { await page.close(); }
});
