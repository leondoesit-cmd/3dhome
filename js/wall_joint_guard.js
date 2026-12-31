// One decision for the joint. For runs, remove only collinear splits of
// identical section (thickness, layers, kind and height). The union must
// equal the historic c4036779 union on that unsplit joint in BOTH directions.
// For bevels, bridges and branches, additions must lie in bounded polygons
// formed by the face lines of the two arms and the connecting wall. Only
// projecting tips swept by a bevel may be trimmed. Without a reference or
// a successful proof keep every historic cut, including the internal seams.
import { jointContext, jointOpenings, wallGeom, wallOutline, wallBandOutline } from "./geometry.js";
import { jointCuts } from "./wall_dependencies.js";
import { bevelEnd, branchEnd, junctionRole, wallAssemblyLayers } from "./wall_junctions.js";
import { wallCoresAt } from "./wall_cores.js";
import { polygonDifferenceArea as area } from "./polygon_area.js";

const EPS=1e-7;
const cross=(a,b,c)=>(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
const same=(a,b)=>Math.abs(a.x-b.x)<1e-9 && Math.abs(a.z-b.z)<1e-9;

export function acceptJoint(w,node,height,context) {
  if (context.trial) return true;
  const levels=context.decisions ||= new Map();
  let decisions=levels.get(height);
  if (!decisions) levels.set(height,decisions=new Map());
  if (decisions.has(w)) return decisions.get(w);
  const full=context.complete ? context : context.full ||= jointContext(null,context.walls);
  const arm=full.arms.get(node).find(a=>a===w || a.id!=null && String(a.id)===String(w.id));
  if (!arm) return false;
  if (decisions.has(arm)) return decisions.get(arm);
  const group=jointCuts(full,height,node).groups.get(arm);
  if (!group) return false;
  const trial={...full,arms:group.arms,trial:true};
  const walls=group.members, bridges=new Set(), runs=new Map(), contacts=[];
  for (const a of walls) {
    for (const n of [a.a,a.b]) {
      const cut=bevelEnd(a,n,height,trial) || branchEnd(a,n,height,trial);
      if (!cut) continue;
      if (cut.bends ? branchMeetsOpening(a,n,cut,trial) : reachesOpening(a,n,cut,height,trial)) {
        for (const member of walls) decisions.set(member,false);
        return false;
      }
      if (cut.bridge) bridges.add(a);
      if (cut.run) runs.set(cut.path[0].w,cut.path);
      if (cut.bends) {
        for (let i=0;i<cut.walls.length;i+=3) {
          const [run,k,last]=cut.walls.slice(i,i+3);
          contacts.push([a,run,k],[a,k,last]);
        }
      }
    }
  }
  const ok=validFootprint(walls,bridges,runs,contacts,height,trial);
  for (const a of walls) decisions.set(a,ok);
  return ok;
}

// Only the host is clipped at its jambs. Check the full sweep from
// the node to either tip, looking into BOTH pieces at every seam.
function reachesOpening(w,node,cut,height,context) {
  const holes=jointOpenings(context,w.id);
  if (!holes.length) return false;
  const g=wallGeom(w), atA=node===w.a, p=atA ? g.a:g.b;
  const station=q=>(q.x-p.x)*g.ux+(q.z-p.z)*g.uz;
  const half=w.thickness/2;
  const old=wallBandOutline(w,-half,half,height,false,{...context,historic:true});
  if (!old) return true;
  const prior=atA ? [old.a0,old.a1]:[old.b1,old.b0];
  const tips=[...prior,cut[-1],cut[1]].map(station);
  const lo=Math.min(0,...tips), hi=Math.max(0,...tips);
  if (hi-lo<EPS) return false;
  return holes.some(o=>{
    const s=atA ? o.s:o.s-g.L;
    return s+o.width/2>=lo-EPS && s-o.width/2<=hi+EPS;
  });
}

// A branch that follows a bevel ends inside the walls it meets. It clips
// its own openings, but nobody clips it at theirs: neither its tips nor its full width at the
// node may stand beside an opening, on either half of the run it meets.
function branchMeetsOpening(w,node,cut,context) {
  const bg=wallGeom(w), p=node===w.a ? bg.a:bg.b, h=w.thickness/2;
  const tips=[cut[-1],cut[1],...cut.bends,{x:p.x-bg.uz*h,z:p.z+bg.ux*h},{x:p.x+bg.uz*h,z:p.z-bg.ux*h}].filter(Boolean);
  const met=new Set([...context.arms.get(node),...cut.walls]);
  met.delete(w);
  for (const m of met) {
    const holes=jointOpenings(context,m.id);
    if (!holes.length) continue;
    const g=wallGeom(m), at=tips.map(q=>(q.x-g.a.x)*g.ux+(q.z-g.a.z)*g.uz);
    const lo=Math.min(...at), hi=Math.max(...at);
    if (holes.some(o=>o.s+o.width/2>=lo-EPS && o.s-o.width/2<=hi+EPS)) return true;
  }
  return false;
}

function signed(p) {
  let sum=0;
  for (let i=2;i<p.length;i++) sum+=cross(p[0],p[i-1],p[i]);
  return sum/2;
}

function simple(poly) {
  // A consumed face is represented by two slots at the same apex.
  const p=poly.filter((v,i)=>!same(v,poly[(i+1)%poly.length]));
  const n=p.length;
  if (n<3 || !(Math.abs(signed(p))>1e-9)) return false;
  function separates(a,b,c,d) {
    const u=cross(a,b,c), v=cross(a,b,d);
    return u>1e-9 && v>1e-9 || u< -1e-9 && v< -1e-9;
  }
  for (let i=0;i<n;i++) {
    const a=p[i], b=p[(i+1)%n], c=p[(i+2)%n];
    if (Math.abs(cross(a,b,c))<1e-9 && (a.x-b.x)*(c.x-b.x)+(a.z-b.z)*(c.z-b.z)>0) return false;
    for (let j=i+2;j<n;j++) {
      if (!i && j===n-1) continue;
      const c=p[j],d=p[(j+1)%n];
      if (Math.max(a.x,b.x)<Math.min(c.x,d.x) || Math.max(c.x,d.x)<Math.min(a.x,b.x) ||
          Math.max(a.z,b.z)<Math.min(c.z,d.z) || Math.max(c.z,d.z)<Math.min(a.z,b.z)) continue;
      if (!separates(a,b,c,d) && !separates(c,d,a,b)) return false;
    }
  }
  return true;
}

function overlap(polys) {
  return polys.reduce((sum,p)=>sum+area([p]),0)-area(polys);
}

function validFootprint(walls,bridges,runs,contacts,height,trial) {
  const historic={...trial,historic:true};
  // A shorter competing bridge may have claimed just one of these
  // nodes. Never publish half a bridge.
  for (const k of bridges) {
    for (const n of [k.a,k.b]) if (!bevelEnd(k,n,height,trial)?.bridge) return false;
    contacts.push(bevelEnd(k,k.a,height,trial).walls);
  }
  const before=[], after=[], old=new Map(), next=new Map(), seen=new Set();
  for (const w of walls) {
    const p=wallOutline(w,height,trial);
    if (!p || !(signed(p)<-1e-9) || !simple(p)) return false;
    const original=wallOutline(w,height,historic);
    old.set(w,original);
    next.set(w,p);
    before.push(original);
    after.push(p);
    // On a convex quadrilateral every layer is a convex combination
    // of its edges. Check the actual section for compound end paths.
    if (p.length===4 && p.some((a,i)=>cross(a,p[(i+1)%4],p[(i+2)%4])>EPS)) return false;
    if (p.length>4) {
      const h=w.thickness/2;
      const bands=[], cuts=[-h,0,h];
      let offset=-h;
      for (const layer of wallAssemblyLayers(w)) {
        offset+=Number(layer.thickness);
        if (offset<h-EPS && offset>-h+EPS && Math.abs(offset)>EPS) cuts.push(offset);
      }
      cuts.sort((a,b)=>a-b);
      for (let i=1;i<cuts.length;i++) {
        const lo=cuts[i-1], hi=cuts[i];
        const q=wallBandOutline(w,lo,hi,height,false,trial);
        if (!q) return false;
        const band=q.points || [q.a0,q.b0,q.b1,q.a1];
        if (!simple(band) || area([band],[p])>EPS) return false;
        bands.push(band);
      }
      if (area([p],bands)>EPS || overlap(bands)>EPS) return false;
    }
    for (const n of [w.a,w.b]) {
      if (seen.has(n) || trial.arms.get(n)?.length<3) continue;
      seen.add(n);
      for (const [ctx,polys] of [[trial,after],[historic,before]]) {
        for (const core of wallCoresAt(w,height,ctx)) if (core.node===n) {
          if (ctx===trial && !simple(core.points)) return false;
          polys.push(core.points);
        }
      }
    }
  }
  const reference=runs.size ? unsplitFootprint(runs.values(),walls,height,historic) : before;
  if (!reference) return false;
  // A nearby bridge must never supply an allowance for an invalid run.
  // Prove the run alone first when both kinds of cut are present.
  if (runs.size && contacts.length) {
    const runOnly=footprints(walls,height,{...trial,runsOnly:true});
    if (!contained(runOnly,reference) || !contained(reference,runOnly)) return false;
  }
  if (!contained(reference,after) && (!bridges.size ||
      !contained(reference,[...after,...trimmedTips(bridges,old,next,height,trial)]))) return false;
  if (!contained(after,reference) && (!contacts.length ||
      !contained(after,[...reference,...contacts.flatMap(facePolygons)]))) return false;
  return overlap(after)<=overlap(reference)+EPS;
}

function contained(subject,cover) {
  const difference=area(subject,cover);
  return difference!=null && difference<=EPS;
}

// Read the historic code on a virtual wall. Keep the direction of the
// first piece (location offset and layer order), both outside joins and
// the original opening stations relative to the new start. A branch at
// an internal split still sees its two through arms at that node.
function unsplitFootprint(runs,walls,height,historic) {
  const arms=new Map(historic.arms), removed=new Set(), merged=[];
  const ctx={arms,historic:true,openings:new Map(historic.openings),walls:historic.walls};
  for (const path of runs) {
    const first=path[0], last=path.at(-1), reverse=first.w.b===first.from;
    const w={...first.w,join:{}}, holes=[];
    for (const [piece,n,end] of [[first.w,first.from,reverse?"b":"a"],[last.w,last.to,reverse?"a":"b"]]) {
      w[end]=n;
      w.join[end]=piece.join?.[piece.a===n?"a":"b"];
      arms.set(n,arms.get(n).map(a=>a===piece?w:a));
    }
    const g=wallGeom(w);
    for (const {w:piece} of path) {
      if (removed.has(piece)) return null;
      removed.add(piece);
      const p=wallGeom(piece);
      for (const o of jointOpenings(historic,piece.id)) {
        const s=(p.a.x-g.a.x+p.ux*o.s)*g.ux+(p.a.z-g.a.z+p.uz*o.s)*g.uz;
        holes.push({...o,wall:w.id,s});
      }
    }
    ctx.openings.set(String(w.id),holes);
    merged.push(w);
  }
  return footprints(merged.concat([...walls].filter(w=>!removed.has(w))),height,ctx);
}

function footprints(walls,height,ctx) {
  const result=[], seen=new Set();
  for (const w of walls) {
    result.push(wallOutline(w,height,ctx));
    for (const n of [w.a,w.b]) {
      if (seen.has(n) || ctx.arms.get(n)?.length<3) continue;
      seen.add(n);
      for (const core of wallCoresAt(w,height,ctx)) if (core.node===n) result.push(core.points);
    }
  }
  return result;
}

// Three pairs of parallel face lines. The bounded regions are covered by
// the parallelograms between two pairs and triangles using all three.
// Include parallel runs of a jog as a single family of parallel lines.
function facePolygons(walls) {
  const families=[], polygons=[];
  const det=(u,v)=>u.x*v.z-u.z*v.x;
  for (const w of walls) {
    const g=wallGeom(w), d={x:g.ux,z:g.uz};
    let family=families.find(lines=>Math.abs(det(lines[0].d,d))<1e-10);
    if (!family) families.push(family=[]);
    for (const h of [-w.thickness/2,w.thickness/2])
      family.push({d,p:{x:g.a.x-h*d.z,z:g.a.z+h*d.x}});
  }
  function meet(a,b) {
    const t=det({x:b.p.x-a.p.x,z:b.p.z-a.p.z},b.d)/det(a.d,b.d);
    return {x:a.p.x+t*a.d.x,z:a.p.z+t*a.d.z};
  }
  for (let i=0;i<families.length;i++) for (let j=0;j<i;j++) {
    const a=families[i], b=families[j];
    for (const lines of [a,b]) {
      const d=lines[0].d;
      lines.sort((u,v)=>det(d,u.p)-det(d,v.p));
    }
    polygons.push([meet(a[0],b[0]),meet(a[0],b.at(-1)),meet(a.at(-1),b.at(-1)),meet(a.at(-1),b[0])]);
  }
  if (families.length===3) for (const a of families[0]) for (const b of families[1]) for (const c of families[2])
    polygons.push([meet(a,b),meet(b,c),meet(c,a)]);
  return polygons;
}

// A bevel can trim a projecting cap and the old edge leading to it.
// Limit the allowance to the sweep of those edges, never to a bounding
// box around the joint. Runs, seams and branches get no allowance.
function trimmedTips(bridges,old,next,height,trial) {
  const tips=[];
  for (const k of bridges) {
    const poly=next.get(k), prior=old.get(k);
    for (const i of [0,2]) {
      const a=poly[i], b=poly[i+1];
      if (cross(a,b,prior[i])>EPS || cross(a,b,prior[i+1])>EPS)
        tips.push([a,b,prior[i+1],prior[i]]);
    }
    for (const node of [k.a,k.b]) {
      const end=bevelEnd(k,node,height,trial);
      if (!end?.bridge) continue;
      const arm=end.walls.find(a=>a!==k && (a.a===node || a.b===node));
      const p=old.get(arm);
      if (!p || p.length!==4) continue;
      const [a,b]=arm.a===node ? [p[3],p[0]] : [p[1],p[2]];
      if (junctionRole(arm,node,height,trial)==="owner" ||
          [0,2].some(i=>cross(poly[i],poly[i+1],a)>EPS || cross(poly[i],poly[i+1],b)>EPS))
        tips.push([a,b,end[-1],end[1]]);
    }
  }
  return tips;
}
