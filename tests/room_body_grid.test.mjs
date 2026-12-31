// Geometric oracle independent of room_body, wallLayerBands and the command's
// graph-line choices. These fixtures use uniform slabs with known offsets.
import "./helpers/israel_region.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {roomCyclesOf} from "../js/geometry.js";
import {roomClearArea} from "../js/room_area.js";
import {roomMeasurements} from "../js/room_summary.js";
import {prepareRoomCreate,applyRoomCreate,roomDraftBounds} from "../js/commands/room_create.js";

const refs = [{loc:"face",dimSide:1},{loc:"center",dimSide:0},{loc:"face",dimSide:-1},
  {datum:"interior"},{loc:"center",dimSide:1},{loc:"center",dimSide:-1}];
const close = (a,b) => assert.ok(Math.abs(a-b)<0.01,a+" vs "+b);
const rect = (x,z,w,d) => [{x,z},{x:x+w,z},{x:x+w,z:z+d},{x,z:z+d}];
const extent = (poly,axis) => [Math.min(...poly.map(p=>p[axis])),Math.max(...poly.map(p=>p[axis]))];

function polygon(st,w,opening) {
  const a=st.nodes[w.a], b=st.nodes[w.b], h=w.thickness/2;
  const L=Math.hypot(b.x-a.x,b.z-a.z), ux=(b.x-a.x)/L, uz=(b.z-a.z)/L;
  const off=w.loc==="face" ? -h*w.dimSide :
    w.datum==="interior" ? -h : w.datum==="exterior" ? h : -Number(w.datum||0)||0;
  const point=(s,t)=>({x:a.x+s*ux-(t+off)*uz,z:a.z+s*uz+(t+off)*ux});
  const [lo,hi]=opening ? [opening.s-opening.width/2,opening.s+opening.width/2] : [0,L];
  return [point(lo,-h),point(hi,-h),point(hi,h),point(lo,h)];
}

function intersects(p,q) {
  for (const poly of [p,q]) for (let i=0;i<2;i++) {
    const a=poly[i], b=poly[i+1];
    const project=pt=>pt.x*(a.z-b.z)+pt.z*(b.x-a.x);
    const u=p.map(project), v=q.map(project);
    if (Math.min(Math.max(...u),Math.max(...v))-Math.max(Math.min(...u),Math.min(...v))<=1e-5) return false;
  }
  return true;
}

function add(st,a,b,spec) {
  const node=p=>{
    const i=st.nodes.findIndex(n=>n.x===p.x && n.z===p.z);
    return i<0 ? st.nodes.push(p)-1 : i;
  };
  const w={a:node(a),b:node(b),id:st.idc++,...spec};
  st.walls.push(w);
  return w;
}
function block(st,x,z,w,d,spec) {
  const p=rect(x,z,w,d);
  return p.map((a,i)=>add(st,a,p[(i+1)%4],spec));
}
function reverse(st,w) {
  [w.a,w.b]=[w.b,w.a];
  if (w.dimSide) w.dimSide*=-1;
  if (w.datum) w.datum=w.datum==="interior"?"exterior":"interior";
  for (const o of st.openings.filter(o=>o.wall===w.id)) {
    const a=st.nodes[w.a], b=st.nodes[w.b];
    o.s=Math.hypot(b.x-a.x,b.z-a.z)-o.s;
  }
}
function cutouts(st) {
  return st.openings.map(o=>{
    const poly=polygon(st,st.walls.find(w=>w.id===o.wall),o);
    return [o.id,o.width,o.height,...extent(poly,"x"),...extent(poly,"z")];
  });
}
const loops = st=>roomCyclesOf(st.walls,st.nodes,st);
const sizes = (st,rooms)=>rooms.map(r=>roomMeasurements(st,r).interior).sort((a,b)=>a.width-b.width||a.depth-b.depth);

