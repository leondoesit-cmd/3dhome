import { boundaryWallIds } from "./geometry/room_boundary.js";
import {polygonAreaWithin,polygonDifferenceArea} from './polygon_area.js';
import {roomTypeOf} from './room_types.js';

// Geometry is supplied by the same wall-band service used by the renderer.
// This pure calculation also runs against an immutable analysis snapshot.
export function projectAreaReport({rooms,wallSolids,voids=[],apertures=[],metadata={},unresolved=false,unresolvedRoomKeys=new Set(),arcRoomKeys=unresolvedRoomKeys}){
 const polygons=[...rooms.flatMap(r=>[r.pts,...(r.holes||[])]),...wallSolids.map(w=>w.points),...voids,...apertures];
 unresolved ||= polygons.some(p=>!Array.isArray(p)||p.length<3||p.some(v=>!Number.isFinite(v.x)||!Number.isFinite(v.z)));
 const outdoor=room=>['balcony','terrace','serviceBalcony'].includes(roomTypeOf(metadata[room.key]));
 const typed=room=>!!roomTypeOf(metadata[room.key]);
 const clear=group=>{
   const rings=group.filter(r=>r.holes?.length);
   const shells=rings.flatMap(r=>[[r.pts],r.holes]);
   const plain=group.filter(r=>!r.holes?.length).map(r=>r.pts);
   return polygonAreaWithin([group.map(r=>r.pts),wallSolids.map(w=>w.points),voids,apertures,plain,...shells],
     s=>s[0]&&!s[2]&&(!s[1]||s[3])&&(s[4]||rings.some((_,i)=>s[5+2*i]&&!s[6+2*i])));
 }
 const roomUnresolved=room=>unresolved||unresolvedRoomKeys.has(room.key);
 const groupUnresolved=group=>unresolved||group.some(roomUnresolved);
 const groupArea=group=>groupUnresolved(group)?null:clear(group)/10000;
 const entries=rooms.map(room=>({key:room.key,type:roomTypeOf(metadata[room.key]),area:roomUnresolved(room)?null:clear([room])/10000}));
 const indoorRooms=rooms.filter(r=>typed(r)&&!outdoor(r));
 const outdoorRooms=rooms.filter(outdoor),unknownRooms=rooms.filter(r=>!typed(r));
 const boundaries=new Map(rooms.map(r=>[r.key,boundaryWallIds(r)]));
 const indoorIds=new Set(indoorRooms.flatMap(r=>boundaries.get(r.key)));
 const solids=wallSolids.filter(w=>indoorIds.has(String(w.id))).map(w=>w.points);
 const rings=indoorRooms.filter(r=>r.holes?.length);
 const plain=indoorRooms.filter(r=>!r.holes?.length).map(r=>r.pts);
 // Union each indoor shell separately, then restore its enclosing walls.
 const footprint=groupUnresolved(indoorRooms)?null:(rings.length
   ? polygonAreaWithin([[...indoorRooms.map(r=>r.pts),...solids],voids,[...plain,...solids],...rings.flatMap(r=>[[r.pts],r.holes])],
     s=>s[0]&&!s[1]&&(s[2]||rings.some((_,i)=>s[3+2*i]&&!s[4+2*i])))
   : polygonDifferenceArea([...plain,...solids],voids))/10000;
 const components=[];const remaining=new Set(rooms.map(r=>r.key));
 while(remaining.size){
  const pending=[remaining.values().next().value],group=[];
  while(pending.length){
   const key=pending.pop();if(!remaining.delete(key))continue;group.push(key);
   const ids=new Set(boundaries.get(key));
   for(const other of remaining)if(boundaries.get(other).some(id=>ids.has(id)))pending.push(other);
  }
  components.push(group);
 }
 const unresolvedCount=entries.filter(entry=>entry.area===null).length;
 const living=rooms.filter(r=>!outdoor(r));
 const fallback={};
 // A traced total follows the same classification as the clear total. Each
 // immediate island has its own trace, even if it is excluded as outdoor.
 if(living.some(room=>arcRoomKeys.has(room.key)))fallback.livingAreaUnresolvedByArc=true;
 else if(groupUnresolved(living)){
  fallback.tracedLivingArea=0;
  for(const room of living){
   const cuts=[...(room.holes||[]),...voids];
   const area=cuts.length?polygonDifferenceArea([room.pts],cuts):room.area;
   if(!Number.isFinite(area)){fallback.tracedLivingArea=null;break;}
   fallback.tracedLivingArea+=area/10000;
  }
 }
 return {entries,indoor:groupArea(indoorRooms),outdoor:groupArea(outdoorRooms),unclassified:groupArea(unknownRooms),
  footprint,unresolved:unresolvedCount,components,
  measurable:rooms.length>0&&!unresolvedCount&&!unknownRooms.length&&components.length===1,
  ...fallback};
}
