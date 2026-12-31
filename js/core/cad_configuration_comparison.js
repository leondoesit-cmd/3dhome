import { applyConfiguration } from "../cad_configurations.js";
import { cloneDomain } from "./schema.js";

export function configurationComparisonSource(source,id) {
  const document=cloneDomain(source), config=(document.configurations || []).find(item=>item.id===id);
  if(!config)throw new Error('Configuration is unavailable');
  document.activeConfiguration=id;
  document.rollbackIndex=null;
  delete document.exactTopologyCache;
  applyConfiguration(document,config);
  return {document,config};
}

function configurationParameterValues(input) {
  const values=new Map();
  for(const [key,value] of Object.entries(input.run.core.parameters))values.set(`parameter:${key}`,{label:key,value});
  for(const sketch of input.run.core.solvedSketches)for(const constraint of sketch.constraints || []) {
    if(!constraint.driven && !constraint.parameter && Number.isFinite(constraint.value))values.set(`sketch:${sketch.id}:${constraint.id}`,
      {label:`${sketch.name || sketch.id} · ${constraint.name || constraint.id}`,value:constraint.value});
  }
  for(const feature of input.document.features || [])for(const [key,value] of Object.entries(feature.params || {})) {
    if(Number.isFinite(value))values.set(`feature:${feature.id}:${key}`,{label:`${feature.name || feature.id} · ${key}`,value});
  }
  return values;
}

export function changedConfigurationParameters(before,after) {
  const old=configurationParameterValues(before), current=configurationParameterValues(after);
  return Array.from(new Set([...old.keys(),...current.keys()])).flatMap(key=>{
    const a=old.get(key), b=current.get(key);
    if(a?.value===b?.value || typeof a?.value==='number' && typeof b?.value==='number' && Math.abs(a.value-b.value)<=1e-9)return [];
    return [{label:(b || a).label,before:a?.value,after:b?.value}];
  });
}

const projections={front:[0,1],right:[2,1],top:[0,2]};

function rasterTriangles(triangles,axes,frame) {
  const {width,height,scale,minU,maxV,padding}=frame,mask=new Uint8Array(width*height);
  const [u,v]=axes;
  for(const positions of triangles) for(let i=0;i+8<positions.length;i+=9) {
    const ax=padding+(positions[i+u]-minU)*scale, ay=padding+(maxV-positions[i+v])*scale;
    const bx=padding+(positions[i+3+u]-minU)*scale, by=padding+(maxV-positions[i+3+v])*scale;
    const cx=padding+(positions[i+6+u]-minU)*scale, cy=padding+(maxV-positions[i+6+v])*scale;
    const winding=Math.sign((bx-ax)*(cy-ay)-(by-ay)*(cx-ax));
    if(!winding)continue;
    const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))), x1=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)));
    const y0=Math.max(0,Math.floor(Math.min(ay,by,cy))), y1=Math.min(height-1,Math.floor(Math.max(ay,by,cy)));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
      const px=x+.5,py=y+.5;
      if(winding*((bx-ax)*(py-ay)-(by-ay)*(px-ax))>=0 && winding*((cx-bx)*(py-by)-(cy-by)*(px-bx))>=0 && winding*((ax-cx)*(py-cy)-(ay-cy)*(px-cx))>=0)mask[y*width+x]=1;
    }
  }
  return mask;
}

function comparisonBounds(before,after) {
  const smallest=[Infinity,Infinity,Infinity], largest=[-Infinity,-Infinity,-Infinity];
  for(const mesh of before.concat(after)) {
    if(mesh.length % 9)throw new Error('Configuration mesh is incomplete');
    for(let i=0;i<mesh.length;i++) {
      if(!Number.isFinite(mesh[i]))throw new Error('Configuration mesh contains an invalid vertex');
      const axis=i%3;
      smallest[axis]=Math.min(smallest[axis],mesh[i]);largest[axis]=Math.max(largest[axis],mesh[i]);
    }
  }
  const span=Math.max(...largest.map((value,axis)=>value-smallest[axis]));
  return span>0 && Number.isFinite(span) ? {smallest,largest,span} : null;
}