function verify(st,before,draft,key,params,expected) {
  const rooms=loops(st), room=rooms.find(r=>r.key===key);
  assert.ok(room);
  const {interior,interiorBounds:b}=roomMeasurements(st,room);
  for (const k of ["width","depth"]) {
    close(interior[k],draft[k]);
    if (params.inside) close(interior[k],params.inside[k]);
  }
  if (expected) {
    const [a,,c]=expected;
    close(b.x0,a.x); close(b.z0,a.z); close(b.x1,c.x); close(b.z1,c.z);
  } else assert.deepEqual(sizes(st,rooms.filter(r=>r!==room)),sizes(before,loops(before)));
  const bodies=st.walls.map(w=>polygon(st,w));
  // Each original slab must still be covered end to end by pieces on
  // those exact two face lines. Project even diagonal slabs in their own frame.
  if (expected) for (const wall of before.walls) {
    const [a,b]=polygon(before,wall);
    const length=Math.hypot(b.x-a.x,b.z-a.z), ux=(b.x-a.x)/length, uz=(b.z-a.z)/length;
    let covered=0;
    for (const slab of bodies) {
      const local=slab.map(p=>({x:(p.x-a.x)*ux+(p.z-a.z)*uz,z:(p.z-a.z)*ux-(p.x-a.x)*uz}));
      const [lo,hi]=extent(local,"z");
      if (Math.abs(lo)>1e-5 || Math.abs(hi-wall.thickness)>1e-5 || Math.abs(local[1].z-local[0].z)>1e-5) continue;
      const [start,end]=extent(local,"x");
      covered+=Math.max(0,Math.min(length,end)-Math.max(0,start));
    }
    close(covered,length);
  }
  const ids=key.split(","), boundary=bodies.filter((p,i)=>ids.includes(String(st.walls[i].id))).flat();
  for (const [axis,k] of [["x","outsideWidth"],["z","outsideDepth"]]) {
    const [lo,hi]=extent(boundary,axis);
    close(hi-lo,draft[k]);
  }
  const clear=expected ?? rect(b.x0,b.z0,interior.width,interior.depth);
  for (const [i,p] of bodies.entries()) {
    assert.ok(!intersects(p,clear),"a wall enters the room");
    for (const q of bodies.slice(i+1)) {
      const cross=(p[1].x-p[0].x)*(q[1].z-q[0].z)-(p[1].z-p[0].z)*(q[1].x-q[0].x);
      if (Math.abs(cross)<1e-6) assert.ok(!intersects(p,q),"parallel overlap");
    }
  }
  const oldCuts=cutouts(before);
  cutouts(st).forEach((cut,i)=>cut.forEach((n,j)=>close(n,oldCuts[i][j])));
  for (const o of st.openings) {
    const hole=polygon(st,st.walls.find(w=>w.id===o.wall),o);
    for (const [i,w] of st.walls.entries()) if (w.id!==o.wall) assert.ok(!intersects(bodies[i],hole));
  }
}

const seed=Number(process.env.ROOM_GRID_SEED||41793);
let next=seed;
const random=n=>((next=(Math.imul(next,1664525)+1013904223)>>>0)>>>8)%n;
const fresh=()=>({walls:[],nodes:[],openings:[],items:[],idc:10});
const counts={};
function exercise(name,base,params,expected,available) {
  // Rotate the fixture and both pointer samples by quarter turns. The left
  // normal and the measured face rotate with each wall.
  const turns=random(4);
  const rotate=p=>{
    const q={...p};
    for (let i=0;i<turns;i++) [q.x,q.z]=[-q.z,q.x];
    return q;
  };
  base={...base,nodes:base.nodes.map(rotate)};
  params={...params,from:rotate(params.from),to:rotate(params.to)};
  if (turns%2 && params.inside) params.inside={width:params.inside.depth,depth:params.inside.width};
  let reference;
  const c=counts[name]??={built:0,refused:0};
  // Flip a different subset for each scene and its complement. Every segment
  // appears in both directions, including the shared ones and door hosts.
  const mask=base.walls.map(()=>random(2));
  for (const flip of [false,true]) {
    const st=structuredClone(base);
    st.walls.forEach((w,i)=>{if (Boolean(mask[i])!==flip) reverse(st,w);});
    const before=structuredClone(st);
    const draft=roomDraftBounds(st,params.from,params.to,params,params.inside);
    const prep=prepareRoomCreate(params,{state:st});
    const label=JSON.stringify({name,params,seed,flip,expected,actual:prep.reason});
    assert.deepEqual(st,before);
    assert.equal(prep.reason,expected,label);
    assert.equal(draft.reason,expected,label);
    if (expected) {
      if (available) close(prep.available[turns%2?"depth":"width"],available);
      c.refused++;
    } else {
      assert.deepEqual(draft,prep.plan.params.previewBounds);
      if (["clicked","clicked face","exact","reverse gap"].includes(name)) {
        // The two rooms must share opposite sides of the new one.
        assert.equal(draft.parts.filter(side=>!side.length).length,2,label);
      }
      if (name==="extension") assert.ok(draft.shared,label);
      const size=[draft.width,draft.depth,draft.outsideWidth,draft.outsideDepth];
      reference??=size;
      assert.deepEqual(size,reference);
      const result=applyRoomCreate(prep.plan,{state:st});
      assert.ok(result.ok,label);
      verify(st,before,draft,result.effects.events[0].roomKey,params);
      c.built++;
    }
  }
}

