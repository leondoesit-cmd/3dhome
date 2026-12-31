import { canonicalChange, patchValue, recordChanges, recordKey, fieldKey, rows, same, optionOf, diffPlans } from "./changes.js";
import { applyBatch, touchedChanges, guardSplits } from "./batches.js";
import { arcFieldsMatch, wallCurveGeom } from "../wall_curves.js";

export const decisionLimit = 80;
const cap = decisionLimit;

// null: a line. undefined: an arc whose spare centre or radius never agreed with
// its bulge, which goes back exactly as it was given.
function arcSweep(plan, change) {
  const wall = rows(plan,change.floor,"wall").get(change.id);
  const arc = wallCurveGeom(wall,rows(plan,change.floor,"node"));
  if (arc?.kind !== "arc") return null;
  if (arcFieldsMatch(wall,rows(plan,change.floor,"node"),arc)) return arc.sweep;
}

function overlap(a,b) {
  if (a.field === undefined || b.field === undefined) return true;
  if (a.field !== b.field) return false;
  const left = a.path || [], right = b.path || [];
  return left.slice(0,right.length).every((key,i)=>key?.id != null ? key.id === right[i]?.id : same(key,right[i]));
}
function foldPermanent(writes, start, write) {
  if (write.field === undefined) writes.length = start;
  else for (let i=writes.length-1;i>=start;i--) {
    const prior = writes[i];
    if (prior.field === undefined) break;
    if (prior.field !== write.field) continue;
    if (prior.path?.at(-1)?.id != null && write.path?.at(-1)?.id === prior.path.at(-1).id &&
        same(prior.path.slice(0,-1),write.path.slice(0,-1)) && prior.added && write.now === undefined) {
      writes.splice(i,1);
      return;
    }
    if (same(prior.path,write.path)) {
      // Updating an existing keyed row must keep its place in the array.
      if (write.path?.some(key=>typeof key === "object") && prior.now !== undefined && write.now !== undefined) {
        prior.now = write.now;
        return;
      }
      if (!write.path?.some(key=>typeof key === "object")) writes.splice(i,1);
      break;
    }
    const a = prior.path || [], b = write.path || [];
    if (same(a.slice(0,b.length),b.slice(0,a.length))) break;
  }
  writes.push(write);
}
// Each record has an immutable starting value and ordered writes. A whole
// record write resets its fields. Toggling a token preserves its original
// position, including across a later delete and restoration.
// Swapping options replaces live rows. Keep those writes out of the
// ordinary edit stream of both alternatives.
function journalKey(entry) {
  return JSON.stringify([entry.scope,recordKey(entry)]);
}

