import { dimensionText, measureDim } from "../cad_sheet/dims.js";

const point = (x,y) => ({x,y});
const corners = (x0,y0,x1,y1) => [point(x0,y0),point(x1,y0),point(x1,y1),point(x0,y1)];
const sub = (a,b) => point(a.x-b.x,a.y-b.y);
const dot = (a,b) => a.x*b.x+a.y*b.y;
const edges = polygon => polygon.map((a,i) => [a,polygon[(i+1)%polygon.length]]);
const extent = (polygon,axis) => {
  const coordinates = polygon.map(p=>dot(p,axis));
  return [Math.min(...coordinates),Math.max(...coordinates)];
};

function overlaps(a,b) {
  return edges(a).concat(edges(b)).every(([first,last]) => {
    const vector = sub(last,first), axis = point(-vector.y,vector.x);
    const [a0,a1] = extent(a,axis), [b0,b1] = extent(b,axis);
    return Math.min(a1,b1)-Math.max(a0,b0) > .06*Math.hypot(axis.x,axis.y);
  });
}

function labelPolygon(item,measure) {
  const width = Math.max(item.size*.2,measure(item)), height=item.size;
  const x = item.anchor === 'middle' ? -width/2 : item.anchor === 'end' ? -width : 0;
  const y = item.baseline === 'top' ? 0 : item.baseline === 'bottom' ? -height : -.8*height;
  const radians=(item.rotate || 0)*Math.PI/180, c=Math.cos(radians), s=Math.sin(radians);
  return corners(x,y,x+width,y+height).map(p=>point(item.x+c*p.x-s*p.y,item.y+s*p.x+c*p.y));
}

function detailSegments(item) {
  if (item.type==='line') return [[point(item.x1,item.y1),point(item.x2,item.y2)]];
  if (!['arc','circle','ellipse'].includes(item.type)) return [];
  const a0=item.a0 ?? 0, a1=item.a1 ?? 2*Math.PI;
  const sweep=item.anticlockwise && a1>a0?a1-a0-2*Math.PI:a1-a0;
  const rx=item.rx ?? item.r, ry=item.ry ?? item.r;
  const rotation=item.rotation || 0, c=Math.cos(rotation), s=Math.sin(rotation);
  const segments=Math.max(4,Math.min(512,Math.ceil(Math.abs(sweep)*Math.sqrt(Math.max(rx,ry)/.32))));
  const samples=Array.from({length:segments+1},(_,i)=>{
    const t=a0+sweep*i/segments, x=rx*Math.cos(t), y=ry*Math.sin(t);
    return point(item.cx+c*x-s*y,item.cy+s*x+c*y);
  });
  return samples.slice(1).map((last,i)=>[samples[i],last]);
}

function segmentCoversArrow([a,b],triangle) {
  const direction=sub(b,a);
  let start=0,end=1;
  const winding=Math.sign((triangle[1].x-triangle[0].x)*(triangle[2].y-triangle[0].y)-(triangle[1].y-triangle[0].y)*(triangle[2].x-triangle[0].x));
  for (const [first,last] of edges(triangle)) {
    const edge=sub(last,first), normal=point(-winding*edge.y,winding*edge.x);
    const offset=dot(sub(a,first),normal)-.04*Math.hypot(normal.x,normal.y), slope=dot(direction,normal);
    if (Math.abs(slope)<1e-9) { if(offset<0)return false; continue; }
    if(slope>0)start=Math.max(start,-offset/slope);
    else end=Math.min(end,-offset/slope);
    if(start>end)return false;
  }
  return (end-start)*Math.hypot(direction.x,direction.y)>.18;
}

function itemSelection(item) {
  if(item.dimId)return {kind:'dim',id:item.dimId};
  if(item.noteId)return {kind:'note',id:item.noteId};
  if(item.annotationId)return {kind:'annotation',id:item.annotationId};
  if(item.primitiveId)return {kind:'primitive',id:item.primitiveId};
  if(item.viewId)return {kind:'view',id:item.viewId};
  return null;
}

export function checkSheetAtPrintScale(scene,{minimum=2.5,measure=item=>item.size*[...item.text].length*.55}={}) {
  const annotations=scene.items.filter(item=>item.type==='text' && item.text && (item.dimId || item.noteId || item.viewId || item.primitiveId || item.annotationId));
  const labels=annotations.map(item=>({item,polygon:labelPolygon(item,measure)}));
  const issues=[];
  labels.forEach(({item,polygon},index)=>{
    const selected=itemSelection(item), location=point(item.x,item.y);
    if(item.size<minimum)issues.push({code:'text-size',selected,location,label:item.text,size:item.size,minimum});
    for(const other of labels.slice(index+1)) {
      if(item.dimId && item.dimId===other.item.dimId || item.noteId && item.noteId===other.item.noteId || item.annotationId && item.annotationId===other.item.annotationId)continue;
      if(overlaps(polygon,other.polygon))issues.push({code:'overlap',selected,location,label:item.text,other:other.item.text});
    }
  });
  const detail=scene.items.filter(item=>item.viewId && ['outline','section','center','hidden'].includes(item.style))
    .map(item=>({viewId:item.viewId,segments:detailSegments(item)}));
  for(const item of scene.items.filter(item=>item.dimId && item.arrowhead && item.pts.length===3)) {
    if(detail.some(entry=>entry.viewId===item.viewId && entry.segments.some(seg=>segmentCoversArrow(seg,item.pts)))) {
      issues.push({code:'arrow-detail',selected:itemSelection(item),location:item.pts[0],
        label:annotations.find(label=>label.dimId===item.dimId)?.text || item.dimId});
    }
  }
  return issues;
}