test("Generated homes, independent polygon verdicts for both wall directions",t=>{
  for (const [i,host] of refs.entries()) for (const [j,ref] of refs.slice(0,3).entries()) {
    const ts=[10,20,30], thickness=ts[(i+j)%3], spec={...ref,thickness};
    const left={...host,thickness:ts[i%3]}, right={...refs[(i+j+1)%6],thickness:ts[(i+1)%3]};
    const x=random(520)-390, z=random(390)-200, w=310+random(130), d=370+random(90);
    const st=fresh(), a=block(st,x-w,z,w,d,left)[1];
    const gap=160+random(120), far=x+gap, b=block(st,far,z,w,d,right)[3];
    st.openings.push({id:150,wall:a.id,s:d-74,width:60,height:205,type:"door"},
      {id:151,wall:b.id,s:70,width:50,height:110,type:"window"});
    const [l0,l1]=extent(polygon(st,a),"x"), [r0,r1]=extent(polygon(st,b),"x");
    const space=r0-l1, depth=95+random(45), edge=thickness*(1-ref.dimSide);
    const from={x:(l0+l1)/2,z:z+80};
    // The two transverse walls run over the shared jambs. Test each
    // proposed slab against the actual door and window polygons as well.
    const jambs=st.openings.map(o=>polygon(st,st.walls.find(w=>w.id===o.wall),o));
    function obstruction(z0,x0,x1) {
      const top=z0+edge/2;
      const incoming=[rect(x0,top-thickness,x1-x0,thickness),rect(x0,top+depth,x1-x0,thickness)];
      if (jambs.some(hole=>incoming.some(wall=>intersects(wall,hole)))) return "OPENING_BLOCKED";
    }
    const across=obstruction(from.z,x,far);
    for (const delta of [-1,0,1,-thickness-5]) {
      const width=space+delta;
      const inside={width,depth};
      const to={x:from.x+width+edge,z:from.z+depth+edge};
      const end=rect(l1+width,from.z,thickness,depth);
      const blocked=Math.abs(l1+width-r0)>0.01 && intersects(end,polygon(st,b));
      const opening=obstruction(from.z,x,delta===0?far:l1+width+edge/2);
      exercise(delta===0?"exact":delta===-1?"short":delta===1?"long":"free",
        st,{...spec,from,to,inside},opening ?? (blocked?"ROOM_GAP_TOO_SMALL":undefined),blocked&&!opening?space:null);
    }
    exercise("clicked",st,{...spec,from,to:{x:(r0+r1)/2,z:from.z+depth+edge}},across);
    exercise("clicked face",st,{...spec,from,to:{x:r0,z:from.z+depth+edge}},across);
    exercise("reverse gap",st,{...spec,from:{x:(r0+r1)/2,z:z+245},
      to:{x:(r0+r1)/2-space-edge,z:z+245-depth-edge},inside:{width:space,depth}},obstruction(z+245-depth-edge,x,far));
    const single=fresh();
    const endWall=block(single,x-w,z,w,d,left)[1];
    const exposed=extent(polygon(single,endWall),"x")[1];
    for (const distance of [0,5,6]) {
      const from={x:exposed+distance,z:z+d-65};
      exercise("extension",single,{...spec,from,to:{x:from.x+150+edge,z:from.z+depth+edge},
        inside:{width:150,depth}});
    }
    const l=fresh();
    block(l,x-w,z-d,w,d,left);
    const east=block(l,x,z-d,w,d,right);
    l.walls.pop(); // one common seam
    const south=block(l,x-w,z,w,d,left);
    l.walls.splice(l.walls.indexOf(south[0]),1);
    const start={x,z};
    const cornerX=extent(polygon(l,south[1]),"x")[1],cornerZ=extent(polygon(l,east[2]),"z")[1];
    const clear=rect(cornerX,cornerZ,145,depth);
    assert.ok(l.walls.every(w=>!intersects(polygon(l,w),clear)));
    exercise("L",l,{...spec,from:start,to:{x:x+145+edge,z:z+depth+edge},inside:{width:145,depth}});
    for (const diagonal of [false,true]) for (const crossing of [true,false]) {
      const p=fresh(), cx=x+(crossing?75:310), slope=diagonal?50+random(80):0;
      const wall=add(p,{x:cx-slope,z:z-120},{x:cx+slope,z:z+depth+120},left);
      p.openings.push({id:80,wall:wall.id,s:Math.hypot(slope,depth/2+120),type:"door",width:70,height:200});
      const footprint=rect(x+edge/2-thickness,z+edge/2-thickness,150+2*thickness,depth+2*thickness);
      const blocked=intersects(polygon(p,wall),footprint);
      const hole=polygon(p,wall,p.openings[0]);
      const blockedDoor=!diagonal && [z+edge/2-thickness,z+edge/2+depth]
        .some(top=>intersects(hole,rect(x,top,150+edge,thickness)));
      exercise(diagonal?"diagonal":"partition",p,{...spec,from:start,to:{x:x+150+edge,z:z+depth+edge}},
        blockedDoor?"OPENING_BLOCKED":blocked?"ROOM_WALL_CROSSED":undefined);
    }
  }
  t.diagnostic(JSON.stringify({seed,counts}));
});

