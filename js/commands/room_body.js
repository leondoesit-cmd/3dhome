// Finite wall bodies and rectangular room fitting. Graph coordinates enter only at the joins.
import { arcSectorsHitPolygon, wallArcSectors, wallCurveGeom } from "../wall_curves.js";
import { applyDefaultLayers } from "../wall_limits.js";
import { innerOutline } from "../quant/facts.js";
import { roomInteriorCorners } from "../room_summary.js";
import { roomHoleFaces } from "../room_clear_shape.js";
import { rectInsideRoom, rectOverlapsRoom } from "../room_graph.js";
import { wallLayerBands, wallLocationOffset, wallPhase, wallTypeById } from "../wall_types.js";
import { wallLockReason } from "../wall_validation.js";
const ON_LINE = 1e-6; // once corners are fixed, only coincident lines share
const JOIN_DISTANCE = 6; // cm from the wall body, including its ends
// Clockwise edges in plan order. Each key names a coordinate fixed on that side.
const axes = ["z","x","z","x"];
const overlap = (a,b,c,d) => Math.min(Math.max(a,b),Math.max(c,d)) - Math.max(Math.min(a,b),Math.min(c,d));
const keys = ["z0","x1","z1","x0"];
const opposite = i => (i+2)%4;
const innerFace = (body,normal) => body.middle + normal*body.half;

function cornersOf(b) {
  return [{ x: b.x0, z: b.z0 }, { x: b.x1, z: b.z0 }, { x: b.x1, z: b.z1 }, { x: b.x0, z: b.z1 }];
}

/* Straight standing walls along the side from -> to, as stretches measured from
   `from`: [{ id, t0, t1, p0, p1 }] in order. A curved wall only meets the line
   at its ends, and a wall to be demolished will not be there. */
function wallsOnSide(bodies, from, to) {
  const axis = from.x===to.x ? "x" : "z", along = axis==="x" ? "z" : "x";
  const direction = Math.sign(to[along]-from[along]);
  const runs = [];
  for (const {wall,a,b,axis:normalAxis} of bodies.values()) {
    if (axis!==normalAxis || Math.abs(from[axis]-a[axis])>ON_LINE ||
        overlap(from[along],to[along],a[along],b[along])<=ON_LINE) continue;
    const [p,q] = (b[along]-a[along])*direction>0 ? [a,b] : [b,a];
    runs.push({id:wall.id,t0:(p[along]-from[along])*direction,t1:(q[along]-from[along])*direction,
      p0:{x:p.x,z:p.z},p1:{x:q.x,z:q.z}});
  }
  return runs.sort((a,b)=>a.t0-b.t0);
}

// Project the complete layer stack onto the directed normal once. The node
// line and the physical centre can differ even on centre-located legacy walls.
function wallBody(catalog, wall, a, b, curve) {
  const length = Math.hypot(b.x-a.x,b.z-a.z);
  if (!length) return null;
  const nx = (a.z-b.z)/length, nz = (b.x-a.x)/length;
  const copy = {...wall};
  const layers = wallLayerBands(copy,catalog);
  const offset = curve ? 0 : wallLocationOffset(copy,catalog);
  const low = offset + Math.min(...layers.map(layer=>layer.start));
  const high = offset + Math.max(...layers.map(layer=>layer.end));
  if (curve) return {wall,a,b,axis:null,sectors:wallArcSectors(curve,low,high)};
  const half = (high-low)/2, shift = (low+high)/2;
  const axis = Math.abs(a.x-b.x)<1e-6 ? "x" : Math.abs(a.z-b.z)<1e-6 ? "z" : null;
  const normal = axis==="x" ? nx : nz;
  const middle = axis ? a[axis]+normal*shift : null;
  return {wall,a,b,axis,normal,middle,half,shift,nx,nz,length};
}

