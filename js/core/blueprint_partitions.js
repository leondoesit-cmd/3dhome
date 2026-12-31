import { blueprintDoorSwing } from './blueprint_door_swing.js';

const axisOf=w=>w[0]===w[2]?1:w[1]===w[3]?0:-1;
const line=(axis,a,b,c,t)=>axis?[c,a,c,b,t]:[a,c,b,c,t];

// A shared box edge is a search strip. The wall must have measured ink,
// reach a transverse wall on each end and separate the two box interiors.
function sharedEdges(boxes,limit){
  const edges=[];
  for(const a of boxes)for(const b of boxes){
    if(a===b)continue;
    for(const axis of [0,1]){
      const across=1-axis;
      const gap=b.box[across]-a.box[across+2];
      const lo=Math.max(a.box[axis],b.box[axis]),hi=Math.min(a.box[axis+2],b.box[axis+2]);
      if(Math.abs(gap)>limit*1.5||hi-lo<limit*2)continue;
      edges.push({axis,lo,hi,c:(a.box[across+2]+b.box[across])/2});
    }
  }
  return edges;
}

function filledRuns(image,axis,c,lo,hi){
  const {width,height,data}=image;
  const ink=(p,z)=>{
    const x=axis?z:p,y=axis?p:z;
    if(x<0||y<0||x>=width||y>=height)return false;
    const i=4*(y*width+x);
    return Math.min(data[i],data[i+1],data[i+2])<145;
  };
  const runs=[];
  let start=null,last=0;
  for(let p=Math.ceil(lo);p<=hi;p++){
    if(ink(p,c)&&ink(p,c-1)&&ink(p,c+1)){
      if(start===null||p-last>3){
        start=p;
        runs.push({start,end:p});
      }
      last=p;
      runs.at(-1).end=p;
    }
  }
  return runs.filter(r=>r.end-r.start>=8);
}

function recoverEdge(image,walls,edge,limit){
  const {axis,lo,hi,c}=edge,across=1-axis;
  const crossings=walls.filter(w=>axisOf(w)===across&&w[across]<=c+limit&&w[across+2]>=c-limit);
  const left=crossings.filter(w=>Math.abs(w[axis]-lo)<=limit).sort((a,b)=>Math.abs(a[axis]-lo)-Math.abs(b[axis]-lo))[0];
  const right=crossings.filter(w=>Math.abs(w[axis]-hi)<=limit).sort((a,b)=>Math.abs(a[axis]-hi)-Math.abs(b[axis]-hi))[0];
  if(!left||!right||right[axis]-left[axis]<limit*2)return;
  const start=left[axis],end=right[axis];
  if(walls.some(w=>axisOf(w)===axis&&Math.abs(w[across]-c)<limit&&w[axis]<end&&w[axis+2]>start))return;
  let best;
  for(let z=Math.round(c-limit);z<=c+limit;z++){
    const runs=filledRuns(image,axis,z,start,end);
    const length=runs.reduce((sum,r)=>sum+r.end-r.start,0);
    if(length<(end-start)*.45||runs[0].start>start+limit||runs.at(-1).end<end-limit)continue;
    const score=length-Math.abs(z-c)*.1;
    if(!best||score>best.score)best={z,runs,score};
  }
  if(!best)return;
  const {z,runs}=best;
  const gap=runs.slice(1).map((r,i)=>[runs[i].end,r.start]).sort((a,b)=>b[1]-b[0]-a[1]+a[0])[0];
  if(gap&&gap[1]-gap[0]>Math.min(image.width,image.height)*.2)return;
  return {wall:line(axis,start,end,z,Math.min(left[4],right[4],limit/2)),gap};
}

function freeEnds(walls){
  const endpoints=walls.flatMap(w=>[0,2].map(i=>({w,i,x:w[i],y:w[i+1]})));
  return endpoints.filter(({w,x,y})=>!walls.some(q=>{
    if(q===w)return false;
    const dx=q[2]-q[0],dy=q[3]-q[1];
    const f=Math.max(0,Math.min(1,((x-q[0])*dx+(y-q[1])*dy)/(dx*dx+dy*dy)));
    return Math.hypot(x-q[0]-dx*f,y-q[1]-dy*f)<=Math.max(3,q[4]*.6);
  }));
}