function journal(saved = []) {
  const records = new Map(), batches = new Map(), authors = new Map();
  let clock = 0;
  function remember(token, author, record, group = token) {
    if (!batches.has(token)) {
      batches.set(token,{author,group, records:new Set(), active:true});
      if (!authors.has(author)) authors.set(author,[]);
      const order = authors.get(author);
      if (!order.includes(group)) order.push(group);
    }
    const batch = batches.get(token);
    batch.records.add(record);
    return batch;
  }
  const positions = new Map();
  for (const record of structuredClone(saved)) {
    records.set(journalKey(record),record);
    for (const write of record.writes) {
      if (write.token) {
        const batch = remember(write.token,write.author,record,write.group);
        batch.active = write.active;
        batch.from = write.from;
        batch.to = write.to;
        batch.index = write.index ?? 0;
        batch.blocked = write.blocked;
        clock = Math.max(clock,batch.index);
        if (!positions.has(write.author)) positions.set(write.author,new Map());
        positions.get(write.author).set(batch.group,write.position);
      }
    }
  }
  for (const [author,order] of authors) {
    const index = positions.get(author);
    order.sort((a,b)=>index.get(a)-index.get(b));
  }
  function value(record, toggled = new Set()) {
    let current = record.base;
    for (const write of record.writes) {
      const active = write.token ? batches.get(write.token).active : true;
      if (active === toggled?.has(write.token)) continue;
      if (write.field === undefined) current = write.now;
      else if (current) {
        current = {...current};
        const next = patchValue(current[write.field],write.path || [],write.now);
        if (next === undefined) delete current[write.field];
        else current[write.field] = next;
      }
    }
    return current;
  }
  function forget(token) {
    const batch = batches.get(token);
    if (!batch) return;
    if (batch.active) for (const earlier of batches.values()) {
      if (earlier.index < batch.index && earlier.from !== earlier.to)
        earlier.blocked = true;
    }
    batches.delete(token);
    for (const record of batch.records) {
      record.writes = record.writes.filter(w => w.token !== token || batch.active);
      const folded = [];
      let start = 0;
      for (const write of record.writes) {
        if (write.token === token) delete write.token;
        if (write.token) {
          folded.push(write);
          start = folded.length;
          continue;
        }
        // Only the final assignment to a field in an irrevocable run
        // matters. A whole record replaces the entire run.
        foldPermanent(folded,start,write);
      }
      record.writes = folded;
      // Fold irrevocable prefixes, even for deleted records.
      const first = record.writes.findIndex(w => w.token);
      const prefix = record.writes.splice(0,first < 0 ? record.writes.length : first);
      record.base = value({...record,writes:prefix});
      if (!record.writes.length) records.delete(journalKey(record));
    }
  }
  function record(changes, token, author, group, before, after) {
    if (group !== undefined) {
      for (const [id,batch] of batches) {
        if (batch.author === author && batch.group === group && batch.active && batch.to === optionOf(before)) {
          token = id;
          break;
        }
      }
    }
    const from = optionOf(before), to = optionOf(after);
    const scope = from === to ? from : {transition:token};
    const removedFloors = new Set(changes.filter(c=>c.kind === "floor" && c.now === undefined).map(c=>c.id));
    for (const c of changes) {
      if (c.kind === "baseline") continue;
      const key = journalKey({...c,scope});
      if (!records.has(key)) records.set(key,{scope,floor:c.floor,kind:c.kind,id:c.id,
        base:before ? rows(before,c.floor,c.kind).get(c.id) : c.was,writes:[]});
      const entry = records.get(key);
      const batch = remember(token,author,entry,group);
      if (batch.from === undefined) {
        batch.from = optionOf(before);
        batch.index = ++clock;
      }
      batch.to = optionOf(after);
      const write = {token,author,group,field:c.field,path:c.path,now:c.now};
      if ((c.field === "designOptions" || c.field === undefined &&
          (c.kind === "wall" || c.kind === "floor" || removedFloors.has(c.floor))) &&
          c.was !== undefined && c.now === undefined)
        write.removed = c.was;
      if (c.kind === "wall" && before) {
        const oldWall = rows(before,c.floor,"wall").get(c.id);
        const newWall = rows(after,c.floor,"wall").get(c.id);
        if (oldWall?.locked && newWall?.locked) write.lockedWall = {before:oldWall,after:newWall};
        // A later endpoint edit can leave the restored centre off the chord.
        // Keep both sweeps with the write so Undo and Redo survive a resync.
        const from = arcSweep(before,c), to = arcSweep(after,c);
        if (from != null || to != null || c.field === undefined && c.now === undefined) {
          write.sweepBefore = from;
          write.sweepAfter = to;
        }
        if (Object.hasOwn(entry,"current")) entry.current = rows(after,c.floor,"wall").get(c.id);
      }
      if (c.path?.at(-1)?.id != null && c.was === undefined && c.now !== undefined) write.added = true;
      const previous = entry.writes.findLastIndex(w=>w.token === token && w.field === c.field &&
        fieldKey(w) === fieldKey(write));
      const prior = entry.writes[previous];
      if (prior?.added && write.now === undefined) {
        entry.writes.splice(previous,1);
        if (entry.writes.some(w=>w.token === token)) continue;
      } else if (prior && c.path?.at(-1)?.order) {
        const parent = c.path.slice(0,-1);
        const intervening = entry.writes.slice(previous+1).some(w=>w.field === c.field &&
          same((w.path || []).slice(0,parent.length),parent) && (w.path?.length || 0) <= c.path.length);
        if (!intervening && same(prior.now,c.was)) entry.writes.splice(previous,1);
      } else if (prior && c.path?.at(-1)?.id == null) {
        // Keep the last assignment at its actual position relative to
        // intervening editors. Membership and moves still need their anchors.
        entry.writes.splice(previous,1);
      }
      entry.writes.push(write);
    }
    const order = authors.get(author);
    if (order?.length > cap) {
      const expired = order.shift();
      for (const [key,batch] of batches) if (batch.author === author && batch.group === expired) forget(key);
    }
    return token;
  }
  const { apply } = makeHistoryApply(batches, record, value);
  // Preview a designer discard as an ordinary edit, so the planner can undo
  // the discard itself. A session must never toggle unrelated records.
  function cabinetChanges(plan, author, checkpoint, saved) {
    const items = [saved,...saved.linked];
    const currentItem = rows(plan,checkpoint.floor,"item").get(saved.id);
    if (checkpoint.draft && currentItem) items.push(currentItem);
    const belongs = entry => entry.scope === checkpoint.option && entry.floor === checkpoint.floor && items.some(item=>
      entry.kind === "item" && entry.id === item.id ||
      entry.kind === "definition" && entry.id === item.definitionId);
    const selected = new Set();
    for (const [token,batch] of batches) {
      if (batch.author !== author || !batch.active || Number(token.split("/").at(-1)) <= checkpoint.sequence ||
          ![...batch.records].some(belongs)) continue;
      if (batch.from !== checkpoint.option || batch.to !== checkpoint.option ||
          ![...batch.records].every(belongs)) return {reason:"conflict"};
      selected.add(token);
    }
    const changes = [];
    let concurrent = false;
    for (const entry of records.values()) {
      if (!belongs(entry)) continue;
      const {floor,kind,id,writes} = entry;
      const current = rows(plan,floor,kind).get(id);
      if (!current && kind === "item" && id !== saved.id) return {reason:"conflict"};
      for (const [i,write] of writes.entries()) {
        if (!selected.has(write.token)) {
          if (write.author !== author && (!write.token || batches.get(write.token).active)) concurrent = true;
          continue;
        }
        if (kind === "item" && !(id === saved.id && write.field === undefined) && !["cab","w","h","d","cabinetWidthBinding","definitionId",
          "parameterOverrides","configuration"].includes(write.field)) return {reason:"conflict"};
        if (writes.slice(i+1).some(w=>!selected.has(w.token) && (!w.token || batches.get(w.token).active) &&
          overlap(write,w))) return {reason:"conflict"};
      }
      try {
        const target = value(entry,selected);
        if (kind === "item" && id === saved.id && checkpoint.draft && target) return {reason:"conflict"};
        recordChanges(changes,floor,kind,id,current,target);
      } catch {
        return {reason:"conflict"};
      }
    }
    return {changes,concurrent};
  }
  function seed(edges, author, steps) {
    for (const {id,active,before,after} of edges) {
      const token = author + "/history/" + id;
      const changes = diffPlans(before,after);
      record(changes,token,author,steps.group(id),before,after);
      if (!batches.has(token)) continue;
      batches.get(token).active = active;
      steps.add(id,{token,changes},active);
    }
  }
  return {apply, seed, cabinetChanges, snapshot:()=>[...records.values()].map(r=>({...r,writes:r.writes.map(w=>
    w.token ? {...w,active:batches.get(w.token).active,from:batches.get(w.token).from,to:batches.get(w.token).to,
      index:batches.get(w.token).from !== null || batches.get(w.token).to !== null ? batches.get(w.token).index : undefined,
      blocked:batches.get(w.token).blocked,position:authors.get(w.author).indexOf(batches.get(w.token).group)} : w)}))};
}

