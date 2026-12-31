// Exact integration of piecewise-linear polygon unions and differences.
// Every vertex and edge intersection partitions x into slabs with linear bounds.
const EPS=1e-9;
function edges(polygons){return polygons.flatMap(p=>p.map((a,i)=>[a,p[(i+1)%p.length]]));}
function partitionXs(polygons){
 const segments=edges(polygons),xs=polygons.flatMap(p=>p.map(v=>v.x));
 const sorted=segments.map(([a,b],index)=>({index,lo:Math.min(a.x,b.x),hi:Math.max(a.x,b.x),z0:Math.min(a.z,b.z),z1:Math.max(a.z,b.z)})).sort((a,b)=>a.lo-b.lo);
 // Only edges with overlapping bounds can intersect. Keep original operand
 // order so the intersection arithmetic is identical to the all-pairs version.
 for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length&&sorted[j].lo<=sorted[i].hi;j++){
  const first=sorted[i],second=sorted[j];
  if(first.z1<second.z0||second.z1<first.z0)continue;
  const [a,b]=segments[Math.min(first.index,second.index)],[c,d]=segments[Math.max(first.index,second.index)];
  const ux=b.x-a.x,uz=b.z-a.z,vx=d.x-c.x,vz=d.z-c.z,den=ux*vz-uz*vx;
  if(Math.abs(den)<EPS)continue;
  const t=((c.x-a.x)*vz-(c.z-a.z)*vx)/den,u=((c.x-a.x)*uz-(c.z-a.z)*ux)/den;
  if(t>EPS&&t<1-EPS&&u>EPS&&u<1-EPS)xs.push(a.x+t*ux);
 }
 return xs.sort((a,b)=>a-b);
}
function spanSweep(polygons){
 const pending=polygons.map(p=>({p,lo:Math.min(...p.map(v=>v.x)),hi:Math.max(...p.map(v=>v.x))})).sort((a,b)=>a.lo-b.lo);
 const active=new Set();let cursor=0;
 return x=>{
  while(cursor<pending.length&&pending[cursor].lo<x)active.add(pending[cursor++]);
  const open=[];
  for(const entry of active)if(entry.hi<=x)active.delete(entry);else open.push(entry.p);
  return spans(open,x);
 };
}
function union(intervals){
 if(intervals.length<2)return intervals;
 intervals.sort((a,b)=>a[0]-b[0]);
 const result=[intervals[0]];
 for(let i=1;i<intervals.length;i++){
  const next=intervals[i],last=result[result.length-1];
  if(next[0]<=last[1]+EPS)last[1]=Math.max(last[1],next[1]);else result.push(next);
 }
 return result;
}
// The hot loop of every slab: plain loops, one array per interval.
function spans(polygons,x){
 const found=[],crossings=[];
 for(const p of polygons){
  crossings.length=0;
  for(let i=0,n=p.length;i<n;i++){
   const a=p[i],b=p[i+1===n?0:i+1],ax=a.x,bx=b.x;
   if(ax<bx?x>ax&&x<bx:x>bx&&x<ax)crossings.push(a.z+(b.z-a.z)*(x-ax)/(bx-ax));
  }
  if(crossings.length===2){
   const c=crossings[0],d=crossings[1];
   found.push(c<=d?[c,d]:[d,c]);
  }else{
   crossings.sort((a,b)=>a-b);
   for(let i=0;i+1<crossings.length;i+=2)found.push([crossings[i],crossings[i+1]]);
  }
 }
 return union(found);
}
function length(positive,cuts){
 let sum=0;
 for(const [lo,hi] of positive){
  let amount=hi-lo;
  for(const [a,b] of cuts)amount-=Math.max(0,Math.min(hi,b)-Math.max(lo,a));
  sum+=Math.max(0,amount);
 }
 return sum;
}
export function polygonDifferenceArea(positive,negative=[]){
 const polygons=[...positive,...negative];
 if(polygons.some(p=>!Array.isArray(p)||p.length<3||p.some(v=>!Number.isFinite(v.x)||!Number.isFinite(v.z))))return null;
 const xs=partitionXs(polygons),positives=spanSweep(positive),negatives=spanSweep(negative);let area=0;
 for(let i=1;i<xs.length;i++){
  const width=xs[i]-xs[i-1];if(width<EPS)continue;
  // Midpoint integrates a linear length exactly, without vertex ambiguity.
  const x=(xs[i]+xs[i-1])/2;
  area+=width*length(positives(x),negatives(x));
 }
 return Math.max(0,area);
}

