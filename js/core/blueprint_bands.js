// Measure across the ink. A longitudinal run often includes the stroke of a
// dimension line or a crossing, neither of which should widen the whole wall.
const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
const overlap=(s,t)=>Math.min(s.b,t.b)-Math.max(s.a,t.a);

function crossSection(mask,width,height,s,p){
  const along=s.vertical?height:width,across=s.vertical?width:height;
  if(p<0||p>=along)return null;
  const ink=c=>c>=0&&c<across&&mask[s.vertical?p*width+c:c*width+p];
  const center=Math.round(s.c),radius=Math.ceil(s.thickness*.75);
  let lo=center,hi=center;
  while(lo>=center-radius&&!ink(lo))lo--;
  while(hi<=center+radius&&!ink(hi))hi++;
  if(hi>center+radius||lo<center-radius)return null;
  let count=0;
  for(let c=lo;c<=hi;c++)count+=ink(c);
  while(ink(lo-1)){lo--;count++;}
  while(ink(hi+1)){hi++;count++;}
  const thickness=hi-lo+1;
  if(thickness>s.thickness*1.8||count<thickness*.55)return null;
  return {c:(lo+hi)/2,thickness};
}

export function measureBands(mask,width,height,segments,minThickness){
  const profiles=[];
  for(const s of segments){
    const samples=[];
    let gaps=0,blank=0;
    for(let p=Math.ceil(s.a);p<=s.b;p++){
      const sample=crossSection(mask,width,height,s,p);
      if(!sample){blank++;continue;}
      if(blank>Math.max(2,minThickness))gaps++;
      blank=0;
      samples.push(sample);
    }
    const length=s.b-s.a+1;
    if(samples.length<length*.45||gaps>2&&samples.length<length*.7)continue;
    const thickness=median(samples.map(p=>p.thickness));
    if(thickness<minThickness||thickness<minThickness*1.5&&length<minThickness*14)continue;
    const c=median(samples.map(p=>p.c));
    profiles.push({...s,c,thickness});
  }
  return profiles.filter((s,i)=>!profiles.some((t,j)=>j!==i&&t.vertical===s.vertical&&
    Math.abs(t.c-s.c)<Math.max(s.thickness,t.thickness)*.6&&overlap(t,s)>.75*(s.b-s.a)&&
    (t.thickness>s.thickness||t.thickness===s.thickness&&t.b-t.a>s.b-s.a)));
}

// Look for a bevel where two perpendicular runs meet. Require an ink ribbon
// through the inside of the corner and empty paper at the square intersection.
export function bevelCorners({width,height},mask,walls,materials){
  const ink=(x,y)=>mask[Math.round(y)*width+Math.round(x)]||0;
  for(const h of walls.filter(w=>w[1]===w[3]))for(const v of walls.filter(w=>w[0]===w[2])){
    const x=v[0],y=h[1],t=Math.min(h[4],v[4]);
    if(Math.max(h[4],v[4])>t*1.8)continue;
    const hx=Math.abs(h[0]-x)<Math.abs(h[2]-x)?0:2;
    const vy=Math.abs(v[1]-y)<Math.abs(v[3]-y)?1:3;
    if(Math.abs(h[hx]-x)>t||Math.abs(v[vy]-y)>t)continue;
    const sx=hx?-1:1,sy=vy===1?1:-1;
    // The outside corner must be cut away. Dimension lines can cross it.
    let outside=0;
    for(let p=0;p<t*.6;p++)for(let q=0;q<t*.6;q++)outside+=ink(x-sx*p,y-sy*q);
    if(outside>t*t*.18)continue;
    let best=0,cut=0;
    for(let d=Math.ceil(t*.8);d<=Math.min(t*3,Math.abs(h[2]-h[0])/2,Math.abs(v[3]-v[1])/2);d++){
      let hits=0,total=0;
      for(let p=d*.25;p<d*.75;p++)for(let r=-t*.25;r<=t*.25;r++){
        hits+=ink(x+sx*(p+r),y+sy*(d-p+r));total++;
      }
      const score=hits/total;
      if(ink(x+sx*d*.65,y+sy*d*.65))continue;
      if(score>.8&&score>best){best=score;cut=d;}
    }
    if(!cut)continue;
    h[hx]=x+sx*cut;
    v[vy]=y+sy*cut;
    materials.push(materials[walls.indexOf(h)]===materials[walls.indexOf(v)]?materials[walls.indexOf(h)]:null);
    walls.push([h[hx],y,x,v[vy],t]);
  }
}

export function refineBandWidths(image,mask,walls){
  for(const w of walls){
    const vertical=w[0]===w[2],axis=vertical?1:0;
    const samples=[];
    for(let p=Math.ceil(w[axis]);p<=w[axis+2];p++){
      const sample=crossSection(mask,image.width,image.height,{vertical,c:w[1-axis],thickness:w[4]},p);
      if(sample&&sample.thickness>=w[4]*.45)samples.push(sample);
    }
    if(samples.length<(w[axis+2]-w[axis])*.25)continue;
    w[4]=median(samples.map(s=>s.thickness));
    w[1-axis]=w[3-axis]=median(samples.map(s=>s.c));
  }
}