function standingBodies(state, previous) {
  const catalog = {wallTypes:state.wallTypes,walls:[]};
  const bodies = new Map();
  for (const wall of state.walls) {
    if (wallPhase(wall)==="demolition") continue;
    const geom = wallCurveGeom(wall,state.nodes);
    if (!geom) continue;
    const a = state.nodes[wall.a], b = state.nodes[wall.b];
    const old = previous?.get(wall.id);
    const body = old && old.a===a && old.b===b ? old : wallBody(catalog,wall,a,b,geom.kind==="arc" ? geom : null);
    if (body) bodies.set(wall.id,body);
  }
  return bodies;
}

// Separating axes of a wall rectangle and an axis-aligned rectangle.
// A common boundary has zero area and is allowed.
function intersects(body, rect) {
  if (body.sectors) {
    // The sector helper includes contact within ON_LINE. Test the open
    // rectangle so a tangent to a face is allowed just as for a line.
    const inset = 2*ON_LINE;
    return arcSectorsHitPolygon(body.sectors,cornersOf({
      x0:rect.x0+inset,x1:rect.x1-inset,z0:rect.z0+inset,z1:rect.z1-inset,
    }));
  }
  const {a,b,nx,nz,half,shift,length} = body;
  const dx = (a.x+b.x-rect.x0-rect.x1)/2+nx*shift;
  const dz = (a.z+b.z-rect.z0-rect.z1)/2+nz*shift;
  const hx = (rect.x1-rect.x0)/2, hz = (rect.z1-rect.z0)/2;
  const ax = Math.abs(nx), az = Math.abs(nz);
  return Math.abs(dx)<hx+ax*half+az*length/2-1e-6 &&
    Math.abs(dz)<hz+az*half+ax*length/2-1e-6 &&
    Math.abs(dx*nx+dz*nz)<half+hx*ax+hz*az-1e-6 &&
    Math.abs(dx*nz-dz*nx)<length/2+hx*az+hz*ax-1e-6;
}

function partBounds(body, axis, along, from, to) {
  return {
    [axis+"0"]:body.middle-body.half, [axis+"1"]:body.middle+body.half,
    [along+"0"]:Math.min(from[along],to[along]), [along+"1"]:Math.max(from[along],to[along]),
  };
}

function continuation(host, normal) {
  const {wall,half,shift} = host;
  const direction = normal*host.normal;
  // Re-express the physical offset in the new direction. A legacy centre
  // line with a dimSide alone has no face datum.
  const face = wall.loc==="face" && Math.abs(wall.dimSide)===1 && !wall.coreFace;
  const dimSide = face ? wall.dimSide*direction : 0;
  const datum = face ? (dimSide===1 ? "interior" : "exterior") : String(-shift*direction);
  return {loc:face ? "face" : "center",dimSide,datum,offset:shift*direction,thickness:half*2,thicknessGiven:true};
}

// At a corner the perpendicular wall's band extends past the end of
// the reference line. A click in that band can reach either wall.
function atCorner(bodies, wall, along, start) {
  for (const other of bodies.values()) {
    if (other.axis!==along || ![other.wall.a,other.wall.b].some(n=>n===wall.a || n===wall.b)) continue;
    if (Math.abs(start[along]-other.middle)<=other.half+JOIN_DISTANCE) return true;
  }
  return false;
}

