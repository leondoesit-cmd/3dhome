/* Two editors in one home of two floors, over the real relay: Undo from another
   floor, a stairwell that follows stairs on the floor below, a reconnect that
   keeps Undo, and an edit still on its way when the host opens another plan. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage, findChrome } from '../tools/browser_harness.mjs';
import { startRelay } from './helpers/relay_process.mjs';

const HOME = {
  workspace: { id: 'two-floor-home', documentKey: 'two-floor-document', role: 'editor', activeFloor: 'g', floors: [
    { id: 'g', name: 'Ground', elevation: 0 },
    { id: 'u', name: 'Upper', elevation: 300, scene: {
      idc: 300, nodes: [], walls: [], openings: [],
      items: [{ id: 203, type: 'chair', x: 90, z: 90, w: 45, d: 45, h: 80, rot: 0 }],
      slabOpenings: [{ id: 201, stairsId: 102, stairsFloorId: 'g', x: 300, z: 200, w: 100, d: 250, rot: 0 }],
    } },
  ] },
  idc: 300,
  nodes: [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 500 }, { x: 0, z: 500 }],
  walls: [0, 1, 2, 3].map(i => ({ id: 11 + i, a: i, b: (i + 1) % 4, thickness: 10, height: 270 })),
  openings: [],
  items: [
    { id: 101, type: 'table', x: 120, z: 380, w: 100, d: 60, h: 75, rot: 0 },
    { id: 102, type: 'stairs', x: 300, z: 200, w: 100, d: 250, h: 300, rot: 0 },
  ],
};
// A new plan in the same project: another project's home never reaches the guest.
const OTHER = { workspace: { id: 'two-floor-home', documentKey: 'other-document', role: 'editor' }, idc: 50,
  nodes: [], walls: [], openings: [], items: [{ id: 101, type: 'table', x: 777, z: 300, w: 100, d: 60, h: 75, rot: 0 }] };

async function connectPlanner(page, origin, home) {
  await page.send('Page.navigate', { url: origin });
  const deadline = Date.now() + 20000;
  while (await page.eval(() => location.origin).catch(() => null) !== origin) {
    if (Date.now() > deadline) throw new Error('Relay navigation timed out');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await page.waitForBoot();
  await page.evalWithTimeout(30000, async home => {
    const { S } = await import('/js/state.js');
    const [ui, sync, net, history, floors, stairs, visit] = await Promise.all(['ui', 'plan_sync', 'net', 'history', 'floors', 'stair_floors', 'visit'].map(n => import(`/js/${n}.js`)));
    document.getElementById('start-screen').hidden = true;
    window.__setViewMode('plan');
    await ui.applyData(home);
    net.on('knocks', () => { for (const code of Object.keys(net.NET.knocks)) net.answerKnock(code, 'edit'); });
    // One floor's pieces, whether it is the open floor or a stored one.
    const scene = id => S.workspace.activeFloor === id ? S : S.workspace.floors.find(f => f.id === id)?.scene;
    const items = id => { const s = scene(id); return S === s ? s.items : s?.instances || s?.items || s?.spatial?.instances || []; };
    const holes = id => { const s = scene(id); return S === s ? s.slabOpenings : s?.slabOpenings || s?.spatial?.slabOpenings || []; };
    window.peerTest = { S, ui, net, sync, history, visit, go: id => floors.switchFloorAndWait(id),
      x: (floor, id) => items(floor).find(i => i.id === id)?.x,
      hole: () => holes('u').find(o => o.id === 201)?.x,
      move(id, x) {
        const item = S.items.find(it => it.id === id);
        history.pushHistory();
        item.x = x;
        stairs.syncStairVoids(item); // as the drag does
        sync.syncStructureIfChanged();
      } };
    net.connect();
  }, home);
  await page.waitUntil(() => peerTest.net.NET.joined, { ms: 20000, what: 'own room admission' });
}

const both = async (clients, check, what) => { for (const page of clients) await page.waitUntil(check, { ms: 12000, what }); };

test('two editors on two floors keep one home', { skip: !(await findChrome()), timeout: 180000 }, async t => {
  const relay = await startRelay(t), clients = [];
  t.after(async () => { await Promise.all(clients.map(page => page.close())); });
  // The guest starts from an older copy of the same home, as after a break.
  const older = structuredClone(HOME);
  older.items[0].x = 90;
  for (const home of [HOME, older]) {
    const page = await openPage({ width: 1280, height: 900, mobile: false, touch: false });
    clients.push(page);
    await connectPlanner(page, relay.origin, home);
  }
  const [host, guest] = clients;
  const code = await host.eval(() => peerTest.net.NET.code);
  await guest.evalWithTimeout(20000, code => peerTest.visit.startVisit({ name: 'Owner', code }), code);
  await guest.waitUntil(() => peerTest.x('g', 101) === 120 && !peerTest.sync.isApplyingRemote(), { ms: 20000, what: 'initial host snapshot' });
  const corners = await Promise.all(clients.map(page => page.eval(() => peerTest.S.nodes.map(n => n.vid || null))));
  assert.deepEqual(corners[0], corners[1], 'corner identities travel with the home');

  // The host works upstairs while the guest moves the stairs below.
  await host.eval(() => peerTest.go('u'));
  await guest.eval(() => peerTest.move(102, 340));
  await both(clients, () => peerTest.x('g', 102) === 340, 'stairs moved');
  await both(clients, () => peerTest.hole() === 340, 'stairwell follows the stairs');

  // The guest moves a table, goes upstairs, and undoes it from there.
  await guest.eval(() => peerTest.move(101, 260));
  await both(clients, () => peerTest.x('g', 101) === 260, 'table moved');
  await host.eval(() => peerTest.move(203, 150));
  await both(clients, () => peerTest.x('u', 203) === 150, 'chair moved upstairs');
  await guest.eval(() => peerTest.go('u'));
  await guest.eval(() => peerTest.history.undo());
  await both(clients, () => peerTest.x('g', 101) === 120, 'Undo of the table move');
  assert.equal(await guest.eval(() => peerTest.S.items.find(i => i.id === 203)?.x), 150, 'the guest upstairs sees the moved chair');
  assert.deepEqual(await Promise.all(clients.map(p => p.eval(() => [peerTest.x('g', 102), peerTest.x('u', 203), peerTest.hole()]))),
    [[340, 150, 340], [340, 150, 340]], 'Undo leaves the other editor alone');

  await guest.eval(() => peerTest.go('g'));

  // The host opens another plan: that ends the sharing. The guest does not follow,
  // is told so, and an edit still on its way lands in neither plan.
  await guest.eval(() => {
    const ws = peerTest.net.NET.ws, send = ws.send.bind(ws);
    ws.send = text => {
      if (JSON.parse(text).data?.k === 'plan_op_req' && !peerTest.delayed) peerTest.delayed = () => send(text);
      else send(text);
    };
    peerTest.move(101, 444);
    peerTest.said = [];
    new MutationObserver(list => { for (const m of list) { const text = (m.target.textContent || '').trim(); if (text) peerTest.said.push(text.slice(0, 200)); } })
      .observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await host.evalWithTimeout(20000, async other => { await peerTest.ui.applyData(other); }, OTHER);
  await guest.eval(() => peerTest.delayed());
  await guest.waitUntil(() => !peerTest.sync.hasSharedPlan(), { ms: 15000, what: 'the guest stops sharing' });
  await new Promise(resolve => setTimeout(resolve, 1500));
  const left = await guest.eval(() => ({ key: peerTest.S.workspace.documentKey, x: peerTest.x('g', 101),
    joining: !!peerTest.S.joiningPlan, viewOnly: !!peerTest.S.sharedViewOnly,
    told: peerTest.said.some(text => text.includes('closed the shared home')) }));
  console.log('GUEST', JSON.stringify(left));
  assert.deepEqual([left.key, left.x], ['two-floor-document', 90], 'the guest is back in their own copy');
  assert.deepEqual([left.joining, left.viewOnly, left.told], [false, false, true], 'the guest can go on working and knows why');
  assert.deepEqual(await host.eval(() => [peerTest.S.items[0].x, peerTest.sync.hasSharedPlan()]), [777, false], 'the late edit stayed out of the other plan');
});
