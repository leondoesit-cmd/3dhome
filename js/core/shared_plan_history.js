// Remember peer changes separately from local Undo nodes. Key by document and
// store only the newest write to each field, including deletions. A move
// reads one piece; only a full structural packet needs to compare structures.
const moveFields = ['x', 'z', 'rot', 'elev', 'on', 'hold', 'keep', 'rotUser'];
const docKey = ws => JSON.stringify([ws?.id, ws?.documentKey, ws?.activeFloor]);
const equal = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const byId = (list, id) => list?.find(entry => entry?.id === id);
const fieldKey = (row, field) => JSON.stringify([row,field]);
function confirmationFields(op, row) {
  const fields = Object.keys(row?.value || {});
  if (op.type === 'nodeMove') return fields.filter(f => Number.isFinite(op[f]));
  if (['structSet','slabAdd','slabRemove'].includes(op.type)) fields.unshift(null);
  return fields;
}

// An optimistic guest may have already committed another move by the time the
// host acknowledges the first one. The host stamps origin from the connection.
export function createPlanAcknowledgments() {
  const latest = new Map(), pending = new Map(), writers = new Map();
  let sequence = 0;
  function scope(op) {
    if (op.type === 'slabAdd' || op.type === 'slabRemove') return 'slab:' + (op.id ?? op.opening?.id);
    const fields = Object.keys(op.type === 'openingSet' ? op.fields || {} : op).sort();
    return JSON.stringify([op.type,op.id ?? op.index,fields]);
  }
  function take(id) {
    const sent = pending.get(id);
    if (!sent) return;
    pending.delete(id);
    if (latest.get(sent.scope) === id) latest.delete(sent.scope);
    for (const key of sent.fields) if (writers.get(key) === id) writers.delete(key);
    return sent;
  }
  return {
    version: () => sequence,
    sent(op, capture, remoteVersion) {
      const id = ++sequence;
      const key = scope(op);
      latest.set(key, id);
      const sent = {capture:capture && structuredClone(capture),remoteVersion,id,scope:key,fields:[],superseded:new Set()};
      pending.set(id, sent);
      for (const [rowKey,row] of capture?.records || []) {
        for (const field of confirmationFields(op,row)) {
          const key = fieldKey(rowKey,field);
          pending.get(writers.get(key))?.superseded.add(key);
          writers.set(key,id);
          sent.fields.push(key);
        }
      }
      return id;
    },
    take,
    discardThrough(id) {
      if (!Number.isSafeInteger(id) || id < 1 || id > sequence) return;
      for (const seq of pending.keys()) if (seq <= id) take(seq);
    },
    classify(localCode, packet) {
      if (packet?.origin == null || packet.origin !== localCode) return 'remote';
      const op = packet.op;
      const key = scope(op);
      const sent = pending.get(packet.requestSequence);
      if (!sent || sent.received || latest.get(key) > packet.requestSequence) return 'stale';
      sent.received = true;
      latest.delete(key);
      return 'echo';
    },
    reset() { latest.clear(); pending.clear(); writers.clear(); }
  };
}

function sharedRecords(state, op) {
  const records = op.type === 'snapshot' ? sharedRecords(state, {type:'structSet'}) : new Map();
  function add(bucket, id, value) {
    if (value != null) records.set(JSON.stringify([bucket, id]), {bucket, id, value: {...value}});
  }
  function one(bucket, id, fields) {
    const value = byId(state[bucket], id);
    if (value) add(bucket, id, fields ? Object.fromEntries(fields.map(f => [f,value[f]])) : value);
  }
  switch (op.type) {
    case 'snapshot':
      for (const group of ['items','slabOpenings'])
        for (const entry of state[group] || []) if (entry?.id != null) add(group,entry.id,entry);
      break;
    case 'itemMove': one('items', op.id, moveFields.filter(f => Object.hasOwn(op,f))); break;
    case 'openingSet': one('openings', op.id, Object.keys(op.fields || {})); break;
    case 'slabMove': one('slabOpenings', op.id, ['x','z','rot'].filter(f => Number.isFinite(op[f]))); break;
    case 'slabAdd': one('slabOpenings', op.opening?.id); break;
    case 'slabRemove': one('slabOpenings', op.id); break;
    case 'nodeMove': add('nodes', op.index, state.nodes?.[op.index]); break;
    case 'gestureStructure':
    case 'structSet':
      // Arrays are replaced by applyPlanOp, so unchanged records stay shared.
      state.nodes?.forEach((node, index) => add('nodes', index, node));
      for (const name of ['walls', 'openings', 'wallCons'])
        for (const entry of state[name] || []) if (entry?.id != null) add(name, entry.id, entry);
      for (const [id, value] of Object.entries(state.roomMeta || {})) add('roomMeta', id, value);
      if (op.type === 'gestureStructure') break;
      add('structure', null, {idc:state.idc, surveyFeatures:state.surveyFeatures});
      add('workspace', null, Object.fromEntries(['guidance','documentKey','survey','navigationProfile','baselines','redesign']
        .map(k => [k, state.workspace?.[k]])));
      break;
    case 'redesignSet':
      add('workspace', null, {documentKey:state.workspace?.documentKey,
        baselines:state.workspace?.baselines, redesign:state.workspace?.redesign});
      break;
  }
  return records;
}