// 1. Locate the reference lines and weld their ends. These candidates are
// only guides. A corner moved onto an endpoint may leave no common span.
function placeCorners(state, bodies, bounds, sides, start, inside) {
  const out = {...bounds}, aligned = new Set(), guides = [];
  const preferred = bodies.get(start.host);
  const horizontal = preferred?.axis==="z";
  const order = horizontal ? [0,2,3,1] : [3,1,0,2];
  for (const i of order) {
    const axis = axes[i], along = axes[(i+1)%4], key = keys[i];
    const own = sides[i].body;
    const near = start[axis] === bounds[key];
    if (!near && inside) continue; // fit measured sides from the resolved near faces
    for (const host of bodies.values()) {
      if (host.axis!==axis) continue;
      const {a,b,wall} = host;
      const run = overlap(out[along+"0"],out[along+"1"],a[along],b[along]);
      const gap = Math.abs(host.middle-own.middle);
      const distance = Math.abs(start[axis]-host.middle)-host.half;
      const touches = near && distance<=JOIN_DISTANCE && (start[along]>=Math.min(a[along],b[along])-JOIN_DISTANCE &&
        start[along]<=Math.max(a[along],b[along])+JOIN_DISTANCE || atCorner(bodies,wall,along,start));
      // A measured start can reach across a small air gap. Two free
      // centre-drawn walls whose backs just touch stay independent.
      const attach = touches &&
        (distance<=ON_LINE || start.host===wall.id ||
          inside || gap<own.half+host.half-ON_LINE || own.shift<0);
      const offBody = Math.abs(bounds[key]-host.middle)-host.half;
      const onBody = offBody < -ON_LINE || offBody<=ON_LINE && (near || Math.abs(own.shift)>ON_LINE);
      if (run<=1e-6 && !attach) continue;
      if (!attach && !onBody && gap>ON_LINE) continue;
      if (aligned.has(key) && Math.abs(out[key]-a[axis])>ON_LINE) continue;
      out[key] = a[axis];
      aligned.add(key);
      guides.push({along,a,b,wall,attach,half:own.half,nearBody:distance>1e-6});
    }
  }
  for (const {along,a,b,wall,attach,half,nearBody} of guides) {
    for (const end of [a[along],b[along]].sort((u,v)=>u-v)) {
      for (const key of [along+"0",along+"1"]) {
        if (aligned.has(key)) continue;
        const near = bounds[key]===start[along];
        if (Math.abs(out[key]-end)>=Math.max(6,half*2)) continue;
        // A proximity join moves the start across the band only. Keep
        // its station along the wall, even near an existing split.
        if (near && nearBody && attach) continue;
        const other = along+(key.endsWith("0")?"1":"0");
        if (inside || (attach && start.host===wall.id)) {
          if (near && !aligned.has(other)) {
            // A typed attachment must retain some of the wall it starts on.
            if (inside && attach && overlap(end,out[other],a[along],b[along])<=1e-6) continue;
            out[other] += end-out[key];
          } else if (!wallLockReason(state,wall)) {
            // A typed corner on the same face can meet the end of a
            // shorter wall. Keep the adjustment for explicit acceptance.
            const endOfRun = !near && inside && attach && Math.abs(bodies.get(wall.id).shift)>=bodies.get(wall.id).half-1e-6 &&
              (end-out[key])*(key.endsWith("0") ? -1 : 1)<0 &&
              Math.abs(start[along]-(end===a[along] ? b[along] : a[along]))<=ON_LINE;
            if (!endOfRun) continue;
          }
        }
        out[key] = end;
        aligned.add(key);
        out.adjustedBy = wall.id;
        if (inside && !near) out.fixedEnd = key;
      }
    }
  }
  return out;
}

// 2. Only positive runs on the final lines can supply a face. Use the
// same runs to cut holes in the proposed wall spans and to draw the ghost.
function sideRuns(state, bodies, out, sides) {
  const points = cornersOf(out);
  return sides.map((side,i)=>{
    const from = points[i], to = points[(i+1)%4], axis = axes[i];
    const original = side.body;
    let body = {...original,middle:from[axis]+original.normal*original.shift};
    const runs = wallsOnSide(bodies,from,to);
    const parts = missingSideParts(state,from,to,runs);
    const bands = runs.map(run=>bodies.get(run.id));
    const hosts = bands.map(host=>host.wall);
    const faces = bands.map(host=>innerFace(host,body.normal));
    if (parts.length && hosts.length) {
      const spec = continuation(bands[0],body.normal);
      body = {...body,middle:bands[0].middle,half:bands[0].half};
      for (const part of parts) Object.assign(part,spec);
    }
    const outer = Math.min(...bands.map(host=>body.normal*host.middle-host.half),
      parts.length ? body.normal*body.middle-body.half : Infinity);
    return {body,parts,hosts,faces,outer:outer*body.normal,face:faces[0] ?? innerFace(body,body.normal)};
  });
}

