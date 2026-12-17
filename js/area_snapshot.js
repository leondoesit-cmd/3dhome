import {S} from './state.js';
import {detectRooms,jointContext,wallBandOutline,wallGeom} from './geometry.js';
import {wallLayerBands} from './wall_types.js';
import {normalizeWallKind} from './wall_curves.js';
import {openingCorners} from './slab_openings.js';
import {projectAreaReport} from './project_area.js';

// Wall textures and room floors are data: URLs inside the plan (w.tex,
// roomMeta floorTex), often megabytes; no area reads them, so neither the key
// nor the per-wall copy carries them (as js/room_summary.js does).
function withoutImages(key,value){
 return typeof value==='string'&&value.startsWith('data:')?undefined:value;
}
let signature="", cached=null;
export function activeFloorArea(){
 const key=JSON.stringify([S.nodes,S.walls,S.wallTypes,S.openings,S.slabOpenings,S.roomMeta],withoutImages);
 if(key===signature&&cached)return cached;
 const report=floorAreaForRooms(detectRooms());
 signature=key;cached=report;return report;
}

/* `wallPool` (a renovation view's walls, js/phase_view.js) gives the area of
   that view. Two rules keep it honest: every wall is normalized BEFORE the
   joint context is built, so outlines and joins see the same layer-derived
   thickness; and room metadata (room type decides living vs. terrace area)
   applies only to rooms that also exist in the live plan; a room that exists
   only in this view must not inherit a stale type through a reused key. */
export function floorAreaForRooms(rooms, wallPool){
 const catalog=JSON.parse(JSON.stringify({wallTypes:S.wallTypes||[],walls:[]}));
 const copies=(wallPool||S.walls).map(original=>{const wall=JSON.parse(JSON.stringify(original,withoutImages));return {wall,bands:wallLayerBands(wall,catalog)};});
 const context=wallPool&&jointContext(null,copies.map(c=>c.wall));
 const live=wallPool&&new Set(detectRooms().map(r=>r.key));
 const metadata=wallPool?Object.fromEntries(Object.entries(S.roomMeta||{}).filter(([key])=>live.has(key))):S.roomMeta;
 const wallSolids=[],apertures=[];let unresolved=false;
 for(const {wall,bands} of copies){
  const model=wall,geom=wallGeom(model);
  if(!geom||geom.kind==='arc'||['roomDivider','railing','half'].includes(normalizeWallKind(wall))||(!wallPool&&['demolition','demolish'].includes(wall.phase))){unresolved=true;continue;}
  for(const band of bands){
   const outline=wallBandOutline(model,band.start,band.end,undefined,false,context);
   if(!outline){unresolved=true;continue;}
   wallSolids.push({id:wall.id,points:[outline.a0,outline.b0,outline.b1,outline.a1]});
  }
  const lo=Math.min(...bands.map(b=>b.start)),hi=Math.max(...bands.map(b=>b.end));
  for(const opening of S.openings.filter(o=>String(o.wall)===String(wall.id)&&(o.sill||0)<=0&&o.height>0)){
   const a=opening.s-opening.width/2,b=opening.s+opening.width/2;
   if(a<0||b>geom.L){unresolved=true;continue;}
   apertures.push([[a,lo],[b,lo],[b,hi],[a,hi]].map(([s,d])=>({x:geom.a.x+geom.ux*s-geom.uz*d,z:geom.a.z+geom.uz*s+geom.ux*d})));
  }
 }
 const voids=(S.slabOpenings||[]).map(openingCorners);
 return projectAreaReport({rooms,wallSolids,voids,apertures,metadata,unresolved});
}
