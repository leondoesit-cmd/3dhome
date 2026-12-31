import {pointFromRoomFrame,pointToRoomFrame,roomMeasurements} from '../room_summary.js';
import { canEditPlan, allocatePlanId } from "../state.js";
import { roomHoleFaces } from "../room_clear_shape.js";
import { openingCorners } from "../slab_openings.js";
import { polygonsOverlap } from "../placement_resolver.js";
import {insertWallSegment,pointOnSegment,pointInPolygon} from '../room_graph.js';
const PARTITION_THICKNESS=10;
const fail=reason=>({ok:false,reason});
export const roomSplitCommand=Object.freeze({
 id:'room.split',
 prepare(params,env){
  const state=env.state,room=env.services.detectRooms().find(r=>r.key===params.roomKey),m=roomMeasurements(state,room);
  if(!m?.interior)return fail('ROOM_NOT_RECT');
  const meta=state.roomMeta[room.key];
  if(!canEditPlan(state)||state.structLocked||state.layers?.structure?.locked||meta?.locked||meta?.fixedSize)return fail('ROOM_LOCKED');
  const holes=roomHoleFaces(state,room);
  const inside=p=>pointInPolygon(p,room.pts)&&!holes.some(h=>pointInPolygon(p,h)),rWalls=new Set(room.key.split(','));
  if(state.items.some(inside)||(state.mep?.nodes||[]).some(inside)||
     state.wallCons?.some(c=>rWalls.has(String(c.wall)))||state.roomCons?.some(c=>c.room===room.key))return fail('SPLIT_CONTENTS');
  const axis=params.axis==='z'?'z':'x',offset=Number(params.offset),size=axis==='x'?m.interior.width:m.interior.depth;
  if(!Number.isFinite(offset)||offset<20||offset>size-20)return fail('INVALID_SPLIT');
  const half=PARTITION_THICKNESS/2;
  const frame=m.interiorFrame,value=(frame?.bounds||m.interiorBounds)[axis+'0']+offset;
  // The 10 cm partition spans the entire room in this frame. Neither
  // face may enter an island, even when its centre line clears the wall.
  for(const hole of holes){
   const stations=hole.map(p=>pointToRoomFrame(p,frame)[axis]);
   if(Math.min(...stations)<value+half && Math.max(...stations)>value-half)return fail('SPLIT_TOPOLOGY');
  }
  const outline=room.pts.map(p=>pointToRoomFrame(p,frame));
  const xs=outline.map(p=>p.x),zs=outline.map(p=>p.z);
  const {x0,x1,z0,z1}=m.referenceBounds||{x0:Math.min(...xs),x1:Math.max(...xs),z0:Math.min(...zs),z1:Math.max(...zs)};
  const from=pointFromRoomFrame(axis==='x'?{x:value,z:z0}:{x:x0,z:value},frame);
  const to=pointFromRoomFrame(axis==='x'?{x:value,z:z1}:{x:x1,z:value},frame);
  const openings=state.slabOpenings||[];
  const strip=[from,to].flatMap((end,i)=>{
   const local=pointToRoomFrame(end,frame);
   const side=i?half:-half;
   return [side,-side].map(d=>pointFromRoomFrame({...local,[axis]:value+d},frame));
  });
  if(openings.some(o=>o.w>0&&o.d>0&&polygonsOverlap(strip,openingCorners(o),1e-6)))return fail('SPLIT_SLAB_OPENING');
  if(openings.some(inside))return fail('SPLIT_CONTENTS');
  for(const point of [from,to])for(const wall of state.walls){
   const hit=pointOnSegment(point,state.nodes[wall.a],state.nodes[wall.b],1e-6);
   if(!hit)continue;
   const station=Math.hypot(point.x-state.nodes[wall.a].x,point.z-state.nodes[wall.a].z);
   if(state.openings.some(o=>o.wall===wall.id&&Math.abs(o.s-station)<=o.width/2+10))return fail('SPLIT_OPENING');
  }
  return {ok:true,plan:{command:'room.split',params:{roomKey:room.key,from,to,points:room.pts,center:{x:room.cx,z:room.cz},meta:JSON.parse(JSON.stringify(state.roomMeta[room.key]||{}))}}};
 },
 apply(plan,env){
  const state=env.state,p=plan.params,oldWallIds=new Set(state.walls.map(w=>w.id));
  const result=insertWallSegment(state,p.from,p.to,{thickness:PARTITION_THICKNESS,height:270},{tol:1e-6});
  if (result.ok === false) return result;
  const partition=new Set(result.created.map(String));
  const rooms=env.services.detectRooms().filter(room=>room.key.split(',').some(id=>partition.has(id)));
  if(rooms.length!==2)return fail('SPLIT_TOPOLOGY');
  rooms.sort((a,b)=>Number(pointInPolygon(p.center,b.pts))-Number(pointInPolygon(p.center,a.pts)));
  delete state.roomMeta[p.roomKey];
  const primary=p.meta.hid||'r'+allocatePlanId(state),child='r'+allocatePlanId(state);
  rooms.forEach((room,index)=>{state.roomMeta[room.key]={...(index?{}:p.meta),hid:index?child:primary,cx:room.cx,cz:room.cz,
   shape:{version:1,type:'custom',wallIds:room.key.split(',')},relationships:[...(index?[]:p.meta.relationships||[]),{version:1,kind:'split',source:primary,targets:[primary,child]}]};});
  state.walls.filter(w=>!oldWallIds.has(w.id)||p.roomKey.split(',').includes(String(w.id))).forEach(w=>env.services.captureLock?.(w));
  return {ok:true,created:result.created.map(id=>({kind:'wall',id})),changed:rooms.map(r=>({kind:'room',id:r.key})),effects:{dirty3D:true,refreshTree:true,refreshInspector:true}};
 }
});
