import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../tools/browser_harness.mjs';

for (const backend of ['default', 'WebGL2']) test(
  `dragging a ceiling light across six rooms at dusk keeps the scene rendering after release (${backend})`,
  process.env.MF_BROWSER_GPU === '1' ? {timeout:120000} : {skip:'Run with MF_BROWSER_GPU=1'}, async () => {
    const page = await openPage({width:1536, height:960});
    try {
      if (backend === 'WebGL2') await page.goto('/?forceWebGL');
      await page.eval(() => {
        document.getElementById('start-screen').hidden = true;
        window.__setViewMode('3d');
      });
      await page.waitUntil(() => document.getElementById('v3dPrepProgress').value === 100,
        {ms:60000, what:'a rendered house'});
      const start = await page.evalWithTimeout(60000, async () => {
        const view = await import('/js/view3d.js');
        const { S } = await import('/js/state.js');
        const { apartmentGenerateCommand } = await import('/js/generator.js');
        const { executeCommand } = await import('/js/commands/executor.js');
        const { detectRooms } = await import('/js/geometry.js');
        const { THREE } = await import('/js/three_lazy.js');
        const frame = () => new Promise(requestAnimationFrame);
        executeCommand(apartmentGenerateCommand, {
          size:'large', replace:true, replaceInfrastructure:true, infrastructure:false, seed:3,
        }, {domain:'planner',state:S}, {history:false});
        S.dirty3D = true;
        while (S.dirty3D) await frame();
        S.hour = 18.5;
        view.applyEnv();
        view.frameView();
        view.setOrbitCamera({...view.getOrbitCamera(), phi:.13});
        await frame();
        await frame();
        const renderer = view.getRenderer(), canvas = renderer.domElement;
        const rect = canvas.getBoundingClientRect(), camera = view.getMainCamera();
        const project = (x,y,z) => {
          const v = new THREE.Vector3(x,y,z).project(camera);
          return {x:rect.x+(1+v.x)*rect.width/2, y:rect.y+(1-v.y)*rect.height/2};
        };
        for (const lamp of S.items.filter(it => it.type === 'ceilingLight')) {
          for (let y=280; y>=0; y-=5) {
            const point = project(lamp.x,y,lamp.z);
            if (document.elementFromPoint(point.x,point.y) !== canvas) continue;
            const hit = view.plannerPointer3D(point.x,point.y)?.hit;
            if (hit?.ref !== lamp) continue;
            const rooms = detectRooms().map(room => project(room.cx, hit.point.y, room.cz));
            window.exerciseLamp = async () => {
              if (S.action !== 'item' || S.sel?.ref !== lamp) throw Error('The ceiling light was not picked up');
              const visited = new Set();
              // Exercise a fast cross-room pointer stream through the normal canvas handler.
              for (let i=0; i<rooms.length*10; i++) {
                const {x,y} = rooms[i%rooms.length];
                canvas.dispatchEvent(new PointerEvent('pointermove', {clientX:x,clientY:y,
                  bubbles:true,pointerId:1,pointerType:'mouse',buttons:1}));
                visited.add(lamp.x + ',' + lamp.z);
                if (i%5 === 4) await frame();
              }
              return visited.size;
            };
            return {point, drop:rooms.at(-1), rooms:rooms.length, post:view.usePost};
          }
        }
        throw Error('No visible ceiling light');
      });
      assert.equal(start.post, true);
      assert.equal(start.rooms, 6);
      await page.send('Input.dispatchMouseEvent', {type:'mouseMoved',...start.point});
      await page.send('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',buttons:1,clickCount:1,...start.point});
      assert.ok(await page.eval(() => window.exerciseLamp()) >= start.rooms);
      await page.send('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',buttons:0,clickCount:1,...start.drop});
      const result = await page.eval(async () => {
        const view = await import('/js/view3d.js');
        const { S } = await import('/js/state.js');
        const renderer = view.getRenderer(), before = renderer.info.render.calls;
        view.requestRender();
        for (let i=0; i<10; i++) await new Promise(requestAnimationFrame);
        await renderer.backend.device?.queue.onSubmittedWorkDone();
        return {ready:view.has3D(), post:view.usePost, drawn:renderer.info.render.calls>before, released:!S.action};
      });
      assert.deepEqual(result, {ready:true, post:true, drawn:true, released:true});
    } finally { await page.close(); }
  });
