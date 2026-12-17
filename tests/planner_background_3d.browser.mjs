import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../tools/browser_harness.mjs';

test('3D startup finishes on a rendered frame and a lost context can return to the open plan',
  process.env.MF_BROWSER_GPU === '1' ? {timeout:90000} : {skip:'Run with MF_BROWSER_GPU=1'}, async () => {
    const page = await openPage({width:1280,height:900,lang:'he'});
    try {
      await page.send('Page.addScriptToEvaluateOnNewDocument', {source:`
        localStorage.setItem('home3d_viewmode','3d');
        window.visible3dProgress = [];
        new MutationObserver(() => {
          const panel = document.getElementById('v3dPrep');
          const bar = document.getElementById('v3dPrepProgress');
          if (bar && panel.checkVisibility() && window.visible3dProgress.at(-1) !== bar.value)
            window.visible3dProgress.push(bar.value);
        }).observe(document, {childList:true,attributes:true,subtree:true});`});
      await page.goto('/?forceWebGL');
      await page.waitUntil(() => document.getElementById('v3dPrepProgress').value === 100,
        {ms:60000, what:'the first completed 3D frame'});
      const before = await page.eval(async () => {
        const v = await import('/js/view3d.js');
        const { S } = await import('/js/state.js');
        document.querySelector('#start-screen').hidden = true;
        const r = v.getRenderer();
        const sample = {phases:window.visible3dProgress, draws:r.info.render.calls,
          hidden:document.getElementById('v3dPrep').hidden, items:JSON.stringify(S.items)};
        r.backend.gl.getExtension('WEBGL_lose_context').loseContext();
        return sample;
      });
      assert.ok(before.phases.includes(0) && before.phases.includes(75));
      assert.ok(before.draws > 0 && before.hidden);
      await page.waitUntil(() => document.getElementById('nothree').checkVisibility(),
        {what:'renderer loss message'});
      const after = await page.eval(async () => {
        const v = await import('/js/view3d.js');
        const { S } = await import('/js/state.js');
        document.getElementById('v3dReturnToPlan').click();
        return {items:JSON.stringify(S.items), initialized:await v.init3D(),
          plan:document.getElementById('center-canvas').classList.contains('max-view-2d')};
      });
      assert.deepEqual(after, {items:before.items, initialized:false, plan:true});
    } finally { await page.close(); }
  });

for (const [width,height] of [[1280,900],[390,844]]) test(`plan paints before background 3D; dollhouse shares navigation (${width}px)`,
  process.env.MF_BROWSER_GPU === '1' ? {timeout:90000} : {skip:'Run with MF_BROWSER_GPU=1'}, async () => {
  const page=await openPage({width,height});
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`
      localStorage.setItem('home3d_viewmode','plan');
      window.addEventListener('planner-boot-ready',()=>queueMicrotask(()=>{
        if(window.__home3dBooted&&!window.boot3DProbe) window.boot3DProbe=import('/js/view3d.js').then(v=>({
          initialized:v.has3D(),plan:document.getElementById('center-canvas').classList.contains('max-view-2d')
        }));
      }));`});
    await page.goto('/');
    assert.deepEqual(await page.eval(()=>window.boot3DProbe),{initialized:false,plan:true});
    await page.waitUntil(async()=>{
      const v=await import('/js/view3d.js'),r=v.getRenderer();
      return v.has3D()&&r?.initialized&&r.info.render.calls>0;
    },{ms:60000,what:'background first GPU frame while plan remains visible'});
    const result=await page.eval(async()=>{
      const v=await import('/js/view3d.js'),{S}=await import('/js/state.js');
      const frame=()=>new Promise(requestAnimationFrame);
      while(S.dirty3D)await frame();
      const renderer=v.getRenderer(),scene=v.getDynGroup();
      const hiddenReady=document.getElementById('center-canvas').classList.contains('max-view-2d');
      window.__setViewMode('3d'); await frame(); await frame();
      v.setOrbitCamera({theta:1.37,phi:.81,radius:1730,target:{x:135,y:123,z:264}});
      const before=v.getNavigationView();
      const canvas=renderer.domElement, getRects=canvas.getClientRects;
      let visibilityReads=0;
      canvas.getClientRects=function(){visibilityReads++;return getRects.call(this);};
      for(let i=0;i<3;i++){v.requestRender();await frame();}
      delete canvas.getClientRects;
      const cutBefore=!!S.cutaway?.on;
      document.getElementById('dollhouseBtn').click();
      while(S.dirty3D)await frame();
      const cutAfter=!!S.cutaway?.on, dollhouse=v.getNavigationView();
      document.getElementById('dollhouseBtn').click();
      while(S.dirty3D)await frame();
      window.__setViewMode('plan');window.__setViewMode('3d');await frame();await frame();
      return {hiddenReady,before,dollhouse,after:v.getNavigationView(),cutBefore,cutAfter,visibilityReads,
        cutRestored:!!S.cutaway?.on,shared:renderer===v.getRenderer()&&scene===v.getDynGroup()};
    });
    assert.equal(result.hiddenReady,true);
    assert.equal(result.shared,true);
    assert.equal(result.visibilityReads,0);
    assert.notEqual(result.cutBefore,result.cutAfter);
    assert.equal(result.cutRestored,result.cutBefore);
    assert.deepEqual(result.dollhouse,result.before);
    assert.deepEqual(result.after,result.before);
  } finally {await page.close();}
});

