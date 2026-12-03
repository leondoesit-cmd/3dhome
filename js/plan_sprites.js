/* Top-down pictures of the REAL furniture models, for the presentation plan.

   Each piece is built with the same buildItem() the 3D view uses, into the
   shared offscreen renderer (js/offscreen_gl.js), and photographed straight
   down with an orthographic camera. The plan then draws that picture in the
   piece's own rotated frame. So the plan cannot disagree with the 3D view: a
   new variant, a resized sofa or an edited custom model changes both.

   Baking is never on the paint path. itemSprite() answers from the cache or
   returns a fallback (the piece's previous picture stretched to its new size,
   or null → the caller draws its line glyph) and queues the bake. The queue
   runs one piece at a time in idle moments, newest request per piece wins
   (a resize drag asks for a new size every pointermove and only the last one
   matters), and "planSpritesReady" is dispatched at most every NOTE_MS while
   pictures land, so the plan repaints once per batch, not once per picture.
   Several pieces are baked together (bakeBatch()), sharing one compile and
   one GPU wait; how many comes from the device budget (js/device_budget.js).

   One bake is several short steps, not one long one (see bakeBatch()): the 2k
   library bitmaps are shrunk off the main thread and the pipelines compiled
   with compileAsync before the piece is drawn and read back in one short
   synchronous step.

   Frame: the camera looks down -y with up = -z, so screen right is +x and
   screen down is +z — exactly the frame drawItem() draws in after rotating,
   with the piece's front (+z) toward the bottom edge. */
import { THREE } from "./three_lazy.js";
import { offscreenGL, offscreenDead, offscreenIdle, useRig, shrinkAll, useSmallTextures, setSpritesUrgent, compilePictureModels } from "./offscreen_gl.js";
import { FURN, itemVSpan } from "./furniture.js";
import { buildItemPicture, rememberVSpan, seedVSpan, spanOfBox, vSpanKeyOf } from "./furniture_api.js";
import { deviceBudget, noteBakeMs, adaptBatch } from "./device_budget.js";
import { PictureQueue, pickBatch, storeCounted, trimCounted } from "./plan_sprite_batch.js";
import { itemTransformHeld, offscreenPictureIdleStep as pictureIdleStep } from "./picture_idle.js";
import { clearGroup } from "./primitives.js";
import { pictureMaterialLoads } from "./pbr_material.js";
import { S } from "./state.js";
import { isPresentation } from "./plan_style.js";
import { rotatePx, sx, sz } from "./plan_view.js";
import { spriteKey, spriteBucket, spriteMode, SPRITE_BUCKETS, SPRITE_VERSION } from "./plan_sprite_key.js";

// cache size from the shared device budget (js/device_budget.js): ~64-190 MB
// of RGBA at most, usually far less
function pixelBudget() {
  return deviceBudget().spritePixelBudget;
}
const NOTE_MS = 150; // at most one plan repaint this often while pictures land

/* What a key is made of beyond the item itself: a custom model's definition
   hash, which moves when the modeler edits it. Built-in models change only
   with the code, which SPRITE_VERSION covers — so a key is stable across
   sessions and a picture can be kept on disk.
   Textures still loading are NOT in the key (a load counter there made every
   texture that landed re-bake every piece, and made every picture on disk
   miss in the next session): a picture baked while any load was pending is
   marked provisional instead (see prepare()), is never kept on disk, and is
   dropped when a load lands. */
const defSigs = new Map();
const spriteDefaults = new Map();
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}
function defSig(type) {
  if (defSigs.has(type)) return defSigs.get(type);
  const f = FURN[type];
  let sig = "b";
  if (f && f.custom) {
    try { sig = "c" + hashStr(JSON.stringify(f.custom)); } catch (e) { sig = "c?"; }
  }
  defSigs.set(type, sig);
  return sig;
}
function keyFor(it, bucket) {
  const definition = it.definitionId && S.parametric?.definitions?.[it.definitionId];
  return spriteKey(it, bucket, 0, FURN[it.type], definition, spriteDefaults) + "|" + defSig(it.type);
}
const cache = new Map(); // key -> sprite (Map order = LRU order)
const lastByItem = new WeakMap(); // live item -> cached key or weak provisional image
const queue = new PictureQueue();
const failed = new Set(); // keys whose model would not render: never retried
let pixels = 0,
  // pieces per bake batch, adapted per slice (pump()), at most the budget's
  batchSize = 0,
  sliceLongMs = 0,
  scheduled = false,
  baking = false;

