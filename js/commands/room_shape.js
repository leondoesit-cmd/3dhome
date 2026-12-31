import { canEditPlan } from "../state.js";
import { manuallyLocked } from "../layers.js";
import { guardWallEdit } from "../wall_protection.js";
import {shapePoints,shapeBoundarySignature} from '../room_shapes.js';
import {stampClosedLoop,pointOnSegment,segmentCross} from '../room_graph.js';
import {polygonBooleanArea} from '../polygon_area.js';
import {wallCurveGeom,projectToWall} from '../wall_curves.js';
import {roomPreset} from '../room_presets.js';
const fail=reason=>({ok:false,reason});
export const roomShapeCommand=Object.freeze({
 id:'room.shape',
 prepare(params,env){
  const state=env.state;
  if (manuallyLocked(state,"wall",params.spec)) return fail("ROOM_LOCKED");
  if(!canEditPlan(state)||state.structLocked||state.layers?.structure?.locked)return fail('ROOM_LOCKED');
  const dimensions={width:params.width===undefined?400:params.width,depth:params.depth===undefined?400:params.depth,arm:params.arm===undefined?150:params.arm};
  const points=shapePoints(params.type,{...params,...dimensions});if(!points)return fail('INVALID_SHAPE');
  if(!roomPreset(params.roomType))return fail('INVALID_ROOM_TYPE');
  const rooms=env.services.detectRooms();
  if(rooms.some(r=>polygonBooleanArea([[points],[r.pts]],s=>s[0]&&s[1])>.01))return fail('ROOM_OVERLAPS');
  // Shared geometry is reused unchanged. Reject cuts through hosted objects or
  // constraints until their richer graph adapters can participate in this command.
  for(const wall of state.walls){
   const geometry=wallCurveGeom(wall,state.nodes);
   if(geometry?.kind==='arc'){
    const {center:c,radius:r}=geometry;
    const samples=[geometry.a,geometry.b,...[[r,0],[-r,0],[0,r],[0,-r]].map(([dx,dz])=>projectToWall(wall,c.x+dx,c.z+dz,state.nodes))];
    const margin=(wall.thickness||10)/2+(params.spec?.thickness||10)/2;
    if(Math.min(...samples.map(p=>p.x))-margin<=Math.max(...points.map(p=>p.x))&&Math.max(...samples.map(p=>p.x))+margin>=Math.min(...points.map(p=>p.x))&&
       Math.min(...samples.map(p=>p.z))-margin<=Math.max(...points.map(p=>p.z))&&Math.max(...samples.map(p=>p.z))+margin>=Math.min(...points.map(p=>p.z)))return fail('UNSUPPORTED_SHAPE_NEIGHBOUR');
    continue;
   }
   const a=state.nodes[wall.a],b=state.nodes[wall.b];
   const cuts=points.filter(p=>pointOnSegment(p,a,b,1e-6)?.interior);
   for(let i=0;i<points.length;i++){const hit=segmentCross(points[i],points[(i+1)%points.length],a,b,1e-6);if(hit)cuts.push(hit);}
   if(cuts.length&&(state.wallCons?.length||state.roomCons?.length||state.mep?.nodes?.length||state.mep?.runs?.length||state.items?.some(i=>i.hold)))return fail('SHAPE_CONSTRAINT');
   for(const cut of cuts){const station=Math.hypot(cut.x-a.x,cut.z-a.z);if(state.openings.some(o=>o.wall===wall.id&&Math.abs(o.s-station)<=o.width/2+(params.spec?.thickness||10)/2+1))return fail('SHAPE_OPENING');}
  }
  const spec=params.spec||{thickness:10,height:270};
  if(!(spec.thickness>0&&spec.height>0))return fail('INVALID_SHAPE');
  const trial = guardWallEdit(state,()=>stampClosedLoop(state,points,spec,{tol:1e-6}),"ROOM_LOCKED",{preview:true});
  if (trial?.reason === "ROOM_LOCKED") return trial;
  return {ok:true,plan:{command:'room.shape',params:{type:params.type,points,roomType:params.roomType,name:params.name||'',spec,
   dimensions:params.type==='custom'?{}:dimensions}}};
 },
 apply(plan,env){
  if (manuallyLocked(env.state,"wall",plan.params.spec)) return fail("ROOM_LOCKED");
  const p=plan.params,state=env.state,before=new Map(state.walls.map(w=>[w.id,[w.a,w.b]])),result=stampClosedLoop(state,p.points,p.spec,{tol:1e-6});
  if (!result.ok) return result;
  state.walls.filter(w=>!before.has(w.id)||before.get(w.id)[0]!==w.a||before.get(w.id)[1]!==w.b).forEach(w=>env.services.captureLock?.(w));
  state.roomMeta[result.key]={name:p.name,roomType:p.roomType,shape:{version:1,type:p.type,parameters:p.dimensions,wallIds:result.key.split(','),cornerNodes:result.nodes,signature:shapeBoundarySignature(state,result.key)}};
  return {ok:true,created:result.created.map(id=>({kind:'wall',id})),changed:result.shared.map(id=>({kind:'wall',id})),effects:{dirty3D:true,refreshTree:true,refreshInspector:true}};
 }
});