test('saved doors are settled on the first 3D build and a toggle survives a rebuild',
  process.env.MF_BROWSER_GPU === '1' ? { timeout: 90000 } : { skip: 'Run with MF_BROWSER_GPU=1' }, async () => {
    const page = await openPage({ width: 1280, height: 900 });
    try {
      await page.goto('/?forceWebGL');
      const result = await page.eval(async () => {
        const { S } = await import('/js/state.js');
        const { applyData } = await import('/js/ui.js');
        const view = await import('/js/view3d.js');
        const { advanceDoorPoses } = await import('/js/view3d/door_motion.js');
        document.querySelector('#start-screen').hidden = true;
        window.__setViewMode('split');
        const nodes = [{ x: 0, z: 0 }, { x: 680, z: 0 }, { x: 680, z: 420 }, { x: 0, z: 420 }];
        const walls = nodes.map((_, index) => ({ id: index + 1, a: index, b: (index + 1) % nodes.length, height: 270, thickness: 12 }));
        walls[1].bulge = 0.18;
        const openings = [{}, { isDouble: true }, { isSliding: true }, { isPocket: true }].map((kind, index) =>
          ({ id: index + 10, type: 'door', wall: 1, s: 100 + 145 * index, width: 84, height: 205, sill: 0, open: true, ...kind }));
        openings.push({ ...openings[0], id: 14, wall: 2 });
        await applyData({ nodes, walls, openings, items: [] });
        await view.init3D();
        await (await import('/js/gpu.js')).ready(view.getRenderer());
        view.rebuild3D();
        const scene = view.getDynGroup().parent;
        const pose = door => {
          const { type, maxOpen, leaves, width, slideDir, opening } = door.userData;
          if (type === 'double') return [opening.id, type, leaves.every(leaf => leaf.rotation.y === leaf.userData.maxOpen)];
          if (type === 'slide') return [opening.id, type, door.position.x === width * slideDir * .9];
          return [opening.id, type, door.rotation.y === maxOpen];
        };
        const initial = scene.doors.map(pose).sort((a, b) => a[0] - b[0]);
        const idle = !advanceDoorPoses(scene.doors, 16);
        const opening = S.openings.find(entry => entry.id === 10);
        const swing = () => scene.doors.find(door => door.userData.opening === opening);
        const savedAngle = swing().rotation.y;
        window.dispatchEvent(new CustomEvent('planner-door-toggle', { detail: { opening, open: false } }));
        view.rebuild3D();
        const continuous = swing().rotation.y === savedAngle;
        advanceDoorPoses(scene.doors, 200);
        const intermediate = swing().rotation.y;
        view.rebuild3D();
        window.closedDoorPose = () => swing().rotation.y;
        return { initial, idle, continuous, inMotion: Math.abs(intermediate) > 0 && Math.abs(intermediate) < Math.abs(savedAngle),
          retained: swing().rotation.y === intermediate, saved: opening.open };
      });
      assert.deepEqual(result, {
        initial: [[10, 'swing', true], [11, 'double', true], [12, 'slide', true], [13, 'slide', true], [14, 'swing', true]],
        idle: true, continuous: true, inMotion: true, retained: true, saved: false,
      });
      await page.waitUntil(() => window.closedDoorPose() === 0, { what: 'door animation reaching its saved closed position' });
    } finally { await page.close(); }
  });
