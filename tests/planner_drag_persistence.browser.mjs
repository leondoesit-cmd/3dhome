import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../tools/browser_harness.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fixture(page, split) {
  return page.evalWithTimeout(90000, async split => {
    const { S } = await import('/js/state.js');
    const ui = await import('/js/ui.js'), plan = await import('/js/plan2d.js');
    const pv = await import('/js/plan_view.js'), input = await import('/js/interaction.js');
    const nodes = [{x:0,z:0},{x:520,z:0},{x:520,z:400},{x:0,z:400}];
    document.querySelector('#start-screen').hidden = true;
    window.__setViewMode(split ? 'split' : 'plan');
    await ui.applyData({idc:100, nodes, walls:nodes.map((_,i) => ({id:i+1,a:i,b:(i+1)%4,height:270,thickness:12})),
      items:[{id:71,type:'chair',x:260,z:200,w:48,d:45,h:82,rot:0}],
      openings:[{id:31,type:'window',wall:1,s:80,width:100,sill:92,height:115}],roomMeta:{}});
    if (split) {
      const view = await import('/js/view3d.js');
      await view.init3D(); view.setQualityPreset('performance');
    }
    input.setTool('select'); ui.select(null);
    S.structLocked = false; S.workSet = split ? 'structure' : 'furniture';
    S.layers.structure.locked = false; S.layers.furniture.locked = false;
    S.snapObj = false; S.showDims = false;
    S.SC = 1; S.OX = S.CW / 2 - 170; S.OY = S.CH / 2 - (split ? 0 : 200);
    window.dragFixture = {S, builds:0};
    window.addEventListener('scene3d:rebuilt', () => window.dragFixture.builds++);
    plan.render2DNow();
    await new Promise(resolve => setTimeout(resolve, 1200));
    const pos = pv.rotatePx(pv.sx(split ? 80 : 260), pv.sz(split ? 0 : 200));
    const rect = document.querySelector('#plan').getBoundingClientRect();
    return {x:rect.left+pos.x,y:rect.top+pos.y};
  }, split);
}

function mouse(page, type, p, dx, buttons) {
  return page.send('Input.dispatchMouseEvent', {type,x:p.x+dx,y:p.y,buttons,
    ...(type === 'mouseMoved' ? {} : {button:'left',clickCount:1})});
}

test('picking up furniture in the focused room keeps the model canvas until it moves', async () => {
  const page = await openPage({width:1500,height:940,mobile:false,touch:false,lang:'en'});
  try {
    const p = await fixture(page, false);
    await mouse(page, 'mouseMoved', p, 0, 0);
    await page.eval(async () => {
      const plan = await import('/js/plan2d.js');
      const probe = window.dragFixture;
      const canvas = document.getElementById('plan');
      const context = canvas.getContext('2d');
      const clear = context.clearRect;
      probe.paints = 0;
      context.clearRect = function (...args) { probe.paints++; return clear.apply(this, args); };
      await new Promise(resolve => requestAnimationFrame(resolve));
      plan.render2DNow();
      probe.paints = 0;
    });
    await mouse(page, 'mousePressed', p, 0, 1);
    const pickup = await page.eval(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { S, paints } = window.dragFixture;
      return {id:S.sel?.ref.id, x:S.items[0].x, paints};
    });
    assert.deepEqual(pickup, {id:71,x:260,paints:0});
    await mouse(page, 'mouseMoved', p, 70, 1);
    const movement = await page.eval(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { S, paints } = window.dragFixture;
      return {x:S.items[0].x, paints};
    });
    assert.deepEqual(movement, {x:330,paints:1});
    await mouse(page, 'mouseReleased', p, 70, 0);
  } finally { await page.close(); }
});

