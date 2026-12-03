/* The pure parts of the presentation-plan picture queue (js/plan_sprites.js):
   which requests go into the next bake batch, how the picture cache counts
   its pixels, and when a background bake may start. No DOM, no three: tested
   in Node (tests/plan_sprite_batch.test.mjs). */

// One queue entry per picture. Each item's current and next zoom requests
// can independently change key without cancelling another item's picture.
export class PictureQueue extends Map {
  slots = new Map();

  request(slot, req) {
    this.cancel(slot);
    const group = this.get(req.key)?.members || new Map();
    group.set(slot, req);
    this.slots.set(slot, req.key);
    this.select(req.key, group);
  }

  select(key, members) {
    let best;
    for (const req of members.values()) if (!best || req.pri > best.pri) best = req;
    super.set(key, { ...best, members });
  }

  cancel(slot) {
    const key = this.slots.get(slot);
    if (key === undefined) return;
    const group = this.get(key).members;
    this.slots.delete(slot);
    group.delete(slot);
    if (group.size) this.select(key, group);
    else super.delete(key);
  }

  delete(key) {
    const group = this.get(key)?.members;
    if (group) for (const slot of group.keys()) this.slots.delete(slot);
    return super.delete(key);
  }

  clear() {
    this.slots.clear();
    super.clear();
  }
}

/* The next bake batch: up to `n` requests, highest priority first, taken out
   of `queue` (item id -> {key, pri, ...}).

   The queue is keyed by item, the picture by what it shows, so six equal
   chairs are six requests for one picture. Each key is baked once: the other
   requests for a key in the batch (and any still queued) ride along in the
   entry's `also`, so their items get the picture when it lands. A key
   `isCached` says is already stored is dropped, not baked. */
export function pickBatch(queue, n, isCached, priority = req => req.pri) {
  const batch = [], byKey = new Map();
  const want = Math.max(1, n | 0);
  while (batch.length < want && queue.size) {
    let bestId = null, best = null, bestPriority = -Infinity;
    queue.forEach(function (req, id) {
      const rank = priority(req);
      if (rank > bestPriority) { best = req; bestId = id; bestPriority = rank; }
    });
    if (!best) break;
    queue.delete(bestId);
    if (isCached && isCached(best.key)) continue;
    const same = byKey.get(best.key);
    if (same) { same.also.push(best); continue; }
    const entry = { id: bestId, req: best, also: [] };
    byKey.set(best.key, entry);
    batch.push(entry);
  }
  // a request still queued for a picture this batch makes would only bake
  // it again
  queue.forEach(function (req, id) {
    const entry = byKey.get(req.key);
    if (!entry) return;
    entry.also.push(req);
    queue.delete(id);
  });
  return batch;
}

/* Store `sp` under `key` in the LRU `cache` (Map order = use order) and return
   the new pixel count. A picture replaced under the same key leaves the count
   first, so it never drifts; the oldest pictures go while the count is over
   `budget` (the newest always stays). */
export function storeCounted(cache, key, sp, pixels, budget, onEvict, pinned) {
  let px = pixels;
  const old = cache.get(key);
  if (old) {
    px -= old.px || 0;
    cache.delete(key);
    if (onEvict && old !== sp) onEvict(key, old);
  }
  cache.set(key, sp);
  return trimCounted(cache, px + (sp.px || 0), budget, onEvict, pinned, key);
}

export function trimCounted(cache, pixels, budget, onEvict, pinned, keep) {
  let px = pixels;
  for (const [key, evicted] of cache) {
    if (px <= budget || cache.size === 1) break;
    if (key === keep || pinned?.(key)) continue;
    px -= evicted.px || 0;
    cache.delete(key);
    if (onEvict) onEvict(key, evicted);
  }
  return px;
}

/* Missing on-screen and export pictures can skip the idle wait. Item
   gestures stop every bake. Continuous live frames allow a single small
   background slice per deadline. Passive redraws share the frame deadline. */
export const INPUT_QUIET_MS = 700;
export const MAX_PICTURE_WAIT_MS = 3000;
export function quietStep(s) {
  if (s.itemHeld) return { waitMs: INPUT_QUIET_MS };
  if (s.urgent) return { go: true };
  if (s.pressed) return { waitMs: INPUT_QUIET_MS };
  const quietAt = s.lastInput + INPUT_QUIET_MS;
  const frameQuietAt = (s.lastPlannerFrame ?? -Infinity) + INPUT_QUIET_MS;
  const deadline = Math.max(s.lastInput, s.since ?? s.now) + MAX_PICTURE_WAIT_MS;
  const readyAt = Math.max(quietAt, Math.min(frameQuietAt, deadline));
  if (s.now < readyAt) return { waitMs: readyAt - s.now };
  if (s.now >= deadline) return { idle: true, bounded: true };
  return { idle: true };
}

/* A cheap fingerprint of a value (FNV-1a over its primitives, walking nested
   objects and arrays in key order), for the prewarm pass
   (js/plan_sprite_prewarm.js): a pass whose inputs have the same fingerprint
   as the last one would only repeat the same cache lookups. Unlike the
   picture key, it allocates no strings per item. */
const F64 = new Float64Array(1), U32 = new Uint32Array(F64.buffer);
function mix(h, n) {
  return Math.imul(h ^ n, 16777619) >>> 0;
}
function mixStr(h, s) {
  for (let i = 0; i < s.length; i++) h = mix(h, s.charCodeAt(i));
  return mix(h, 0x1f);
}
function mixValue(h, v, depth) {
  if (v === null || v === undefined) return mix(h, v === null ? 1 : 2);
  const t = typeof v;
  if (t === "number") {
    if (v === (v | 0)) return mix(mix(h, 3), v);
    F64[0] = v; // the exact bits of a fraction, without a string
    return mix(mix(mix(h, 4), U32[0]), U32[1]);
  }
  if (t === "string") return mixStr(mix(h, 5), v);
  if (t === "boolean") return mix(h, v ? 6 : 7);
  if (t !== "object" || depth > 8) return mix(h, 8);
  if (Array.isArray(v)) {
    h = mix(mix(h, 9), v.length);
    for (let i = 0; i < v.length; i++) h = mixValue(h, v[i], depth + 1);
    return h;
  }
  h = mix(h, 10);
  for (const k in v) {
    if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
    h = mixValue(mixStr(h, k), v[k], depth + 1);
  }
  return mix(h, 11);
}
export function fingerprint(v) {
  return mixValue(2166136261, v, 0);
}