function applyEntry(state, entry) {
  const {bucket, id, field, value} = entry;
  let target;
  if (bucket === 'structure') target = state;
  else if (bucket === 'workspace') target = state.workspace;
  else if (bucket === 'roomMeta') {
    const rooms = state.roomMeta ||= {};
    if (field === null) {
      if (value === undefined) delete rooms[id];
      else Object.defineProperty(rooms, id, {value:structuredClone(value), configurable:true, writable:true, enumerable:true});
      return;
    }
    if (Object.hasOwn(rooms, id)) target = rooms[id];
  } else if (bucket === 'nodes') {
    const nodes = state.nodes ||= [];
    if (field === null) { nodes[id] = value == null ? null : structuredClone(value); return; }
    target = nodes[id];
    if (entry.vertex && target?.vid !== entry.vertex) target = nodes.find(n => n?.vid === entry.vertex);
  } else {
    const list = state[bucket] ||= [];
    const index = list.findIndex(e => e?.id === id);
    if (field === null) {
      if (value === undefined) { if (index >= 0) list.splice(index, 1); }
      else if (index < 0) list.push(structuredClone(value));
      else list[index] = structuredClone(value);
      return;
    }
    target = list[index];
  }
  if (!target || field == null || field === '__proto__') return;
  if (field === 'nodeCount' && bucket === 'structure') state.nodes.length = value;
  else if (field === 'idc' && bucket === 'structure') state.idc = Math.max(Number(state.idc) || 1, value);
  else if (value === undefined) delete target[field];
  else target[field] = structuredClone(value);
}

export function createSharedPlanHistory() {
  let sequence = 0;
  const documents = new Map();
  function capture(state, op) {
    const records = sharedRecords(state,op);
    return {document:docKey(state.workspace), records:op.type === 'snapshot' ? structuredClone(records) : records,
      nodeCount:['gestureStructure','structSet','snapshot'].includes(op.type) ? state.nodes?.length : undefined};
  }
  function record(state, op, before, remember = true) {
    const key = docKey(state.workspace);
    if (before.document !== key) return false;
    const after = capture(state, op);
    let journal = documents.get(key), version = 0;
    function write(bucket, id, field, value, vertex) {
      if (!remember) { version = 1; return; }
      if (!journal) { journal = new Map(); documents.set(key, journal); }
      if (!version) version = ++sequence;
      const entryKey = JSON.stringify([bucket,vertex || id,field]);
      // Moving an entry to the end preserves packet order relative to a later
      // deletion/recreation of the same entity.
      journal.delete(entryKey);
      journal.set(entryKey, {bucket,id,field,value:structuredClone(value),version,vertex});
    }
    for (const key of new Set([...before.records.keys(), ...after.records.keys()])) {
      const a = before.records.get(key), b = after.records.get(key);
      const {bucket, id} = b || a;
      if (!a || !b) { write(bucket,id,null,b?.value); continue; }
      for (const field of new Set([...Object.keys(a.value), ...Object.keys(b.value)]))
        if (!equal(a.value[field], b.value[field])) {
          const vertex = bucket === 'nodes' && a.value.vid === b.value.vid && b.value.vid;
          write(bucket,id,field,b.value[field],vertex);
        }
    }
    if (before.nodeCount !== after.nodeCount) write('structure',null,'nodeCount',after.nodeCount);
    return !!version;
  }
  // A guest already applied its own operation. Only a subsequent peer write
  // to one of its fields needs reconciling when the host confirms the order.
  // Keep the peer value for history entries that predate the guest operation.
  function acknowledge(state, op, sent, advance) {
    const touched = new Set(), key = docKey(state.workspace), journal = documents.get(key);
    if (!journal || !sent?.capture || sent.capture.document !== key || sent.remoteVersion >= sequence) return touched;
    const current = capture(state, op);
    for (const rowKey of new Set([...sent.capture.records.keys(), ...current.records.keys()])) {
      const intended = sent.capture.records.get(rowKey), live = current.records.get(rowKey);
      const {bucket,id} = intended || live;
      for (const field of confirmationFields(op,intended)) {
        if (sent.superseded.has(fieldKey(rowKey,field))) continue;
        const vertex = bucket === 'nodes' && field !== null && intended?.value.vid;
        const entry = journal.get(JSON.stringify([bucket, vertex || id, field]));
        if (!entry || entry.version <= sent.remoteVersion) continue;
        const value = field === null ? intended?.value : intended?.value[field];
        const actual = field === null ? live?.value : live?.value[field];
        if (!entry.echo && equal(value,entry.value)) continue;
        entry.echo = {value:structuredClone(value), local:sent.id, version:++sequence};
        advance?.(rowKey,field,value,intended);
        if (!equal(actual, entry.value) || equal(value, actual)) continue;
        applyEntry(state, {...entry, value});
        touched.add(bucket === 'items' ? id : bucket);
      }
    }
    return touched;
  }
  function restore(state, since = 0) {
    const touchedItems = new Set();
    const journal = documents.get(docKey(state.workspace));
    const remote = typeof since === 'object' ? since.remote : since;
    if (!journal || remote >= sequence) return touchedItems;
    for (const entry of journal.values()) {
      const override = entry.echo && since?.local >= entry.echo.local ? entry.echo : entry;
      if (override.version <= remote) continue;
      applyEntry(state, override === entry ? entry : {...entry, value:override.value});
      if (entry.bucket === 'items') touchedItems.add(entry.id);
    }
    return touchedItems;
  }
  return {capture, record, acknowledge, restore, version:() => sequence, clear:() => documents.clear()};
}

// Index-based walls cannot be rebased onto a different vertex graph.
export function sameSharedTopology(snapshot, state) {
  if (!snapshot || state.nodes?.length !== snapshot.nodeCount) return false;
  let walls = 0;
  for (const row of snapshot.records.values()) {
    if (row.bucket === 'walls') walls++;
    if (row.bucket === 'nodes' && row.value.vid !== state.nodes[row.id]?.vid) return false;
  }
  return walls === state.walls?.length && state.walls.every(w => {
    const base = snapshot.records.get(JSON.stringify(['walls', w.id]))?.value;
    return base?.a === w.a && base?.b === w.b;
  });
}
