// Pure recovery decision, separated so crash/multi-tab edge cases can be tested
// without a browser DOM.
export const CLEAN_SESSION_LIMIT = 40;

export function pruneCleanSessions(clean, retainedSessions = [], limit = CLEAN_SESSION_LIMIT) {
  const protectedIds = new Set(retainedSessions.filter(id => typeof id === "string" && id));
  const ids = Object.keys(clean);
  if (ids.length <= limit) return clean;
  const retained = ids.filter(id => protectedIds.has(id));
  const recent = ids.filter(id => !protectedIds.has(id)).sort((a,b) => clean[b] - clean[a]);
  const keep = new Set(retained.concat(recent.slice(0, Math.max(0, limit - retained.length))));
  return Object.fromEntries(ids.filter(id => keep.has(id)).map(id => [id, clean[id]]));
}

export function recoveryCandidates(records) {
  // A failed IDB write can leave an older IDB copy alongside the local fallback.
  // Offer the newest payload and keep the keys for consuming both copies.
  const sessions = new Map();
  for (const record of records) {
    const id = record.snap.session || record;
    if (!sessions.has(id)) sessions.set(id, { snap: null, records: [] });
    const candidate = sessions.get(id);
    candidate.records.push(record);
    if (record.snap.json && (!candidate.snap || (record.snap.at || 0) > (candidate.snap.at || 0))) {
      candidate.snap = record.snap;
    }
  }
  return [...sessions.values()].filter(candidate => candidate.snap)
    .sort((a, b) => (b.snap.at || 0) - (a.snap.at || 0));
}

export function isCleanSnapshot(snap, cleanAt) {
  return Number.isFinite(cleanAt) && snap.at <= cleanAt;
}

export function isSessionAlive(state) {
  return state.alive === true || (
    state.alive === null &&
    Number.isFinite(state.leaseAt) &&
    state.now - state.leaseAt <= state.staleMs
  );
}

export function needsRecovery(snap, state) {
  if (!snap || !snap.json) return false;
  if (!snap.session)
    return Number.isFinite(state.legacyLeaseAt) && state.now - state.legacyLeaseAt > state.staleMs;
  return !isCleanSnapshot(snap, state.cleanAt) && !isSessionAlive(state);
}
