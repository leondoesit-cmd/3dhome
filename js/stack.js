// Piece-on-piece stacking: the vertical axis of object snapping.
//
// The plan already snaps a dragged piece in x/z — its edges go flush against
// other pieces' edges, so a run of different cabinets lines up as one worktop
// (see alignItem in interaction.js). What it could not do is the third axis: a
// dryer put on a washing machine landed on the FLOOR, inside the machine.
//
// The link is a parent id on the piece: `it.on` = the id of the piece it stands
// on, and `it.elev` = the world Y of its own bottom, which is exactly the top of
// the host. `elev` is the field the 3D view and the elevations already honour
// (furniture_api.elevOffset), so nothing downstream has to learn about stacking
// at all — a stacked piece is just a piece with a mount height, and one that
// re-derives itself whenever the host moves, turns, grows or disappears.
//
// Deliberately one parent, many children, arbitrary depth: a tray on a box on a
// table is three links. Cycles are impossible by construction (`wouldCycle`).
//
// Every mutation of a host goes through one of the four verbs here —
// carryChildren (translate), rotateWith (turn), reseat (re-derive heights),
// orphanChildren (host gone). A locked rider is freed at its original pose
// before any of these edits.
import { fin } from "./state.js";
import { S } from "./wall_context.js";
import { itemVSpan } from "./furniture.js";
import { obstacleOutline } from "./item_outline.js";
import { hiddenSets } from "./geometry.js";
import { restoreLayoutSets } from "./group_frame.js";
import { tabletopPlacement } from "./placement_resolver.js";
import { itemUserUnpickable, refLocked } from "./user_layers.js";

/* A host has to be something you could actually put a thing ON: it needs a top
   that is off the floor and within reach. Below MIN_TOP a "host" is a rug or a
   floor mat and stacking on it is almost always a mis-drop; above MAX_TOP is
   the top of a wardrobe, which is a legitimate place to put a box — so the
   ceiling here is generous and only excludes things like a hung ceiling light
   whose "top" is at 250. */
const MIN_TOP = 8,
  MAX_TOP = 230;

let stackIndex;
export function withStackIndex(work) {
  if (stackIndex) return work();
  const ids = new Map(), children = new Map();
  for (const it of S.items) {
    const id = it.id;
    if (!ids.has(id)) ids.set(id, it);
    if (it.on == null) continue;
    if (!children.has(it.on)) children.set(it.on, []);
    children.get(it.on).push(it);
  }
  stackIndex = {ids, children};
  try { return work(); } finally { stackIndex = null; }
}

function changeParent(it, id) {
  if (it.on === id) return;
  if (stackIndex) {
    const old = stackIndex.children.get(it.on);
    if (old) stackIndex.children.set(it.on, old.filter(child => child !== it));
    if (id != null) {
      if (!stackIndex.children.has(id)) stackIndex.children.set(id, []);
      stackIndex.children.get(id).push(it);
    }
  }
  if (id == null) delete it.on; else it.on = id;
}

export function itemById(id) {
  if (id == null) return null;
  if (stackIndex) return stackIndex.ids.get(id) || null;
  for (var i = 0; i < S.items.length; i++)
    if (S.items[i].id === id) return S.items[i];
  return null;
}

// world Y of a piece's top, including any mount height it already carries
export function topOf(it) {
  return itemVSpan(it).hi;
}

// the piece this one stands on, or null (also null if the id dangles)
export function hostOf(it) {
  return it && it.on != null ? itemById(it.on) : null;
}

// Only these selected pieces move under their own power. Selected descendants
// follow the same translation as any other rider, including across intermediate hosts.
export function selectedStackRoots(items) {
  if (!stackIndex && items.some(it => it.on != null)) return withStackIndex(() => selectedStackRoots(items));
  const selected = new Set(items);
  return items.filter(it => {
    const seen = new Set([it]);
    for (let host = hostOf(it); host && !seen.has(host); host = hostOf(host)) {
      if (selected.has(host)) return false;
      seen.add(host);
    }
    return true;
  });
}

// direct children only
export function childrenOf(it, items = S.items) {
  if (!it) return [];
  if (stackIndex && items === S.items) return stackIndex.children.get(it.id) || [];
  return items.filter(function (o) {
    return o.on === it.id;
  });
}

/* References can be refreshed during an edit; ancestry follows stable IDs.
   Remember visited IDs so an already-corrupt pile cannot loop forever or
   accept another piece into its cycle. */
export function wouldCycle(it, host) {
  if (!stackIndex && host?.on != null) return withStackIndex(() => wouldCycle(it, host));
  var p = host;
  const seen = new Set();
  while (p) {
    if (p === it || (it?.id != null && p.id === it.id)) return true;
    const key = p.id ?? p;
    if (seen.has(key)) return true;
    seen.add(key);
    p = hostOf(p);
  }
  return false;
}

