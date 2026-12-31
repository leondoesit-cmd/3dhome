import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';

const AUTO_KEY = 'home3d_auto';
const CLEAN_KEY = 'home3d_clean';
const LIVE_KEY = 'home3d_live';
let fixtureId = 0;

for (const action of ['restore', 'delete']) {
  test('recovery consumes the old session marker on ' + action, async context => {
    const f = origin(context);
    const snap = {id:'old:["project","home"]', session:'old', at:1000, kept:true, json:'{}'};
    f.db.set(snap.id, snap);
    f.local.set(AUTO_KEY + ':old', JSON.stringify({session:'old', at:1000, indexedDB:true}));
    const tab = await f.tab();
    await tab.choose(action);
    assert.equal(f.db.has(snap.id), false);
    assert.equal(f.local.has(AUTO_KEY + ':old'), false);
  });
}

test('failed cleanup retains the clean session for a document-specific record across startups', async context => {
  const f = origin(context);
  const id = 'closed:["project","home"]:2';
  f.db.set(id, {id, session:'closed', at:1000, json:'{}'});
  const clean = Object.fromEntries(Array.from({length:42}, (_, i) => ['session'+i, 2000+i]));
  f.local.set(CLEAN_KEY, JSON.stringify({...clean, closed:1100}));
  f.denyDBWrites = true;
  assert.equal((await f.tab()).offers, undefined);
  assert.ok(f.db.has(id));
  assert.equal((await f.tab()).offers, undefined);
  assert.equal(JSON.parse(f.local.get(CLEAN_KEY)).closed, 1100);
});