function now() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/* Bumped whenever an earlier answer of itemSprite() may have changed without
   any item changing: the kept pictures' index loaded, a texture landed, the
   catalogue changed, the renderer came up. The prewarm pass
   (js/plan_sprite_prewarm.js) repeats only when this or its inputs moved. */
let generation = 0;
export function spriteGeneration() {
  return generation;
}

function remember(key, sp) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, sp);
}
function cachedPicture(key) {
  const sp = cache.get(key);
  if (!sp?.bitmapFailures?.some(bitmap => !bitmap.failed)) return sp;
  cache.delete(key);
  pixels -= sp.px;
  releaseSprite(key, sp);
}
function store(key, sp) {
  pixels = storeCounted(cache, key, sp, pixels, pixelBudget(), releaseSprite, picturePinned);
  if (sp.prov) sp.loading.then(() => {
    if (cache.get(key) !== sp) return;
    cache.delete(key);
    pixels -= sp.px;
    generation++;
    announceSoon();
  });
}
function releaseSprite(key, sp) {
  if (toPersist.get(key) === sp) toPersist.delete(key);
  sp.img?.close?.();
}
function standIn(it, key, sp) {
  lastByItem.set(it, sp.prov && typeof WeakRef === "function" ? new WeakRef(sp) : key);
}

function fallbackPicture(it) {
  for (let i = SPRITE_BUCKETS.length - 1; i >= 0; i--) {
    const other = cachedPicture(keyFor(it, SPRITE_BUCKETS[i]));
    if (other) return other;
  }
  const last = lastByItem.get(it);
  return (typeof last === "string" ? cachedPicture(last) : last?.deref()) || null;
}

/* The picture for `it` at the current zoom, or the best stand-in, or null.
   A sprite is {img, rect:{x0,z0,x1,z1} in cm of the baked piece, w, d}:
   draw it scaled by it.w/sp.w and it.d/sp.d so a stand-in baked at another
   size still covers the right footprint. `opts.noQueue` asks without
   queueing a bake (mid-gesture). */
export function itemSprite(it, SC, dpr, opts) {
  if (!it || typeof document === "undefined") return null;
  const maxPx = Math.max(it.w || 0, it.d || 0) * SC * (dpr || 1);
  const bucket = spriteBucket(maxPx);
  const key = keyFor(it, bucket);
  const hit = cachedPicture(key);
  if (hit) {
    remember(key, hit);
    standIn(it, key, hit);
    queue.cancel(String(it.id ?? key));
    if (!offscreenDead() && !opts?.noQueue) hit.bitmapFailures?.forEach(bitmap => bitmap.retry());
    return hit;
  }
  // the same piece at another zoom: better than a stretched stand-in
  const fallback = fallbackPicture(it);
  if (offscreenDead()) return fallback;
  if (persisted.has(key)) fromDisk(key);
  else if (!opts?.noQueue && !failed.has(key)) {
    enqueue(it, bucket, key, maxPx + (opts?.boost || 0), false, !!opts?.visible && !fallback && onScreen(it));
  }
  return fallback;
}

let catalogGeneration = 0;
const exportDemand = new Map();
const picturePinned = key => exportDemand.has(key);

function enqueue(it, bucket, key, pri, ahead, visible = false) {
  const id = (it.id != null ? it.id : key) + (ahead ? "|ahead" : "");
  const cur = queue.get(key)?.members.get(id);
  if (cur && requestCurrent(cur) && cur.owner === it && (cur.visible || !visible) && cur.pri >= pri) return;
  let clone;
  try {
    clone = JSON.parse(JSON.stringify(it));
  } catch (e) {
    return;
  }
  clone.x = 0;
  clone.z = 0;
  clone.rot = 0;
  queue.request(id, { key, it: clone, owner: it, bucket, pri, ahead: !!ahead,
    visible: visible || !!(cur?.visible && requestCurrent(cur) && cur.owner === it),
    items: S.items, catalog: catalogGeneration });
  if (visible || exportDemand.has(key)) quietWake?.();
  schedule();
}

function requestCurrent(req) {
  // Replacing the document replaces its item array (including undo and floor
  // switches). IDs can be reused and the catalogue can change independently.
  return req.items === S.items && req.catalog === catalogGeneration &&
    keyFor(req.owner, req.bucket) === req.key;
}