test('furniture clicks retain tree rows and cross-room drops refresh them once', async () => {
  const page = await openPage({width:1500,height:940,mobile:false,touch:false,lang:'en'});
  try {
    const p = await page.evalWithTimeout(90000, async () => {
      const { S } = await import('/js/state.js');
      const ui = await import('/js/ui.js'), plan = await import('/js/plan2d.js');
      const pv = await import('/js/plan_view.js'), input = await import('/js/interaction.js');
      const { undo, resetSharedDocumentHistory } = await import('/js/history.js');
      const { partCode } = await import('/js/part_codes.js');
      const nodes = [[0,0],[320,0],[640,0],[640,400],[320,400],[0,400]].map(([x,z]) => ({x,z}));
      const walls = nodes.map((_,i) => ({id:i+1,a:i,b:(i+1)%6,height:270,thickness:12}));
      walls.push({id:7,a:1,b:4,height:270,thickness:0,kind:'roomDivider'});
      document.querySelector('#start-screen').hidden = true;
      window.__setViewMode('plan');
      const roomMeta = { '1,5,6,7': { name:'West room' }, '2,3,4,7': { name:'East room' } };
      await ui.applyData({idc:100,nodes,walls,roomMeta,items:[
        {id:71,type:'floorLamp',x:180,z:200,w:40,d:40,h:160,rot:0},
        {id:72,type:'chair',x:244,z:270,w:48,d:45,h:82,rot:0},
      ]});
      ui.select(null);
      resetSharedDocumentHistory();
      input.setTool('select');
      S.workSet = 'furniture';
      S.layers.furniture.locked = false;
      S.snapObj = false; S.showDims = false;
      S.SC = 1; S.OX = S.CW / 2 - 310; S.OY = S.CH / 2 - 200;
      plan.render2DNow();
      const body = document.getElementById('treeBody');
      const rowFor = id => [...body.querySelectorAll('.trItem')].find(row =>
        row.querySelector('.trCode')?.textContent === partCode('item', id));
      const treeRoom = row => {
        let header = row?.previousElementSibling;
        while (header && !header.classList.contains('trRoom')) header = header.previousElementSibling;
        return header?.querySelector('.trRoomName')?.textContent;
      };
      const initial = rowFor(71);
      const probe = window.roomDrop = {
        undo, rebuilds: 0,
        snapshot() {
          const row = rowFor(71);
          return { pose: S.items[0].x, room: treeRoom(row), sameRow: row === initial, rebuilds: probe.rebuilds };
        },
        group() {
          for (const item of S.items) item.groupId = 'fixture';
          resetSharedDocumentHistory();
          probe.rebuilds = 0;
        },
        groupSnapshot() {
          return { selected: S.sel?.kind, rooms: S.items.map(item => treeRoom(rowFor(item.id))), rebuilds: probe.rebuilds };
        },
      };
      new MutationObserver(records => { probe.rebuilds += records.filter(record => record.removedNodes.length).length; })
        .observe(body, {childList:true});
      const point = pv.rotatePx(pv.sx(180), pv.sz(200)), rect = document.querySelector('#plan').getBoundingClientRect();
      return {x:rect.left+point.x,y:rect.top+point.y};
    });
    await mouse(page,'mousePressed',p,0,1);
    await mouse(page,'mouseReleased',p,0,0);
    assert.deepEqual(await page.eval(() => window.roomDrop.snapshot()),
      {pose:180,room:'West room',sameRow:true,rebuilds:0});

    await mouse(page,'mousePressed',p,0,1);
    await mouse(page,'mouseMoved',p,120,1);
    await mouse(page,'mouseMoved',p,258,1);
    await mouse(page,'mouseReleased',p,258,0);
    assert.deepEqual(await page.eval(() => window.roomDrop.snapshot()),
      {pose:438,room:'East room',sameRow:false,rebuilds:1});
    assert.equal(await page.eval(() => window.roomDrop.undo()), true);
    const restored = await page.eval(() => window.roomDrop.snapshot());
    assert.equal(restored.pose, 180);
    assert.equal(restored.room, 'West room');

    await page.eval(() => window.roomDrop.group());
    await mouse(page,'mousePressed',p,0,1);
    await mouse(page,'mouseMoved',p,120,1);
    await mouse(page,'mouseMoved',p,258,1);
    await mouse(page,'mouseReleased',p,258,0);
    assert.deepEqual(await page.eval(() => window.roomDrop.groupSnapshot()),
      {selected:'items',rooms:['East room','East room'],rebuilds:1});
  } finally { await page.close(); }
});

test('saving with a piece held keeps the drag and saves where it lands', async () => {
  const page = await openPage({width:1500,height:940,mobile:false,touch:false,lang:'en'});
  try {
    const p = await fixture(page, false);
    await mouse(page,'mousePressed',p,0,1);
    await mouse(page,'mouseMoved',p,40,1);
    await delay(150);
    const savedX = await page.eval(() => window.dragFixture.S.items[0].x);
    assert.notEqual(savedX,260);
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
    await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
    await delay(300);
    assert.equal(await page.eval(() => window.dragFixture.S.items[0].x),savedX,'saving does not put the piece back');
    await mouse(page,'mouseMoved',p,100,1);
    await mouse(page,'mouseReleased',p,100,0);
    await page.evalWithTimeout(15000, async () => {
      const {isDirty} = await import('/js/persist.js');
      for (let i=0; i<100 && isDirty(); i++) await new Promise(r=>setTimeout(r,50));
      if (isDirty()) throw new Error('the save never completed after the release');
    });
    const final = await page.eval(async () => {
      const {isDirty} = await import('/js/persist.js');
      const {loadLocalProject} = await import('/js/core/project_store.js');
      return {x:window.dragFixture.S.items[0].x,dirty:isDirty(),
        savedX:JSON.parse(await loadLocalProject()).spatial.instances[0].x};
    });
    assert.equal(final.dirty,false); assert.equal(final.savedX,final.x); assert.ok(final.x>savedX);
  } finally { await page.close(); }
});

