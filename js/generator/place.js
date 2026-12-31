import { inRoom } from "../geometry/room_boundary.js";
/* Where a generated piece may stand, and committing it: the placement check
   every furnishing template goes through (js/generator/frame.js), the walking
   route between a room's doors, and the general ceiling light. */
import { FRONT_CLEARANCE, WALL_BACKED, boxesOverlap, doorClearZones, frontVector, frontZone, itemBox, partnersOf } from "../apartment_rules.js";
import { executeCommand, itemPlaceCommand } from "../commands/index.js";
import "../furniture_api.js";
import { FURN, itemVSpan, knownVSpan } from "../furniture.js";
import { pointInPoly, wallGeom } from "../geometry.js";
import "../group_frame.js";
import { holdToWall } from "../item_align.js";
import { placementFootprint } from "../item_embedding.js";
import { backToWallFit } from "../item_orient.js";
import { doorRoutesClear, roomDoorGrid } from "../layout_analysis.js";
import "../room_types.js";
import "../stack.js";
import { MOUNTH, S, WALL_H, WALL_T, uid } from "../state.js";

const NON_BLOCKING = {
  rug: 1, ceilingLight: 1, pendant: 1, trackLight: 1, lightStrip: 1,
  art: 1, wallMirror: 1, ac: 1, hood: 1, acDiffuser: 1, acReturn: 1,
  acCassette: 1, acDucted: 1, tvWall: 1, tableLamp: 1, laptop: 1,
};

// A flush light, the canopy of a pendant and a track all occupy the ceiling,
// even while their meshes are still loading and only catalogue sizes exist.
const CEILING_DROPS = { ceilingLight: 12, pendant: 80, trackLight: 25 };

const furnishWalkGrids=new WeakMap(), roomFacts=new WeakMap();
function releaseRoom(room){ furnishWalkGrids.delete(room.pts); roomFacts.delete(room.pts); }
function itemsNear(facts, staged){
  const list=facts?facts.before.concat(S.items.slice(facts.base)):S.items;
  return staged?list.concat(staged):list;
}

function generatedEnv(extra = {}) {
  return Object.assign({ domain: "planner", state: S, itemCatalog: FURN }, extra);
}

// Where collinear walls meet, the piece belongs to the one it stands in front of.
function wallBehind(item, n) {
  return S.walls.find(w => {
    const g = wallGeom(w), dx = item.x - g.a.x, dz = item.z - g.a.z, s = dx * g.ux + dz * g.uz, out = Math.abs(dx * g.uz - dz * g.ux);
    return Math.abs(g.ux * n.x + g.uz * n.z) < 0.01 && s >= 0 && s <= g.L && out < item.d / 2 + (w.thickness || WALL_T) / 2 + 6 &&
      (item.x - (g.a.x + g.ux * s)) * n.x + (item.z - (g.a.z + g.uz * s)) * n.z > 0;
  });
}

function commitGeneratedItem(item) {
  if (!item) return null;
  const spec = FURN[item.type], sized = spec && (item.w !== spec.w || item.d !== spec.d || item.h !== spec.h);
  if (item.mounted || WALL_BACKED.has(item.type) || item.type === "sofa" || item.type === "tv") {
    // Layout slots put the nominal back against the wall. When the actual
    // mesh has projecting trim, move the piece by that exact difference.
    const foot = placementFootprint(item);
    const trim = Math.abs(foot.d / 2 - foot.offsetZ - item.d / 2);
    const fit = backToWallFit(item, item.x, item.z, trim + 0.01, item.rot);
    if (fit) {
      // At the junction of collinear walls the closest point can be an
      // endpoint. Keep the designed station and correct only the stand-off.
      const n = frontVector(item.rot);
      const shift = (fit.x-item.x)*n.x + (fit.z-item.z)*n.z;
      item.x += shift*n.x;
      item.z += shift*n.z;
      holdToWall(item, wallBehind(item, n) || fit.wall, 0);
    }
  }
  var result = executeCommand(itemPlaceCommand, {
    type: item.type, x: item.x, z: item.z, rot: item.rot || 0,
    ...(item.configuration?.fittedKitchen && { fittedKitchen: true, exactPosition: true }),
  }, generatedEnv({
    services: {
      createItem: function () {
        if (item.id == null) item.id = uid();
        return item;
      },
    },
    // the command checks the size this piece is really made in
    ...(sized && { itemCatalog: { ...FURN, [item.type]: { ...spec, w: item.w, d: item.d, h: item.h } } }),
  }), { history: false });
  if (!result.ok) throw new Error(result.reason || "GENERATED_ITEM_FAILED");
  return item;
}

