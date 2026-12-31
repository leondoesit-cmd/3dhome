// A quarter-circle with a radial leaf identifies a door without image-specific
// geometry. The shared ridge test rejects filled furniture shadows.
import { blueprintDoorSwing } from './blueprint_door_swing.js';
import { windowLines } from './blueprint_raster.js';

// Adjacent glazing can be multiple panes of a single sliding assembly.
// Look for two continuous guides and a third line that changes track
// between panes. Separate windows with matching profiles stay separate.
function slidingTracks(image,panes,point,half){
 const a=point(panes[0].s),b=point(panes.at(-1).s);
 const vertical=Math.abs(a.x-b.x)<.1;
 if(!vertical&&Math.abs(a.y-b.y)>.1)return false;
 const inkAt=(s,d)=>{
  const p=point(s);
  const x=Math.round(p.x+(vertical?d:0)),y=Math.round(p.y+(vertical?0:d));
  const k=4*(y*image.width+x);
  return x>=0&&x<image.width&&y>=0&&y<image.height&&Math.max(image.data[k],image.data[k+1],image.data[k+2])<175;
 };
 const profiles=panes.map(o=>{
  const rows=[];
  for(let d=-half;d<=half;d++){
   let ink=0;
   for(let i=0;i<20;i++){
    if(inkAt(o.s+o.width*((i+.5)/20-.5)*.7,d))ink++;
   }
   if(ink>=17)rows.push(d);
  }
  return rows;
 });
 const common=profiles[0].filter(d=>profiles.every(row=>row.includes(d)));
 if(common.length<2||common.at(-1)-common[0]<half)return false;
 for(let i=1;i<panes.length;i++){
  const left=panes[i-1],right=panes[i];
  const seam=(left.s+left.width/2+right.s-right.width/2)/2;
  if(!inkAt(seam,common[0])||!inkAt(seam,common.at(-1)))return false;
 }
 const inner=profiles.map(row=>row.filter(d=>d>common[0]+1&&d<common.at(-1)-1));
 return inner.every(row=>row.length)&&inner.some(row=>row.every(d=>!inner[0].includes(d)));
}

function joinSlidingPanes(graph,image,cal,glazing){
 const removed=new Set();
 for(const wall of graph.walls){
  const panes=graph.openings.filter(o=>o.wall===wall.id&&glazing.has(o)).sort((a,b)=>a.s-b.s);
  if(panes.length<3)continue;
  const a=graph.nodes[wall.a],b=graph.nodes[wall.b],L=Math.hypot(b.x-a.x,b.z-a.z);
  const point=s=>({x:(a.x+(b.x-a.x)*s/L-cal.originX)/cal.cmPerPx,y:(a.z+(b.z-a.z)*s/L-cal.originZ)/cal.cmPerPx});
  for(let i=0;i<panes.length;){
   let j=i+1;
   while(j<panes.length&&panes[j].s-panes[j-1].s-(panes[j].width+panes[j-1].width)/2<=wall.thickness/2)j++;
   const group=panes.slice(i,j),first=group[0],last=group.at(-1);
   const lo=first.s-first.width/2,hi=last.s+last.width/2;
   if(group.length>=3&&hi-lo>=150&&hi-lo<=600&&slidingTracks(image,group,point,Math.ceil(wall.thickness/cal.cmPerPx/2)+2)){
    Object.assign(first,{type:'door',s:(lo+hi)/2,width:hi-lo,height:205,sill:0,isSliding:true,mat:'glass',source:'image-glazing'});
    for(const pane of group.slice(1))removed.add(pane);
   }
   i=j;
  }
 }
 graph.openings=graph.openings.filter(o=>!removed.has(o));
}

export function refineBlueprintOpenings(result,image){
 const graph=result.reconstruction,cal=result.referenceCalibration;if(!graph||!cal?.cmPerPx)return result;
 const scale=cal.cmPerPx,glazing=new Set();let corrected=0;
 for(const opening of graph.openings){
  const wall=graph.walls.find(w=>w.id===opening.wall);if(!wall)continue;
  const a=graph.nodes[wall.a],b=graph.nodes[wall.b],L=Math.hypot(b.x-a.x,b.z-a.z),ux=(b.x-a.x)/L,uy=(b.z-a.z)/L,radius=opening.width/scale;
  if(radius<18||radius>Math.min(image.width,image.height)*.35)continue;
  const point=s=>({x:(a.x+ux*s-cal.originX)/scale,y:(a.z+uy*s-cal.originZ)/scale});
  const start=point(opening.s-opening.width/2),end=point(opening.s+opening.width/2);
  const vertical=Math.abs(ux)<.001,axis=vertical?'y':'x';
  // A nearby arc can belong to furniture or an adjacent door. Parallel
  // lines across the opening itself take precedence over that arc.
  if(opening.type==='window'&&(vertical||Math.abs(uy)<.001)&&windowLines(image,vertical,
    vertical?start.x:start.y,wall.thickness/scale,Math.min(start[axis],end[axis]),Math.max(start[axis],end[axis]))){
   glazing.add(opening);
   continue;
  }
  const evidence=blueprintDoorSwing(image,start,end,wall.thickness/scale/2);
  if(!evidence)continue;
  if(opening.type!=='door'){opening.type='door';opening.height=205;opening.sill=0;corrected++;}
  opening.swingDir=(evidence.end<0?'L':'R')+'_'+(evidence.side<0?'IN':'OUT');opening.source='image-swing-symbol';
 }
 joinSlidingPanes(graph,image,cal,glazing);
 result.recognition.swingSymbols=graph.openings.filter(o=>o.source==='image-swing-symbol').length;
 if(corrected)result.warnings.push(corrected+' opening classifications were corrected from visible door swing symbols.');
 return result;
}
