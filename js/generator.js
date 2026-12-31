import {generationPlan} from "./generation_layout.js";
import { hangDoors } from "./generator/doors.js";
import { sampleRoomNames } from "./generator/room_names.js";
import { floorFor } from "./generator/frame.js";
import { furnishDetectedRoom } from "./generator/furnish.js";
import { generatedChangePermission } from "./redesign.js";
import { roomTypeOf } from "./room_types.js";
import {roomMeasurements} from './room_summary.js';
import {assignChecklistRoom} from './planning_guide.js';
import { S, WALL_T, WALL_H, startReplacementIds } from "./state.js";
import { setWallKind } from "./wall_curves.js";
import { detectRooms, wallGeom, pointInPoly } from "./geometry.js";
import { wallDrawCommand, openingPlaceCommand, executeCommand } from "./commands/index.js";
import { autoInfrastructure } from "./mep_auto.js";
import { registeredMEPProfile } from "./mep_profile.js";
import { HABITABLE } from "./apartment_rules.js";
import { generatedEnv } from "./generator/place.js";

function clearScene() {
  startReplacementIds();
  S.nodes = [];
  S.walls = [];
  S.openings = [];
  S.items = [];
  S.roomMeta = {};
  S.acceptedAngles = {};
}

// Replacement cannot leave document objects referring to discarded geometry.
import { hasWallProtection } from "./wall_protection.js";

function replacementBlocked(state, replaceInfrastructure) {
  var mepEntries = [].concat(state.mep?.nodes || [], state.mep?.runs || [], state.mep?.edges || []);
  var protectedMEP = mepEntries.some(function(entry) { return !entry.generated; });
  return !!(state.structLocked || state.layers?.structure?.locked ||
    hasWallProtection(state) || state.items.some(i => i.locked) ||
    state.wallCons?.length || state.roomCons?.length || state.slabOpenings?.length ||
    state.markers?.length || (!replaceInfrastructure && protectedMEP));
}

const OUTDOOR = new Set(["balcony", "serviceBalcony", "terrace"]);

