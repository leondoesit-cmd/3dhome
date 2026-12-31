// A cabinet edit may refit linked layouts. Restore the whole affected set.
import { cloneDomain } from "./core/schema.js";
import { cabRunGroup } from "./cabinet.js";
import { rebuildItem } from "./core/project.js";
import { syncCabinetDefinition } from "./parametric_cabinet.js";
import { S } from "./state.js";
import { cabinetCheckpoint, restoreSharedCabinet } from "./plan_sync.js";

export function captureCabinetSession(state, item) {
  const snapshot = (entry) => ({ id: entry.id, definitionId: entry.definitionId, cab: cloneDomain(entry.cab), w: entry.w, h: entry.h, d: entry.d,
    ...(entry.cabinetWidthBinding ? {cabinetWidthBinding:cloneDomain(entry.cabinetWidthBinding)} : {}) });
  // trim, a measured opening and the run rules also write to the units beside it
  const run = item.cab ? cabRunGroup(item, state.items) : [];
  const shared = cabinetCheckpoint();
  const draft = state !== S && !state.items?.includes(item);
  if (shared && draft) shared.draft = true;
  return { ...snapshot(item), ...(shared ? {shared} : draft ? {draft:true} : {}), linked: (state.items || []).filter((other) => other !== item && ((item.definitionId && other.definitionId === item.definitionId) || run.includes(other))).map(snapshot) };
}

export function restoreCabinetSession(state, item, snapshot, confirmed) {
  if (snapshot.shared && (state === S || !snapshot.shared.draft)) {
    const result = restoreSharedCabinet(item,snapshot,ok=>{
      if (ok && snapshot.shared.draft) restoreCabinetSession({items:[]},item,snapshot);
      confirmed?.(ok);
    });
    if (result !== true || !snapshot.shared.draft) return result;
    state = {items:[]};
  } else if (state === S && cabinetCheckpoint()) return false;
  if (snapshot.draft && state.items?.includes(item)) {
    state.items.splice(state.items.indexOf(item),1);
    if (state.sel?.ref === item) state.sel = null;
    if (item.definitionId && !state.items.some(other=>other.definitionId === item.definitionId))
      delete state.parametric?.definitions?.[item.definitionId];
    state = {items:[]};
  }
  const restore = (entry, data) => {
    const before = [entry.cab, entry.w, entry.h, entry.d];
    if (data.definitionId) entry.definitionId = data.definitionId;
    else if (snapshot.shared?.draft || snapshot.draft) delete entry.definitionId;
    entry.cab = cloneDomain(data.cab);
    if (data.cabinetWidthBinding) entry.cabinetWidthBinding = cloneDomain(data.cabinetWidthBinding);
    else delete entry.cabinetWidthBinding;
    entry.w = data.w; entry.h = data.h; entry.d = data.d;
    if (JSON.stringify(before) === JSON.stringify([entry.cab, entry.w, entry.h, entry.d])) return false;
    entry.parameterOverrides = { ...entry.parameterOverrides, width: data.w, height: data.h, depth: data.d };
    return true;
  };
  restore(item, snapshot);
  syncCabinetDefinition(state, item, {propagate:false});
  for (const saved of snapshot.linked || []) {
    const other = (state.items || []).find((entry) => entry !== item && entry.id === saved.id);
    if (!other || !restore(other, saved)) continue;
    if (other.definitionId !== item.definitionId) syncCabinetDefinition(state, other, {propagate:false});
    rebuildItem(state, other);
  }
  if (snapshot.shared) return true;
}
