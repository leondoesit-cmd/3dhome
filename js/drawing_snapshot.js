import {ownedCores} from './wall_cores.js';
import {wallLayerBands,wallPhase} from "./wall_types.js";
import {S} from './state.js';
import {matchRoomBoundaries} from "./room_identity.js";
import {wallOutline,wallBandOutline,wallPointAt,wallTangentAt,detectRooms,roomName,roomCyclesOf,roomDeclined,pointInPoly,jointContext} from './geometry.js';
import {effectivePhaseView,phaseWallShown,phaseWallDemolish} from './phase_view.js';
import {doorSwingPolys} from './swing_clearance.js';
import {wallInkAll} from './wall_ink.js';
import {openingCorners} from './slab_openings.js';
import {footprint} from './layout_analysis.js';
import {roomMeasurements} from './room_summary.js';
import {FURN,vspec} from './furniture.js';
import {spriteMode} from './plan_sprite_key.js';
import {activeFloorArea,floorAreaForRooms} from './area_snapshot.js';
import {mergedRoomName} from './renovation.js';
import {roomAreaPass} from './room_area.js';

function drawingGeometry(opts,dimensions=false){
 const view=effectivePhaseView(opts?.phase,S.walls);
 const walls=view==='all'?S.walls:S.walls.filter(w=>phaseWallShown(wallPhase(w),view));
 const wallPool=view==='all'?undefined:walls;
 const context=jointContext(null,walls);
 const corners=dimensions?{...context,historic:true}:context;
 const catalog=JSON.parse(JSON.stringify({wallTypes:S.wallTypes||[],walls:[]}));
 const bandsFor=wall=>wallLayerBands(JSON.parse(JSON.stringify(wall)),catalog);
 const byId=new Map(walls.map(w=>[String(w.id),w]));
 const openings=[];
 for(const opening of S.openings){
  const wall=byId.get(String(opening.wall));if(!wall)continue;
  const bands=bandsFor(wall),lo=Math.min(...bands.map(b=>b.start))-.1,hi=Math.max(...bands.map(b=>b.end))+.1;
  const left=[],right=[],steps=wall.geometry?.type==='arc'?16:1;
  for(let i=0;i<=steps;i++){
   const s=opening.s-opening.width/2+opening.width*i/steps,p=wallPointAt(wall,s),n=wallTangentAt(wall,s);
   left.push({x:p.x-n.z*hi,z:p.z+n.x*hi});right.push({x:p.x-n.z*lo,z:p.z+n.x*lo});
  }
  openings.push({opening,poly:[...left,...right.reverse()],swings:doorSwingPolys(opening,walls)});
 }
 const wallPolys=walls.flatMap(w=>(w.geometry?.type==='arc'?[wallOutline(w,undefined,context)]:bandsFor(w).map(b=>{
  const p=wallBandOutline(w,b.start,b.end,undefined,dimensions,corners);
  return p?p.points || [p.a0,p.b0,p.b1,p.a1]:null;
 })).concat(ownedCores(w,undefined,corners).map(core=>core.points))).filter(Boolean);
 const liveRooms=detectRooms();
 let rooms=wallPool?roomCyclesOf(wallPool).filter(room=>!roomDeclined(room.key)):liveRooms;
 const liveKeys=wallPool&&new Set(liveRooms.map(room=>room.key));
 if(view==='new')rooms=rooms.map(room=>liveKeys.has(room.key)?room:
  {...room,displayName:mergedRoomName(room,liveRooms,S.walls,S.roomMeta)});
 if(view==="existing" || view==="demolition"){
  const matches=matchRoomBoundaries(liveRooms,rooms);
  rooms=rooms.map(room=>liveKeys.has(room.key)?room:
   {...room,displayName:roomName(matches.get(room.key))||roomName(room.key)});
 }
 return {view,walls,wallPool,context,wallPolys,openings,swings:openings.flatMap(entry=>entry.swings),rooms,liveKeys};
}

function drawingRoom(room,liveKeys,measure){
 const phaseOnly=liveKeys&&!liveKeys.has(room.key);
 const name=phaseOnly?room.displayName||'':roomName(room.key);
 return {points:room.pts,cx:room.cx,cz:room.cz,name,...measure?.interior,...(phaseOnly?{phaseOnly:true}:{})};
}

export function drawingSnapshot(opts){
 const {wallPolys,openings,swings,rooms,wallPool,liveKeys}=drawingGeometry(opts);
 return {surveyFeatures:JSON.parse(JSON.stringify(S.surveyFeatures||[])),walls:wallPolys,openings:openings.map(entry=>entry.poly),
  swings,voids:(S.slabOpenings||[]).map(openingCorners),items:S.items.map(i=>footprint(i)),
  rooms:rooms.map(room=>drawingRoom(room,liveKeys,roomMeasurements(S,room,wallPool)))};
}

/* What the construction sheet (js/drawing_sheet.js) needs, on top of the
   plain snapshot: each opening's type beside its rectangle, the fixtures a
   builder's plan shows (not ceiling fittings, not the uppers hung above the
   cut), the rooms with their interior size, and the living area. */