// Floor coordinates here come from the fixture's slabs and requested sizes.
// A division can change only the outline. Every earlier child stays in place.
function divide(st,params,expected,earlier=[],reason) {
  const before=structuredClone(st), {from,to,inside}=params;
  const draft=roomDraftBounds(st,from,to,params,inside);
  const prep=prepareRoomCreate(params,{state:st});
  const label=JSON.stringify({seed,params,expected,reason,actual:prep.reason});
  assert.deepEqual(st,before);
  assert.equal(draft.reason,reason,label);
  assert.equal(prep.reason,reason,label);
  if (reason) return prep;
  assert.deepEqual(draft,prep.plan.params.previewBounds);
  const result=applyRoomCreate(prep.plan,{state:st});
  assert.ok(result.ok,label);
  const key=result.effects.events[0].roomKey;
  verify(st,before,draft,key,params,expected);
  const bounds=loops(st).map(r=>roomMeasurements(st,r).interiorBounds);
  for (const [a,,c] of earlier)
    assert.ok(bounds.some(b=>b && b.x0===a.x && b.x1===c.x && b.z0===a.z && b.z1===c.z),label);
  return key;
}

test("Outline first, two to four successive divisions with mixed references and reversed openings",t=>{
  let homes=0, built=0, gaps=0, crossings=0;
  for (const [i,host] of refs.entries()) for (const [j,ref] of refs.slice(0,3).entries()) {
    const W=1050+random(250), D=780+random(140), x=random(200)-120, z=random(160)-80;
    const base=fresh(), outline=block(base,x,z,W,D,{...host,thickness:20});
    outline.forEach((w,k)=>{w.thickness=[20,30,10,30][k];});
    base.openings.push({wall:outline[0].id,id:100,type:"door",s:127,width:76,height:205},
      {wall:outline[2].id,id:101,type:"window",s:115,width:80,height:130});
    const [top,right,bottom,left]=outline.map(w=>polygon(base,w));
    const x0=extent(left,"x")[1], x1=extent(right,"x")[0], z0=extent(top,"z")[1], z1=extent(bottom,"z")[0];
    const thickness=(i+j)%2?7:10, spec={...ref,thickness}, offset=thickness*(1-ref.dimSide)/2;
    const w=270+random(55), d=234+random(55), n=2+(i+j)%3;
    const typed=(x,z,width,depth,sign=1)=>({...spec,from:{x,z},inside:{width,depth},
      to:{x:x+sign*(width+2*offset),z:z+sign*(depth+2*offset)}});
    const mask=outline.map(()=>random(2));
    for (const flip of [0,1]) {
      const st=structuredClone(base);
      st.walls.forEach((wall,k)=>{if (mask[k]===flip) reverse(st,wall);});
      const width=x1-x0;
      const full=typed(x,z,width,z1-z0);
      divide(st,full,null,[],"ROOM_EXISTS");
      const strip=structuredClone(st);
      divide(strip,typed(x,z,width,d),rect(x0,z0,width,d));
      assert.equal(loops(strip).length,2);
      const miss=typed(x,z,width-1,d);
      assert.ok(intersects(rect(x1-1,z0,thickness,d),right));
      close(divide(st,miss,null,[],"ROOM_GAP_TOO_SMALL").available.width,width);
      gaps++;
      const crossing=typed(x,z,width+100,d);
      assert.ok(intersects(rect(x0,z0,width+100,d),right));
      divide(st,crossing,null,[],"ROOM_WALL_CROSSED");
      crossings++;
      const earlier=[];
      for (let k=0;k<n;k++) {
        const sign=k<2?1:-1, second=k%2;
        const a=(sign>0?x0:x1)+sign*second*(w+thickness), b=sign>0?z0:z1;
        const startX=second?a-sign*(thickness-offset):sign>0?x:x+W;
        const params=typed(startX,sign>0?z:z+D,w,d,sign);
        const clear=rect(Math.min(a,a+sign*w),Math.min(b,b+sign*d),w,d);
        assert.ok(st.walls.every(wall=>!intersects(polygon(st,wall),clear)));
        const key=divide(st,params,clear,earlier);
        earlier.push(clear);
        assert.equal(loops(st).length,k+2);
        if (k===0 || k===2) assert.ok(key.split(",").includes(String(st.openings[k/2].wall)));
        built++;
      }
      homes++;
    }
  }
  t.diagnostic(JSON.stringify({seed,homes,built,strips:homes,duplicates:homes,gaps,crossings}));
});

