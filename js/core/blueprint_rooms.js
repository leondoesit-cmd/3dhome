import {blueprintDoorSwing} from './blueprint_door_swing.js';
import {rectOfPoints} from '../room_graph.js';
import {blueprintRoomKind,normalizeBlueprintRoomLabel} from './blueprint_text.js';

const OPEN_KINDS=new Set(['dining','living','kitchen']);

// A box reader can miss a small WC or hall. A door is strong evidence even
// for a narrow space. Require more usable width for a sealed enclosure.
export function unclaimedBlueprintRoom(room,openings){
  if(room.area<10000||room.area>600000)return null;
  const boundary=new Set(room.key.split(','));
  const access=openings.some(o=>o.type==='door'&&boundary.has(String(o.wall)));
  const {x0,z0,x1,z1}=rectOfPoints(room.pts);
  const width=Math.min(x1-x0,z1-z0);
  if(width<60||!access&&(width<120||room.area<25000))return null;
  return {name:'to name',floor:'wood',cx:room.cx,cz:room.cz};
}
const PRIVATE_KINDS=new Set(['bath','bed','safe']);
const BOX_KINDS={bedroom:'bed',bathroom:'bath',entrance:'entry',living:'living',dining:'dining',kitchen:'kitchen',balcony:'balcony'};
const direction=w=>Math.abs(w[0]-w[2])<1?1:Math.abs(w[1]-w[3])<1?0:-1;
const wallLine=(axis,a,b,c,thickness)=>axis?[c,a,c,b,thickness]:[a,c,b,c,thickness];

// Walled regions use centerlines, matching the imported CAD graph. Pixels
// connected to an image edge have region zero and cannot seed a room.
export function blueprintRoomRegions({width,height},walls){
  const size=width*height,map=new Int32Array(size),queue=new Int32Array(size),regions=[];
  for(const w of walls){
    const dx=w[2]-w[0],dy=w[3]-w[1],steps=Math.ceil(Math.hypot(dx,dy));
    for(let i=0;i<=steps;i++){
      const x=Math.round(w[0]+dx*i/(steps||1)),y=Math.round(w[1]+dy*i/(steps||1));
      for(let yy=Math.max(0,y-1);yy<=Math.min(height-1,y+1);yy++)
        for(let xx=Math.max(0,x-1);xx<=Math.min(width-1,x+1);xx++)map[yy*width+xx]=-1;
    }
  }
  for(let i=0;i<size;i++){
    if(map[i])continue;
    const id=regions.length+1;
    let tail=1,edge=false,x0=width,y0=height,x1=0,y1=0;
    queue[0]=i;map[i]=id;
    const visit=j=>{if(!map[j]){map[j]=id;queue[tail++]=j;}};
    for(let head=0;head<tail;head++){
      const j=queue[head],x=j%width,y=Math.floor(j/width);
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      if(!x||!y||x===width-1||y===height-1)edge=true;
      if(x)visit(j-1);if(x<width-1)visit(j+1);if(y)visit(j-width);if(y<height-1)visit(j+width);
    }
    regions.push({edge,area:tail,x0,y0,x1,y1});
  }
  const regionAt=(x,y)=>{
    if(x<0||y<0||x>=width||y>=height)return 0;
    const id=map[Math.floor(y)*width+Math.floor(x)];
    return id>0&&!regions[id-1].edge?id:0;
  };
  return {regionAt,regions,map};
}

