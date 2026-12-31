/* Rights in a shared plan, over the real relay: looking on never marks the
   visitor's own home, a visitor with another home keeps editing it, and a
   visitor can be let in to edit on the next visit. */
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
    const [ui, sync, net, history, floors, stairs] = await Promise.all(['ui', 'plan_sync', 'net', 'history', 'floors', 'stair_floors'].map(n => import(`/js/${n}.js`)));
    document.getElementById('start-screen').hidden = true;
    window.__setViewMode('plan');
    await ui.applyData(home);
    net.on('knocks', () => { for (const code of Object.keys(net.NET.knocks)) net.answerKnock(code, 'view'); });
    // One floor's pieces, whether it is the open floor or a stored one.
    const scene = id => S.workspace.activeFloor === id ? S : S.workspace.floors.find(f => f.id === id)?.scene;
    const items = id => { const s = scene(id); return S === s ? s.items : s?.items || s?.spatial?.instances || []; };
    const holes = id => { const s = scene(id); return S === s ? s.slabOpenings : s?.slabOpenings || s?.spatial?.slabOpenings || []; };
    window.peerTest = { S, ui, net, sync, history, go: id => floors.switchFloorAndWait(id),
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
const own = page => page.eval(() => ({ live: peerTest.S.workspace.role, body: document.body.dataset.projectRole,
  saved: peerTest.ui.sceneObject().workspace.role, locked: !!peerTest.S.sharedViewOnly }));

test('looking on does not mark the saved home, and the next visit can edit', { skip: !(await findChrome()), timeout: 120000 }, async t => {
  const older = structuredClone(HOME);
  older.items[0].x = 90;
  const [host, guest] = await room(t, older);
  await guest.waitUntil(() => peerTest.x('g', 101) === 120, { ms: 15000, what: 'host snapshot' });
  const looking = await own(guest);
  assert.equal(looking.locked, true, 'view only while looking on');
  assert.equal(looking.saved, 'editor', 'the saved copy keeps the owner\'s own role');

  await guest.eval(() => peerTest.net.goHomeRoom());
  await guest.waitUntil(() => peerTest.net.isHome() && !peerTest.S.sharedViewOnly, { ms: 12000, what: 'back in the own room' });
  assert.equal((await own(guest)).live, 'editor');

  // The next visit, this time allowed to edit. The host's plan arriving (the
  // table back at 120) shows the visit has begun.
  await guest.eval(() => peerTest.move(101, 90));
  // The relay remembers the first answer, so the right changes on the host.
  await host.eval(() => { const { admissions } = peerTest.net.NET; for (const code of Object.keys(admissions)) admissions[code] = 'edit'; });
  await guest.eval(code => peerTest.net.joinRoom(code), await host.eval(() => peerTest.net.myRoom()));
  await guest.waitUntil(() => peerTest.x('g', 101) === 120 && !peerTest.sync.isApplyingRemote(), { ms: 15000, what: 'host snapshot again' });
  assert.deepEqual(await own(guest), { live: 'editor', body: 'editor', saved: 'editor', locked: false });
  await guest.eval(() => peerTest.move(101, 260));
  await host.waitUntil(() => peerTest.x('g', 101) === 260, { ms: 12000, what: 'the visitor\'s edit' });
});

test('a visitor with another home open keeps editing it', { skip: !(await findChrome()), timeout: 120000 }, async t => {
  const mine = structuredClone(HOME);
  mine.workspace.id = 'my-own-home';
  mine.workspace.documentKey = 'my-own-document';
  const [, guest] = await room(t, mine);
  await new Promise(resolve => setTimeout(resolve, 3000));
  assert.deepEqual(await own(guest), { live: 'editor', body: 'editor', saved: 'editor', locked: false });
  await guest.eval(() => peerTest.move(101, 200));
  assert.equal(await guest.eval(() => peerTest.x('g', 101)), 200);
});