/* The next zoom step's picture, made ahead of time on devices with room for
   it (js/plan_sprite_prewarm.js asks): zooming in then finds it ready. It
   waits behind every picture someone is looking at, in quiet moments only,
   and is its own queue entry, so it never replaces the piece's current one. */
export function prebakeSprite(it, bucket) {
  if (!it || offscreenDead() || typeof document === "undefined") return;
  const key = keyFor(it, bucket);
  if (cache.has(key) || persisted.has(key) || failed.has(key)) return;
  enqueue(it, bucket, key, -1, true);
}
// anything queued that a viewer is waiting for (not only pictures ahead)
function waitedFor() {
  for (const req of queue.values()) if (!req.ahead && requestCurrent(req)) return true;
  return false;
}
let bakingCurrent = false;
export function currentPicturesPending() {
  return !offscreenDead() && (bakingCurrent || waitedFor());
}

// A replacement apartment can arrive while the boot scene is still queued.
export function retainSpriteRequests(items) {
  if (!queue.size) return;
  const live = new Set(items || []);
  for (const group of queue.values()) {
    for (const [slot, req] of group.members) {
      if (!requestCurrent(req) || !live.has(req.owner)) queue.cancel(slot);
    }
  }
}

const idle = typeof requestIdleCallback === "function"
  ? function (fn) { requestIdleCallback(fn, { timeout: 150 }); }
  : function (fn) { setTimeout(fn, 16); };
function idleTick() {
  return new Promise(function (resolve) { idle(resolve); });
}

function onScreen(it) {
  const p = rotatePx(sx(it.x), sz(it.z));
  const r = Math.hypot(it.w, it.d) * S.SC / 2;
  return p.x + r >= 0 && p.y + r >= 0 && p.x - r <= S.CW && p.y - r <= S.CH;
}

function demandRank(req) {
  if (exportDemand.has(req.key)) return 2;
  if (!isPresentation() || document.visibilityState === "hidden" ||
      !document.getElementById("plan")?.getClientRects().length) return 0;
  for (const member of req.members.values()) {
    if (member.visible && requestCurrent(member) && onScreen(member.owner) && !fallbackPicture(member.owner)) return 1;
  }
  return 0;
}

function urgentWork() {
  for (const req of queue.values()) if (requestCurrent(req) && demandRank(req)) return true;
  return false;
}

let quietWake = null;
function quietSlot(urgent, since, valid) {
  return new Promise(function (resolve) {
    let timer, idlePending = false;
    const finish = function (step) {
      clearTimeout(timer);
      quietWake = null;
      resolve(step);
    };
    const ask = function () {
      if (quietWake !== ask) return;
      clearTimeout(timer);
      if (!valid()) return void finish(null);
      const step = pictureIdleStep(urgent(), since);
      if (step.go) return void finish(step);
      if (step.waitMs) {
        timer = setTimeout(ask, step.waitMs);
        return;
      }
      if (idlePending) return;
      idlePending = true;
      const resume = function () {
        if (quietWake !== ask) return;
        idlePending = false;
        if (!valid()) return void finish(null);
        const ready = pictureIdleStep(urgent(), since);
        if (ready.waitMs) ask();
        else finish(ready);
      };
      idle(resume);
    };
    quietWake = ask;
    ask();
  });
}

let readingIndex = false;
function schedule() {
  if (readingIndex || scheduled || baking || !queue.size) return;
  scheduled = true;
  if (itemTransformHeld()) {
    idle(pump);
    return;
  }
  // Start backend/PMREM initialization on the first cold miss. thumbsReady
  // resumes this queue after initialization; disk hits never enter here.
  if (offscreenGL()) idle(pump);
  else {
    scheduled = false;
    if (offscreenDead()) queue.clear();
  }
}

function announce() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("planSpritesReady"));
}
// One repaint for a burst of pictures arriving on their own (from disk).
let notePending = false;
function announceSoon() {
  if (notePending) return;
  notePending = true;
  setTimeout(function () {
    notePending = false;
    announce();
  }, NOTE_MS / 3);
}