// Centre entry refers to a particular fragment, while the outside dimension
// describes the whole envelope. Use the same station on the built wall.
function centreAtStart(bands, start, along, fallback) {
  const at = bands.filter(({a,b})=>start[along]>=Math.min(a[along],b[along])-ON_LINE &&
    start[along]<=Math.max(a[along],b[along])+ON_LINE);
  const selected = at.find(b=>b.wall.id===start.host);
  if (selected) return selected.middle;
  if (at.some(b=>Math.abs(b.middle-at[0].middle)>ON_LINE)) return null;
  return at[0]?.middle ?? fallback;
}

export function builtCentreSize(bodies, sides, start) {
  const centres = sides.map(({from,to},i)=>{
    const bands = wallsOnSide(bodies,from,to).map(run=>bodies.get(run.id));
    return centreAtStart(bands,start,axes[(i+1)%4],bands[0]?.middle);
  });
  if (!centres.every(Number.isFinite)) return null;
  return {width:centres[1]-centres[3],depth:centres[2]-centres[0]};
}

// 3. A shared near side fixes the origin of the clear measurement.
// Move only the free opposite line, then resolve the spans again.
function fitInside(state, bodies, out, sides, bounds, start, inside) {
  const spans = sideRuns(state,bodies,out,sides);
  // The draft thickness only locates a provisional endpoint. Measure the
  // selected lines on each resolved side, including a shared far wall.
  const centre = inside?.basis==="center";
  const inset = body => body.shift+(centre ? 0 : body.half);
  // At a closed corner the opposite face determines the available size.
  // Only an open wall end can offer a separate endpoint adjustment.
  if (out.fixedEnd && spans[keys.indexOf(out.fixedEnd)].hosts.length) {
    delete out.fixedEnd;
    delete out.adjustedBy;
  }
  for (const i of [0,1,2,3]) {
    const key = keys[i], axis = axes[i], along = axes[(i+1)%4];
    if (start[axis]!==bounds[key]) continue;
    const {hosts, body, face} = spans[i];
    const host = hosts.find(w=>{
      const a = state.nodes[w.a], b = state.nodes[w.b];
      return start[along]>=Math.min(a[along],b[along])-ON_LINE &&
        start[along]<=Math.max(a[along],b[along])+ON_LINE;
    });
    if (!host && !inside) continue;
    const far = opposite(i), target = keys[far];
    const original = sides[i].body;
    const shift = face-innerFace(original,body.normal);
    const length = inside?.[axis==="x"?"width":"depth"];
    if (out.fixedEnd===target || (!inside && spans[far].hosts.length)) continue;
    if (length != null) {
      const origin = centre ? centreAtStart(hosts.map(w=>bodies.get(w.id)),start,along,body.middle) : face;
      if (origin==null) return {reason:"ROOM_FACE_MISMATCH"};
      const desired = origin+body.normal*length;
      const draft = sides[far].body;
      out[target] = desired-draft.normal*inset(draft);
    } else {
      // A drag along the open span measures from its exposed face. At a
      // corner a free endpoint stays put unless the start itself snapped.
      const atEnd = [host.a,host.b].some(n=>Math.abs(start[along]-state.nodes[n][along])<=ON_LINE);
      if (!atEnd || start.host===host.id || Math.abs(start[axis]-out[key])>ON_LINE ||
          bodies.get(host.id).half!==original.half) out[target] += shift;
    }
  }
  // A measured far face can coincide with the exposed face of a wall whose
  // reference lies well beyond the provisional end of the rectangle.
  let available;
  for (let i=0; i<4; i++) {
    const axis = axes[i], along = axes[(i+1)%4], key = keys[i];
    if (start[axis]===bounds[key] || out.fixedEnd===key || (!inside && spans[i].hosts.length)) continue;
    const draft = sides[i].body;
    const desired = out[key]+draft.normal*inset(draft);
    // Between two standing walls, the second click can land on either
    // surface of the opposite body, even in centre drawing mode.
    const across = !inside && spans[opposite(i)].hosts.length>0;
    const dim = axis==="x" ? "width" : "depth";
    let clearance;
    for (const host of bodies.values()) {
      if (host.axis!==axis || overlap(out[along+"0"],out[along+"1"],host.a[along],host.b[along])<=1e-6) continue;
      const gap = (desired-(centre ? host.middle : innerFace(host,draft.normal)))*draft.normal;
      if (Math.abs(gap)<=ON_LINE || across && Math.abs(bounds[key]-host.middle)<=host.half+ON_LINE) {
        out[key] = host.a[axis];
        clearance = null;
        break;
      }
      const clearGap = gap+(centre ? draft.half-host.half : 0);
      const space = (spans[opposite(i)].face-innerFace(host,draft.normal))*draft.normal;
      if (inside && clearGap>-2*host.half && clearGap<2*draft.half-ON_LINE && space>0)
        clearance = Math.min(clearance ?? Infinity,space);
    }
    if (clearance) (available ??= {})[dim] = clearance;
  }
  return {spans:sideRuns(state,bodies,out,sides),available};
}

