/* Three people in one plan over the real relay: edits at the same moment, each
   one's own undo and redo, save and reopen, languages, a view-only visitor who
   opens a file, and the visitors' own unsaved homes. */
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
    const [ui, sync, net, history, floors, stairs, visit, files, i18n, geometry] = await Promise.all(['ui', 'plan_sync', 'net', 'history', 'floors', 'stair_floors', 'visit', 'ui/project_import', 'i18n', 'geometry'].map(n => import(`/js/${n}.js`)));
    document.getElementById('start-screen').hidden = true;
    window.__setViewMode('plan');
    await ui.applyData(home);
    const letIn = () => { for (const code of Object.keys(net.NET.knocks)) net.answerKnock(code, window.peerGrant || 'edit'); };
    net.on('knocks', letIn);
    letIn(); // after a reload a guest may have asked before this ran
    // One floor's pieces, whether it is the open floor or a stored one.
    const scene = id => S.workspace.activeFloor === id ? S : S.workspace.floors.find(f => f.id === id)?.scene;
    const items = id => { const s = scene(id); return S === s ? s.items : s?.items || s?.spatial?.instances || []; };
    const holes = id => { const s = scene(id); return S === s ? s.slabOpenings : s?.slabOpenings || s?.spatial?.slabOpenings || []; };
    window.peerTest = { S, visit, files, i18n, geometry, ui, net, sync, history, floors, go: id => floors.switchFloorAndWait(id),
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

const own = x => ({ ...HOME,
  workspace: { id: 'own-' + x, documentKey: 'own-document-' + x, role: 'editor', activeFloor: 'g', floors: [{ id: 'g', name: 'Own', elevation: 0 }] },
  items: [{ id: 700, type: 'chair', x, z: 100, w: 45, d: 45, h: 80, rot: 0 }] });
const every = async (pages, fn, what) => { for (const page of pages) await page.waitUntil(fn, { ms: 15000, what }); };
const joined = () => peerTest.net.NET.joined && !peerTest.net.isHome() && peerTest.S.joiningPlan === false && peerTest.sync.hasSharedPlan();

test('three people edit, undo, save and leave without losing anything', { skip: !(await findChrome()), timeout: 240000 }, async t => {
  const relay = await startRelay(t), pages = [];
  t.after(async () => { await Promise.all(pages.map(page => page.close())); });
  for (const home of [HOME, own(111), own(222)]) {
    const page = await openPage({ width: 1100, height: 800, mobile: false, touch: false });
    pages.push(page);
    await connectPlanner(page, relay.origin, home);
  }
  const [host, ann, ben] = pages;
  const code = await host.eval(() => peerTest.net.NET.code || peerTest.net.myRoom());
  const visit = page => page.evalWithTimeout(20000, code => peerTest.visit.startVisit({ name: 'Owner', code }), code);

  // Ann may edit; each visitor has an unsaved change in their own home first.
  for (const [page, x] of [[ann, 131], [ben, 242]]) await page.eval(x => peerTest.move(700, x), x);
  await visit(ann);
  await ann.waitUntil(joined, { ms: 20000, what: 'Ann joins' });
  await visit(ben);
  await ben.waitUntil(joined, { ms: 20000, what: 'Ben joins' });

  // All three edit at the same moment.
  await host.eval(() => {
    peerTest.history.pushHistory();
    peerTest.S.items.push({ id: 105, type: 'chair', x: 400, z: 400, w: 45, d: 45, h: 80, rot: 0 });
    peerTest.sync.syncStructureIfChanged();
  });
  await every(pages, () => peerTest.x('g', 105) === 400, 'the new chair');
  await Promise.all([host.eval(() => peerTest.move(105, 410)), ann.eval(() => peerTest.move(101, 170)), ben.eval(() => peerTest.move(102, 340))]);
  await every(pages, () => peerTest.x('g', 105) === 410 && peerTest.x('g', 101) === 170 && peerTest.x('g', 102) === 340 && peerTest.hole() === 340, 'three edits at once');

  // Undo and redo are each person's own.
  await ann.eval(() => peerTest.history.undo());
  await every(pages, () => peerTest.x('g', 101) === 120 && peerTest.x('g', 105) === 410 && peerTest.x('g', 102) === 340, "Ann's undo alone");
  await ben.eval(() => peerTest.history.undo());
  await every(pages, () => peerTest.x('g', 102) === 300 && peerTest.hole() === 300 && peerTest.x('g', 105) === 410, "Ben's undo alone");
  await ann.eval(() => peerTest.history.redo());
  await every(pages, () => peerTest.x('g', 101) === 170 && peerTest.x('g', 102) === 300, "Ann's redo alone");

  // A sample room's name follows each person's language and stays put in the plan.
  const key = await host.eval(() => {
    const key = peerTest.geometry.detectRooms()[0].key;
    peerTest.history.pushHistory();
    peerTest.S.roomMeta[key] = { hid: 'h1', name: 'Bedroom', roomType: 'bedroom', sampleName: { english: 'Bedroom', type: 'bedroom', suffix: '' } };
    peerTest.sync.syncStructureIfChanged();
    return key;
  });
  await ben.waitUntil(() => Object.values(peerTest.S.roomMeta).some(m => m.name === 'Bedroom'), { ms: 15000, what: 'the room name' });
  await ben.evalWithTimeout(15000, () => peerTest.i18n.setLang('he'));
  await ben.eval(() => peerTest.sync.syncStructureIfChanged());
  await ann.eval(() => peerTest.move(101, 175));
  await every(pages, () => peerTest.x('g', 101) === 175, 'an edit after the language change');
  assert.equal(await host.eval(key => peerTest.S.roomMeta[key].name, key), 'Bedroom');
  assert.match(await ben.eval(key => peerTest.geometry.roomName(key), key), /[\u0590-\u05ff]/);

  // What each one would save is the same home, and it opens again.
  const saved = [];
  for (const page of pages) saved.push(await page.eval(() => {
    const home = JSON.parse(peerTest.ui.serialize());
    return { json: JSON.stringify(home), items: (home.spatial?.instances || home.items).map(i => [i.id, i.x]).sort((a, b) => a[0] - b[0]) };
  }));
  assert.deepEqual(saved[1].items, saved[0].items);
  assert.deepEqual(saved[2].items, saved[0].items);

  // Ben opens a file in the middle of the visit: home first, then the file, then back.
  assert.equal(await ben.evalWithTimeout(30000, home => peerTest.files.importProject(home), own(555)), true);
  assert.equal(await ben.eval(() => peerTest.x('g', 700)), 555);
  assert.equal(await ben.eval(() => peerTest.net.isHome()), true);
  await ben.eval(() => peerTest.history.undo());
  assert.equal(await ben.eval(() => peerTest.x('g', 700)), 242, "Ben's unsaved home is back");
  await ben.eval(() => peerTest.history.redo());
  assert.equal(await ben.eval(() => peerTest.x('g', 700)), 555);

  // The other two go on undisturbed, and Ann returns to her own unsaved home.
  await ann.eval(() => peerTest.move(101, 190));
  await every([host, ann], () => peerTest.x('g', 101) === 190, 'an edit after Ben left');
  assert.equal(await host.eval(() => peerTest.x('g', 700)), undefined);
  await ann.evalWithTimeout(20000, () => peerTest.visit.goHome());
  assert.equal(await ann.eval(() => peerTest.x('g', 700)), 131, "Ann's unsaved home is back");
  await ann.eval(() => peerTest.history.undo());
  assert.equal(await ann.eval(() => peerTest.x('g', 700)), 111, 'with its own undo');
  assert.equal(await host.eval(() => peerTest.x('g', 101)), 190);

  // The owner reopens what was saved.
  assert.equal(await host.evalWithTimeout(30000, json => peerTest.files.importProject(json), saved[0].json), true);
  assert.equal(await host.eval(() => peerTest.x('g', 101)), 175);
});