// Some foreground walls end at a perpendicular jamb. The swing extends the
// measured run through that doorway and gives it a single reusable opening.
export function repairBlueprintDoorGaps(image,walls,openings,labels=[]){
  const limit=Math.min(image.width,image.height)*.12;
  let inferred=0;
  let contrast;
  const faintImage=()=>{
    if(contrast)return contrast;
    const data=new Uint8ClampedArray(image.data.length);
    for(let i=0;i<data.length;i+=4){
      const tone=(Math.max(image.data[i],image.data[i+1],image.data[i+2])-158)*2.6;
      data[i]=data[i+1]=data[i+2]=tone;data[i+3]=255;
    }
    contrast={width:image.width,height:image.height,data};
    return contrast;
  };
  for(const [i,w] of walls.entries()){
    const axis=direction(w);if(axis<0)continue;
    const other=1-axis,c=w[other];
    for(const end of [axis,axis+2]){
      const sign=Math.sign(w[end]-w[end===axis?axis+2:axis]);
      const cross=walls.filter(q=>direction(q)===other&&c>=q[other]-2&&c<=q[other+2]+2)
        .map(q=>({q,d:(q[axis]-w[end])*sign})).filter(hit=>hit.d>3&&hit.d<=limit).sort((a,b)=>a.d-b.d)[0];
      if(!cross||cross.d<18)continue;
      const to=cross.q[axis],from=w[end];
      const low=Math.min(from,to),high=Math.max(from,to);
      const supported=walls.some(q=>direction(q)===other&&Math.abs(q[axis]-from)<=3
        &&c>=q[other]-3&&c<=q[other+2]+3);
      const coordinate=axis?'y':'x',crossCoordinate=axis?'x':'y';
      const privateLabels=labels.filter(r=>PRIVATE_KINDS.has(blueprintRoomKind(r.label))
        &&r[coordinate]>=w[axis]&&r[coordinate]<=w[axis+2]&&Math.abs(r[crossCoordinate]-c)<=limit*1.4);
      const privateSides=privateLabels.some(r=>r[crossCoordinate]<c-6)&&privateLabels.some(r=>r[crossCoordinate]>c+6);
      // An arc beside a wall that already meets a cross wall can be furniture.
      if(supported&&!privateSides)continue;
      const jamb=Math.min(9,cross.q[4]/2);
      const test=source=>[0,-2,2,-4,4].some(offset=>[0,jamb,jamb+2].some(trim=>{
        const p=wallLine(axis,low+trim,high-trim,c+offset,w[4]);
        return blueprintDoorSwing(source,{x:p[0],y:p[1]},{x:p[2],y:p[3]},Math.min(6,jamb));
      }));
      // The doorway can start at the end of a transverse wall, as on either
      // side of a bath entry. Only recheck faint arcs when both jambs are seen.
      const swing=test(image)||supported&&test(faintImage());
      if(!swing){
        // An end that meets one jamb and lines up with the opposite jamb can
        // also be a weakly printed doorway between two explicitly named rooms.
        if(!supported||!privateSides)continue;
        const previous=w[end];
        w[end]=to;
        const {regionAt}=blueprintRoomRegions(image,walls);
        w[end]=previous;
        const sides=sign=>privateLabels.filter(r=>(r[crossCoordinate]-c)*sign>6&&regionAt(r.x,r.y));
        const first=sides(1),second=sides(-1);
        const previously=blueprintRoomRegions(image,walls).regionAt;
        if(!first.some(a=>second.some(b=>{
          const beforeA=previously(a.x,a.y),beforeB=previously(b.x,b.y);
          return (!beforeA||!beforeB||beforeA===beforeB)&&regionAt(a.x,a.y)!==regionAt(b.x,b.y);
        })))continue;
        inferred++;
      }
      w[end]=to;
      const middle=(from+to)/2;
      openings.push({type:'door',x:axis?c:middle,y:axis?middle:c,width:cross.d-Math.min(8,cross.q[4]/2),wallIndex:i});
    }
  }
  return inferred;
}