async function pump() {
  scheduled = false;
  baking = true;
  let made = 0,
    noted = now(),
    since = noted;
  const hasWork = () => queue.size > 0 && !offscreenDead();
  try {
    while (hasWork()) {
      setSpritesUrgent(false);
      const slot = await quietSlot(urgentWork, since, hasWork);
      if (!slot) break;
      retainSpriteRequests(S.items);
      if (!queue.size || !offscreenGL()) break; // thumbsReady resumes after backend initialization
      const urgent = urgentWork();
      // the plan's pictures go before the library tiles' warm-up, even those
      // made ahead of time: a closed panel's tiles are what nobody is about to
      // look at, and the warm-up's readback stalls on the GPU work of a bake
      // (a 200+ ms task when the two met). Held only while a batch bakes.
      setSpritesUrgent(true);
      // the best few requests (highest priority first), one bake per picture
      const top = Math.max(1, deviceBudget().bakesPerSlice);
      batchSize = Math.min(batchSize || top, top);
      const batch = pickBatch(queue, slot.bounded ? 1 : batchSize, key => cache.has(key), req => {
        const demand = demandRank(req);
        return urgent && !demand ? -Infinity : demand * 1e8 + req.pri;
      });
      if (!batch.length) continue;
      sliceLongMs = 0;
      bakingCurrent = batch.some(b => !b.req.ahead);
      const reqs = batch.map(b => b.req);
      const batchCurrent = () => !offscreenDead() &&
        reqs.every(req => requestCurrent(req) && S.items.includes(req.owner));
      const demanded = req => demandRank(req) || (queue.has(req.key) && demandRank(queue.get(req.key)));
      const batchUrgent = () => reqs.every(demanded);
      const canContinue = () => batchCurrent() &&
        (!(urgentWork() || reqs.some(demanded)) || batchUrgent());
      const sps = await bakeBatch(reqs, batchUrgent, since, canContinue);
      bakingCurrent = false;
      if (!sps || !canContinue()) {
        for (const sp of sps || []) sp?.img?.close?.();
        for (const req of reqs) requeue(req);
        continue;
      }
      since = now();
      // a long task this slice caused halves the next batch, a clean one grows it back
      batchSize = adaptBatch(batchSize, { longTaskMs: sliceLongMs }, top);
      batch.forEach(function (b, i) {
        const sp = sps[i], best = b.req;
        const show = function () {
          for (const req of best.members.values()) {
            if (requestCurrent(req) && S.items.includes(req.owner)) standIn(req.owner, best.key, sp);
          }
        };
        if (sp) {
          store(best.key, sp);
          show();
          if (persistable(best.it, sp)) persist(best.key, sp);
          made++;
        } else if (!offscreenDead()) failed.add(best.key);
      });
      if (made && now() - noted > NOTE_MS) {
        announce();
        made = 0;
        noted = now();
      }
      if (urgent) await yieldTask(); // background batches yield in quietSlot
    }
  } finally {
    bakingCurrent = false;
    baking = false;
    setSpritesUrgent(false);
  }
  if (made) announce();
  if (offscreenDead()) queue.clear();
  else schedule();
  flushPersist();
}

function requeue(group) {
  for (const [slot, req] of group.members) {
    if (!queue.slots.has(slot) && requestCurrent(req) && S.items.includes(req.owner)) queue.request(slot, req);
  }
}

/* Frame the piece: its bounding box united with its nominal footprint (a
   piece may overhang it — a chair pushed under a table, a duvet over the
   bed edge), padded a little so soft edges are not clipped. */
export function spriteRect(box, w, d) {
  const x0 = Math.min(box.min.x, -w / 2),
    x1 = Math.max(box.max.x, w / 2),
    z0 = Math.min(box.min.z, -d / 2),
    z1 = Math.max(box.max.z, d / 2),
    pad = 1 + 0.015 * Math.max(x1 - x0, z1 - z0);
  return { x0: x0 - pad, x1: x1 + pad, z0: z0 - pad, z1: z1 + pad };
}

/* Texture size for a picture `bucket` px across: a material's bitmap covers
   at most the whole piece, so it never needs more pixels than the picture. */
function texPx(bucket) {
  return bucket <= 256 ? 256 : 512;
}