export function buildLayout(layout, replace, replaceInfrastructure) {
  const permission = generatedChangePermission(S, "document.generate_apartment", { replace });
  if (!permission.ok) throw new Error(permission.reason);
  if (replace && replacementBlocked(S, replaceInfrastructure)) throw new Error('PROTECTED_STRUCTURE');
  if (replace) {
    clearScene();
  }
  
  let nodeOffset = S.nodes.length;
  // Build rooms by drawing their 4 walls. This might create duplicate walls,
  // so we will merge nodes and remove duplicate walls.
  let tempNodes = [];
  let tempWalls = [];
  
  layout.rooms.forEach(r => {
    let n0 = tempNodes.length + nodeOffset;
    tempNodes.push({x: r.x0, z: r.z0});
    tempNodes.push({x: r.x1, z: r.z0});
    tempNodes.push({x: r.x1, z: r.z1});
    tempNodes.push({x: r.x0, z: r.z1});
    
    tempWalls.push({ a: n0, b: n0+1, room: r.name });
    tempWalls.push({ a: n0+1, b: n0+2, room: r.name });
    tempWalls.push({ a: n0+2, b: n0+3, room: r.name });
    tempWalls.push({ a: n0+3, b: n0, room: r.name });
  });

  // Weld nodes with existing nodes as well
  let finalNodes = S.nodes.slice();
  let remap = {};
  tempNodes.forEach((tn, i) => {
    let found = -1;
    for (let j=0; j<finalNodes.length; j++) {
      if (Math.abs(finalNodes[j].x - tn.x) < 2 && Math.abs(finalNodes[j].z - tn.z) < 2) {
        found = j; break;
      }
    }
    if (found === -1) {
      found = finalNodes.length;
      finalNodes.push({x: tn.x, z: tn.z});
    }
    remap[i + nodeOffset] = found;
  });

  S.nodes = finalNodes;

  // Add walls, avoid duplicates
  let finalWalls = S.walls.slice();
  let seenWalls = {}; // "a_b" or "b_a"
  finalWalls.forEach(w => {
    seenWalls[w.a + "_" + w.b] = true;
    seenWalls[w.b + "_" + w.a] = true;
  });
  
  // Split wall segments at any node that lies on their interior, so that
  // adjacent rooms sharing part of a wall produce a proper planar graph
  // (detectRooms traces half-edge faces and needs walls split at junctions).
  function splitAtNodes(a, b) {
    let A = finalNodes[a], B = finalNodes[b];
    for (let j = 0; j < finalNodes.length; j++) {
      if (j === a || j === b) continue;
      let P = finalNodes[j];
      let dx = B.x - A.x, dz = B.z - A.z;
      let L2 = dx*dx + dz*dz;
      if (L2 < 1) continue;
      let t = ((P.x - A.x)*dx + (P.z - A.z)*dz) / L2;
      if (t <= 0.001 || t >= 0.999) continue;
      let px = A.x + t*dx, pz = A.z + t*dz;
      if (Math.abs(px - P.x) < 2 && Math.abs(pz - P.z) < 2) {
        return splitAtNodes(a, j).concat(splitAtNodes(j, b));
      }
    }
    return [[a, b]];
  }

  tempWalls.forEach(tw => {
    let a = remap[tw.a];
    let b = remap[tw.b];
    if (a === b) return;
    splitAtNodes(a, b).forEach(seg => {
      let k1 = seg[0] + "_" + seg[1];
      let k2 = seg[1] + "_" + seg[0];
      if (!seenWalls[k1] && !seenWalls[k2]) {
        seenWalls[k1] = true;
        var wallResult = executeCommand(wallDrawCommand, {
          from: finalNodes[seg[0]], to: finalNodes[seg[1]], thickness: WALL_T, height: WALL_H,
        }, generatedEnv(), { history: false });
        if (!wallResult.ok) throw new Error(wallResult.reason || "GENERATED_WALL_FAILED");
        finalWalls = S.walls.slice();
      }
    });
  });

  // Let the geometry engine detect rooms
  let detected = detectRooms();
  detected.forEach(dr => {
    // find which layout room it matches by center
    let match = layout.rooms.find(lr => {
      let cx = (lr.x0 + lr.x1)/2;
      let cz = (lr.z0 + lr.z1)/2;
      return pointInPoly(cx, cz, dr.pts);
    });
    if (match) {
      S.roomMeta[dr.key] = { name: match.name, roomType: roomTypeOf(match), floor: match.floor };
      if (match.sampleName) S.roomMeta[dr.key].sampleName = { ...match.sampleName };
    }
  });

  function rectContainsPoint(r, x, z, eps = 5) {
    return x >= r.x0 - eps && x <= r.x1 + eps && z >= r.z0 - eps && z <= r.z1 + eps;
  }

  function wallTouchesRoom(w, r) {
    let g = wallGeom(w);
    let cx = (g.a.x + g.b.x) / 2;
    let cz = (g.a.z + g.b.z) / 2;
    return rectContainsPoint(r, cx, cz);
  }

  function isExteriorWall(w, room) {
    if (!wallTouchesRoom(w, room)) return false;
    let g = wallGeom(w);
    let cx = (g.a.x + g.b.x) / 2;
    let cz = (g.a.z + g.b.z) / 2;
    return !layout.rooms.some(other => other !== room && !OUTDOOR.has(other.roomType) && rectContainsPoint(other, cx, cz));
  }

  function requestedSide(w, room, side) {
    if (!side) return true;
    let g = wallGeom(w);
    let cx = (g.a.x + g.b.x) / 2;
    let cz = (g.a.z + g.b.z) / 2;
    if (side === "top") return Math.abs(cz - room.z0) < 5;
    if (side === "bottom") return Math.abs(cz - room.z1) < 5;
    if (side === "left") return Math.abs(cx - room.x0) < 5;
    if (side === "right") return Math.abs(cx - room.x1) < 5;
    return true;
  }

  // Find the widest clean span on a wall. Openings need a little solid wall
  // at the corners and between one another; centering in the best span also
  // keeps doors away from awkward corner collisions.
  function freeOpeningSpot(w, width, edge = 18, gap = 18, preferredS = null) {
    let L = wallGeom(w).L;
    let spans = [{ a: edge, b: L - edge }];
    S.openings.filter(o => o.wall === w.id).forEach(o => {
      let cutA = o.s - o.width / 2 - gap;
      let cutB = o.s + o.width / 2 + gap;
      let next = [];
      spans.forEach(sp => {
        if (cutB <= sp.a || cutA >= sp.b) next.push(sp);
        else {
          if (cutA > sp.a) next.push({ a: sp.a, b: cutA });
          if (cutB < sp.b) next.push({ a: cutB, b: sp.b });
        }
      });
      spans = next;
    });
    spans = spans.filter(sp => sp.b - sp.a >= width);
    if (!spans.length) return null;
    if (preferredS != null) {
      let spots = spans.map(sp => {
        let s = Math.max(sp.a + width / 2, Math.min(sp.b - width / 2, preferredS));
        return { s, span: sp.b - sp.a, delta: Math.abs(s - preferredS) };
      }).sort((a, b) => a.delta - b.delta || b.span - a.span);
      return spots[0];
    }
    spans.sort((a, b) => (b.b - b.a) - (a.b - a.a));
    return { s: (spans[0].a + spans[0].b) / 2, span: spans[0].b - spans[0].a, delta: 0 };
  }

  // A planned opening names the point it stands at. Measured along each wall,
  // a point past the wall's end asks for a spot beyond it, so the wall that
  // really holds the point wins.
  function stationOf(w, at) {
    let g = wallGeom(w);
    return (at.x - g.a.x) * g.ux + (at.z - g.a.z) * g.uz;
  }

  function addOpeningOnCandidates(candidates, spec) {
    let viable = candidates.map(w => {
      let spot = freeOpeningSpot(w, spec.width, spec.edge, spec.gap, spec.at ? stationOf(w, spec.at) : spec.preferredS);
      return spot && { w, spot, L: wallGeom(w).L };
    }).filter(Boolean).sort((a, b) => a.spot.delta - b.spot.delta || b.spot.span - a.spot.span || b.L - a.L);
    if (!viable.length) return null;
    let best = viable[0];
    let result = executeCommand(openingPlaceCommand, {
      wallId: best.w.id, type: spec.type, s: best.spot.s,
      width: spec.width, height: spec.height, sill: spec.sill || 0,
    }, generatedEnv(), { history: false });
    if (!result.ok) return null;
    let created = result.created.find(entry => entry.kind === "opening");
    return created && S.openings.find(opening => opening.id === created.id) || null;
  }

  // Add doors
  let frontDoor = null;
  layout.doors.forEach(d => {
    if (d.from === "Outside") {
       let rTo = layout.rooms.find(r => r.name === d.to);
       if(rTo) {
         let candidates = S.walls.filter(w => isExteriorWall(w, rTo) && requestedSide(w, rTo, d.wall));
         const entrance = addOpeningOnCandidates(candidates, { type: "door", width: d.width, height: 205, edge: d.at ? 12 : 20, gap: 20, at: d.at });
         if (entrance && frontDoor == null) frontDoor = entrance.id;
       }
       return;
    }

    let rFrom = layout.rooms.find(r => r.name === d.from);
    let rTo = layout.rooms.find(r => r.name === d.to);
    if (rFrom && rTo) {
      let candidates = S.walls.filter(w => {
         let g = wallGeom(w);
         let cx = (g.a.x + g.b.x)/2;
         let cz = (g.a.z + g.b.z)/2;
         return rectContainsPoint(rFrom, cx, cz) && rectContainsPoint(rTo, cx, cz);
      });
      const placed = addOpeningOnCandidates(candidates, {
        type: d.isPassage ? "passage" : "door", width: d.width, height: d.isPassage && d.width >= 160 ? 235 : d.isSliding ? 215 : 205, edge: 12, gap: 12, preferredS: d.s, at: d.at
      });
      if (placed && d.isSliding) { placed.isSliding = true; placed.mat = "glass"; }
    }
  });

  // Outdoor rooms stand behind a railing, except along the building itself.
  const outdoor = layout.rooms.filter(r => OUTDOOR.has(r.roomType));
  if (outdoor.length) S.walls.forEach(w => {
    if (!outdoor.some(r => wallTouchesRoom(w, r))) return;
    const g = wallGeom(w), cx = (g.a.x + g.b.x) / 2, cz = (g.a.z + g.b.z) / 2;
    if (!layout.rooms.some(r => !OUTDOOR.has(r.roomType) && rectContainsPoint(r, cx, cz))) { setWallKind(w, "railing"); w.railingHeight = 105; }
  });

  // Add windows. Habitable rooms get glazing of at least a tenth of their
  // floor area: the layout's window is widened up to a sensible single-pane
  // limit, and a second (or third) window is added when one is not enough.
  layout.windows.forEach(win => {
    let rM = layout.rooms.find(r => r.name === win.room);
    if (!rM) return;
    let candidates = S.walls.filter(w => isExteriorWall(w, rM));
    let floorArea = (rM.x1 - rM.x0 - WALL_T) * (rM.z1 - rM.z0 - WALL_T);
    let need = HABITABLE.has(roomTypeOf(rM)) ? floorArea * 0.1 : 0;
    let maxWidth = Math.max(win.width, win.height >= 180 ? 260 : 200);
    let glazed = 0;
    // glass over a sliding door to the balcony counts as daylight too
    for (let n = 0; n < 3 && (n === 0 || glazed < need); n++) {
      let wanted = Math.min(maxWidth, Math.max(n === 0 ? win.width : 80, Math.ceil((need - glazed) / win.height / 10) * 10));
      let placed = null;
      for (let width = wanted; !placed && width >= Math.min(win.width, 60); width -= 20)
        placed = addOpeningOnCandidates(candidates, { type: "window", width, height: win.height, sill: win.sill, edge: 25, gap: 40 });
      if (!placed) break;
      glazed += placed.width * placed.height;
    }
  });
  return frontDoor;
}