// A branch rooted at a locked (or just released) rider stays together.
export function inLockedStack(it, released) {
  const seen = new Set();
  for (let p = it; p && !seen.has(p.id); p = hostOf(p)) {
    if (released?.has(p) || refLocked(p)) return true;
    seen.add(p.id);
  }
  return false;
}

// standard even-odd point-in-polygon against a piece's (rotated) footprint
function inFootprint(x, z, it) {
  var cs = obstacleOutline(it),
    inside = false;
  for (var i = 0, j = cs.length - 1; i < cs.length; j = i++) {
    if (
      cs[i].z > z !== cs[j].z > z &&
      x <
        ((cs[j].x - cs[i].x) * (z - cs[i].z)) / (cs[j].z - cs[i].z) + cs[i].x
    )
      inside = !inside;
  }
  return inside;
}

/* What would `it` land on if it were dropped at (x, z)?

   The test is the dragged piece's CENTRE against the candidate's footprint,
   not an area overlap: it is the rule the user can predict from the cursor
   alone ("the middle of the dryer is over the machine"), and it refuses the
   accidental attach you get when two cabinets in a flush row merely touch.

   Of the candidates, the HIGHEST top wins, so dropping onto an existing pile
   lands on the pile rather than tunnelling into the bottom of it. */
export function findSupport(it, x, z, released, readTop = topOf) {
  if (!it || S.snapObj === false) return null;
  const hidden = hiddenSets().items;
  var best = null,
    bestTop = -Infinity;
  for (var i = 0; i < S.items.length; i++) {
    var o = S.items[i];
    if (o === it) continue;
    // never stand a piece on something that (directly or not) stands on it
    if (!inFootprint(x, z, o)) continue;
    if (refLocked(o) || (it.on !== o.id && (hidden[o.id] || itemUserUnpickable(o)))) continue;
    if (wouldCycle(it, o)) continue;
    if (released && inLockedStack(o, released)) continue;
    var top = readTop(o);
    if (!fin(top) || top < MIN_TOP || top > MAX_TOP) continue;
    if (top > bestTop) {
      bestTop = top;
      best = o;
    }
  }
  return best;
}

// Put `it` on `host` (or take it off, host = null). Idempotent: re-attaching to
// the same host just re-derives the height, which is what a drag does on every
// pointermove.
export function attach(it, host) {
  if (!it) return;
  if (!host) {
    detach(it);
    return;
  }
  if (wouldCycle(it, host)) return;
  changeParent(it, host.id);
  it.elev = topOf(host);
}
export function detach(it) {
  if (!it) return;
  changeParent(it, undefined);
  delete it.elev;
}

function releaseInPlace(it) {
  if (!fin(it.elev)) it.elev = itemVSpan(it).lo;
  changeParent(it, undefined);
}

/* A locked rider keeps its own stack. Only traverse through riders that
   would otherwise follow the edited hosts. */
export function releaseLockedRiders(hosts, gestureReleased, items = S.items) {
  const released = [], seen = new Set();
  if (!hosts) return released;
  function visit(host) {
    if (host?.id == null || seen.has(host.id)) return;
    seen.add(host.id);
    for (const rider of childrenOf(host, items)) {
      if (seen.has(rider.id)) continue;
      if (refLocked(rider)) {
        releaseInPlace(rider);
        released.push(rider);
        gestureReleased?.add(rider);
      } else visit(rider);
    }
  }
  for (const host of hosts[Symbol.iterator] ? hosts : [hosts]) {
    if (!refLocked(host)) visit(host);
  }
  return released;
}

/* Re-derive the mount height of everything standing on `it`, depth-first —
   raising a washing machine has to raise the dryer on it, and the shelf on the
   dryer. Called after any change to the host's own height or mount height:
   a size edit, a variant swap, or its own host moving. */
export function reseat(it, seen, items = S.items) {
  if (!it) return;
  seen = seen || new Set();
  if (seen.has(it.id)) return; // corrupt file with a cycle: stop, don't hang
  seen.add(it.id);
  var top = topOf(it);
  childrenOf(it, items).forEach(function (c) {
    if (refLocked(c)) return;
    if (fin(top)) c.elev = top;
    reseat(c, seen, items);
  });
}

/* Translate everything standing on `it` by the same delta, depth-first.
   `moved` is the set of pieces the caller has already moved itself — a
   multi-selection that contains both a table and the lamp on it must not move
   the lamp twice. Returns the pieces it actually moved so the caller can queue
   their 3D updates. */