// 4. Test only new material, against every standing fragment, including
// the one just outside the shared span. A door occupies the full host band.
function bodyConflict(state, bodies, spans, interior) {
  let conflict;
  for (const host of bodies.values()) {
    if (intersects(host,interior)) conflict = "ROOM_WALL_CROSSED";
    for (const [i,{body,parts}] of spans.entries()) {
      const axis = axes[i], along = axes[(i+1)%4];
      for (const {from,to} of parts) {
        const rect = partBounds(body,axis,along,from,to);
        if (host.axis===axis) {
          if (intersects(host,rect)) conflict ??= "ROOM_WALL_OVERLAP";
          continue;
        }
        if (!host.axis) {
          if (intersects(host,rect)) conflict = "ROOM_WALL_CROSSED";
          continue;
        }
        if (overlap(from[along],to[along],host.middle-host.half,host.middle+host.half)<-1e-6) continue;
        const station = (body.middle-host.a[axis])*Math.sign(host.b[axis]-host.a[axis]);
        if (state.openings?.some(o=>o.wall===host.wall.id &&
            Math.abs(station-o.s)<o.width/2+body.half-1e-6)) return "OPENING_BLOCKED";
        // A perpendicular junction is allowed at an end. A wall passing
        // through the new material away from either end is a crossing.
        if (intersects(host,rect) &&
            overlap(from[along],to[along],host.middle-host.half,host.middle+host.half)>1e-6 &&
            Math.min(from[along],to[along])<host.middle-host.half-1e-6 &&
            Math.max(from[along],to[along])>host.middle+host.half+1e-6 &&
            Math.min(host.a[axis],host.b[axis])<rect[axis+"0"]-1e-6 &&
            Math.max(host.a[axis],host.b[axis])>rect[axis+"1"]+1e-6) conflict = "ROOM_WALL_CROSSED";
      }
    }
  }
  return conflict;
}

// Replacing part of a demolished partition deliberately divides its old
// room. Only a new segment on that partition qualifies as a replacement.
function replacesPartition(state, room, spans) {
  const ids = room.key.split(",");
  return state.walls.some(wall=>{
    if (wallPhase(wall)!=="demolition" || !ids.includes(String(wall.id))) return false;
    const a = state.nodes[wall.a], b = state.nodes[wall.b];
    return spans.some(({parts},i)=>{
      const axis = axes[i], along = axes[(i+1)%4];
      return parts.some(({from,to})=>Math.abs(a[axis]-from[axis])<=ON_LINE &&
        Math.abs(b[axis]-from[axis])<=ON_LINE && overlap(from[along],to[along],a[along],b[along])>1e-6);
    });
  });
}

