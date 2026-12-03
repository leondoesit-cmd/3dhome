import test from 'node:test';
import assert from 'node:assert/strict';
import { needsRecovery, pruneCleanSessions } from '../js/recovery.js';

const recent = Object.fromEntries(Array.from({ length: 120 }, (_, i) => ['model-' + i, 2000 + i]));

test('legacy local and IndexedDB snapshots retain their clean markers through 120 model-only sessions', () => {
  const legacyIds = ['planner-local', 'planner-db'];
  const clean = { 'planner-local': 1000, 'planner-db': 1100, ...recent };
  const kept = pruneCleanSessions(clean, legacyIds);
  assert.equal(Object.keys(kept).length, 40);
  assert.equal(kept['model-119'], recent['model-119']);
  assert.equal(kept['model-0'], undefined);
  for (const session of legacyIds) {
    assert.equal(kept[session], clean[session]);
    assert.equal(needsRecovery({ session, json: '{}', at: 900 }, {
      now: 100_000, staleMs: 20_000, cleanAt: kept[session], alive: false,
    }), false);
  }
});

test('markers without a remaining snapshot fill only the available slots', () => {
  const clean = { old: 1000, ...recent };
  assert.deepEqual(pruneCleanSessions(clean), Object.fromEntries(Object.entries(recent).slice(80)));
  assert.deepEqual(pruneCleanSessions({ old: 1000 }), { old: 1000 });
  assert.equal(pruneCleanSessions(clean, ['old']).old, 1000);
});

test('more than 40 snapshots protect all of their markers', () => {
  const protectedMarkers = Object.fromEntries(Array.from({ length: 45 }, (_, i) => ['planner-' + i, 1000 + i]));
  const kept = pruneCleanSessions({ ...protectedMarkers, ...recent }, Object.keys(protectedMarkers));
  assert.deepEqual(kept, protectedMarkers);
});

test('pruning never invents a marker for an unresolved snapshot', () => {
  const kept = pruneCleanSessions(recent, ['crashed-planner']);
  const snap = { session: 'crashed-planner', json: '{}', at: 900 };
  assert.equal(Object.keys(kept).length, 40);
  assert.equal(kept[snap.session], undefined);
  const state = { now: 100_000, staleMs: 20_000, cleanAt: kept[snap.session], alive: false };
  assert.equal(needsRecovery(snap, state), true);
  assert.equal(needsRecovery(snap, { ...state, alive: true }), false);
  assert.equal(needsRecovery(snap, { ...state, cleanAt: 800 }), true);
});

test('replacing a legacy snapshot releases the former owner’s clean marker for pruning', () => {
  const clean = { old: 900, replacement: 1000, ...recent };
  const kept = pruneCleanSessions(clean, ['replacement']);
  assert.equal(kept.old, undefined);
  assert.equal(kept.replacement, 1000);
});
