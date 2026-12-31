/* Shared plans over the real relay: undo depth, saved data beyond furniture,
   a deleted floor under a guest, and an owner who reloads the page. */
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
async function connectPlanner(page, url, home, origin = url) {
  await page.send('Page.navigate', { url });
  const deadline = Date.now() + 20000;
  while (await page.eval(() => location.origin).catch(() => null) !== origin) {
    if (Date.now() > deadline) throw new Error('Relay navigation timed out');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await page.waitForBoot();
  await page.evalWithTimeout(30000, async home => {
    const { S } = await import('/js/state.js');
    const [ui, sync, net, history, floors, stairs] = await Promise.all(['ui', 'plan_sync', 'net', 'history', 'floors', 'stair_floors'].map(n => import(`/js/${n}.js`)));
    document.getElementById('start-screen').hidden = true;
    window.__setViewMode('plan');
    await ui.applyData(home);
    const letIn = () => { for (const code of Object.keys(net.NET.knocks)) net.answerKnock(code, 'edit'); };
    net.on('knocks', letIn);
    letIn(); // after a reload a guest may have asked before this ran
    // One floor's pieces, whether it is the open floor or a stored one.
    const scene = id => S.workspace.activeFloor === id ? S : S.workspace.floors.find(f => f.id === id)?.scene;
    const items = id => { const s = scene(id); return S === s ? s.items : s?.items || s?.spatial?.instances || []; };
    const holes = id => { const s = scene(id); return S === s ? s.slabOpenings : s?.slabOpenings || s?.spatial?.slabOpenings || []; };
    window.peerTest = { S, ui, net, sync, history, floors, go: id => floors.switchFloorAndWait(id),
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

async function room(t, guestHome) {
  const relay = await startRelay(t), clients = [];
  t.after(async () => { await Promise.all(clients.map(page => page.close())); });
  for (const home of [HOME, guestHome]) {
    const page = await openPage({ width: 1280, height: 900, mobile: false, touch: false });
    clients.push(page);
    await connectPlanner(page, relay.origin, home);
  }
  const [host, guest] = clients;
  const code = await host.eval(() => peerTest.net.myRoom());
  await guest.eval(code => peerTest.net.joinRoom(code), code);
  await guest.waitUntil(() => peerTest.net.NET.joined && !peerTest.net.isHome(), { ms: 15000, what: 'guest admitted' });
  return [host, guest];
}
const both = async (pages, fn, what) => { for (const page of pages) await page.waitUntil(fn, { ms: 15000, what }); };

test('repeated undo, parts beyond furniture, and an owner who reloads', { skip: !(await findChrome()), timeout: 170000 }, async t => {
  const [host, guest] = await room(t, HOME);
  await guest.waitUntil(() => !!peerTest.sync.currentPlanRev && peerTest.S.joiningPlan === false && peerTest.sync.hasSharedPlan(), { ms: 15000, what: 'the shared plan' });

  // Three confirmed moves by the guest, then three undos, with a host edit between.
  await guest.eval(() => peerTest.move(101, 150));
  await both([host], () => peerTest.x('g', 101) === 150, 'first move');
  await guest.eval(() => peerTest.move(101, 180));
  await both([host], () => peerTest.x('g', 101) === 180, 'second move');
  await guest.eval(() => peerTest.move(101, 210));
  await both([host], () => peerTest.x('g', 101) === 210, 'third move');
  for (const _ of [1, 2, 3]) await guest.eval(() => peerTest.history.undo());
  await both([host, guest], () => peerTest.x('g', 101) === 120, 'three undos');

  // Roof, note and colour were only in the first copy before.
  await host.eval(() => {
    peerTest.history.pushHistory();
    peerTest.S.annotations.push({ id: 900, kind: 'text', x: 50, z: 60, text: 'Check height' });
    peerTest.S.wallColor = 0x335577;
    peerTest.sync.syncStructureIfChanged();
  });
  await both([guest], () => peerTest.S.annotations.some(a => a.text === 'Check height') && peerTest.S.wallColor === 0x335577, 'note and wall colour');

  // The guest stands on a floor the host deletes.
  await guest.eval(() => peerTest.go('u'));
  await host.eval(() => { peerTest.history.pushHistory(); peerTest.floors.removeFloor('u'); peerTest.sync.syncStructureIfChanged(); });
  await both([guest], () => peerTest.S.workspace.activeFloor === 'g' && peerTest.S.workspace.floors.length === 1 && peerTest.S.items.some(i => i.id === 101), 'moved to a floor that exists');
  await guest.eval(() => peerTest.move(101, 160));
  await both([host], () => peerTest.x('g', 101) === 160, 'an edit after the floor went');

  // The owner reloads the page; the guest stays and goes on.
  const origin = await host.eval(() => location.origin);
  const home = await host.eval(() => JSON.parse(peerTest.ui.serialize()));
  await connectPlanner(host, origin + '/?again=1', home, origin);
  await guest.waitUntil(() => peerTest.net.NET.joined && !peerTest.net.isHome() && peerTest.S.joiningPlan === false, { ms: 30000, what: 'let in again after the reload' });
  await guest.eval(() => peerTest.move(101, 240));
  await both([host, guest], () => peerTest.x('g', 101) === 240, 'an edit after the reload');
  await host.eval(() => peerTest.move(102, 330));
  await both([guest], () => peerTest.x('g', 102) === 330, "the owner's edit after the reload");
});