// A centered gap between a small, unlabeled circulation pocket and a
// printed open-plan area is a passage when the two other openings reach
// named rooms and the gap has no leaf or arc. Keep each wall jamb as ink.
export function openBlueprintPassages(image,walls,openings,labels,materials){
  if(!openings.some(o=>o.type==='door'&&Number.isInteger(o.wallIndex)))return;
  let topology;
  for(const candidate of [...openings]){
    const {wallIndex,x,y,width}=candidate,w=walls[wallIndex];
    if(candidate.type!=='door'||!w||width<26)continue;
    const axis=direction(w);if(axis<0)continue;
    const {regionAt,regions}=topology??=blueprintRoomRegions(image,walls);
    const sides=o=>{
      const line=walls[o.wallIndex];if(!line)return [];
      const v=direction(line),pad=line[4]/2+3;
      return [regionAt(o.x-(v?pad:0),o.y-(v?0:pad)),regionAt(o.x+(v?pad:0),o.y+(v?0:pad))];
    };
    const named=new Map();
    for(const label of labels){
      const id=regionAt(label.x,label.y),kind=blueprintRoomKind(label.label);
      if(id&&kind)named.set(id,kind);
    }
    const ids=sides(candidate),pocket=ids.find(id=>id&&!named.has(id)),open=ids.find(id=>OPEN_KINDS.has(named.get(id)));
    if(!pocket||!open||regions[pocket-1].area>regions[open-1].area*.14)continue;
    const through=new Set(openings.filter(o=>o!==candidate&&o.type==='door').flatMap(o=>{
      const adjacent=sides(o);return adjacent.includes(pocket)?adjacent.filter(id=>PRIVATE_KINDS.has(named.get(id))):[];
    }));
    if(through.size<2)continue;
    const pos=axis?y:x,c=w[1-axis],from=Math.max(w[axis],pos-width/2),to=Math.min(w[axis+2],pos+width/2);
    const line=wallLine(axis,from,to,c,w[4]);
    if(blueprintDoorSwing(image,{x:line[0],y:line[1]},{x:line[2],y:line[3]},w[4]/2))continue;
    openings.splice(openings.indexOf(candidate),1);
    for(const o of openings)if(o.wallIndex===wallIndex&&(axis?o.y:o.x)>=to)o.wallIndex=walls.length;
    walls.push(wallLine(axis,to,w[axis+2],c,w[4]));materials.push(materials[wallIndex]);
    w[axis+2]=from;
    topology=null;
  }
}

function railEvidence({width,height,data},axis,lo,hi,c){
  const rgb=(p,r)=>{
    const x=Math.round(axis?r:p),y=Math.round(axis?p:r);
    if(x<0||x>=width||y<0||y>=height)return null;
    return (y*width+x)*4;
  };
  let hits=0,score=0;
  for(let i=1;i<=18;i++){
    const p=lo+(hi-lo)*i/19,a=rgb(p,c-4),m=rgb(p,c),b=rgb(p,c+4);
    if(a==null||m==null||b==null)continue;
    const delta=Math.max(...[0,1,2].map(j=>Math.max(Math.abs(data[a+j]-data[b+j]),Math.abs(data[m+j]-(data[a+j]+data[b+j])/2))));
    if(delta>=12){hits++;score+=Math.min(delta,45);}
  }
  return hits>=14?score:0;
}

// Find a balcony edge on the exterior side of its print label, along a
// visible rail or floor transition spanning the two measured side walls.
export function closeBlueprintBalcony(image,walls,labels,wallKinds){
  const limit=Math.min(image.width,image.height);
  for(const label of labels.filter(r=>blueprintRoomKind(r.label)==='balcony'||r.type==='balcony')){
    const {regionAt}=blueprintRoomRegions(image,walls);
    if(regionAt(label.x,label.y))continue;
    const point=[label.x,label.y];
    let best=null;
    for(const axis of [0,1]){
      const across=1-axis,p=point[axis],c=point[across];
      const flanks=walls.filter(w=>direction(w)===across&&w[across]<=c+10&&w[across+2]>=c-10);
      const lo=flanks.filter(w=>w[axis]<p).sort((a,b)=>b[axis]-a[axis])[0];
      const hi=flanks.filter(w=>w[axis]>p).sort((a,b)=>a[axis]-b[axis])[0];
      if(!lo||!hi||hi[axis]-lo[axis]<limit*.09)continue;
      for(const side of [-1,1]){
        const anchor=walls.some(w=>direction(w)===axis&&(w[across]-c)*side<-5
          &&Math.abs(w[across]-c)<limit*.24&&w[axis]<=lo[axis]+6&&w[axis+2]>=hi[axis]-6);
        if(!anchor)continue;
        const end=across+(side>0?2:0),near=side>0?Math.min(lo[end],hi[end]):Math.max(lo[end],hi[end]);
        if((near-c)*side<limit*.035||(near-c)*side>limit*.38)continue;
        const reach=Math.ceil(Math.max(lo[4],hi[4]));
        for(let x=Math.ceil(near-reach);x<=near+reach;x++){
          const score=railEvidence(image,axis,lo[axis],hi[axis],x)-Math.abs(x-near)*3;
          if(score>0&&(!best||score>best.score))best={lo,hi,axis,end,x,score};
        }
      }
    }
    if(!best)continue;
    const {lo,hi,axis,end,x}=best;
    for(const w of [lo,hi])if((x-w[end])*(end>1?1:-1)>0)w[end]=x;
    wallKinds[walls.length]='railing';
    walls.push(wallLine(axis,lo[axis],hi[axis],x,3));
  }
}