// Points the camera (and the shadow-casting key light) straight down at `rect`.
function aim(g, box, rect, L) {
  const rw = rect.x1 - rect.x0,
    rd = rect.z1 - rect.z0,
    cx = (rect.x0 + rect.x1) / 2,
    cz = (rect.z0 + rect.z1) / 2,
    cam = g.cam;
  cam.left = -rw / 2;
  cam.right = rw / 2;
  cam.top = rd / 2;
  cam.bottom = -rd / 2;
  cam.near = 1;
  cam.far = box.max.y - Math.min(0, box.min.y) + 1000;
  cam.position.set(cx, box.max.y + 500, cz);
  cam.up.set(0, 0, -1);
  cam.lookAt(cx, 0, cz);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  // the shadow camera must cover the whole piece, however big
  const key = g.rigs.sprite.children.find(function (c) { return c.isDirectionalLight && c.castShadow; });
  if (key) {
    const r = L * 0.75 + 60,
      sc = key.shadow.camera;
    key.position.set(cx - 160, box.max.y + 520, cz - 200);
    key.target.position.set(cx, 0, cz);
    key.target.updateMatrixWorld();
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r;
    sc.updateProjectionMatrix();
  }
}
/* Every picture is drawn into the top-left W x H of one canvas the size of
   the largest bucket, not into a canvas resized to each piece: a resize
   reallocates the drawing buffer, ~30-60 ms on the WebGL2 fallback, and
   every piece has a size of its own. */
const CANVAS_PX = SPRITE_BUCKETS[SPRITE_BUCKETS.length - 1];
// true when it had to resize (the library tiles draw at their own size)
function fitCanvas(g) {
  const cv = g.r.domElement;
  if (cv.width === CANVAS_PX && cv.height === CANVAS_PX) return false;
  g.r.setSize(CANVAS_PX, CANVAS_PX, false);
  return true;
}
function setUp(g, box, rect, L, W, H) {
  aim(g, box, rect, L);
  useRig(g, "sprite");
  fitCanvas(g);
  g.r.setViewport(0, 0, W, H);
}