test('a save asked for before the release keeps the final constraint correction', async () => {
  const page = await openPage({width:1500,height:940,mobile:false,touch:false,lang:'en'});
  try {
    for (const constrained of [false,true]) {
      const p = await fixture(page,false);
      if (constrained) await page.eval(() => {
        window.dragFixture.S.items[0].keep = [{axis:{x:-1,z:0},ref:{kind:'wall',id:4,side:1},value:100}];
      });
      await mouse(page,'mousePressed',p,0,1);
      await mouse(page,'mouseMoved',p,40,1);
      await delay(160);
      await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
      await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
      await delay(200);
      const held = await page.eval(() => window.dragFixture.S.items[0].x);
      assert.notEqual(held,260);
      await mouse(page,'mouseReleased',p,40,0);
      const final = await page.evalWithTimeout(15000,async () => {
        const persist = await import('/js/persist.js');
        const {loadLocalProject} = await import('/js/core/project_store.js');
        for (let i=0;i<100 && persist.isDirty();i++) await new Promise(r=>setTimeout(r,50));
        return {x:window.dragFixture.S.items[0].x,dirty:persist.isDirty(),
          savedX:JSON.parse(await loadLocalProject()).spatial.instances[0].x};
      });
      assert.equal(final.x !== held,constrained);
      assert.equal(final.dirty,false);
      assert.equal(final.savedX,final.x);
    }
  } finally { await page.close(); }
});

test('saving a wall assembly participates in history and persists the changed layer type', async () => {
  const page = await openPage({width:1280,height:900,mobile:false,touch:false,lang:'en'});
  try {
    const result = await page.eval(async () => {
      const ui = await import('/js/ui.js'), {S} = await import('/js/state.js');
      const {markSaved,isDirty} = await import('/js/persist.js');
      const {undo,redo} = await import('/js/history.js');
      (await import('/js/ui_wall_types.js')).openWallTypeEditorDialog(); markSaved();
      const field = document.querySelector('.wt-names .wt-field input');
      const before = field.value, name = before + ' regression';
      field.value = name; field.dispatchEvent(new Event('input'));
      const save = [...document.querySelectorAll('button')].find(b=>b.closest('.wt-modal') && b.classList.contains('btn-accent'));
      save.click();
      const dirty = isDirty(), saved = JSON.parse(ui.serialize()).spatial.wallTypes.some(t=>t.name===name);
      const undone = undo() && !S.wallTypes.some(t=>t.name===name);
      const redone = redo() && S.wallTypes.some(t=>t.name===name);
      return {dirty,saved,undone,redone};
    });
    assert.deepEqual(result,{dirty:true,saved:true,undone:true,redone:true});
  } finally { await page.close(); }
});

test('a clamped window stops rebuilding Split and resumes when pulled away', {
  skip:process.env.MF_BROWSER_GPU !== '1' && 'Requires a GPU browser', timeout:120000
}, async () => {
  const page = await openPage({width:1500,height:940,mobile:false,touch:false,lang:'en'});
  try {
    const p = await fixture(page,true);
    await mouse(page,'mousePressed',p,0,1); await mouse(page,'mouseMoved',p,-36,1);
    await delay(1000);
    // clear of the corner's face (half of the 12 cm side wall), then on the 5 cm grid from it
    assert.equal(await page.eval(()=>window.dragFixture.S.openings[0].s),56);
    await page.eval(()=>{window.dragFixture.builds=0;});
    for (let i=0;i<15;i++) { await mouse(page,'mouseMoved',p,-38-i*2,1); await delay(65); }
    await delay(350);
    assert.equal(await page.eval(()=>window.dragFixture.builds),0);
    const path = [];
    for (const dx of [-20,-8,5,16,32]) {
      await mouse(page,'mouseMoved',p,dx,1); await delay(65);
      path.push(await page.eval(()=>window.dragFixture.S.openings[0].s));
    }
    await mouse(page,'mouseReleased',p,32,0); await delay(350);
    assert.deepEqual(path,[61,71,86,96,111]);
    assert.ok(await page.eval(()=>window.dragFixture.builds>0));
  } finally { await page.close(); }
});