function applyApartmentLayout(layout, replace, furnish = true, replaceInfrastructure = false, seed = 1) {
  const firstOpening = replace ? 0 : S.openings.length;
  const frontDoor = buildLayout(layout, replace, replaceInfrastructure);
  const warnings = [];
  if (!furnish) return warnings;

  const firstNewItem = S.items.length;
  let detected = detectRooms();
  const rectOf = dr => layout.rooms.find(r => pointInPoly((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, dr.pts));
  const has = (...types) => layout.rooms.filter(r => types.includes(r.roomType)).length;
  const front = S.openings.find(o => o.id === frontDoor);
  detected.forEach((dr, index) => {
    // In append mode, furnish only the apartment that was just added. Existing
    // rooms must remain exactly as the user arranged them.
    const rect = rectOf(dr), meta = S.roomMeta[dr.key];
    if (!rect || !meta) return;
    if (layout.style) meta.floor = floorFor(layout.style, meta.roomType, meta.floor);
    const isEntrance = !!front && dr.key.split(",").includes(String(front.wall));
    const made = furnishDetectedRoom(dr, meta, { style: layout.style, name: rect.name, seed: seed * 17 + index, studio: !!rect.sleeps, frame: {
      isEntrance, frontDoorId: isEntrance ? front.id : null, hasDiningRoom: has("dining") > 0, homeHasShower: has("bathroom", "ensuite") > 1,
      suiteCloset: rect.roomType === "masterBedroom" && has("closet") > 0,
    } });
    if (!rect.sleeps && ["living","livingKitchen"].includes(meta.roomType) && !made?.items.some(it=>it.type==="tv")) {
      warnings.push({room:meta.name,reason:made?.refused.includes("tv") ? "tv_refused" : "tv_missing"});
    }
  });
  hangDoors(new Set(S.openings.slice(firstOpening).map(o => o.id)));
  // keep-clear zones only steer this run; they are stale the moment the user
  // moves a bed, so they are not saved with the document
  S.items.slice(firstNewItem).forEach(it => { delete it.keepClear; });
  return warnings;
}

// The plan refers to rooms by name, so names change together everywhere.
function renameRooms(layout, names) {
  const to = name => typeof names[name] === "string" && names[name] || name;
  if (new Set(layout.rooms.map(r => to(r.name))).size < layout.rooms.length) return;
  layout.rooms.forEach(r => { r.roomType = roomTypeOf(r) || r.roomType; r.name = to(r.name); }); // the kind is read from the plan's own name
  layout.doors.forEach(d => { d.from = to(d.from); d.to = to(d.to); });
  layout.windows.forEach(w => { w.room = to(w.room); });
}

export const apartmentGenerateCommand = Object.freeze({
  id: "document.generate_apartment",
  failureCodes: Object.freeze(["INVALID_GENERATOR_SIZE", "INVALID_GENERATOR_ENVIRONMENT", "PROTECTED_STRUCTURE", "UNKNOWN_MEP_PROFILE"]),
  prepare: function(params, env) {
    params = params || {};
    var size = params.size == null ? "large" : String(params.size);
    if (["small", "large", "random", "showcase"].indexOf(size) === -1)
      return { ok: false, reason: "INVALID_GENERATOR_SIZE" };
    if (!env || env.state !== S) return { ok: false, reason: "INVALID_GENERATOR_ENVIRONMENT" };
    var requestedProfile = params.profileId == null ? "generic-residential" : params.profileId;
    if (params.infrastructure !== false && !registeredMEPProfile(requestedProfile))
      return { ok: false, reason: "UNKNOWN_MEP_PROFILE" };
    var replace = params.replace !== false;
    if (replace && replacementBlocked(S, !!params.replaceInfrastructure)) return { ok: false, reason: 'PROTECTED_STRUCTURE' };
    var permission = generatedChangePermission(S, "document.generate_apartment", { replace });
    if (!permission.ok) return permission;
    var seed = params.seed == null ? 1 : Number(params.seed);
    if (!Number.isFinite(seed)) return { ok: false, reason: "INVALID_GENERATOR_SIZE" };
    var layout;
    try { layout = generationPlan(size, replace, env.state, seed, params); }
    catch(error) { return {ok:false,reason:'INVALID_GENERATOR_SIZE',message:error.message}; }
    if (params.roomNames) renameRooms(layout, params.roomNames === "app" ? sampleRoomNames(layout) : params.roomNames);
    if(params.openings===false){layout.doors=[];layout.windows=[];}
    var version = env.version && typeof env.version.current === "function" ? env.version.current() : null;
    return { ok: true, plan: {
      command: "document.generate_apartment",
      expectedVersion: version,
      params: { size: size, replace: replace, replaceInfrastructure: !!params.replaceInfrastructure,
        infrastructure: params.infrastructure !== false, profileId: requestedProfile,
        seed: seed, furnish: params.furnish !== false, exactRooms:!!params.requirements?.length,
        layout: layout },
    } };
  },
  preview: function(plan) {
    var layout = plan && plan.params && plan.params.layout;
    if (!layout) return null;
    return { kind: "document", operation: "generate-apartment",
      bounds: { x0: 0, z0: 0, x1: layout.w, z1: layout.d },
      roomCount: layout.rooms.length, replace: plan.params.replace };
  },
  apply: function(plan, env) {
    const permission = generatedChangePermission(S, "document.generate_apartment", plan.params);
    if (!permission.ok) return permission;
    if (!env || env.state !== S) return { ok: false, reason: "INVALID_GENERATOR_ENVIRONMENT" };
    if (plan.params.infrastructure && !registeredMEPProfile(plan.params.profileId))
      return { ok: false, reason: "UNKNOWN_MEP_PROFILE" };
    if (plan.params.replace && replacementBlocked(S, plan.params.replaceInfrastructure)) return { ok: false, reason: 'PROTECTED_STRUCTURE' };
    var before = {
      walls: new Set(S.walls.map(function(w) { return String(w.id); })),
      openings: new Set(S.openings.map(function(o) { return String(o.id); })),
      items: new Set(S.items.map(function(item) { return String(item.id); })),
      mepNodes: new Set((S.mep?.nodes || []).map(function(n) { return String(n.id); })),
      mepRuns: new Set((S.mep?.runs || []).map(function(r) { return String(r.id); })),
    };
    const warnings = applyApartmentLayout(plan.params.layout, plan.params.replace, plan.params.furnish, plan.params.replaceInfrastructure, plan.params.seed);
    var mepResult = null;
    if (plan.params.infrastructure) {
      var generatedRooms = detectRooms().filter(function(room) {
        return plan.params.layout.rooms.some(function(requested) {
          return pointInPoly((requested.x0 + requested.x1) / 2, (requested.z0 + requested.z1) / 2, room.pts);
        });
      });
      mepResult = autoInfrastructure({ rooms: generatedRooms, replace: plan.params.replace,
        profileId: plan.params.profileId });
      if (!mepResult.ok) return { ok: false, reason: "INFRASTRUCTURE_GENERATION_FAILED" };
    }
    if(plan.params.exactRooms){
      const rooms=detectRooms();
      for(const requested of plan.params.layout.rooms){
        const room=rooms.find(r=>pointInPoly((requested.x0+requested.x1)/2,(requested.z0+requested.z1)/2,r.pts)),measurement=roomMeasurements(S,room)?.interior;
        if(!measurement||Math.abs(measurement.width-(requested.x1-requested.x0-WALL_T))>1e-5||Math.abs(measurement.depth-(requested.z1-requested.z0-WALL_T))>1e-5)return {ok:false,reason:'INVALID_GENERATOR_SIZE'};
        if(requested.checklistId){const assigned=assignChecklistRoom(S,requested.checklistId,room.key);if(!assigned.ok)return assigned;}
      }
    }
    var created = [];
    S.walls.forEach(function(w) { if (!before.walls.has(String(w.id))) created.push({ kind: "wall", id: w.id }); });
    S.openings.forEach(function(o) { if (!before.openings.has(String(o.id))) created.push({ kind: "opening", id: o.id }); });
    S.items.forEach(function(item) { if (!before.items.has(String(item.id))) created.push({ kind: "item", id: item.id }); });
    (S.mep?.nodes || []).forEach(function(n) { if (!before.mepNodes.has(String(n.id))) created.push({ kind: "mepNode", id: n.id }); });
    (S.mep?.runs || []).forEach(function(r) { if (!before.mepRuns.has(String(r.id))) created.push({ kind: "mepRun", id: r.id }); });
    return { ok: true, warnings, created: created, changed: [], effects: {
      dirty3D: true, refreshTree: true, refreshInspector: true,
      events: [{ type: "planner-apartment-generated", mep: mepResult }],
    }, diagnostics: mepResult };
  },
});

export function generateApartment(size = "large", replace = true, opts = {}) {
  return executeCommand(apartmentGenerateCommand, {
    size: size, replace: replace, replaceInfrastructure: replace, infrastructure: opts.infrastructure !== false,
    ...(opts.roomNames && { roomNames: opts.roomNames }),
    seed: size === "random" ? Math.floor(Math.random() * 0xffffffff) : 1,
  }, generatedEnv(), { history: false });
}