export function polygonBooleanArea(groups,accept){
 const polygons=groups.flat();
 if(polygons.some(p=>!Array.isArray(p)||p.length<3||p.some(v=>!Number.isFinite(v.x)||!Number.isFinite(v.z))))return null;
 return sweptArea(partitionXs(polygons),groups.map(spanSweep),accept);
}
function sweptArea(xs,sweeps,accept){
 const count=sweeps.length,ranges=new Array(count),cursors=new Array(count),inside=new Array(count),zs=[];let area=0;
 for(let i=1;i<xs.length;i++){
  const width=xs[i]-xs[i-1];if(width<EPS)continue;
  zs.length=0;
  for(let k=0;k<count;k++){
   const r=ranges[k]=sweeps[k]((xs[i]+xs[i-1])/2);cursors[k]=0;
   for(let n=0;n<r.length;n++)zs.push(r[n][0],r[n][1]);
  }
  zs.sort((a,b)=>a-b);let total=0;
  for(let j=1;j<zs.length;j++){
   const mid=(zs[j]+zs[j-1])/2;
   for(let k=0;k<count;k++){
    const r=ranges[k];
    while(cursors[k]<r.length&&r[cursors[k]][1]<=mid)cursors[k]++;
    const interval=r[cursors[k]];inside[k]=!!interval&&mid>interval[0]&&mid<interval[1];
   }
   if(accept(inside))total+=zs[j]-zs[j-1];
  }
  area+=width*total;
 }
 return Math.max(0,area);
}

/* polygonBooleanArea for an `accept` that is false wherever groups[0] is not:
   the same number, bit for bit, without sweeping the rest of a big plan. Only
   the column over groups[0] can add area, so only its polygons cut slabs, and
   only those level with it can change a span inside it. */
export function polygonAreaWithin(groups,accept){
 if(groups.some(g=>g.some(p=>!Array.isArray(p)||p.length<3||p.some(v=>!Number.isFinite(v.x)||!Number.isFinite(v.z)))))return null;
 let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
 for(const p of groups[0])for(const v of p){x0=Math.min(x0,v.x);x1=Math.max(x1,v.x);z0=Math.min(z0,v.z);z1=Math.max(z1,v.z);}
 const near=(p,axis,lo,hi)=>p.some(v=>v[axis]>=lo-1)&&p.some(v=>v[axis]<=hi+1);
 const column=groups.map(g=>g.filter(p=>near(p,'x',x0,x1)));
 const xs=partitionXs(column.flat()),sweeps=column.map(g=>spanSweep(g.filter(p=>near(p,'z',z0,z1))));
 return sweptArea(xs,sweeps,accept);
}

// The same x partition as the area integral. Between events, boundaries
// cannot cross. Each accepted span sweeps a convex trapezoid (or triangle).
// This handles disconnected remnants, touching cuts and overlapping holes.
export function polygonCells(outline, cuts, removed = false) {
  const loops = [outline, ...cuts], xs = partitionXs(loops), cells = [];
  const segments = loops.flatMap((loop, index) => edges([loop]).map(([a,b]) => ({
    index, lo: Math.min(a.x,b.x), hi: Math.max(a.x,b.x),
    at: x => a.z + (b.z-a.z)*(x-a.x)/(b.x-a.x),
  })));
  for (let i = 1; i < xs.length; i++) {
    const l = xs[i-1], r = xs[i], x = (l+r)/2;
    if (r-l < EPS) continue;
    const hits = segments.filter(e => e.lo < x && e.hi > x).sort((a,b) => a.at(x)-b.at(x));
    const active = new Set();
    for (let j = 1; j < hits.length; j++) {
      const low = hits[j-1], high = hits[j];
      if (!active.delete(low.index)) active.add(low.index);
      if (!active.has(0) || (active.size > 1) !== removed || high.at(x)-low.at(x) < EPS) continue;
      const cell = [{ x:l, z:low.at(l) }, { x:r, z:low.at(r) }];
      if (high.at(r)-low.at(r) > EPS) cell.push({ x:r, z:high.at(r) });
      if (high.at(l)-low.at(l) > EPS) cell.push({ x:l, z:high.at(l) });
      if (cell.length >= 3) cells.push(cell);
    }
  }
  return cells;
}
