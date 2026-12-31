import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { t } from '../js/i18n.js';

const AUTO_PREFIX = 'home3d_auto:';
const previous = { json: '{"rooms":[]}', at: 1000 };
const payload = (size, character) => JSON.stringify(character.repeat(size - 2));
let fixtureId = 0;

async function autosave(context) {
  const storage = new Map();
  const writes = [];
  const warnings = [];
  const events = new Map();
  let dbSnapshot = null;
  let json;
  let rejectLocal = false;
  let session;
  let localKey;

  const database = {
    close() {},
    transaction(_store, mode) {
      const tx = {
        objectStore: () => ({
          getAll() {
            const request = { result: dbSnapshot ? [dbSnapshot] : [] };
            queueMicrotask(() => { request.onsuccess(); tx.oncomplete(); });
            return request;
          },
          get(id) {
            const request = { result: dbSnapshot?.id === id ? dbSnapshot : undefined };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
          delete(id) {
            if (dbSnapshot?.id === id) dbSnapshot = null;
            queueMicrotask(() => tx.oncomplete());
          },
          put(snapshot) {
            assert.equal(mode, 'readwrite');
            assert.equal(snapshot.session, session);
            writes.push({
              id: snapshot.id,
              commit() { dbSnapshot = snapshot; tx.oncomplete(); },
              abort() { tx.onabort(); },
            });
          },
        }),
      };
      return tx;
    },
  };
  const globals = {
    window: { addEventListener() {} },
    document: {
      visibilityState: 'hidden',
      getElementById: () => null,
      addEventListener: (type, listener) => events.set(type, listener),
    },
    BroadcastChannel: undefined,
    localStorage: {
      get length() { return storage.size; },
      key: index => [...storage.keys()][index] ?? null,
      getItem: key => storage.get(key) ?? null,
      setItem(key, value) {
        if (rejectLocal && key === localKey) throw new Error('localStorage quota exceeded');
        storage.set(key, value);
      },
    },
    indexedDB: {
      open() {
        const request = { result: database };
        queueMicrotask(() => request.onsuccess());
        return request;
      },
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
  context.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { initPersistence, markDirty, startRecoveryLineage, restoreRecoveryLineage,
    writeLocalProject, readLocalProject, recoveryRevision } =
    await import(`../js/persist.js?fixture=${++fixtureId}`);
  initPersistence({ serialize: () => json, flash: (...args) => warnings.push(args) });
  [session] = Object.keys(JSON.parse(storage.get('home3d_live')));
  localKey = AUTO_PREFIX + session;
  await flush();
  return {
    writes,
    startRecoveryLineage,
    restoreRecoveryLineage,
    warnings,
    save(value) { writeLocalProject(value, recoveryRevision()); },
    readLocalProject,
    session,
    set rejectLocal(value) { rejectLocal = value; },
    seedEarlierRecord() {
      const record = JSON.stringify({ ...previous, session });
      storage.set(localKey, record);
      return record;
    },
    localRecord: () => storage.get(localKey),
    dbSnapshot: () => dbSnapshot,
    async edit(value) { json = value; markDirty(); context.mock.timers.tick(1500); await flush(); },
    async retry() { events.get('visibilitychange')(); await flush(); },
    async settle(index, result) { writes[index][result](); await flush(); },
  };
}

test('a 499,999-character autosave survives IndexedDB failure through the local fallback', async context => {
  const f = await autosave(context);
  const json = payload(499_999, 'a');
  await f.edit(json);
  await f.settle(0, 'abort');
  const local = JSON.parse(f.localRecord());
  assert.ok(local.json === json, 'localStorage holds the complete new JSON');
  assert.ok(local.at > previous.at);
  assert.equal(local.session, f.session);
  assert.equal(f.dbSnapshot(), null);
  assert.equal(f.warnings.length, 0);
  await f.retry();
  assert.equal(f.writes.length, 1, 'a recoverable revision needs no retry');
});

for (const size of [499_999, 500_000]) {
  test(`failed ${size}-character autosave preserves the earlier local-only snapshot and can retry`, async context => {
    const f = await autosave(context);
    const previousRecord = f.seedEarlierRecord();
    const json = payload(size, 'a');
    f.rejectLocal = true;
    await f.edit(json);
    await f.settle(0, 'abort');

    assert.deepEqual({
      previousJSONRetained: JSON.parse(f.localRecord()).json === previous.json,
      previousRecordRetained: f.localRecord() === previousRecord,
      warnings: f.warnings.length,
    }, { previousJSONRetained: true, previousRecordRetained: true, warnings: 1 });
    assert.deepEqual(f.warnings[0], [t('f_autoQuota'), 'error']);
    assert.equal(f.dbSnapshot(), null);

    f.rejectLocal = false;
    await f.retry();
    assert.equal(f.writes.length, 2);
    await f.settle(1, 'commit');
    const { at, session, sequence } = f.dbSnapshot();
    assert.ok(f.dbSnapshot().json === json, 'retry saves exactly the failed revision');
    assert.deepEqual(JSON.parse(f.localRecord()), { id: session, at, session, sequence, indexedDB: true });
  });
}

for (const recoveryStore of ['IndexedDB', 'localStorage']) {
  test(`warning counts are 1, 1, 1, 2 when ${recoveryStore} succeeds between episodes`, async context => {
    const f = await autosave(context);
    const json = payload(499_999, 'a');
    const counts = [];
    f.rejectLocal = true;
    await f.edit(json);
    await f.settle(0, 'abort');
    counts.push(f.warnings.length);
    await f.retry();
    await f.settle(1, 'abort');
    counts.push(f.warnings.length);

    f.rejectLocal = recoveryStore === 'IndexedDB';
    await f.retry();
    await f.settle(2, recoveryStore === 'IndexedDB' ? 'commit' : 'abort');
    counts.push(f.warnings.length);
    const saved = recoveryStore === 'IndexedDB' ? f.dbSnapshot() : JSON.parse(f.localRecord());
    assert.ok(saved.json === json, 'the same revision becomes recoverable');

    f.rejectLocal = true;
    await f.edit(payload(499_999, 'b'));
    await f.settle(3, 'abort');
    counts.push(f.warnings.length);
    assert.deepEqual(counts, [1, 1, 1, 2]);
  });
}

test('a late abort cannot invalidate a newer in-flight write of identical JSON', async context => {
  const f = await autosave(context);
  const json = payload(499_999, 'a');
  f.rejectLocal = true;
  await f.edit(json);
  await f.edit(payload(499_999, 'b'));
  await f.edit(json);
  await f.settle(0, 'abort');
  await f.retry();
  assert.equal(f.writes.length, 3, 'the newer write still owns the identical payload');
  assert.equal(f.warnings.length, 0);

  await f.settle(2, 'abort');
  await f.settle(1, 'commit');
  await f.retry();
  assert.equal(f.writes.length, 4, 'a late success leaves the newer failed revision eligible');
  await f.settle(3, 'abort');
  assert.equal(f.warnings.length, 1, 'the older success leaves the failure episode active');

  await f.retry();
  await f.settle(4, 'commit');
  assert.ok(f.dbSnapshot().json === json);
});

test('identical pending autosaves are deduplicated within each recovery lineage', async context => {
  const f = await autosave(context);
  const json = JSON.stringify({ workspace: { id: 'home', documentKey: 'plan' } });
  await f.edit(json);
  f.startRecoveryLineage();
  await f.edit(json);
  await f.retry();
  f.restoreRecoveryLineage();
  await f.retry();
  assert.equal(f.writes.length, 2);
  assert.notEqual(f.writes[0].id, f.writes[1].id);
  await f.settle(0, 'abort');
  await f.retry();
  assert.equal(f.writes.length, 2, 'the local fallback saved the first lineage');
  await f.settle(1, 'abort');
});

for (const newerResult of ['commit', 'abort']) {
  test(`an older write settling after a newer ${newerResult} preserves its local recovery record`, async context => {
    const f = await autosave(context);
    await f.edit(payload(499_999, 'a'));
    await f.edit(payload(499_999, 'b'));
    await f.settle(1, newerResult);
    const currentRecord = f.localRecord();

    await f.settle(0, newerResult === 'commit' ? 'abort' : 'commit');
    assert.ok(f.localRecord() === currentRecord, 'the newest recoverable record stays intact');
    assert.equal(f.warnings.length, 0);
  });
}

test("a large autosave uses the same local fallback as Save when IndexedDB aborts", async context => {
  const f = await autosave(context);
  const json = JSON.stringify({walls:[], nodes:[], image:"a".repeat(600000)});
  await f.edit(json);
  await f.settle(0, "abort");
  assert.equal(JSON.parse(f.localRecord() || "{}").json === json, true);
  assert.equal(f.warnings.length, 0);
  const set = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (value.length > 1000) throw new DOMException("quota", "QuotaExceededError");
    set(key, value);
  };
  f.save(json);
  assert.equal(f.readLocalProject() === json, true);
  await f.edit(json.replace("aaaa", "bbbb"));
  await f.settle(1, "abort");
  assert.equal(f.readLocalProject() === json, true);
  assert.equal(f.warnings.length, 1);
});