const face={loc:"face",dimSide:1,thickness:10};
function request(x,z,w,d) {
  return {...face,from:{x,z},to:{x:x+w,z:z+d},inside:{width:Math.abs(w),depth:Math.abs(d)}};
}
function outlineHome() {
  const st={...fresh(),roomMeta:{},roomCons:[]};
  block(st,0,0,800,600,{...face,thickness:20});
  const key=loops(st)[0].key;
  st.roomMeta[key]={name:"Living",roomType:"living",floorTex:"oak",hid:"original"};
  st.roomCons.push({type:"roomArea",mode:"min",room:key,value:45,id:66});
  return st;
}

test("L and diagonal outlines use the actual polygon, including its re-entrant corner",()=>{
  for (const tail of [[[800,250],[420,250],[420,600]],[[800,260],[460,600]]]) {
    const points=[[0,0],[800,0],...tail,[0,600]].map(([x,z])=>({x,z}));
    for (const flip of [true,false]) {
      const st=fresh();
      points.forEach((a,i)=>{
        const w=add(st,a,points[(i+1)%points.length],{...face,thickness:20});
        if (flip) reverse(st,w);
      });
      const outside=rect(600,100,150,400);
      assert.ok(st.walls.some(w=>intersects(polygon(st,w),outside)));
      divide(st,request(600,100,150,400),null,[],"ROOM_WALL_CROSSED");
      divide(st,request(0,0,280,350),rect(0,0,280,350));
      assert.equal(loops(st).length,2);
    }
  }
});