// lifted out of journal()
function makeHistoryApply(batches, record, value) {
  // Validate each step against its own predecessor. The draft and journal
  // toggles become visible together only after the entire jump succeeds.
  function jump(plan, changes, author, options) {
    let draft = plan;
    const completed = new Set(), touched = [], corrections = [];
    const baselines = new Map();
    try {
      for (const op of changes) {
        if (op?.undo === undefined || completed.has(op.undo)) return {reason:"history"};
        for (const entry of batches.get(op.undo)?.records || []) {
          if (entry.kind === "wall" && !baselines.has(entry))
            baselines.set(entry,Object.getOwnPropertyDescriptor(entry,"current"));
        }
        const result = apply(draft, {changes:[op]}, author, options);
        if (result.reason) return result;
        completed.add(op.undo);
        draft = result.plan;
        touched.push(...result.changes);
        corrections.push(...result.corrections);
      }
      const result = {plan:draft, changes:touchedChanges(plan,draft,touched), corrections};
      completed.clear();
      baselines.clear();
      return result;
    } finally {
      for (const token of completed) batches.get(token).active = !batches.get(token).active;
      for (const [entry,baseline] of baselines) {
        if (baseline) entry.current = baseline.value;
        else delete entry.current;
      }
    }
  }
  function apply(plan, request, author, options) {
    const {changes,token} = request;
    if (!Array.isArray(changes)) return {reason:"batch"};
    if (!changes.some(c => c?.undo !== undefined)) {
      const result = applyBatch(plan,changes,undefined,{...options,revert:request.revert});
      if (result.reason) return result;
      const visible = new Set(result.changes.map(fieldKey));
      const standing = changes.map(c=>canonicalChange(c,plan)).filter(c=>c.field !== undefined && !visible.has(fieldKey(c)));
      const writes = [...result.changes,...standing];
      result.token = record(writes,token,author,request.group,plan,result.plan);
      if (standing.length) result.standing = standing;
      return result;
    }
    if (changes.length > 1) return jump(plan, changes, author, options);
    const toggled = new Set(), touched = new Set(), resolved = [], undo = new Set();
    const restored = new Map(), dockUndo = new Map();
    const removed = new Map(), restoredOptions = new Map();
    let option = optionOf(plan);
    // Removing the last stored alternative also removes the active name.
    // The live rows still belong to the surviving alternative.
    if (option === null) {
      const last = [...batches.values()].findLast(b=>b.active && b.from !== b.to);
      if (last?.to === null && last.from !== null) option = last.from;
    }
    for (const op of changes) {
      const batch = batches.get(op?.undo);
      if (!batch || batch.author !== author || batch.active === !!op.redo ||
          toggled.has(op.undo) || Object.keys(op).some(k=>!["undo","redo"].includes(k)))
        return {reason:"history"};
      if (batch.blocked) return {reason:"history"};
      if (batch.to !== undefined) {
        const required = op.redo ? batch.from : batch.to;
        if (option !== required && !(required === null && optionOf(plan) === null)) {
          const order = rows(plan,null,"workspace").get("workspace")?.designOption?.order;
          if (required !== null && !order?.some(o=>o.id === required)) return {reason:"history"};
          return {reason:"option",requiredOption:required};
        }
        option = op.redo ? batch.to : batch.from;
      }
      toggled.add(op.undo);
      for (const entry of batch.records) touched.add(entry);
    }
    // A switch moves the live floor into the stored alternatives. Replaying
    // later writes across it would assign those writes to a different option.
    for (const token of toggled) {
      const batch = batches.get(token);
      for (const [id,later] of batches) {
        const layerOnly = [...later.records].every(entry=>entry.kind === "workspace" &&
          entry.writes.every(w=>w.token !== id || w.field === "userLayers"));
        if (later.index > batch.index && later.active && !toggled.has(id) &&
            batch.from !== batch.to && !layerOnly) return {reason:"option",switchConflict:true};
      }
    }
    try {
      for (const entry of touched) {
        const {floor,kind,id} = entry;
        const current = rows(plan,floor,kind).get(id);
        const expected = entry.scope === null && kind !== "workspace" ? current :
          kind === "wall" && Object.hasOwn(entry,"current") ? entry.current : value(entry);
        const delta = [];
        const next = value(entry,toggled);
        if (kind === "wall") {
          const writes = entry.writes.filter(w=>toggled.has(w.token));
          const redo = !batches.get(writes[0]?.token)?.active;
          // Only the latest active writer can reverse a transfer, and only
          // between the two records actually accepted for that batch.
          if (!redo && current?.locked && next?.locked) {
            const last = entry.writes.findLast(w=>!w.token || batches.get(w.token)?.active);
            if (toggled.has(last?.token) && same(current,last.lockedWall?.after))
              dockUndo.set(recordKey(entry),last.lockedWall.before);
          }
          const sweep = redo ? writes.at(-1)?.sweepAfter : writes[0]?.sweepBefore;
          if (sweep !== undefined) restored.set(recordKey(entry),sweep);
        }
        recordChanges(delta,floor,kind,id,expected,next);
        if (delta.length && !same(current,expected)) {
          if (kind !== "workspace") return {reason:"conflict"};
          const concurrent = [];
          recordChanges(concurrent,floor,kind,id,expected,current);
          if (delta.some(c=>concurrent.some(w=>overlap(c,w) || overlap(w,c)))) return {reason:"conflict"};
        }
        if (!current && next && entry.writes.some(w=>toggled.has(w.token) && same(w.removed,next)))
          removed.set(recordKey(entry),next);
        if (kind === "workspace" && delta.some(c=>c.field === "userLayers")) {
          for (const layer of current?.userLayers || []) {
            if (!layer.locked || next?.userLayers?.some(l => l.id === layer.id && l.locked)) continue;
            const lock = entry.writes.findLast(w => (!w.token || batches.get(w.token)?.active) &&
              w.field === "userLayers" && (!w.path?.length ||
                (w.path[0].id === layer.id && (w.path.length === 1 || w.path[1] === "locked"))));
            if (toggled.has(lock?.token)) undo.add(recordKey({floor:null,kind:"userLayer",id:layer.id}));
          }
        }
        for (const change of delta) {
          if (change.field !== "designOptions") continue;
          if (change.now) {
            if (change.was === undefined && (!change.path || change.path.length === 1)) {
              const removed = entry.writes.findLast(w=>toggled.has(w.token) && w.removed &&
                w.field === change.field && same(w.path,change.path));
              if (removed && same(removed.removed,change.now)) {
                for (const option of change.path ? [change.now] : change.now)
                  restoredOptions.set(option.id,option);
              }
            }
            continue;
          }
          const path = change.path || [];
          const lock = entry.writes.findLast(w => (!w.token || batches.get(w.token)?.active) && overlap(w,change));
          if (!toggled.has(lock?.token)) continue;
          // An option or floor added in one write carries its initial pins.
          // A later writer on that subtree must still be respected.
          if (!path.length) {
            for (const option of change.was || []) undo.add(JSON.stringify([option.id]));
            continue;
          }
          if (path.length === 1 || (path.length === 3 && path[1] === "floors")) {
            const key = path.length === 1 ? [path[0].id] : [path[0].id,path[2].id];
            undo.add(JSON.stringify(key));
            continue;
          }
          const at = path[4] === "spatial" || path[4] === "mep" ? 5 : 4;
          const row = path[at+1];
          const removedPin = path[at+2] === "locked" && change.was;
          const removedRow = path.length === at+2 && change.was?.locked;
          if (row?.id == null || !(removedPin || removedRow)) continue;
          undo.add(JSON.stringify([path[0].id,path[2].id,path[at],row.id]));
        }
        if (current?.locked && !next?.locked) {
          const lock = entry.writes.findLast(w => (!w.token || batches.get(w.token)?.active) &&
            (w.field === "locked" || w.field === undefined));
          if (toggled.has(lock?.token)) undo.add(recordKey(entry));
        }
        resolved.push(...delta);
      }
    } catch {
      return {reason:"conflict"};
    }
    const result = applyBatch(plan,resolved,undefined,{...options,undo,restored,removed,restoredOptions,dockUndo});
    if (!result.reason) {
      for (const token of toggled) batches.get(token).active = !batches.get(token).active;
      // Replaying the writes can put a centre off the new chord. Keep the
      // accepted record as the conflict baseline, separately from the writes.
      for (const entry of touched) {
        if (entry.kind !== "wall") continue;
        const current = rows(result.plan,entry.floor,"wall").get(entry.id);
        if (same(current,value(entry))) delete entry.current;
        else entry.current = current;
      }
    }
    return result;
  }
  return { apply };
}