function furnishingSpan(it) {
  const drop = CEILING_DROPS[it.type];
  if (drop && it.elev == null) {
    const ceiling = it.configuration?.ceilingTop ?? MOUNTH;
    return knownVSpan(it) || { lo: ceiling - drop, hi: ceiling };
  }
  return itemVSpan(it);
}

function fixtureClash(item, box, other) {
  if (item.type === "rug" || other.type === "rug") return false;
  const bothCeiling = CEILING_DROPS[item.type] && CEILING_DROPS[other.type];
  if (!aabbOverlap(box, itemBox(other), bothCeiling ? 12 : 0)) return false;
  if (bothCeiling) return true;
  const a = furnishingSpan(item), b = furnishingSpan(other);
  return a.lo < b.hi - 0.05 && b.lo < a.hi - 0.05;
}

function roomBounds(roomPts, inset = 0) {
  return {
    x0: Math.min(...roomPts.map(p => p.x)) + inset,
    x1: Math.max(...roomPts.map(p => p.x)) - inset,
    z0: Math.min(...roomPts.map(p => p.z)) + inset,
    z1: Math.max(...roomPts.map(p => p.z)) - inset,
  };
}

function aabbOverlap(a, b, gap = 0) {
  return a.x0 < b.x1 + gap && a.x1 > b.x0 - gap && a.z0 < b.z1 + gap && a.z1 > b.z0 - gap;
}

function openingZone(op, depth) {
  let w = S.walls.find(x => x.id === op.wall);
  if (!w) return null;
  let g = wallGeom(w);
  let cx = g.a.x + g.ux * op.s;
  let cz = g.a.z + g.uz * op.s;
  let alongX = Math.abs(g.ux) > Math.abs(g.uz);
  let along = op.width / 2 + (op.type === "window" ? 8 : 18);
  return alongX
    ? { x0: cx - along, x1: cx + along, z0: cz - depth, z1: cz + depth }
    : { x0: cx - depth, x1: cx + depth, z0: cz - along, z1: cz + along };
}

// The finished floor of a room: room polygons follow wall centre lines.
function finishedBounds(roomPts) {
  return roomBounds(roomPts, WALL_T / 2);
}

function prepareRoomWalkGrid(room) {
  const walls=new Set(room.key.split(","));
  const doors=S.openings.filter(o=>walls.has(String(o.wall))&&(o.type==="door"||o.type==="passage")&&!(o.sill>0)).map(o=>{
    const wall=S.walls.find(w=>w.id===o.wall),g=wallGeom(wall);
    return {x:g.a.x+g.ux*o.s,z:g.a.z+g.uz*o.s,tx:g.ux,width:o.width,thickness:wall.thickness||WALL_T};
  });
  const origin={x:Math.min(...S.nodes.map(n=>n.x)),z:Math.min(...S.nodes.map(n=>n.z))};
  // while one room is furnished its walls, openings and the pieces that were
  // there before do not change: read them once, not for every candidate
  const zones=new Map();
  roomFacts.set(room.pts,{ floor:finishedBounds(room.pts), base:S.items.length,
    before:S.items.filter(it=>inRoom(room, it.x, it.z)),
    openings:S.openings.filter(o=>walls.has(String(o.wall))),
    clear(op,depth){ const key=op.id+":"+depth; let z=zones.get(key); if(!z)zones.set(key,z=doorClearZones(op,S.walls,depth)); return z; },
    glass(op,depth){ const key=op.id+"g"+depth; let z=zones.get(key); if(z===undefined)zones.set(key,z=openingZone(op,depth)); return z; } });
  furnishWalkGrids.set(room.pts,roomDoorGrid(finishedBounds(room.pts),doors,origin));
}
function roomRouteFits(pts, proposed) {
  const grid=furnishWalkGrids.get(pts);
  if(!grid)return true;
  const boxes=[];
  for(const it of itemsNear(roomFacts.get(pts),proposed)){
    if(it.type==="rug"||it.mounted&&it.type!=="curtain"||!pointInPoly(it.x,it.z,pts)||furnishingSpan(it).lo>=180-0.001)continue;
    boxes.push(itemBox(it));
  }
  return doorRoutesClear(grid,boxes);
}