export function carryChildren(it, dx, dz, moved, out) {
  out = out || [];
  if (!it || (!dx && !dz)) return out;
  childrenOf(it).forEach(function (c) {
    if (refLocked(c) || (moved && moved.has(c))) return;
    c.x += dx;
    c.z += dz;
    out.push(c);
    if (moved) moved.add(c);
    carryChildren(c, dx, dz, moved, out);
  });
  return out;
}

// every rider that can follow `it`, excluding those in `seen`
export function descendantsOf(it, seen, out) {
  seen = seen || new Set([it]);
  out = out || [];
  childrenOf(it).forEach(function (c) {
    if (refLocked(c) || seen.has(c)) return;
    seen.add(c);
    out.push(c);
    descendantsOf(c, seen, out);
  });
  return out;
}

/* Turn everything standing on `it` with it: each child orbits the host's centre
   by `deg` and turns by `deg` itself, so a stack of boxes on a rotated cabinet
   keeps its arrangement instead of sliding off the corner. */
export function rotateWith(it, deg, moved, out) {
  out = out || [];
  if (!it || !deg) return out;
  var a = (deg * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a),
    ox = it.x,
    oz = it.z;
  (function spin(host) {
    childrenOf(host).forEach(function (ch) {
      if (refLocked(ch) || (moved && moved.has(ch))) return;
      var rx = ch.x - ox,
        rz = ch.z - oz;
      ch.x = ox + rx * c - rz * s;
      ch.z = oz + rx * s + rz * c;
      ch.rot = ((((ch.rot || 0) + deg) % 360) + 360) % 360;
      out.push(ch);
      if (moved) moved.add(ch);
      spin(ch);
    });
  })(it);
  return out;
}

/* The host is gone (deleted, or filtered out on load). Unlocked children
   come down to the floor and locked children keep their height. */
export function orphanChildren(hosts, items = S.items) {
  var live = new Set(items.map(function (o) { return o.id; }));
  var out = items.filter(function (o) {
    return o.on != null && (!live.has(o.on) || (hosts && hosts.has(o.on)));
  });
  releaseLockedRiders(out, undefined, items);
  out.forEach(function (o) {
    if (refLocked(o)) releaseInPlace(o);
    else detach(o);
  });
  out.forEach(function (o) { if (!refLocked(o)) reseat(o, undefined, items); });
  return out;
}

/* Called after a piece is dragged or nudged under its own power: if its centre
   has left the host's footprint it is no longer standing on it. Keeping the
   link "sticky" until the centre actually leaves is what lets you shuffle a
   dryer 2 cm on the machine without it dropping to the floor. */
export function refreshSupport(it) {
  var h = hostOf(it);
  if (!h) {
    if (it && it.on != null) detach(it); // dangling id
    return false;
  }
  if (!inFootprint(it.x, it.z, h)) {
    detach(it);
    reseat(it); // its own children (carried along with it) come down too
    return true;
  }
  it.elev = topOf(h);
  return false;
}

// Load-time sanity: drop links to pieces that did not survive, and any cycle
// a hand-edited or older file might carry.
export function normalizeStacks() {
  restoreLayoutSets(S.items);
  // Older generated homes serialized no physical attachment. Their desk
  // accessories and bedside lamps have distinctive footprints wholly inside
  // the supporting top. Preserve explicit mount heights and detached offsets.
  for (const it of S.items) {
    if (it.on != null || it.elev != null || it.hold || (it.type !== "tableLamp" && it.type !== "laptop")) continue;
    const surface = tabletopPlacement(it, S.items, true);
    if (!surface?.fits) continue;
    const host = surface.host;
    if (it.supportId != null && it.supportId !== host.id) continue;
    if (host.type !== "desk" && !(it.type === "tableLamp" && host.type === "nightstand")) continue;
    if (it.supportId == null) {
      const deskLamp = host.type === "desk" && it.type === "tableLamp";
      const dx = deskLamp ? -(host.w - it.w) / 2 + 4 : 0;
      const dz = deskLamp ? -(host.d - it.d) / 2 + 4 : 0;
      const a = (host.rot || 0) * Math.PI / 180;
      const x = host.x + dx * Math.cos(a) - dz * Math.sin(a);
      const z = host.z + dx * Math.sin(a) + dz * Math.cos(a);
      if (Math.hypot(it.x - x, it.z - z) > 0.01 || it.rot !== host.rot) continue;
    }
    attach(it, host);
  }
  orphanChildren(null);
  S.items.forEach(function (it) {
    if (it.on == null) return;
    var p = hostOf(it),
      n = 0;
    while (p && n++ < 64) {
      if (p === it) {
        detach(it);
        return;
      }
      p = hostOf(p);
    }
  });
  // heights are derived, never trusted from the file for a stacked piece
  S.items.forEach(function (it) {
    if (it.on == null) reseat(it);
  });
}