export function createHost(plan, rev = 0) {
  const history = journal(), decisions = new Map(), retired = new Map();
  function decision(author,sequence) {
    const prior = decisions.get(author)?.get(sequence);
    if (prior) return prior;
    // Requests arrive in order on a page's channel. A retry older than the
    // retained window must never apply again, even after readmission.
    if (sequence <= retired.get(author)) return {packet:{origin:author,sequence,reason:"history"},keys:new Set()};
  }
  function accept(request, author, {local = false, rightVersion, refused} = {}) {
    const {sequence, changes} = request;
    const prior = decision(author,sequence);
    if (prior) return prior.packet;
    const token = author + "/" + sequence;
    // Navigation references journal tokens, not records. Two separate Undos
    // must not share the empty record key and inherit each other's refusal.
    const keys = new Set(Array.isArray(changes) ? changes.filter(Boolean).map(
      change=>change.undo === undefined ? recordKey(change) : "undo/" + change.undo
    ) : []);
    let reason = refused;
    if (request.option !== undefined && request.option !== optionOf(plan)) reason = "option";
    if (!local && Array.isArray(changes) && changes.some(c=>c?.kind === "workspace" && c.field === "designOption" &&
        (!c.path?.length || c.path[0] === "active")) && request.baseRev !== rev) reason = "option";
    if (rightVersion !== undefined && request.rightVersion !== rightVersion) reason = "access";
    for (const id of Array.isArray(request.pending) ? request.pending : []) {
      const previous = decision(author,id);
      if (previous?.packet.reason && (["history","content"].includes(previous.packet.reason) ||
          [...keys].some(k=>previous.keys.has(k)))) reason = "dependency";
    }
    const result = reason ? {reason} : history.apply(plan,{token,changes,group:request.group,revert:request.revert},author,{local,authoritative:local});
    const packet = {sequence,origin:author};
    if (result.reason) Object.assign(packet,result);
    else {
      plan = result.plan;
      Object.assign(packet,{token:result.token ?? token,group:request.group, rev:++rev, changes:result.changes, corrections:result.corrections});
      if (changes[0]?.undo) packet.history = changes;
      if (result.standing) packet.standing = result.standing;
    }
    if (!decisions.has(author)) decisions.set(author,new Map());
    const list = decisions.get(author);
    list.set(sequence,{packet,keys:packet.reason ? keys : new Set()});
    if (list.size > cap) {
      const oldest = list.keys().next().value;
      retired.set(author,Math.max(retired.get(author) ?? -Infinity,oldest));
      list.delete(oldest);
    }
    return packet;
  }
  return {get plan(){return plan;},get rev(){return rev;},accept,decision,seed:history.seed,snapshot:history.snapshot,
    cabinetChanges:(...args)=>history.cabinetChanges(plan,...args)};
}