const safePaint = value => /^#[a-f\d]{3,8}$/i.test(value || '') || value === 'none' ? value : undefined;
function snapshotItem(item) {
  return {...item,fill:safePaint(item.fill),color:safePaint(item.color),weight:['bold','600','700'].includes(item.weight)?item.weight:undefined};
}

function sheetLocation(item) {
  if(item?.type==='text')return point(item.x,item.y);
  if(item?.type==='line')return point((item.x1+item.x2)/2,(item.y1+item.y2)/2);
  return Number.isFinite(item?.cx) ? point(item.cx,item.cy) : null;
}

export function drawingRevisionSnapshot(doc,scene,{id,name}) {
  const items=scene.items.filter(item=>item.type!=='image').map(snapshotItem);
  const labels=new Map(items.filter(item=>item.type==='text' && item.dimId).map(item=>[item.dimId,item]));
  const dimensions=(doc.dims || []).map(dim=>{
    const rendered=scene.dims.get(dim.id), label=labels.get(dim.id);
    if(!label)return null;
    const measured=rendered?.dangling || !rendered ? null : measureDim(rendered.dim);
    const printed=Number.isFinite(measured) ? dimensionText({...rendered.dim,measure:measured,text:'',tolerance:''},doc) : null;
    return {id:dim.id,label:label.text,measure:Number.isFinite(measured)?measured:null,printed,location:sheetLocation(label)};
  }).filter(Boolean);
  return {id,name,paper:{w:scene.paper.w,h:scene.paper.h},items,dimensions,hasImages:scene.items.some(item=>item.type==='image')};
}

const round = n => Math.round(n*100)/100;
function edgeKey(item) {
  if(!item.viewId || !['outline','section','hidden'].includes(item.style))return null;
  const segments=detailSegments(item).map(([a,b])=>[a,b].map(p=>[round(p.x),round(p.y)].join(',')).sort().join('|')).sort();
  return segments.length ? `${item.viewId}:${item.style}:${segments.join(';')}` : null;
}

export function drawingRevisionChanges(before,after) {
  const changes=[],oldDimensions=new Map(before.dimensions.map(dim=>[dim.id,dim]));
  for(const current of after.dimensions) {
    const previous=oldDimensions.get(current.id);
    oldDimensions.delete(current.id);
    if(!previous || previous.label!==current.label || previous.printed!==current.printed || (previous.measure!==current.measure &&
      (previous.measure===null || current.measure===null || Math.abs(previous.measure-current.measure)>1e-6)))changes.push({kind:'dimension',before:previous,after:current,location:current.location});
  }
  for(const previous of oldDimensions.values())changes.push({kind:'dimension',before:previous,location:previous.location});
  const outlines = snapshot=>new Map(snapshot.items.map(item=>[edgeKey(item),item]).filter(([key])=>key));
  const oldEdges=outlines(before),newEdges=outlines(after),views=new Map();
  for(const [key,item] of oldEdges)if(!newEdges.has(key)) {
    const group=views.get(item.viewId) || {kind:'geometry',viewId:item.viewId,before:[],after:[]};
    group.before.push(item);views.set(item.viewId,group);
  }
  for(const [key,item] of newEdges)if(!oldEdges.has(key)) {
    const group=views.get(item.viewId) || {kind:'geometry',viewId:item.viewId,before:[],after:[]};
    group.after.push(item);views.set(item.viewId,group);
  }
  for(const group of views.values())changes.push({...group,location:sheetLocation(group.after[0] || group.before[0])});
  return changes;
}

function revisionDimensionCaption(entry,missing,unavailable) {
  if(!entry)return missing;
  if(entry.printed===null)return `${entry.label} (${unavailable})`;
  return entry.printed===entry.label ? entry.label : `${entry.label} (${entry.printed})`;
}

export function drawingRevisionSheet(before,after,copy) {
  const changes=drawingRevisionChanges(before,after), h=after.paper.h, w=after.paper.w;
  const paper={w,h:h+Math.max(26,22+changes.length*6)};
  const items=after.items.map(snapshotItem);
  const write=(x,y,text,options={})=>items.push({type:'text',x,y,text,size:3.2,...options});
  write(8,h+8,`${copy.title} · ${before.name} → ${after.name}`,{size:4.4,weight:'bold'});
  write(8,h+15,copy.legend);
  if(!changes.length)write(8,h+22,copy.noChanges);
  changes.forEach((change,i)=>{
    const {location}=change;
    if(change.kind==='geometry')for(const [key,style] of [['before','highlight'],['after','section']])for(const item of change[key])items.push({...item,style});
    if(location){
      const cx=Math.max(4,Math.min(w-4,location.x)),cy=Math.max(4,Math.min(h-4,location.y));
      items.push({type:'circle',cx,cy,r:3.5,style:'highlight'});
      write(cx,cy+1.1,String(i+1),{anchor:'middle',color:'#a13724',weight:'bold'});
    }
    const caption=change.kind==='dimension'
      ? `${revisionDimensionCaption(change.before,copy.missing,copy.unavailable)} → ${revisionDimensionCaption(change.after,copy.missing,copy.unavailable)}`
      : `${copy.geometry} · ${change.viewId} · −${change.before.length} / +${change.after.length}`;
    write(8,h+22+i*6,`${i+1}. ${caption}`);
  });
  return {paper,items,changes};
}