// Every candidate position is held to the rulebook in js/apartment_rules.js:
// the piece sits on the finished floor, keeps `clearance` from other pieces,
// leaves doorways and (for tall pieces) windows clear, keeps the floor in front
// of it free to use, and does not step into the front zone of anything placed
// before it. A clearance is a gap to other furniture, never to the wall behind.
function canPlace(item, roomPts, clearance = 0, options = {}) {
  let box = itemBox(item);
  const facts = roomFacts.get(roomPts);
  let fb = facts ? facts.floor : finishedBounds(roomPts);
  if (box.x0 < fb.x0 - 0.5 || box.x1 > fb.x1 + 0.5 || box.z0 < fb.z0 - 0.5 || box.z1 > fb.z1 + 0.5) return false;
  const approach = options.useZone;
  if (approach && (approach.x0 < fb.x0 - 0.5 || approach.x1 > fb.x1 + 0.5 ||
      approach.z0 < fb.z0 - 0.5 || approach.z1 > fb.z1 + 0.5)) return false;
  // Corners are tested a hair inside so an L-shaped room cannot hide a piece
  // in its re-entrant corner.
  if (!pointInPoly(box.x0 + 0.5, box.z0 + 0.5, roomPts) || !pointInPoly(box.x1 - 0.5, box.z0 + 0.5, roomPts) ||
      !pointInPoly(box.x1 - 0.5, box.z1 - 0.5, roomPts) || !pointInPoly(box.x0 + 0.5, box.z1 - 0.5, roomPts)) return false;

  if ((options.exclusionZones || []).some(zone => aabbOverlap(box, zone))) return false;

  let overlay = !!NON_BLOCKING[item.type];
  if (CEILING_DROPS[item.type] || item.mounted) {
    if (itemsNear(facts).some(other => fixtureClash(item, box, other))) return false;
  }
  let depth = item.configuration?.cornerUnit ? 0 : FRONT_CLEARANCE[item.type];
  let myFront = !overlay && depth ? frontZone(item, depth) : null;
  if (myFront && (myFront.x0 < fb.x0 - 0.5 || myFront.x1 > fb.x1 + 0.5 || myFront.z0 < fb.z0 - 0.5 || myFront.z1 > fb.z1 + 0.5)) return false;

  if (!overlay) {
    let grown = itemBox(item, clearance / 2);
    for (const o of itemsNear(facts, options.staged)) {
      if ((o.mounted || CEILING_DROPS[o.type]) && fixtureClash(item, box, o)) return false;
      if (NON_BLOCKING[o.type] || o.supportId != null || o.on != null || o.hostId != null || o.mounted) continue;
      if (!pointInPoly(o.x, o.z, roomPts)) continue;
      const gap = options.itemGap ?? 2;
      const lamp = item.type === "floorLamp" || o.type === "floorLamp";
      if (aabbOverlap(grown, itemBox(o), lamp ? Math.max(0,gap) : gap)) return false;
      if (o.useZone && aabbOverlap(box, o.useZone)) return false;
      if (o.keepClear && o.keepClear.some(zone => aabbOverlap(box, zone))) return false;
      if (options.useZone && aabbOverlap(options.useZone, itemBox(o))) return false;
      let theirDepth = o.configuration?.cornerUnit ? 0 : FRONT_CLEARANCE[o.type];
      if (theirDepth && !partnersOf(o, item) && boxesOverlap(frontZone(o, theirDepth), box)) return false;
      if (myFront && !partnersOf(item, o) && boxesOverlap(myFront, itemBox(o))) return false;
    }
  }

  // Ceiling fixtures and table-top pieces do not interact with openings; wall
  // decor only has to stay off the glass.
  if (overlay && !options.avoidWindows) return true;
  for (const op of facts ? facts.openings : S.openings) {
    let isDoor = (op.type === "door" || op.type === "passage");
    if (item.mounted) {
      const trimDepth = WALL_T / 2 + item.d + 2, trim = facts ? facts.glass(op, trimDepth) : openingZone(op, trimDepth);
      const sill = op.sill || 0, head = sill + (op.height || WALL_H);
      if (trim && item.elev < head && item.elev + item.h > sill && aabbOverlap(box, trim)) return false;
      continue;
    }
    if (isDoor && !overlay) {
      let ruleDepth = op.isSliding || op.isPocket ? 45 : op.type === "door" ? Math.min(op.width, 90) : 60;
      const depthNeeded = Math.max(ruleDepth, op.isSliding ? 0 : (options.doorDepth || 0) - WALL_T / 2) + 4, zones = facts ? facts.clear(op, depthNeeded) : doorClearZones(op, S.walls, depthNeeded);
      if (zones.some(zone => aabbOverlap(box, zone))) return false;
    }
    let blocksWin = op.type === "window" && ((item.h || 0) > op.sill || options.avoidWindows);
    if (blocksWin) {
      let zone = facts ? facts.glass(op, 35) : openingZone(op, 35);
      if (zone && aabbOverlap(box, zone)) return false;
    }
  }

  return overlay || item.type==="_clearFloor" || options.stageRoutes || roomRouteFits(roomPts,[...(options.staged||[]),item]);
}