export function createSteps() {
  const steps = new Map();
  let generation = 0;
  function add(step, batch, active = true) {
    if (step == null || batch.history || batch.changes?.[0]?.undo ||
        !batch.changes?.some(c=>c.kind!=="baseline")) return;
    if (!steps.has(step)) steps.set(step,{tokens:[],active});
    const tokens = steps.get(step).tokens;
    if (!tokens.includes(batch.token)) tokens.push(batch.token);
    if (steps.size > cap) steps.delete(steps.keys().next().value);
  }
  function reverse(step) {
    const entry = steps.get(step);
    if (!entry) return [];
    entry.active = !entry.active;
    return entry.active ? entry.tokens.map(undo=>({undo,redo:true})) : entry.tokens.slice().reverse().map(undo=>({undo}));
  }
  function reject(token) {
    for (const [id,entry] of steps) {
      entry.tokens = entry.tokens.filter(t=>t!==token);
      if (!entry.tokens.length) steps.delete(id);
    }
  }
  function refused(id, reason) {
    const entry = steps.get(id);
    if (!entry) return false;
    const repeated = entry.refused?.active === entry.active && entry.refused.reason === reason;
    entry.refused = {active:entry.active,reason};
    return repeated;
  }
  function confirm(id) {
    const entry = steps.get(id);
    if (entry) delete entry.refused;
  }
  return {add, reverse, reject, refused, confirm, inactive:id=>steps.get(id)?.active === false,
    tokens:id=>steps.get(id)?.tokens.join("\n"),
    skip:id=>steps.delete(id), group:id=>id == null ? undefined : generation + "/" + id, clear(){
    generation++;
    steps.clear();
  }, prune(ids){
    for (const id of steps.keys()) if (!ids.has(id)) steps.delete(id);
  }};
}