function origin(context) {
  const local = new Map();
  const db = new Map();
  const channels = new Set();
  let active, now = 100_000;
  let denyDBWrites = false, denyLocalWrites = false;
  context.mock.method(Date, 'now', () => now);
  context.mock.timers.enable({ apis: ['setTimeout'] });

  function transaction(_store, mode) {
    const pending = [];
    const tx = {
      objectStore: () => ({
        get: key => request(() => db.get(key)),
        getAll: () => request(() => [...db.values()]),
        getAllKeys: () => request(() => [...db.keys()]),
        put: snapshot => request(() => db.set(snapshot.id, snapshot)),
        delete: key => request(() => db.delete(key)),
      }),
    };
    function request(operation) {
      const req = {};
      pending.push(() => { req.result = operation(); req.onsuccess?.(); });
      return req;
    }
    queueMicrotask(() => {
      if (denyDBWrites && mode === 'readwrite') { tx.onabort(); return; }
      for (const operation of pending) operation();
      tx.oncomplete?.();
    });
    return tx;
  }

  const globals = {
    setInterval() {},
    window: { addEventListener: (type, listener) => active.events.set(type, listener) },
    document: {
      visibilityState: 'hidden',
      getElementById: () => null,
      addEventListener: (type, listener) => active.events.set(type, listener),
      createElement: () => ({ children: [], appendChild(child) { this.children.push(child); },
        addEventListener(_type, fn) { this.click = fn; }, focus() {} }),
    },
    indexedDB: {
      open() {
        const request = { result: { close() {}, transaction } };
        queueMicrotask(() => request.onsuccess());
        return request;
      },
    },
    localStorage: {
      get length() { return local.size; },
      key: index => [...local.keys()][index] ?? null,
      getItem: key => local.get(key) ?? null,
      setItem(key, value) {
        if (denyLocalWrites && key.startsWith(AUTO_KEY)) throw new Error('quota');
        local.set(key, value);
      },
      removeItem: key => local.delete(key),
    },
    BroadcastChannel: class {
      constructor() { active.channel = this; channels.add(this); }
      postMessage(data) {
        for (const peer of channels) if (peer !== this)
          queueMicrotask(() => peer.onmessage({ data }));
      }
      close() { channels.delete(this); }
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    context.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }

  async function settleStartup(beforeProbeTimeout) {
    await flush();
    beforeProbeTimeout?.();
    context.mock.timers.tick(250);
    await flush();
  }
  return {
    local, db,
    set denyDBWrites(value) { denyDBWrites = value; },
    set denyLocalWrites(value) { denyLocalWrites = value; },
    async tab({ apply = true, beforeProbeTimeout } = {}) {
      const tab = { events: new Map(), warnings: [], applied: [] };
      active = tab;
      now++;
      const before = new Set(Object.keys(JSON.parse(local.get(LIVE_KEY) ?? '{}')));
      const { initPersistence, markDirty, markSaved } = await import(`../js/persist.js?multitab=${++fixtureId}`);
      initPersistence({
        serialize: () => tab.json,
        applyData(data) { tab.applied.push(data); if (apply) tab.json = JSON.stringify(data); return apply; },
        flash: (_message, level) => tab.warnings.push(level),
        openModal() {
          tab.offers = (tab.offers ?? 0) + 1;
          const body = [];
          const actions = [];
          tab.modal = { body, actions };
          return { body: { appendChild: el => body.push(el) },
            actions: { appendChild: el => actions.push(el) }, close: () => { tab.modal = null; } };
        },
      });
      const id = Object.keys(JSON.parse(local.get(LIVE_KEY))).find(key => !before.has(key));
      await settleStartup(beforeProbeTimeout);
      return Object.assign(tab, {
        id,
        async edit(label) {
          active = tab;
          now++;
          tab.json = JSON.stringify({ label });
          markDirty();
          context.mock.timers.tick(1500);
          await flush();
        },
        save() { active = tab; markSaved(); },
        crash() { tab.channel.close(); },
        async close() {
          active = tab;
          now++;
          tab.events.get('pagehide')();
          await flush();
        },
        async choose(action, waitForAutosave = true) {
          active = tab;
          assert.ok(tab.modal, 'a plan is offered');
          const actions = tab.modal.body.find(el => el.children.length).children.find(el => el.children.length).children;
          actions[action === 'restore' ? 1 : 0].click();
          await flush();
          if (action === 'restore' && apply && waitForAutosave) {
            context.mock.timers.tick(1500);
            await flush();
          }
        },
      });
    },
  };
}

test('B2 Restore retains the ordinary crash until the next successful autosave', async context => {
  const f = origin(context);
  const a = await f.tab();
  await a.edit('P');
  a.crash();
  const next = await f.tab();
  next.json = a.json;
  await next.choose('restore', false);
  assert.equal(f.db.get(a.id)?.json, a.json);
  f.denyDBWrites = f.denyLocalWrites = true;
  await next.edit('P');
  assert.equal(f.db.get(a.id)?.json, a.json);
  f.denyDBWrites = f.denyLocalWrites = false;
  await next.edit('P');
  assert.deepEqual([...f.db.keys()], [next.id]);
});

for (const action of ['restore', 'start fresh']) {
  test(`two interleaved crashed tabs survive and ${action} consumes only the newest`, async context => {
    const f = origin(context);
    const a = await f.tab();
    const b = await f.tab();
    await a.edit('A1');
    await b.edit('B1');
    await a.edit('A2');
    await b.edit('B2');
    a.crash();
    b.crash();

    const first = await f.tab();
    await first.choose(action);
    assert.deepEqual(first.applied, action === 'restore' ? [{ label: 'B2' }] : []);
    assert.equal(first.offers, 1);
    const second = await f.tab();
    await second.choose('restore');
    assert.deepEqual(second.applied, [{ label: 'A2' }]);
    assert.equal(second.offers, 1);
    assert.equal((await f.tab()).modal, undefined);
  });
}

test('startup skips the newest live peer and a clean exit to recover an older crash', async context => {
  const f = origin(context);
  const crashed = await f.tab();
  const clean = await f.tab();
  const live = await f.tab();
  await crashed.edit('crashed');
  await clean.edit('closed normally');
  clean.save();
  await clean.close();
  await live.edit('still editing');
  crashed.crash();
  const first = await f.tab();
  assert.equal(f.db.has(clean.id), false);
  assert.equal(f.local.has(AUTO_KEY + ':' + clean.id), false);
  await first.choose('restore');
  assert.deepEqual(first.applied, [{ label: 'crashed' }]);
  assert.equal((await f.tab()).modal, undefined);
});

test('a newer local fallback supersedes the same tab’s IDB copy without hiding another session', async context => {
  const f = origin(context);
  const a = await f.tab();
  const b = await f.tab();
  await a.edit('A on disk');
  await b.edit('B on disk');
  f.denyDBWrites = true;
  await a.edit('A in fallback');
  f.denyDBWrites = false;
  a.crash();
  b.crash();
  const first = await f.tab();
  await first.choose('restore');
  assert.deepEqual(first.applied, [{ label: 'A in fallback' }]);
  const second = await f.tab();
  await second.choose('restore');
  assert.deepEqual(second.applied, [{ label: 'B on disk' }]);
  assert.equal((await f.tab()).modal, undefined, 'an older copy of A does not resurface');
});

test('legacy IDB and legacy local payloads from different sessions stay independently recoverable', async context => {
  const f = origin(context);
  f.db.set('latest', { id: 'latest', session: 'legacy-db', at: 1000, json: '{"label":"old db"}' });
  f.local.set(AUTO_KEY, JSON.stringify({ session: 'legacy-local', at: 2000, json: '{"label":"old local"}' }));
  const first = await f.tab();
  await first.choose('restore');
  assert.deepEqual(first.applied, [{ label: 'old local' }]);
  const second = await f.tab();
  await second.choose('restore');
  assert.deepEqual(second.applied, [{ label: 'old db' }]);
  assert.equal((await f.tab()).modal, undefined);
});

test('legacy payloads without a session ID are consumed one at a time', async context => {
  const f = origin(context);
  f.local.set(LIVE_KEY, '1000');
  f.db.set('latest', { id: 'latest', at: 1000, json: '{"label":"old db"}' });
  f.local.set(AUTO_KEY, JSON.stringify({ at: 2000, json: '{"label":"old local"}' }));
  const first = await f.tab();
  await first.choose('start fresh');
  const second = await f.tab();
  await second.choose('restore');
  assert.deepEqual(second.applied, [{ label: 'old db' }]);
});

test('a failed restore leaves the selected snapshot available', async context => {
  const f = origin(context);
  f.db.set('latest', { id: 'latest', session: 'legacy', at: 1000, json: '{"label":"retry me"}' });
  const first = await f.tab({ apply: false });
  await first.choose('restore');
  assert.deepEqual(first.warnings, ['error']);
  const second = await f.tab();
  await second.choose('restore');
  assert.deepEqual(second.applied, [{ label: 'retry me' }]);
});

test('a session keeps its last recoverable write when both stores fail while a peer keeps saving', async context => {
  const f = origin(context);
  const a = await f.tab();
  const b = await f.tab();
  f.denyDBWrites = true;
  await a.edit('A in fallback only');
  f.denyLocalWrites = true;
  await a.edit('A failed revision');
  assert.deepEqual(a.warnings, ['error']);
  f.denyDBWrites = false;
  f.denyLocalWrites = false;
  await b.edit('B on disk');
  assert.deepEqual(b.warnings, []);
  a.crash();
  b.crash();

  const first = await f.tab();
  await first.choose('restore');
  assert.deepEqual(first.applied, [{ label: 'B on disk' }]);
  const second = await f.tab();
  await second.choose('restore');
  assert.deepEqual(second.applied, [{ label: 'A in fallback only' }]);
});

test('one startup removes 50 clean sessions from both stores and still offers the crash', async context => {
  const f = origin(context);
  const live = await f.tab();
  await live.edit('live');
  const crashed = await f.tab();
  await crashed.edit('crashed');
  crashed.crash();
  const clean = {};
  for (let i = 0; i < 50; i++) {
    const session = 'clean-' + i;
    const snap = { session, at: 1000 + i, json: '{}' };
    f.db.set(session, { id: session, ...snap });
    f.local.set(AUTO_KEY + ':' + session, JSON.stringify(snap));
    clean[session] = snap.at;
  }
  f.local.set(CLEAN_KEY, JSON.stringify(clean));

  const restart = await f.tab();
  assert.deepEqual([...f.db.keys()].sort(), [live.id, crashed.id].sort());
  assert.deepEqual([...f.local.keys()].filter(key => key.startsWith(AUTO_KEY)).sort(),
    [live.id, crashed.id].map(id => AUTO_KEY + ':' + id).sort());
  const retained = JSON.parse(f.local.get(CLEAN_KEY));
  assert.deepEqual(retained, Object.fromEntries(Object.entries(clean).slice(10)));
  await restart.choose('restore');
  assert.deepEqual(restart.applied, [{ label: 'crashed' }]);
});

test('pagehide preserves its own snapshot and marker even when the marker limit is exceeded', async context => {
  const f = origin(context);
  const tab = await f.tab();
  await tab.edit('may return from bfcache');
  const snap = f.db.get(tab.id);
  const key = AUTO_KEY + ':' + tab.id;
  const fallback = f.local.get(key);
  const newerMarkers = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['other-' + i, snap.at + 100 + i]));
  f.local.set(CLEAN_KEY, JSON.stringify(newerMarkers));

  tab.save();
  await tab.close();
  const clean = JSON.parse(f.local.get(CLEAN_KEY));
  assert.equal(Object.keys(clean).length, 40);
  assert.ok(clean[tab.id] >= snap.at);
  assert.equal(clean['other-0'], undefined);
  assert.deepEqual(f.db.get(tab.id), snap);
  assert.equal(f.local.get(key), fallback);
});