// The strip left between a new wall's back and the containing wall must
// itself fit a wall. Offer the clear span to the existing face instead.
function narrowRemainder(room,bodies,spans,out,start,bounds) {
  const boundary = new Set(room.key.split(","));
  const extra = {};
  for (const [i,{body,face,parts}] of spans.entries()) {
    if (!parts.length) continue;
    const axis = axes[i], along = axes[(i+1)%4], dim = axis==="x" ? "width" : "depth";
    let nearest = Infinity;
    for (const host of bodies.values()) {
      if (host.axis!==axis || !boundary.has(String(host.wall.id))) continue;
      const gap = (face-innerFace(host,body.normal))*body.normal;
      if (gap<=ON_LINE || gap>=4*body.half-ON_LINE) continue;
      if (parts.some(p=>overlap(p.from[along],p.to[along],host.a[along],host.b[along])>ON_LINE))
        nearest = Math.min(nearest,gap);
    }
    if (!Number.isFinite(nearest)) continue;
    if (start[axis]===bounds[keys[i]]) return {moveStart:true};
    extra[dim] = out[dim]+nearest;
  }
  if (extra.width || extra.depth) return extra;
}

// 5. One outline, set of missing segments and clear dimensions for all callers.
function alignSides(state, bodies, bounds, sides, start, inside, neighbours) {
  const catalog = {wallTypes:state.wallTypes,walls:[]};
  sides = sides.map(side=>({...side}));
  for (const side of sides) {
    const proposed = {...side,wallTypeId:side.type};
    if (wallTypeById(catalog,side.type)?.thickness!==side.thickness)
      applyDefaultLayers(proposed,state,side.thicknessGiven);
    side.body = wallBody(catalog,proposed,side.from,side.to);
    if (!side.body) return {reason:"ROOM_TOO_SMALL"};
  }
  const out = placeCorners(state,bodies,bounds,sides,start,inside);
  const fit = fitInside(state,bodies,out,sides,bounds,start,inside);
  if (fit.reason) return fit;
  const {spans,available} = fit;
  const clear = spans.map(s=>s.face);
  out.width = clear[1]-clear[3];
  out.depth = clear[2]-clear[0];
  if (out.width<20-1e-6 || out.depth<20-1e-6) return {reason:"ROOM_TOO_SMALL"};
  out.outsideWidth = spans[1].outer-spans[3].outer;
  out.outsideDepth = spans[2].outer-spans[0].outer;
  out.corner = {x:clear[start.x===bounds.x0 ? 1 : 3],z:clear[start.z===bounds.z0 ? 2 : 0]};
  out.parts = spans.map(s=>s.parts);
  // An end exactly on a side can look joined while the through wall
  // still has no node there. Only split at a corner of this request.
  out.joins = [];
  for (const [i,point] of cornersOf(out).entries()) {
    for (const [side,other] of [[i,(i+3)%4],[(i+3)%4,i]]) {
      const along = axes[other];
      const host = spans[side].hosts.find(w =>
        (state.nodes[w.a][along]-point[along])*(state.nodes[w.b][along]-point[along]) < 0);
      if (!host) continue;
      const branch = spans[other].hosts.find(w=>[w.a,w.b].some(n=>
        state.nodes[n].x===point.x && state.nodes[n].z===point.z));
      if (!branch) continue;
      const end = [branch.a,branch.b].find(n=>state.nodes[n].x===point.x && state.nodes[n].z===point.z);
      if (end==null || state.nodes[host.a][axes[side]]!==point[axes[side]] ||
          state.nodes[host.b][axes[side]]!==point[axes[side]]) continue;
      const station = Math.abs(state.nodes[host.a][along]-point[along]);
      const band = bodies.get(branch.id);
      const middle = (band.middle-state.nodes[host.a][along])*Math.sign(state.nodes[host.b][along]-state.nodes[host.a][along]);
      if (state.openings?.some(o=>String(o.wall)===String(host.id) &&
          (Math.abs(o.s-middle)<o.width/2+band.half-ON_LINE || Math.abs(o.s-station)<o.width/2-ON_LINE)))
        return {reason:"OPENING_BLOCKED"};
      if (wallLockReason(state,host)) return {reason:"HOST_WALL_LOCKED"};
      out.joins.push({id:host.id,end,station});
    }
  }
  if (!out.joins.length && !out.parts.some(parts=>parts.length)) return {reason:"ROOM_EXISTS"};
  for (const [i,span] of spans.entries()) {
    if (!span.hosts.length) continue;
    if (start[axes[i]]===bounds[keys[i]]) {
      const host = span.hosts.find(w=>w.id===start.host) ?? span.hosts[0];
      if (out.shared==null || host.id===start.host) out.shared = host.id;
    }
    if (!span.parts.length) out.sharedSide = i;
    if (span.faces.some(face=>Math.abs(face-span.face)>0.01) ||
        (span.parts.length && Math.abs(innerFace(span.body,span.body.normal)-span.face)>0.01))
      return {reason:"ROOM_FACE_MISMATCH"};
  }
  const interior = {x0:clear[3],x1:clear[1],z0:clear[0],z1:clear[2]};
  const conflict = bodyConflict(state,bodies,spans,interior);
  if (conflict==="OPENING_BLOCKED") return {reason:conflict};
  // Identify lost floor once for every protection, including a replacement
  // on a demolition line. A room inside an island belongs to that island.
  const affected = neighbours.filter(({room,measurement})=>{
    const polygon = roomInteriorCorners(measurement) ?? innerOutline(state,room).points;
    return rectOverlapsRoom(interior,polygon,0.001) &&
      !roomHoleFaces(state,room).some(hole=>rectInsideRoom(interior,hole,0.001));
  });
  for (const {room} of affected) {
    const meta = state.roomMeta?.[room.key];
    if (meta?.locked || meta?.fixedSize) return {reason:"ROOM_LOCKED"};
  }
  const space = affected.map(({room})=>narrowRemainder(room,bodies,spans,out,start,bounds));
  if (space.some(s=>s?.moveStart)) return {reason:"ROOM_GAP_TOO_SMALL",moveStart:true};
  // A wall can overlap on one axis and leave a thin strip on the other.
  // Combine both adjustments before the command tests the whole rectangle.
  const candidate = {width:out.width,depth:out.depth,...space[0],...available};
  if (available) return {reason:"ROOM_GAP_TOO_SMALL",candidate};
  if (conflict==="ROOM_WALL_CROSSED" || affected.length>1) return {reason:"ROOM_WALL_CROSSED"};
  if (affected.length) {
    const {room,measurement} = affected[0];
    const polygon = roomInteriorCorners(measurement) ?? innerOutline(state,room).points;
    if (!rectInsideRoom(interior,polygon,0.001) && !replacesPartition(state,room,spans))
      return {reason:"ROOM_WALL_CROSSED"};
    if (space[0]) return {reason:"ROOM_GAP_TOO_SMALL",candidate};
    out.divided = room.key;
  }
  return conflict ? {reason:conflict} : out;
}

// Recheck the actual materialized spans, including any new split pieces.
function overlapsBody(first, second) {
  if (first?.axis && second.sectors)
    return intersects(second,partBounds(first,first.axis,first.axis==="x"?"z":"x",first.a,first.b));
  if (!first?.axis || first.axis!==second.axis) return false;
  const along = first.axis==="x" ? "z" : "x";
  return overlap(first.a[along],first.b[along],second.a[along],second.b[along])>1e-6 &&
    Math.abs(first.middle-second.middle)<first.half+second.half-1e-6;
}

/* The parts of the side from -> to that have no wall yet. They end on the
   existing walls' own ends, so the new pieces join them exactly. */
export function missingSideParts(state, from, to, runs = wallsOnSide(standingBodies(state),from,to)) {
  var length = Math.hypot(to.x - from.x, to.z - from.z);
  var parts = [], at = 0, point = from;
  runs.forEach(function (run) {
    if (run.t0 - at > ON_LINE) parts.push({ from: point, to: run.p0 });
    if (run.t1 > at) { at = run.t1; point = run.p1; }
  });
  if (length - at > ON_LINE) parts.push({ from: point, to: to });
  return parts;
}

export { alignSides, cornersOf, overlapsBody, standingBodies, wallsOnSide };