export function createGuest(confirmed, rev, author, report = () => {}, saved = []) {
  const pending = new Map();
  let live = confirmed, accepted = journal(saved), optimistic = accepted;
  function settle(packet) {
    if (packet.origin !== author) return;
    const batch = pending.get(packet.sequence);
    if (!batch) return;
    pending.delete(packet.sequence);
    if (batch.confirmed) queueMicrotask(()=>batch.confirmed(!packet.reason && !packet.skipped));
    if (packet.reason || packet.skipped) report(packet.reason || "overwritten",author + "/" + packet.sequence,batch,packet);
    else batch.navigation?.confirmed();
  }
  function replay(touched) {
    const before = live;
    live = confirmed;
    optimistic = pending.size ? journal(accepted.snapshot()) : accepted;
    for (const batch of pending.values()) {
      touched.push(...batch.visible);
      const result = batch.option !== undefined && batch.option !== optionOf(live)
        ? {reason:"option"} : optimistic.apply(live,batch,author);
      batch.visible = result.changes || [];
      touched.push(...batch.visible);
      if (!result.reason) live = result.plan;
    }
    return touchedChanges(before,live,touched);
  }
  return {
    get rev(){return rev;},get confirmed(){return confirmed;},get live(){return live;},pending,
    cabinetChanges:(...args)=>optimistic.cabinetChanges(live,...args),
    submit(batch, {local = false} = {}) {
      batch.token = author + "/" + batch.sequence;
      if (!pending.size) optimistic = journal(accepted.snapshot());
      const result = optimistic.apply(live,batch,author,{local});
      if (result.reason) return result;
      if (result.token) batch.token = result.token;
      if (local) {
        batch.changes = [...result.changes,...(result.standing || [])];
        guardSplits(live,batch.changes);
      }
      batch.visible = result.changes;
      pending.set(batch.sequence,batch);
      live = result.plan;
      return result;
    },
    receive(packet) {
      const own = packet.origin === author && pending.get(packet.sequence);
      if (!packet.reason) {
        if (packet.rev <= rev) {
          if (!own) return [];
          settle(packet);
          return replay([...own.visible]);
        }
        if (packet.rev !== rev + 1) return null;
        const result = accepted.apply(confirmed,{token:packet.token,group:packet.group,changes:packet.history || [...packet.changes,...(packet.standing || [])]},
          packet.origin,{authoritative:true});
        if (result.reason) return null;
        confirmed = result.plan;
        rev = packet.rev;
      }
      const touched = [...(packet.changes || []), ...(own?.visible || [])];
      settle(packet);
      return replay(touched);
    },
    snapshot(plan, revision, decisions = [], {restart = false, history} = {}) {
      if (revision < rev && !restart) return false;
      confirmed = plan;
      rev = revision;
      if (history || restart) accepted = journal(history);
      for (const packet of decisions) settle(packet);
      replay([]);
      return true;
    }
  };
}