// Two measured jambs can bound an angled door. Require a swing or a
// shared boundary with solid ink at both ends, never a box alone.
function connectJambs(image,walls,openings,boxes){
  const ends=walls.flatMap(w=>[0,2].map(i=>({w,i,x:w[i],y:w[i+1]})));
  const maxGap=Math.min(image.width,image.height)*.12;
  for(const [i,a] of ends.entries())for(const b of ends.slice(i+1)){
    if(a.w===b.w||axisOf(a.w)===axisOf(b.w)||axisOf(a.w)>=0&&axisOf(b.w)>=0)continue;
    // Both jambs can propose the same diagonal, in opposite directions.
    if(walls.some(w=>w[0]===a.x&&w[1]===a.y&&w[2]===b.x&&w[3]===b.y||
      w[0]===b.x&&w[1]===b.y&&w[2]===a.x&&w[3]===a.y))continue;
    const dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy);
    if(L<18||L>maxGap||Math.min(Math.abs(dx),Math.abs(dy))<L*.35)continue;
    const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
    if(!boxes.some(({box})=>x>=box[0]-L*.4&&x<=box[2]+L*.4&&y>=box[1]-L*.4&&y<=box[3]+L*.4))continue;
    const crosses=walls.some(w=>Math.min(Math.hypot(w[0]-x,w[1]-y),Math.hypot(w[2]-x,w[3]-y))<L*.3);
    const blocked=walls.some(w=>axisOf(w)>=0&&Math.abs(w[1-axisOf(w)]-(axisOf(w)?x:y))<3&&
      w[axisOf(w)]<=(axisOf(w)?y:x)&&w[axisOf(w)+2]>=(axisOf(w)?y:x));
    if(crosses||blocked)continue;
    const swings=[0,.05,.1].some(f=>blueprintDoorSwing(image,
      {x:a.x+dx*f,y:a.y+dy*f},{x:b.x-dx*f,y:b.y-dy*f},6));
    if(!swings)continue;
    openings.push({type:'door',wallIndex:walls.length,x,y,width:L-4});
    walls.push([a.x,a.y,b.x,b.y,Math.min(a.w[4],b.w[4])]);
    break;
  }
}

export function recoverPartitions(image,walls,openings,labels){
  const boxes=labels.filter(r=>r.box&&r.label);
  if(!boxes.length)return;
  const limit=Math.min(image.width,image.height)*.025;
  for(const edge of sharedEdges(boxes,limit)){
    const match=recoverEdge(image,walls,edge,limit);
    if(!match)continue;
    const {wall,gap}=match;
    if(gap&&gap[1]-gap[0]>=18){
      const middle=(gap[0]+gap[1])/2;
      openings.push({type:'door',wallIndex:walls.length,x:edge.axis?wall[0]:middle,y:edge.axis?middle:wall[1],width:gap[1]-gap[0]});
    }
    walls.push(wall);
  }
  recoverReturns(image,walls,openings,boxes);
  connectJambs(image,walls,openings,boxes);
}

function recoverReturns(image,walls,openings,boxes){
  const limit=Math.min(image.width,image.height)*.12;
  const ends=freeEnds(walls);
  for(const {w,i,x,y} of ends){
    const axis=axisOf(w);
    if(axis<0)continue;
    const across=1-axis,at=axis?y:x,c=axis?x:y;
    for(const q of walls){
      if(q===w||axisOf(q)!==axis)continue;
      const delta=q[across]-c,other=i===0?q[axis+2]:q[axis];
      const gap=(at-other)*(i===0?1:-1);
      if(gap<18||gap>limit||Math.abs(delta)<w[4]||Math.abs(delta)>limit*.7)continue;
      if(!boxes.some(r=>Math.abs(r.box[across+2]-c)<limit*.25&&Math.abs(r.box[axis+2]-at)<limit*.7))continue;
      const lo=Math.min(c,q[across]),hi=Math.max(c,q[across]);
      const runs=filledRuns(image,across,Math.round(at),lo,hi);
      if(!runs.some(r=>r.end-r.start>hi-lo-w[4]))continue;
      walls.push(line(across,lo,hi,at,Math.min(w[4],q[4])));
      const middle=(at+other)/2;
      openings.push({type:'door',wallIndex:walls.indexOf(q),x:axis?q[across]:middle,y:axis?middle:q[across],width:gap-4});
      q[i===0?axis+2:axis]=at;
      break;
    }
  }
}