test("Sharing the perimeter, splitting the remainder and keeping only its largest piece named",()=>{
  for (const [x,z,w,d] of [[0,0,300,250],[800,600,-300,-250],[300,0,200,200],
    [300,200,200,200],[0,0,300,600],[120,0,200,600],[490,0,140,600]]) {
    for (const typed of [true,false]) {
      const st=outlineHome(), old=structuredClone(Object.values(st.roomMeta)[0]);
      st.items.push({id:120,x:400,z:300,type:"chair",locked:true});
      const params=request(x,z,w,d);
      if (!typed) delete params.inside;
      const key=divide(st,params,rect(Math.min(x,x+w),Math.min(z,z+d),Math.abs(w),Math.abs(d)));
      assert.equal(st.roomMeta[key].name,"");
      const others=loops(st).filter(r=>r.key!==key);
      assert.equal(others.length,d===600 && x>0?2:1);
      const keeper=others.find(r=>st.roomMeta[r.key]?.hid===old.hid);
      assert.deepEqual(st.roomMeta[keeper.key],old);
      assert.equal(st.roomCons[0].room,keeper.key);
      assert.equal(st.roomCons[0].value,45);
      assert.deepEqual(st.items,[{id:120,x:400,z:300,type:"chair",locked:true}]);
      if (others.length===2) {
        const size=roomMeasurements(st,keeper).interior;
        close(size.width,Math.max(x-10,800-x-w-10));
        close(roomClearArea(st,keeper).area,size.width*600/10000);
      }
      divide(st,params,null,[],"ROOM_EXISTS");
    }
  }
});

test("A divided outline keeps warning rules, respects holds and returns the available size",()=>{
  const params=request(0,0,300,210);
  for (const field of ["locked","fixedSize"]) {
    const st=outlineHome();
    Object.values(st.roomMeta)[0][field]=true;
    divide(st,params,null,[],"ROOM_LOCKED");
    divide(st,request(0,0,800,600),null,[],"ROOM_EXISTS");
  }
  const st=outlineHome();
  st.walls[0].locked=true;
  divide(st,params,null,[],"HOST_WALL_LOCKED");
  delete st.walls[0].locked;
  st.wallCons=[{id:42,type:"equalLength",wall:10,ref:12}];
  assert.equal(divide(st,params,null,[],"SPLIT_RELATION").relation.type,"equalLength");
  st.wallCons=[];
  st.roomCons.push({id:43,type:"roomRect",room:loops(st)[0].key});
  divide(st,params,null,[],"ROOM_RECT_HELD");
  st.openings.push({id:90,type:"door",wall:10,s:295,width:80,height:200});
  divide(st,params,null,[],"OPENING_BLOCKED");
  for (const w of [785,790,799,801]) {
    const miss=divide(st,request(0,0,w,240),null,[],"ROOM_GAP_TOO_SMALL");
    assert.deepEqual(miss.available,{width:800,depth:240});
  }
  divide(st,request(0,0,800,240),rect(0,0,800,240));
  divide(st,request(0,240,800,350),null,[],"ROOM_EXISTS");
});

test("Equal clear areas keep the old label, even when the reference areas differ",()=>{
  const st={...fresh(),roomMeta:{}};
  const pts=[[0,0],[800,0],[800,600],[200,600],[200,1020],[0,1020]].map(([x,z])=>({x,z}));
  pts.forEach((a,i)=>add(st,a,pts[(i+1)%pts.length],{...face,thickness:i===5?20:10}));
  const original=loops(st)[0];
  st.roomMeta[original.key]={name:"Home"};
  // Left 310*600 + 200*420 and right 450*600, separated by two
  // 10 cm partitions and a 20 cm clear strip.
  const key=divide(st,request(320,0,20,600),rect(320,0,20,600));
  const pieces=loops(st).filter(r=>r.key!==key);
  assert.equal(pieces.length,2);
  assert.ok(original.cx>350);
  const keeper=pieces.find(r=>st.roomMeta[r.key]?.name==="Home");
  assert.ok(keeper.cx>350);
});

test("A partial partition can be continued or used as the side of an interior room",()=>{
  for (const east of [true,false]) {
    const st=fresh(), spec={...face,thickness:20};
    const pts=[[0,0],[350,0],[800,0],[800,600],[0,600]].map(([x,z])=>({x,z}));
    pts.forEach((a,i)=>add(st,a,pts[(i+1)%pts.length],spec));
    add(st,pts[1],{x:350,z:200},spec);
    // The partition's west face is on x=350, its east face on x=370.
    const params={...face,from:{x:east?350:0,z:0},to:{x:east?700:350,z:east?200:450}};
    divide(st,params,east?rect(370,0,350,200):rect(0,0,350,450));
    assert.equal(loops(st).length,2);
  }
});