export function sheetSnapshot(opts){
 const {view,walls,wallPool,context,wallPolys,openings:entries,swings,rooms:detected,liveKeys}=drawingGeometry(opts,true);
 const openings=entries.map(({opening:o,poly})=>({id:o.id,type:o.type,poly,width:+o.width||0,height:+o.height||0,sill:+o.sill||0}));
 const items=S.items.filter(it=>it.w>0&&it.d>0&&FURN[it.type]&&!FURN[it.type].lamp&&spriteMode(it,{lamp:false})==='sprite')
  .map(it=>({id:it.id,type:it.type,x:it.x,z:it.z,w:it.w,d:it.d,rot:it.rot||0,steps:it.steps,shape:vspec(it).shape,configuration:it.configuration?JSON.parse(JSON.stringify(it.configuration)):undefined}));
 let area=null;
 try{
  const report=wallPool?floorAreaForRooms(detected,wallPool):activeFloorArea();
  if(report.livingAreaUnresolvedByArc)area={m2:null};
  else if(report.indoor!=null&&report.unclassified!=null)area={m2:report.indoor+report.unclassified};
  else area={m2:report.tracedLivingArea};
 }catch(e){area=null;}
 const floors=S.workspace&&Array.isArray(S.workspace.floors)?S.workspace.floors:[];
 const floor=floors.find(f=>f.id===S.workspace.activeFloor)||null;
 // the regional sheet's labels: each room's clear area (m², the reference
 // polygon where walls do not close a clear rectangle), the storey's level in
 // cm and its number counted up from the lowest storey (US room numbers 101…)
 const clearArea=roomAreaPass(S,wallPool);
 const rooms=detected.map(room=>{
  const measure=roomMeasurements(S,room,wallPool);
  let m2=null;
  try{m2=clearArea(room).area;}catch(e){m2=null;}
  return {...drawingRoom(room,liveKeys,measure),key:room.key,clear:measure?.interiorBounds||null,
   ...(measure?.interiorFrame?{clearFrame:measure.interiorFrame}:{}),area:m2??room.area/10000};
 });
 const order=floors.slice().sort((a,b)=>(+a.elevation||0)-(+b.elevation||0));
 const floorNumber=floor?order.indexOf(floor)+1:1;
 return {wallPolys,walls:sheetWalls(walls,detected,view,context),openings,swings,items,rooms,area,floorName:floor?floor.name:'',level:floor?+floor.elevation||0:0,floorNumber};
}

/* The regional sheet's walls (js/drawing_sheet/hatches.js): each wall's
   outline, the pieces of it that are inked (js/wall_ink.js: no line between
   two walls of one material) and its along-wall layer lines, its layer bands
   with their material for the hatch, and whether it is exterior: a point just
   off either face that lies in no room means the wall faces outside. The
   snapshot's wallPolys (the plain sheet and every dimension chain) stay on the
   face meeting points, so no dimension depends on how a corner is built. */
function sheetWalls(walls,rooms,view,context){
 const catalog=JSON.parse(JSON.stringify({wallTypes:S.wallTypes||[],walls:[]}));
 const inks=wallInkAll(walls,{context});
 const inRoom=(x,z)=>rooms.some(r=>r.pts&&pointInPoly(x,z,r.pts));
 return walls.map(w=>{
  let bands=[];try{bands=wallLayerBands(JSON.parse(JSON.stringify(w)),catalog);}catch(e){bands=[];}
  const arc=w.geometry?.type==='arc',outline=wallOutline(w,undefined,context);
  const lo=bands.length?Math.min(...bands.map(b=>b.start)):-(w.thickness||10)/2,hi=bands.length?Math.max(...bands.map(b=>b.end)):(w.thickness||10)/2;
  const na=S.nodes[w.a],nb=S.nodes[w.b],len=na&&nb?Math.hypot(nb.x-na.x,nb.z-na.z):0;
  let exterior=true;
  if(len>0){const p=wallPointAt(w,len/2),t=wallTangentAt(w,len/2),nx=-t.z,nz=t.x,a=hi+20,b=lo-20;exterior=!(inRoom(p.x+nx*a,p.z+nz*a)&&inRoom(p.x+nx*b,p.z+nz*b));}
  const main=bands.find(b=>b.main)||bands[0]||{};
  const polys=arc||!bands.length?[{poly:outline,material:main.material||'generic-masonry',role:main.role,structural:main.structural}]
   :bands.map(b=>{
     const q=wallBandOutline(w,b.start,b.end,undefined,false,context);
     return q?{poly:q.points || [q.a0,q.b0,q.b1,q.a1],material:b.material,role:b.role,structural:b.structural}:null;
   }).filter(Boolean);
  if(polys.length)for(const core of ownedCores(w,undefined,context))
   polys.push({poly:core.points,material:main.material||'generic-masonry',role:main.role,structural:main.structural});
  const ink=inks.get(w),inked=ink&&!ink.arc;
  const phase=wallPhase(w);
  return {id:w.id,outline:outline&&outline.length>2?outline:null,exterior,bands:polys.filter(b=>b.poly&&b.poly.length>2),ink:inked?ink.paths:null,layerLines:inked?ink.layers:null,phase,demolish:phaseWallDemolish(phase,view)};
 });
}