// Count actual enclosed pixels. A point at the centre can land on a wall,
// and a small closed cupboard inside an open room is poor evidence.
function boxSeed(room,topology,image){
  const [x0,y0,x1,y1]=room.box;
  const {regions,map}=topology;
  const groups=new Map();
  for(let y=Math.max(0,Math.ceil(y0));y<Math.min(y1,image.height);y++){
    for(let x=Math.max(0,Math.ceil(x0));x<Math.min(x1,image.width);x++){
      const id=map[y*image.width+x];
      if(id<=0||regions[id-1].edge)continue;
      let group=groups.get(id);
      if(!group)groups.set(id,group={id,count:0,distance:Infinity});
      group.count++;
      const distance=(x-room.x)**2+(y-room.y)**2;
      if(distance<group.distance)Object.assign(group,{x,y,distance});
    }
  }
  const area=(x1-x0)*(y1-y0);
  const best=[...groups.values()].sort((a,b)=>b.count-a.count||a.distance-b.distance)[0];
  if(!best||best.count<area*.2||best.count<regions[best.id-1].area*.1)return null;
  return {...best,coverage:best.count/area};
}

function withinRoomBox(point,[x0,y0,x1,y1]){
  return point.x>=x0&&point.x<=x1&&point.y>=y0&&point.y<=y1;
}

function matchLabels(image,walls,ocr,vision){
  const topology=blueprintRoomRegions(image,walls),{regionAt}=topology;
  const output=[];
  for(const source of [ocr,vision])for(const raw of source){
    if(!Number.isFinite(raw?.x)||!Number.isFinite(raw?.y))continue;
    const box=Array.isArray(raw.box)&&raw.box.length===4&&raw.box.every(Number.isFinite)?raw.box:null;
    const label=box?(raw.label||raw.name||('name' in raw?raw.type:'')):raw.source==='ocr'?raw.label:normalizeBlueprintRoomLabel(raw.label);
    const kind=blueprintRoomKind(label)||BOX_KINDS[raw.type]||'';
    if(!box&&!label)continue;
    let {x,y}=raw,region=regionAt(x,y),coverage=0;
    if(box){
      const seed=boxSeed(raw,topology,image);
      if(seed){({x,y,coverage}=seed);region=seed.id;}
      else region=0;
    }else if(!region&&kind&&kind!=='entry'&&kind!=='balcony'){
      for(const [dx,dy] of [[5,0],[-5,0],[0,5],[0,-5],[10,0],[-10,0],[0,10],[0,-10]]){
        region=regionAt(x+dx,y+dy);if(region){x+=dx;y+=dy;break;}
      }
    }
    if(!box&&!region&&!['entry','balcony'].includes(kind))continue;
    if(box){
      const close=Math.max(8,Math.min(box[2]-box[0],box[3]-box[1])*.2);
      const match=output.find(r=>{
        if(r.source!=='ocr'||r.box||!region||r.region!==region||!withinRoomBox(r,box))return false;
        const compatible=r.kind&&r.kind===kind||kind==='bed'&&r.kind==='safe'||r.label===label;
        const nearby=Math.hypot(r.x-raw.x,r.y-raw.y)<close;
        return compatible||!r.kind&&nearby;
      });
      if(match){match.box=box;match.dims=raw.dims;match.coverage=coverage;match.kind=match.kind||kind;continue;}
    }
    if(!label)continue;
    if(!box&&source===vision&&output.some(r=>r.region===region&&
      (r.kind===kind&&(!!kind||r.label.toLowerCase()===label.toLowerCase())||!r.kind&&!!kind&&Math.hypot(r.x-x,r.y-y)<20)))continue;
    output.push({label,kind,x,y,region,source:source===ocr?'ocr':'vision',box,coverage,dims:raw.dims});
  }
  return output;
}