const LOAD_WAIT_MS = 3000;
function wait(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

/* Pictures in batches, in steps that each keep the main thread short. Each
   piece is built off-scene in a task of its own and its big bitmaps shrunk
   off the main thread (to small per-picture textures, freed after the
   readback); then the whole batch's pipelines are compiled with ONE
   compileAsync and ONE wait for the GPU to drain, and each piece is put
   under g.root for one draw and the same-task readback, again one task per
   piece. The fixed waits (compile, drain, idle tick) are paid once per batch
   instead of once per piece; the pictures are the ones a single bake makes.
   The renderer is shared with the library tiles, which may use it in any of
   the gaps, so camera, rig and size are set again right before each draw.
   Resolves to one sprite (or null when the piece will not render) per
   request, in order. */
function yieldTask() {
  return new Promise(function (resolve) { setTimeout(resolve, 0); });
}
async function prepare(it, bucket, resume) {
  const model = new THREE.Group(), px = texPx(bucket);
  const p = { it: it, bucket: bucket, model: model, px: px, proxies: [], syncMs: 0 };
  try {
    let t = now();
    const build = () => { p.it = buildItemPicture(model, it) || it; };
    const failures = new Set();
    let loading = pictureMaterialLoads(build, failures);
    // A library material it uses still loading means the build fell back to
    // the material's old preset: wait for the bitmaps (briefly) and build
    // again, rather than bake a picture that is stale as soon as they land.
    for (let i = 0; loading && i < 2; i++) {
      p.syncMs += now() - t;
      await Promise.race([loading, wait(LOAD_WAIT_MS)]);
      if (!await resume()) return release(p);
      t = now();
      clearGroup(model);
      failures.clear();
      loading = pictureMaterialLoads(build, failures);
    }
    p.loading = loading;
    p.bitmapFailures = failures.size ? [...failures] : null;
    if (!model.children.length) return release(p);
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    // the plan needs the piece's height too (hung above the cut or not):
    // this build is the one baseVSpan() would make, so hand it over
    rememberVSpan(it, box);
    p.vk = vSpanKeyOf(it);
    p.vs = spanOfBox(box, p.it);
    if (box.isEmpty() || !isFinite(box.min.x) || !isFinite(box.max.x)) return release(p);
    const rect = spriteRect(box, p.it.w || 0, p.it.d || 0);
    const rw = rect.x1 - rect.x0,
      rd = rect.z1 - rect.z0,
      L = Math.max(rw, rd);
    Object.assign(p, { box: box, rect: rect, L: L,
      W: Math.max(8, Math.round((bucket * rw) / L)), H: Math.max(8, Math.round((bucket * rd) / L)) });
    p.syncMs += now() - t;
    await shrinkAll(model, px, false);
    return p;
  } catch (e) {
    return release(p);
  }
}
function release(p) {
  if (!p) return null;
  clearGroup(p.model); // one-shot model: free its GPU buffers now
  p.proxies.forEach(function (x) { x.dispose(); }); // and its small textures' GPU copies
  p.proxies = [];
  return null;
}
// One piece's draw and readback, in one short synchronous step.
function drawPrepared(g, p) {
  setUp(g, p.box, p.rect, p.L, p.W, p.H);
  g.root.add(p.model);
  const t = now();
  try {
    g.r.render(g.scene, g.cam);
    const c = document.createElement("canvas");
    c.width = p.W;
    c.height = p.H;
    const cx2 = c.getContext("2d");
    cx2.drawImage(g.r.domElement, 0, 0, p.W, p.H, 0, 0, p.W, p.H);
    inkOutline(c, cx2, Math.max(1, Math.round(p.bucket / 160)));
    return { img: c, rect: p.rect, w: p.it.w || 0, d: p.it.d || 0, px: p.W * p.H,
      prov: !!p.loading, loading: p.loading, bitmapFailures: p.bitmapFailures, vk: p.vk, vs: p.vs };
  } finally {
    g.root.remove(p.model);
    const drawMs = now() - t;
    noteBakeMs(p.syncMs + drawMs);
    // the longest background step of this slice: pump() sizes the next batch by it
    sliceLongMs = Math.max(sliceLongMs, drawMs, p.syncMs);
    g.r.setViewport(0, 0, CANVAS_PX, CANVAS_PX); // the next user of the canvas gets all of it
  }
}
async function bakeBatch(reqs, urgent, since, valid) {
  const preps = [];
  const out = reqs.map(() => null);
  const resume = async () => {
    if (!valid()) return false;
    if (pictureIdleStep(urgent(), since).waitMs && !await quietSlot(urgent, since, valid)) return false;
    return valid();
  };
  try {
    for (let i = 0; i < reqs.length; i++) {
      if (i) await yieldTask(); // each build a task of its own
      if (!await resume()) return null;
      preps.push(await prepare(reqs[i].it, reqs[i].bucket, resume));
      if (!valid()) return null;
    }
    const live = preps.filter(Boolean);
    if (!live.length) return out;
    let g = offscreenGL();
    if (!g) return out;
    if (fitCanvas(g)) {
      await idleTick(); // a resize is a task of its own
      g = offscreenGL();
      if (!g) return out;
    }
    if (!await resume()) return null;
    const holder = new THREE.Group();
    live.forEach(function (p) {
      p.proxies = useSmallTextures(p.model, p.px);
      holder.add(p.model);
    });
    setUp(g, live[0].box, live[0].rect, live[0].L, live[0].W, live[0].H);
    try {
      await compilePictureModels(g, holder, resume);
    } finally {
      live.forEach(function (p) { holder.remove(p.model); });
    }
    if (!valid()) return null;
    await offscreenIdle(g);
    if (!valid()) return null;
    for (let i = 0; i < preps.length; i++) {
      const p = preps[i];
      if (!p) continue;
      if (reqs[i].ahead) await idleTick();
      else await yieldTask(); // this batch already received a quiet slot
      if (!await resume()) return null;
      g = offscreenGL();
      if (!g) break;
      try { out[i] = drawPrepared(g, p); } catch (e) { out[i] = null; }
    }
    return out;
  } catch (e) {
    return valid() ? out : null;
  } finally {
    preps.forEach(release);
  }
}

/* A thin dark contour round the piece, drawn UNDER it: the silhouette in ink,
   nudged one step in each direction. It is what makes a pale sofa on a pale
   floor read as a drawn object rather than a smudge, the line weight a
   rendered presentation plan puts round every piece. */
function inkOutline(c, ctx, px) {
  const sil = document.createElement("canvas");
  sil.width = c.width;
  sil.height = c.height;
  const sx = sil.getContext("2d");
  sx.drawImage(c, 0, 0);
  sx.globalCompositeOperation = "source-in";
  sx.fillStyle = "rgba(38,31,24,.62)";
  sx.fillRect(0, 0, sil.width, sil.height);
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  [[px, 0], [-px, 0], [0, px], [0, -px]].forEach(function (o) {
    ctx.drawImage(sil, o[0], o[1]);
  });
  ctx.restore();
}

/* Export demand is independent of which view is on screen. A failed or
   superseded request makes the caller abort the capture. */
export async function spritesSettled(items, SC, dpr, timeoutMs, capture = () => true) {
  const doc = S.items, catalog = catalogGeneration;
  const gestureDeadline = now() + (timeoutMs || 30000);
  while (itemTransformHeld() && doc === S.items && now() < gestureDeadline) await wait(60);
  if (itemTransformHeld() || doc !== S.items || catalog !== catalogGeneration) return false;
  // the plan draws a piece whose height is not yet measured as its glyph:
  // measure them all now (synchronously is fine for an export)
  const keyAtZoom = it => keyFor(it, spriteBucket(Math.max(it.w || 0, it.d || 0) * SC * (dpr || 1)));
  const work = new Map(), keys = new Set();
  for (const it of items || []) {
    if (!(it.w > 0 && it.d > 0) || spriteMode(it) !== "sprite") continue;
    let vspan;
    try { vspan = itemVSpan(it); } catch (e) { /* drawn at floor level */ }
    if (spriteMode(it, { vspan }) !== "sprite") continue;
    const key = keyAtZoom(it);
    work.set(it, key);
    keys.add(key);
  }
  for (const key of keys) exportDemand.set(key, (exportDemand.get(key) || 0) + 1);
  try {
    let remaining = Infinity, until = now();
    while (doc === S.items && catalog === catalogGeneration) {
      let missing = 0;
      for (const [it, key] of work) {
        if (!doc.includes(it) || key !== keyAtZoom(it)) return false;
        const sp = cachedPicture(key);
        if (sp && !sp.prov) {
          if (!sp.bitmapFailures?.some(bitmap => bitmap.loading)) continue;
        } else if (failed.has(key) || offscreenDead()) return false;
        missing++;
        if (!sp) itemSprite(it, SC, dpr);
      }
      if (!missing && !itemTransformHeld()) return await capture();
      if (missing < remaining) until = now() + (timeoutMs || 30000);
      remaining = missing;
      if (now() >= until) break;
      quietWake?.();
      await wait(60);
    }
    return false;
  } finally {
    for (const key of keys) {
      const count = exportDemand.get(key);
      if (count > 1) exportDemand.set(key, count - 1);
      else exportDemand.delete(key);
    }
    pixels = trimCounted(cache, pixels, pixelBudget(), releaseSprite, picturePinned);
  }
}

/* ---- pictures kept between sessions (IndexedDB) ----
   Baking a plan full of furniture costs a second or two of GPU time on every
   load; decoding the same pictures from disk costs a fraction of that and no
   GPU at all. Pieces with a custom texture stay memory-only — the texture may
   not have loaded when the picture was taken. */
const DB_NAME = "home3d_plan_sprites", STORE = "sprites";
const persisted = new Map(); // key -> {blob, rect, w, d}
const decoding = new Set();
let database;
function openDB() {
  if (database) return database;
  database = new Promise(function (resolve, reject) {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = function () { req.result.createObjectStore(STORE, { keyPath: "key" }); };
    req.onsuccess = function () {
      const db = req.result;
      db.onversionchange = function () { db.close(); database = null; };
      db.onclose = function () { database = null; };
      resolve(db);
    };
    req.onerror = function () { reject(req.error); };
  }).catch(function (err) { database = null; throw err; });
  return database;
}
/* A textured piece's texture is part of its key (tex / texParts are shape
   fields, js/plan_sprite_key.js), and a picture baked while any texture was
   still loading is provisional and never reaches here, so a textured
   picture that is not provisional is as stable as any other. */
function persistable(it, sp) {
  return !!it && !sp?.prov && !sp?.bitmapFailures?.length;
}
/* toBlob reads the picture back from the GPU, and while anything else is
   compiling or uploading there (the 3D view right after a plan is
   generated, the next bakes) that read waits behind it: 50-80 ms of blocked
   main thread per picture, against 2-5 ms on a quiet GPU. So pictures go to
   disk only once baking has stopped, one per genuinely idle moment. */
const toPersist = new Map(); // key -> sprite waiting to be written
let persisting = false;
function persist(key, sp) {
  if (!sp.img || typeof sp.img.toBlob !== "function") return;
  toPersist.set(key, sp);
  flushPersist();
}
function quietMoment(fn) {
  if (typeof requestIdleCallback !== "function") return void setTimeout(fn, 200);
  requestIdleCallback(function (deadline) {
    if (deadline.timeRemaining() < 8) quietMoment(fn);
    else fn();
  });
}
function flushPersist() {
  if (persisting || baking || queue.size || !toPersist.size) return;
  persisting = true;
  quietMoment(function () {
    persisting = false;
    if (baking || queue.size || !toPersist.size) return;
    const key = toPersist.keys().next().value;
    encode(key, toPersist.get(key));
    toPersist.delete(key);
    flushPersist();
  });
}
function encode(key, sp) {
  sp.img.toBlob(function (blob) {
    if (!blob) return;
    const rec = { key: key, v: SPRITE_VERSION, blob: blob, rect: sp.rect, w: sp.w, d: sp.d, t: Date.now(), vk: sp.vk, vs: sp.vs };
    persisted.delete(key);
    persisted.set(key, rec);
    const cap = deviceBudget().spritePersistCap;
    while (persisted.size > cap) persisted.delete(persisted.keys().next().value);
    openDB().then(function (db) {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(rec);
    }).catch(function () {});
  }, "image/png");
}
function fromDisk(key) {
  const rec = persisted.get(key);
  if (!rec || decoding.has(key) || typeof createImageBitmap !== "function") return;
  decoding.add(key);
  seedVSpan(rec.vk, rec.vs);
  createImageBitmap(rec.blob).then(function (bmp) {
    store(key, { img: bmp, rect: rec.rect, w: rec.w, d: rec.d, px: bmp.width * bmp.height, vk: rec.vk, vs: rec.vs });
    announceSoon();
  }).catch(function () {
    persisted.delete(key); // unreadable: bake it again next time it is asked for
  }).finally(function () {
    decoding.delete(key);
  });
}
/* Load the index of kept pictures; drop ones from an older SPRITE_VERSION and
   the oldest beyond the cap. */
function hydrate() {
  readingIndex = true;
  function indexReady() {
    clearTimeout(deadline);
    readingIndex = false;
    schedule();
  }
  // A blocked database must not hold the first cold picture indefinitely.
  const deadline = setTimeout(indexReady, 100);
  openDB().then(function (db) {
    const tx = db.transaction(STORE, "readwrite"), st = tx.objectStore(STORE), req = st.getAll();
    req.onsuccess = function () {
      const rows = (req.result || []).sort(function (a, b) { return a.t - b.t; });
      const MAX_PERSIST = deviceBudget().spritePersistCap;
      rows.forEach(function (r, i) {
        if (r.v !== SPRITE_VERSION || rows.length - i > MAX_PERSIST) st.delete(r.key);
        else if (!persisted.has(r.key) && persisted.size < MAX_PERSIST) {
          persisted.set(r.key, r);
          seedVSpan(r.vk, r.vs); // the plan knows each kept piece's height without building it
          const waiting = queue.get(r.key);
          if (waiting) {
            queue.delete(r.key);
            if (!waiting.ahead) fromDisk(r.key);
          }
        }
      });
    };
    tx.oncomplete = function () {
      indexReady();
      generation++;
      if (persisted.size && typeof window !== "undefined") window.dispatchEvent(new Event("planSpritesReady"));
    };
    tx.onerror = indexReady;
  }).catch(indexReady);
}

/* A texture finished loading: pictures baked while one was pending may be
   stale, so they leave the cache (they stay the pieces' stand-ins in
   lastByItem while available). Every other picture is still right. */
export function invalidateTexturedSprites() {
  generation++;
  failed.clear();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("planSpritesReady"));
}
/* The catalogue changed (a model added or edited in the modeler): custom
   definitions are re-hashed, so an edited model's pictures simply miss. */
export function invalidateSprites() {
  generation++;
  catalogGeneration++;
  queue.clear();
  quietWake?.();
  defSigs.clear();
  spriteDefaults.clear();
  failed.clear();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("planSpritesReady"));
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.addEventListener("catalogUpdated", invalidateSprites);
  window.addEventListener("customTextureLoaded", invalidateTexturedSprites);
  // the renderer came up: work queued while it was pending can run now
  window.addEventListener("thumbsReady", function () {
    generation++;
    schedule();
  });
  // leaving the page (tab hidden, closed): start writing what was made this
  // session now, rather than one picture per quiet moment that may never
  // come. Best effort only: toBlob and the IndexedDB writes are asynchronous
  // and a page that is frozen or unloaded first loses the rest (those pieces
  // are simply baked again next session).
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "hidden") return;
    toPersist.forEach(function (sp, key) { encode(key, sp); });
    toPersist.clear();
  });
  hydrate();
}