function comparisonFrame(bounds,axes,resolution) {
  const {smallest,largest,span}=bounds,[u,v]=axes,padding=8;
  const scale=(resolution-padding*2)/span;
  const width=Math.ceil((largest[u]-smallest[u])*scale)+padding*2, height=Math.ceil((largest[v]-smallest[v])*scale)+padding*2;
  return {width,height,scale,padding,minU:smallest[u],maxV:largest[v]};
}

export function configurationSilhouetteDelta(before,after,resolution=320) {
  const bounds=comparisonBounds(before,after);
  if(!bounds)return [];
  return Object.entries(projections).map(([view,axes])=>{
    const frame=comparisonFrame(bounds,axes,resolution);
    const old=rasterTriangles(before,axes,frame), current=rasterTriangles(after,axes,frame);
    const pixels=old.map((value,i)=>value|(current[i]<<1));
    return {view,width:frame.width,height:frame.height,pixels};
  });
}

function meshSliceSegments(positions,axis,[u,v],coordinate,frame) {
  const lines=[];
  for(let i=0;i+8<positions.length;i+=9) {
    const intersection=[];
    for(let vertex=0;vertex<3;vertex++){
      const a=i+vertex*3,b=i+(vertex+1)%3*3;
      const ca=positions[a+axis],cb=positions[b+axis];
      if((ca>coordinate)===(cb>coordinate))continue;
      const ratio=(coordinate-ca)/(cb-ca);
      const x=positions[a+u]+ratio*(positions[b+u]-positions[a+u]);
      const y=positions[a+v]+ratio*(positions[b+v]-positions[a+v]);
      intersection.push([frame.padding+(x-frame.minU)*frame.scale,frame.padding+(frame.maxV-y)*frame.scale]);
    }
    if(intersection.length===2)lines.push(intersection);
  }
  return lines;
}

function rasterSection(triangles,axis,axes,coordinate,frame) {
  const {width,height}=frame,mask=new Uint8Array(width*height);
  let openRows=0;
  for(const mesh of triangles){
    const rows=Array.from({length:height},()=>[]);
    for(const [[ax,ay],[bx,by]] of meshSliceSegments(mesh,axis,axes,coordinate,frame)){
      const first=Math.max(0,Math.ceil(Math.min(ay,by)-.5)),last=Math.min(height,Math.ceil(Math.max(ay,by)-.5));
      for(let y=first;y<last;y++)rows[y].push(ax+(y+.5-ay)*(bx-ax)/(by-ay));
    }
    rows.forEach((hits,y)=>{
      if(hits.length%2){openRows++;return;}
      hits.sort((a,b)=>a-b);
      for(let index=0;index+1<hits.length;index+=2){
        const left=Math.max(0,Math.ceil(hits[index]-.5)), right=Math.min(width,Math.ceil(hits[index+1]-.5));
        mask.fill(1,y*width+left,y*width+right);
      }
    });
  }
  return {mask,openRows};
}

export function configurationSectionDelta(before,after,view,fraction=.5,resolution=320) {
  const bounds=comparisonBounds(before,after),axes=projections[view];
  if(!bounds || !axes)return null;
  const frame=comparisonFrame(bounds,axes,resolution),axis=[0,1,2].find(candidate=>!axes.includes(candidate));
  const min=bounds.smallest[axis], max=bounds.largest[axis];
  if(max<=min)return null;
  // Cut just inside the selected plane when it coincides with a mesh facet.
  const ratio=Math.max(1e-7,Math.min(1-1e-7,fraction+1e-7));
  const coordinate=min+ratio*(max-min);
  const old=rasterSection(before,axis,axes,coordinate,frame),current=rasterSection(after,axis,axes,coordinate,frame);
  return {view,coordinate:min+Math.max(0,Math.min(1,fraction))*(max-min),width:frame.width,height:frame.height,
    pixels:old.mask.map((value,i)=>value|(current.mask[i]<<1)),openRows:old.openRows+current.openRows};
}