// Whether a patch of floor (an axis-aligned box) is free to stand in: on the
// finished floor, out of doorways, and clear of furniture and its use zones.
function floorZoneFree(zone, roomPts, options = {}) {
  return canPlace({ type: "_clearFloor", x: (zone.x0 + zone.x1) / 2, z: (zone.z0 + zone.z1) / 2,
    w: zone.x1 - zone.x0, d: zone.z1 - zone.z0, h: 1, rot: 0 }, roomPts, 0, options);
}

function positionCeilingLight(light, room) {
  const bounds = finishedBounds(room.pts), halfX = light.w / 2, halfZ = light.d / 2;
  const cx = (bounds.x0 + bounds.x1) / 2, cz = (bounds.z0 + bounds.z1) / 2;
  light.x = cx;
  light.z = cz;
  if (canPlace(light, room.pts)) return true;
  // If the centre is occupied, try the edges of each obstruction and the
  // finished walls. A narrow available strip may lie between two grid points.
  const xs = new Set([cx, bounds.x0 + halfX, bounds.x1 - halfX]);
  const zs = new Set([cz, bounds.z0 + halfZ, bounds.z1 - halfZ]);
  for (const it of S.items) {
    if (!inRoom(room, it.x, it.z)) continue;
    const box = itemBox(it), gap = CEILING_DROPS[it.type] ? 12 : 0;
    xs.add(box.x0 - halfX - gap); xs.add(box.x1 + halfX + gap);
    zs.add(box.z0 - halfZ - gap); zs.add(box.z1 + halfZ + gap);
  }
  const candidates = [];
  for (const x of xs) for (const z of zs) candidates.push({ x, z, distance: Math.hypot(x - cx, z - cz) });
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates.some(({ x, z }) => {
    light.x = x;
    light.z = z;
    return canPlace(light, room.pts);
  });
}

export { CEILING_DROPS, canPlace, commitGeneratedItem, finishedBounds, floorZoneFree, generatedEnv, positionCeilingLight, prepareRoomWalkGrid, releaseRoom, roomRouteFits };