test('clean snapshots survive a probe reply or a fresh lease when probes are unavailable', async context => {
  const f = origin(context);
  const live = await f.tab();
  await live.edit('answers probe');
  const leased = { id: 'leased', session: 'leased', at: Date.now() - 1, json: '{}' };
  const stale = { id: 'stale', session: 'stale', at: 1000, json: '{}' };
  f.local.set(CLEAN_KEY, JSON.stringify({ [live.id]: Date.now(), leased: Date.now(), stale: 1000 }));
  f.local.set(LIVE_KEY, JSON.stringify({ [live.id]: 1000 }));

  assert.equal((await f.tab()).modal, undefined);
  assert.ok(f.db.has(live.id), 'an answered probe protects an old lease');

  globalThis.BroadcastChannel = undefined;
  f.db.set(leased.id, leased);
  f.db.set(stale.id, stale);
  f.local.set(LIVE_KEY, JSON.stringify({ leased: Date.now(), stale: 1000 }));
  assert.equal((await f.tab()).modal, undefined);
  assert.deepEqual([...f.db.keys()], ['leased']);
});

test('an aborted prune keeps the clean marker until a startup can remove the snapshot', async context => {
  const f = origin(context);
  const snap = { session: 'closed', at: 1000, json: '{}' };
  f.db.set('latest', { id: 'latest', ...snap });
  f.local.set(AUTO_KEY + ':closed', JSON.stringify(snap));
  const clean = { closed: 1000 };
  for (let i = 0; i < 40; i++) clean['clean-' + i] = 2000 + i;
  f.local.set(CLEAN_KEY, JSON.stringify(clean));

  f.denyDBWrites = true;
  assert.equal((await f.tab()).modal, undefined);
  assert.equal(JSON.parse(f.local.get(CLEAN_KEY)).closed, clean.closed);
  assert.ok(f.db.has('latest'));
  assert.equal(f.local.has(AUTO_KEY + ':closed'), false);

  f.denyDBWrites = false;
  const retained = JSON.parse(f.local.get(CLEAN_KEY));
  f.local.set(CLEAN_KEY, JSON.stringify({ ...retained, extra: Date.now() }));
  assert.equal((await f.tab()).modal, undefined);
  assert.equal(f.db.has('latest'), false);
  assert.equal(JSON.parse(f.local.get(CLEAN_KEY)).closed, undefined);
});

