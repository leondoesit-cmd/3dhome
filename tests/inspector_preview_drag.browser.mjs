import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { openPage } from '../tools/browser_harness.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
test('cold inspector yields to a native drag and first draws the latest selection', {
  skip: process.env.MF_BROWSER_GPU !== '1' && 'requires a GPU',
}, async () => {
  const read = fs.readFile;
  // Instrument the copy served to this page. Count successful renderer draws
  // and compare the overlay's source references with the live selection.
  fs.readFile = async function(file, ...args) {
    const data = await read.call(this, file, ...args);
    const name=String(file).replaceAll('\\','/');
    if(name.endsWith('/js/view3d.js')) return Buffer.from(data.toString().replace(
      'if (plannerRenderHook) plannerRenderHook();',
      'window.fixtureSceneDraws=(window.fixtureSceneDraws||0)+1; if (plannerRenderHook) plannerRenderHook();'));
    if (!name.endsWith('/js/inspector_preview.js')) return data;
    return Buffer.from(data.toString()
      .replace('export function syncInspectorPreview() {', `export function syncInspectorPreview() {
        window.previewSelectionSync = true;
        try { syncPreviewSelection(); } finally { window.previewSelectionSync = false; }
      } function syncPreviewSelection() {`)
      .replace('const rect = canvas.getClientRects()[0];', `
        if (window.previewSelectionSync) window.previewSelectionLayoutReads = (window.previewSelectionLayoutReads || 0) + 1;
        const rect = canvas.getClientRects()[0];`)
      .replace('renderer = createRenderer({', 'window.previewTrace.started++; renderer = createRenderer({')
      .replace('drawn = renderGPU(renderer, scene, camera);',
        'drawn = window.rejectPreviewDraw ? (window.rejectPreviewDraw--, window.previewTrace.rejected++, window.previewTrace.drawnAtReject = window.previewTrace.drawn.length, false) : renderGPU(renderer, scene, camera);')
      .replace('shadersWarming = true;', `shadersWarming = true;
        window.previewTrace.warmed.push(S.sel?.ref?.id);
        if (window.switchWhileWarming) queueMicrotask(window.switchWhileWarming);`)
      // the piece alone, then the piece in its room
      .replaceAll('stateEl?.classList.add("ready");', `
        const roots = getSelectionObjects3D(), sphere = getSelectionBox3D().getBoundingSphere(new THREE.Sphere());
        window.previewTrace.drawn.push({ id: S.sel?.ref?.id, held: itemTransformHeld(),
          correct: roots.length === overlayRoot.children.length &&
            overlayRoot.children.every(o => roots.includes(o.previewSource)) &&
            center.distanceTo(sphere.center)<.001 && Math.abs(theta-frontOrbit().theta)<.000001 });
        stateEl?.classList.add("ready");`));
  };
  syncBuiltinESMExports();
  let page;
  try {
    page = await openPage({width:1350,height:935,mobile:false,touch:false});
    await page.evalWithTimeout(90000, async () => {
      window.previewTrace = {started:0,warmed:[],drawn:[]};
      const {S} = await import('/js/state.js'), ui = await import('/js/ui.js'), v = await import('/js/view3d.js');
      const {THREE} = await import('/js/three_lazy.js');
      document.getElementById('start-screen').hidden = true;
      window.__setViewMode('3d');
      await ui.applyData({nodes:[],walls:[],openings:[],items:[
        {id:61,type:'sofa',x:220,z:220,w:150,d:70,h:80,rot:0},
        {id:62,type:'chair',x:400,z:220,w:55,d:55,h:90,rot:75},
      ]});
      await v.init3D(); window.__setViewMode('3d');
      S.workSet = 'furniture'; S.layers.furniture.locked = false;
      (await import('/js/interaction.js')).setTool('select');
      const target = new THREE.Vector3(270,40,220), previousDraws = window.fixtureSceneDraws||0;
      v.restoreNavigationView({walk:false,orbit:{theta:.5,phi:.6,radius:800,target}});
      v.rebuild3D(); ui.select(null); v.requestRender();
      const canvas = document.getElementById('v3d'), sofa = S.items.find(item=>item.id===61);
      window.coldDragTreeRows = [...document.querySelectorAll('#treeBody .trItem')];
      const poseRendered=()=>{
        const camera=v.getMainCamera(), focus=target.clone().project(camera);
        return window.fixtureSceneDraws>previousDraws && Math.abs(focus.x)<.001 && Math.abs(focus.y)<.001 &&
          Math.abs(camera.position.distanceTo(target)-800)<.01;
      };
      const hit = (x,y) => poseRendered() && document.elementFromPoint(x,y)===canvas &&
        v.plannerPointer3D(x,y)?.hit?.ref===sofa;
      window.coldDragHittable = (x,y) => hit(x,y) && hit(x-3,y) && hit(x+3,y) && hit(x,y-3) && hit(x,y+3);
      window.coldDragPoint = () => {
        const r = canvas.getBoundingClientRect(), q = new THREE.Vector3(sofa.x,35,sofa.z).project(v.getMainCamera());
        const cx = Math.round(r.x+(q.x+1)*r.width/2), cy = Math.round(r.y+(1-q.y)*r.height/2);
        for(const dy of [0,8,-8,16,-16,24,-24]) for(const dx of [0,8,-8,16,-16,24,-24]) {
          if(window.coldDragHittable(cx+dx,cy+dy)) return [cx+dx,cy+dy];
        }
        return null;
      };
      window.addEventListener('pointerdown',e=>{
        window.coldPress={canvas:e.target===canvas, pick:v.plannerPointer3D(e.clientX,e.clientY)?.hit?.ref?.id,
          x:e.clientX,y:e.clientY};
      },{capture:true,once:true});
    });
    // Hit-test Chrome's exact integer input, including the DOM in front of
    // the renderer. Keep the same interior point through camera frames and hover.
    let x,y;
    const deadline=Date.now()+60000;
    for (;;) {
      const point=await page.eval(async()=>{
        const p=window.coldDragPoint();
        if(!p)return null;
        for(let frame=0;frame<2;frame++){
          await new Promise(requestAnimationFrame);
          if(!window.coldDragHittable(...p))return null;
        }
        return p;
      });
      if(point){
        [x,y]=point;
        await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0});
        if(await page.eval(([x,y])=>window.coldDragHittable(x,y),point))break;
      }
      if(Date.now()>deadline)throw Error('No exposed sofa interior remained under the native pointer');
      await wait(30);
    }
    const mouse = (type,dx,buttons) => page.send('Input.dispatchMouseEvent', {
      type,x:x+dx,y,buttons,...(type==='mouseMoved'?{}:{button:'left',clickCount:1}),
    });
    await mouse('mousePressed',0,1);
    for (const dx of [3,7,12,15]) { await mouse('mouseMoved',dx,1); await wait(80); }
    const held = await page.eval(async () => {
      const {S} = await import('/js/state.js'), ui = await import('/js/ui.js');
      window.switchWhileWarming = () => {
        window.switchWhileWarming = null;
        for(const item of [S.items[1],S.items[0],S.items[1]]) ui.select({kind:'item',ref:item});
      };
      return {id:S.sel?.ref?.id,action:S.action,...window.previewTrace};
    });
    assert.deepEqual(await page.eval(()=>window.coldPress),{canvas:true,pick:61,x,y});
    assert.deepEqual(await page.eval(() => {
      const rows = [...document.querySelectorAll('#treeBody .trItem')];
      return [rows.length, rows.every((row, i) => row === window.coldDragTreeRows[i]),
        rows.map(row => row.classList.contains('sel'))];
    }), [2, true, [true, false]]);
    assert.equal(await page.eval(()=>window.previewSelectionLayoutReads || 0),0);
    assert.deepEqual(held,{id:61,action:'item',started:0,warmed:[],drawn:[]});
    await mouse('mouseReleased',15,0);
    await page.waitUntil(() => document.getElementById('inspectorPreviewState').classList.contains('ready'),
      {ms:75000,what:'first completed preview'});
    const result = await page.eval(() => window.previewTrace);
    assert.equal(result.started,1);
    assert.equal(result.warmed[0],61);
    assert.ok(result.warmed.includes(62));
    assert.deepEqual(result.drawn[0],{id:62,held:false,correct:true});

    // Collapse the real canvas after selection has queued a frame, before
    // its RAF runs. A ResizeObserver reopens it without another selection.
    await page.eval(async () => {
      const {S}=await import('/js/state.js'), {select}=await import('/js/ui.js');
      const canvas=document.getElementById('inspectorPreviewCanvas');
      window.previewTrace.rejected=0;
      select({kind:'item',ref:S.items[0]});
      canvas.style.setProperty('width','2px','important');
      canvas.style.setProperty('min-width','0','important');
      window.reopenDraws=window.previewTrace.drawn.length;
    });
    await page.eval(() => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const collapsed=await page.eval(()=>({
      width:document.getElementById('inspectorPreviewCanvas').getBoundingClientRect().width,
      ready:document.getElementById('inspectorPreviewState').classList.contains('ready'),
      count:window.previewTrace.drawn.length-window.reopenDraws,
    }));
    assert.ok(collapsed.width<=2); assert.equal(collapsed.ready,false); assert.equal(collapsed.count,0);
    await page.eval(()=>{
      window.rejectPreviewDraw=1;
      const canvas=document.getElementById('inspectorPreviewCanvas');
      canvas.style.removeProperty('width'); canvas.style.removeProperty('min-width');
    });
    await page.waitUntil(()=>window.previewTrace.rejected===1 && window.previewTrace.drawn.length>window.previewTrace.drawnAtReject &&
      document.getElementById('inspectorPreviewState').classList.contains('ready'),
      {ms:75000,what:'latest selection after reopening and a transient draw failure'});
    const reopened=await page.eval(()=>({
      first:window.previewTrace.drawn[window.reopenDraws],last:window.previewTrace.drawn.at(-1),rejected:window.previewTrace.rejected,
    }));
    assert.deepEqual(reopened,{first:{id:61,held:false,correct:true},last:{id:61,held:false,correct:true},rejected:1});
  } finally {
    fs.readFile = read; syncBuiltinESMExports();
    await page?.close();
  }
});
