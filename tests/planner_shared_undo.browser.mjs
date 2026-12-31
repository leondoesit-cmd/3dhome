import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage, findChrome } from '../tools/browser_harness.mjs';
import { startRelay } from './helpers/relay_process.mjs';

async function connectPlanner(page, origin, initialTableX) {
  await page.send('Page.navigate', { url: origin });
  const deadline = Date.now() + 20000;
  while (await page.eval(() => location.origin).catch(() => null) !== origin) {
    if (Date.now() > deadline) throw new Error('Relay navigation timed out');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await page.waitForBoot();
  await page.evalWithTimeout(30000, async initialTableX => {
    const { S } = await import('/js/state.js');
    const ui = await import('/js/ui.js'), sync = await import('/js/plan_sync.js');
    const net = await import('/js/net.js'), history = await import('/js/history.js');
    document.getElementById('start-screen').hidden = true;
    window.__setViewMode('plan');
    await ui.applyData({
      workspace: { id: 'chair-table-control', documentKey: 'chair-table-document', role: 'editor' },
      idc: 103, nodes: [], walls: [], openings: [],
      items: [
        { id: 101, type: 'table', x: initialTableX, z: 100, w: 100, d: 60, h: 75, rot: 0 },
        { id: 102, type: 'chair', x: 500, z: 100, w: 45, d: 45, h: 80, rot: 0 },
      ],
    });
    net.on('knocks', () => {
      for (const code of Object.keys(net.NET.knocks)) net.answerKnock(code, 'edit');
    });
    window.peerTest = { S, net, sync, history, move(id, x) {
      const item = S.items.find(it => it.id === id);
      history.pushHistory();
      item.x = x;
      sync.syncStructureIfChanged();
    } };
    net.connect();
  }, initialTableX);
  await page.waitUntil(() => peerTest.net.NET.joined, { ms: 20000, what: 'own room admission' });
}

async function compareClients(clients, expected) {
  // An Undo shows at once where it was made. Compare after the owner confirmed it.
  await clients[1].waitUntil(() => peerTest.sync.planSyncState.pending === 0, { what: 'confirmed Undo' });
  const states = await Promise.all(clients.map(page => page.eval(() => ({
    poses: peerTest.S.items.map(it => it.x),
    revision: peerTest.sync.currentPlanRev(),
  }))));
  assert.deepEqual(states[0], states[1]);
  assert.deepEqual(states[0].poses, expected);
}

test('two peers preserve an acknowledged chair move when undoing the next table move', {
  skip: !(await findChrome()), timeout: 180000,
}, async t => {
  const relay = await startRelay(t), clients = [];
  t.after(async () => { await Promise.all(clients.map(page => page.close())); });
  for (const initialTableX of [220, 180]) {
    const page = await openPage({ width: 1280, height: 900, mobile: false, touch: false });
    clients.push(page);
    await connectPlanner(page, relay.origin, initialTableX);
  }

  const [host, guest] = clients;
  const room = await host.eval(() => peerTest.net.myRoom());
  await guest.eval(room => peerTest.net.joinRoom(room), room);
  await guest.waitUntil(() => peerTest.S.items[0]?.x === 220 && !peerTest.sync.isApplyingRemote(),
    { ms: 20000, what: 'initial host snapshot' });

  // Hold just the chair request. The table and the competing host move still
  // pass through the real relay before the chair's acknowledgment comes back.
  await guest.eval(() => {
    peerTest.history.resetSharedDocumentHistory();
    const ws = peerTest.net.NET.ws, send = ws.send.bind(ws);
    ws.send = text => {
      const data = JSON.parse(text).data;
      if (data?.k === 'plan_op_req' && data.changes.some(c => c.kind === 'item' && c.id === 102) && !peerTest.delayed) {
        peerTest.delayed = () => send(text);
      } else send(text);
    };
    peerTest.move(102, 600);
    peerTest.move(101, 250);
  });
  await host.waitUntil(() => peerTest.S.items[0].x === 250, { what: 'independent table move' });
  await guest.eval(() => { peerTest.seen = peerTest.sync.currentPlanRev(); });
  await host.eval(() => peerTest.move(102, 550));
  // The host's edit arrives, but the guest's own unanswered move stays in view.
  await guest.waitUntil(() => peerTest.sync.currentPlanRev() > peerTest.seen, { what: 'competing host edit' });
  assert.equal(await guest.eval(() => peerTest.S.items[1].x), 600);
  await guest.eval(() => peerTest.delayed());
  for (const page of clients)
    await page.waitUntil(() => peerTest.S.items[1].x === 600, { what: 'authoritative acknowledgment' });

  await guest.eval(() => peerTest.history.undo());
  for (const page of clients)
    await page.waitUntil(() => peerTest.S.items[0].x === 220 && peerTest.S.items[1].x === 600, { what: 'Undo of table move' });
  await compareClients(clients, [220, 600]);

  await guest.eval(() => peerTest.history.undo());
  for (const page of clients)
    await page.waitUntil(() => peerTest.S.items[1].x === 550, { what: 'Undo of chair move' });
  await compareClients(clients, [220, 550]);
});