function findOpenDivider(image,walls,labels){
  const {regionAt,regions}=blueprintRoomRegions(image,walls);
  const groups=new Map();
  for(const label of labels){
    const id=regionAt(label.x,label.y);
    if(!id||!OPEN_KINDS.has(label.kind))continue;
    const group=groups.get(id)||[];
    if(!group.some(r=>r.kind===label.kind))group.push(label);
    groups.set(id,group);
  }
  let best=null;
  for(const [id,group] of groups){
    if(group.length<2)continue;
    const region=regions[id-1];
    for(const axis of [0,1]){
      const along=axis?'y':'x',cross=axis?'x':'y',lo=axis?region.y0:region.x0,hi=axis?region.y1:region.x1;
      const sorted=[...group].sort((a,b)=>a[cross]-b[cross]);
      for(let i=1;i<sorted.length;i++){
        const space=sorted[i][cross]-sorted[i-1][cross];
        if(space<Math.min(image.width,image.height)*.08)continue;
        const before=sorted[i-1],after=sorted[i];
        const gap=before.box&&after.box?(before.box[(1-axis)+2]+after.box[1-axis])/2:NaN;
        const c=Math.round(gap>before[cross]&&gap<after[cross]?gap:(before[cross]+after[cross])/2);
        const edges=walls.filter(w=>direction(w)===1-axis&&w[1-axis]<=c&&w[3-axis]>=c)
          .map(w=>w[axis]).filter(n=>n>=lo-3&&n<=hi+3).sort((a,b)=>a-b);
        const a=edges[0],b=edges.at(-1);
        if(b-a<22||!Number.isFinite(b-a))continue;
        const inside=(p,r)=>axis?regionAt(r,p):regionAt(p,r);
        if(![.1,.3,.5,.7,.9].every(f=>inside(a+(b-a)*f,c)===id))continue;
        if(!sorted.every(label=>label[along]>a-15&&label[along]<b+15))continue;
        const wall=wallLine(axis,a,b,c,1);
        const test=blueprintRoomRegions(image,[...walls,wall]);
        const ids=sorted.map(r=>test.regionAt(r.x,r.y));
        if(ids.some(n=>!n||test.regions[n-1].area<region.area*.12)||new Set(ids).size<2)continue;
        if(!best||space>best.space)best={wall,space};
      }
    }
  }
  return best?.wall;
}

export function reconcileBlueprintRooms(image,walls,wallKinds,ocr=[],vision=[]){
  const labels=matchLabels(image,walls,ocr,vision);
  for(let i=0;i<3;i++){
    const divider=findOpenDivider(image,walls,labels);
    if(!divider)break;
    wallKinds[walls.length]='roomDivider';
    walls.push(divider);
  }
  const {regionAt}=blueprintRoomRegions(image,walls),claimed=new Set(),rooms=[],notes=[],unclosed=[];
  for(const label of labels.sort((a,b)=>Number(!!b.kind)-Number(!!a.kind)||Number(b.source==='ocr')-Number(a.source==='ocr'))){
    const region=regionAt(label.x,label.y);
    if(region&&!claimed.has(region)){claimed.add(region);rooms.push(label);}
    else if(label.box)unclosed.push({unclosed:true,box:label.box,name:label.label,
      type:({bed:'bedroom',bath:'bathroom',safe:'safeRoom',entry:'entrance'})[label.kind]||label.kind||'other'});
    else if(OPEN_KINDS.has(label.kind)||['entry','balcony'].includes(label.kind)){
      if(!notes.some(r=>r.label===label.label&&Math.hypot(r.x-label.x,r.y-label.y)<20))notes.push(label);
    }
  }
  return {rooms,notes,unclosed};
}