test('pruning deletes clean legacy copies and keeps a session snapshot written after its marker', async context => {
  const f = origin(context);
  f.db.set('latest', { id: 'latest', session: 'legacy-db', at: 1000, json: '{}' });
  f.local.set(AUTO_KEY, JSON.stringify({ session: 'legacy-local', at: 1000, json: '{}' }));
  const updated = { session: 'updated', at: 3000, json: '{"label":"edited after exit"}' };
  f.db.set(updated.session, { id: updated.session, ...updated });
  f.local.set(AUTO_KEY + ':updated', JSON.stringify({ ...updated, at: 2000 }));
  const clean = { 'legacy-db': 2000, 'legacy-local': 2000, updated: 2000 };
  for (let i = 0; i < 40; i++) clean['clean-' + i] = 4000 + i;
  f.local.set(CLEAN_KEY, JSON.stringify(clean));

  const restart = await f.tab();
  const retained = JSON.parse(f.local.get(CLEAN_KEY));
  assert.equal(Object.keys(retained).length, 40);
  assert.equal(retained.updated, 2000);
  assert.equal(retained['legacy-db'], undefined);
  assert.equal(retained['legacy-local'], undefined);
  assert.equal(f.db.has('latest'), false);
  assert.equal(f.local.has(AUTO_KEY), false);
  assert.equal(f.local.has(AUTO_KEY + ':updated'), false);
  await restart.choose('restore');
  assert.deepEqual(restart.applied, [{ label: 'edited after exit' }]);
  assert.equal((await f.tab()).modal, undefined);
});

test('startup cleanup preserves copies replaced while probing', async context => {
  const f = origin(context);
  const snap = { session: 'changed', at: 2000, json: '{}' };
  const key = AUTO_KEY + ':changed';
  f.db.set(snap.session, { id: snap.session, ...snap });
  f.local.set(key, JSON.stringify(snap));
  f.local.set(CLEAN_KEY, JSON.stringify({ changed: 2000 }));
  const replacement = { ...snap, json: '{"label":"replacement"}' };

  const restart = await f.tab({ beforeProbeTimeout() {
    f.db.set(snap.session, { id: snap.session, ...replacement });
    f.local.set(key, JSON.stringify(replacement));
  } });
  assert.equal(restart.modal, undefined);
  assert.deepEqual(f.db.get(snap.session), { id: snap.session, ...replacement });
  assert.deepEqual(JSON.parse(f.local.get(key)), replacement);
});

test('unsaved work is offered back after an ordinary close, saved work is not', async context => {
  const f = origin(context);
  const phone = await f.tab();
  await phone.edit('measured on site');
  await phone.close(); // a phone never asks before it leaves
  const next = await f.tab();
  await next.choose('restore');
  assert.deepEqual(next.applied, [{ label: 'measured on site' }]);
  next.save();
  await next.close();
  const later = await f.tab();
  assert.equal(later.offers, undefined);
});
