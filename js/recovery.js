// Pure recovery decision, separated so crash/multi-tab edge cases can be tested
// without a browser DOM.
export const CLEAN_SESSION_LIMIT = 40;

// Compare the saved design, including inactive floors. Rebuild timings and
// the spatial change counter vary even when the same file is loaded twice.
export function recoveryContent(json) {
  const project = JSON.parse(json);
  const floors = Array.isArray(project?.workspace?.floors) ? project.workspace.floors : [];
  for (const scene of [project, ...floors.map(floor => floor?.scene)]) {
    if (scene?.spatial?.schemaVersion) delete scene.spatial.revision;
    for (const definition of Object.values(scene?.parametric?.definitions || {})) {
      if (definition?.lastRebuild) {
        delete definition.lastRebuild.rebuiltAt;
        delete definition.lastRebuild.buildMs;
      }
      if (!Array.isArray(definition?.features)) continue;
      for (const feature of definition.features) {
        if (typeof feature?.regeneratedAt === "number") delete feature.regeneratedAt;
      }
    }
  }
  return JSON.stringify(project);
}

// What a copy holds, over all its floors, so two homes of one name can be told apart.
export function homeSummary(json) {
  let project;
  try { project = JSON.parse(json); } catch { return null; }
  if (!project || typeof project !== "object") return null;
  const space = project.workspace, floors = Array.isArray(space?.floors) ? space.floors : [];
  const scenes = [project, ...floors.filter(floor => floor?.scene && floor.id !== space.activeFloor).map(floor => floor.scene)];
  const count = list => list ? Object.keys(list).length : 0;
  const total = pick => scenes.reduce((sum, scene) => sum + count(pick(scene.spatial || scene)), 0);
  return { name: space?.name || "", walls: total(s => s.walls), openings: total(s => s.openings),
    items: total(s => s.instances || s.items) };
}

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
    const id = record.snap.id?.startsWith(record.snap.session + ":") ? record.snap.id : record.snap.session || record;
    if (!sessions.has(id)) sessions.set(id, { snap: null, records: [] });
    const candidate = sessions.get(id);
    candidate.records.push(record);
    if (record.snap.json && (!candidate.snap || (record.snap.sequence != null && candidate.snap.sequence != null
      ? record.snap.sequence > candidate.snap.sequence
      : (record.snap.at || 0) > (candidate.snap.at || 0)))) {
      candidate.snap = record.snap;
    }
  }
  // Older IDB markers carried only the session and timestamp. Attach them
  // to the payload they describe so consuming it also removes the marker.
  for (const [id, group] of sessions) {
    if (group.snap) continue;
    for (const marker of group.records) {
      if (!marker.localKey || !marker.snap.indexedDB || marker.snap.id) continue;
      const owner = [...sessions.values()].find(candidate => candidate.records.some(({snap, localKey}) =>
        !localKey && snap.session === id && snap.at === marker.snap.at));
      owner?.records.push(marker);
    }
  }
  return [...sessions.values()].filter(candidate => candidate.snap)
    .sort((a, b) => (b.snap.at || 0) - (a.snap.at || 0));
}

export function isCleanSnapshot(snap, cleanAt) {
  return !snap.kept && Number.isFinite(cleanAt) && snap.at <= cleanAt;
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
