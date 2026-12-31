import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { wallOutline, wallBandOutline, wallClearLength, detectRooms, jointContext } from "../js/geometry.js";
import { ownedCores, wallCoresAt } from "../js/wall_cores.js";
import * as geometry from "../js/geometry.js";
import { classifyOpeningCut } from "../js/wall_cut.js";
import { wallInk } from "../js/wall_ink.js";
import { polygonDifferenceArea as area } from "../js/polygon_area.js";
import { drawingSnapshot, sheetSnapshot } from "../js/drawing_snapshot.js";
import { drawingBounds, drawingDXF, drawingSVG } from "../js/drawing_export.js";
import { roomClearArea } from "../js/room_area.js";
import { activeFloorArea } from "../js/area_snapshot.js";
import { wallBuildKey } from "../js/core/wall_build_key.js";
import { wallGeom, tJoinStep, wallSolidAtNode, wallSolidTop, wallPointAt, wallTangentAt } from "../js/geometry.js";
import { bevelEnd, branchEnd } from "../js/wall_junctions.js";
import * as THREE from "../vendor/three/three.core.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { WALL_DRAW_FROM } from "../js/wall_draw.js";
import { BUILTIN_WALL_TYPES, setWallDatum, setWallType } from "../js/wall_types.js";
import { captureLock, fitWallClearLength, snapshotNodes } from "../js/constraint_engine.js";

const pt = ([x,z]) => ({x,z});
const dist = (p,q) => Math.hypot(p.x-q.x,p.z-q.z);
const near = (a,b,tol=1e-7) => assert.ok(Math.abs(a-b)<tol, `${a} expected ${b}`);
const wall = ([a,b,thickness],i) => ({id:i+1,a,b,thickness,height:270});
function fixture() {
  S.nodes = [[497,676.14],[497,985.26],[503.19,991],[530.9,991],[634,991],[435.5,1031.7]].map(pt);
  S.walls = [[0,1,20],[1,2,20],[2,3,30],[3,4,30],[5,3,7]].map(wall);
  Object.assign(S,{interiorDims:true,openings:[],items:[],roomMeta:{},slabOpenings:[]});
  return S.walls;
}
const branch = [[436.8734212048439,1034.9192723081599],[504.65962705738576,1006],
  [486.82096262320397,1006],[434.1265787951561,1028.4807276918402]].map(pt);
const x = 504.6590191863701, z = 976+30*(487-475.68)/(x-475.68);
const seated = [branch[0],branch[1],pt([504.65901918637013,1006]),pt([499.4532028812748,1000.610773810236]),branch[3]];
const expected = [[[487,676.14],[487,z],[x,1006],[634,1006],[634,976],[507,976],[507,676.14]].map(pt)];
function sameSolid(actual, target) {
  near(area(actual,target),0,1e-6);
  near(area(target,actual),0,1e-6);
  near(actual.reduce((a,p)=>a+area([p]),0),area(actual),1e-6);
}
function bodies(walls, height) {
  const context=jointContext();
  return walls.flatMap(w=>[wallOutline(w,height,context),...ownedCores(w,height,context).map(c=>c.points)]);
}

function doorCorner() {
  const walls=fixture();
  S.nodes[1].z=988.26;
  S.nodes[2].x=499.69;
  S.nodes.push(pt([435.5,1280]));
  walls.push(wall([5,6,7],5));
  walls[4].dimSide=1;
  S.openings=[{wall:5,type:"door",width:63.5,s:38,height:205}];
  return walls;
}
function meetCut(a,b,p,q) {
  const dx=b.x-a.x, dz=b.z-a.z, ux=q.x-p.x, uz=q.z-p.z;
  const t=((p.x-a.x)*uz-(p.z-a.z)*ux)/(dx*uz-dz*ux);
  return {x:a.x+t*dx,z:a.z+t*dz};
}
test("door face reaches the finite bevel and follows it back to the run",()=>{
  const walls=doorCorner(), d=walls[4], before=JSON.stringify([S.nodes,walls,S.openings]);
  const a=pt([487,992.3482996141145]), b=pt([500.4025817657051,1006]);
  const target=[pt([439,1034.012021186956]),branch[1],b,meetCut(a,b,branch[2],branch[3]),pt([432,1029.3879788130441])];
  sameSolid([wallOutline(d)],[target]);
  const solid=[...walls.slice(0,4).map(w=>wallOutline(w)),target,wallOutline(walls[5])];
  sameSolid(bodies(walls),solid);
  const drawing=drawingSnapshot(), bounds=drawingBounds(drawing);
  sameSolid(drawing.walls,solid);
  const svg=drawingSVG(drawing,bounds), dxf=drawingDXF(drawing);
  const svgWall=svg.split('<g id="walls"')[1].split('</g>')[0];
  const polygons=Array.from(svgWall.matchAll(/points="([^"]+)"/g),m=>m[1].split(' ').map(pair=>{
    const [x,z]=pair.split(',').map(Number);
    return {x:x+bounds.minx,z:z+bounds.minz};
  }));
  sameSolid(polygons,solid);
  const loops=dxf.split('0\nLWPOLYLINE\n').filter(p=>p.includes('8\nWALLS\n'));
  sameSolid(loops.map(p=>Array.from(p.matchAll(/\n10\n([^\n]+)\n20\n([^\n]+)/g),m=>pt([+m[1],-m[2]]))),solid);
  sameSolid(sheetSnapshot().walls.flatMap(w=>w.bands.map(b=>b.poly)),solid);
  near(wallClearLength(d),71.38529229675719);
  const outline=wallOutline(d);
  near(dist(outline[3],outline[4]),70,.05);
  near(dist(outline[0],outline[1]),71.4,.05);
  // Switching the reference side uses the original through-line intersection.
  near(wallClearLength({...d,dimSide:-1}),59.60147226280675);
  assert.equal(JSON.stringify([S.nodes,walls,S.openings]),before);
});

function picker(walls,tolerance) {
  const args={...geometry,S,layerRank:()=>1,hiddenSets:()=>({walls:{}}),tolCm:()=>tolerance,
    nearRecs:()=>walls.map(ref=>({ref}))};
  return Function(...Object.keys(args),sourceFunctionText(moduleSource("js/interaction.js"),"hitWall")+
    "\nreturn hitWall")(...Object.values(args));
}
test("the visible edges, picks and room subtraction follow the contact",()=>{
  const walls=doorCorner(), d=walls[4];
  S.openings=[];
  const [a,b,,c,e]=wallOutline(d);
  assert.deepEqual(wallInk(d).segments,[[a,b],[c,e]]);
  const hit=picker(walls,4);
  assert.equal(hit(497,1004),d);
  assert.equal(hit(503,1004),walls[2]);
  assert.equal(hit(498,1001),walls[1]);
  S.nodes.push(pt([300,1280]),pt([300,676.14]));
  walls.push(...[[6,7],[7,8],[8,0]].map(([a,b],i)=>wall([a,b,7],6+i)));
  const room=detectRooms()[0], target=area([room.pts],bodies(walls))/10000;
  near(roomClearArea(S,room).area,target);
  near(activeFloorArea().entries[0].area,target);
});

test("1–60 cm bevels, one or both faces past the run, and a fitting branch",()=>{
  for (let length=1;length<=60;length++) for (const reach of [-1.2,.2,1.2]) {
    fixture();
    const angle=(32+length*7%24)*Math.PI/180, h=9+length%8, r=1+length%3;
    const beta=(length%10===1 ? 4 : 12+length*13%15)*Math.PI/180, c=Math.cos(beta), s=Math.sin(beta);
    const tip=pt([-(h*c+reach*r)/s,h]), x0=tip.x+h*Math.tan(angle/2);
    const turn=pt([x0-length*Math.cos(angle),-length*Math.sin(angle)]);
    const far=pt([turn.x-h,turn.z+h*Math.tan((Math.PI/2-angle)/2)]);
    const axis=pt([-300*c,300*s]), t=length*.317, mirror=length%2 ? 1:-1;
    const move=({x,z})=>({x:mirror*x*Math.cos(t)-z*Math.sin(t),z:mirror*x*Math.sin(t)+z*Math.cos(t)});
    S.nodes=[pt([turn.x,turn.z-250]),turn,pt([x0,0]),pt([0,0]),pt([180,0]),axis].map(move);
    const walls=S.walls=[[0,1,2*h],[1,2,2*h],[2,3,2*h],[3,4,2*h],[5,3,2*r]].map(wall);
    for (const [i,w] of walls.entries()) if (length & (1<<i)) [w.a,w.b]=[w.b,w.a];
    const d=walls[4];
    if (reach>1) {
      const actual=wallOutline(d);
      S.walls=walls.slice(2);
      assert.deepEqual(actual,wallOutline(d));
      continue;
    }
    const side=off=>pt([axis.x-s*off,axis.z-c*off]);
    const at=off=>pt([(-h*c-off)/s,h]);
    const top=meetCut(side(r),at(r),tip,far);
    const cut=reach<0 ? [meetCut(side(-r),at(-r),tip,far)] : [tip,at(-r)];
    const target=[side(r),top,...cut,side(-r)].map(move);
    sameSolid([wallOutline(d)],[target]);
    sameSolid(bodies(walls),[...walls.slice(0,4).map(w=>wallOutline(w)),target]);
    const layers=[[-r,-r*.4],[-r*.4,r*.6],[r*.6,r]].map(([lo,hi])=>wallBandOutline(d,lo,hi).points);
    sameSolid(layers,[target]);
  }
});

test("short bevel closes at one inside corner, follows the outside cut and preserves the oblique T",()=>{
  const walls=fixture(), before=JSON.stringify([S.nodes,S.walls]);
  assert.deepEqual(wallOutline(walls[4]),seated);
  sameSolid(bodies(walls.slice(0,4)),expected);
  assert.equal(JSON.stringify([S.nodes,S.walls]),before);
  const ink=walls.slice(0,3).flatMap(w=>wallInk(w).segments);
  assert.ok(ink.some(([a,b])=>dist(a,pt([487,z]))<.001 && dist(b,seated[3])<.001));
  for(const segment of ink) for(const p of segment) assert.ok(p.x>=487-1e-6);
  const measured=[[313.48475442168586,304.75524557831415],[21.048320395732915,0],[0,29.17901918637011]];
  const visible=[[311.5788231187523,299.86],[25.417363883535472,0],[26.240980813629847,23.9]];
  for (const [i,w] of walls.slice(0,3).entries()) {
    const [a,b,c,d]=wallOutline(w);
    near(wallClearLength({...w,dimSide:1}),measured[i][0]);
    near(wallClearLength({...w,dimSide:-1}),measured[i][1]);
    near(dist(a,b),visible[i][0]);
    near(dist(c,d),visible[i][1]);
  }
});

test("D retains the far mitre and lower face when its far end joins a 7 cm vertical",()=>{
  const walls=fixture();
  // The five-axis excerpt leaves D free. Supply the matching mitre here
  // only, so both the square end above and this joined end are covered.
  S.nodes.push(pt([435.5,1280]));
  walls.push(wall([5,6,7],5));
  sameSolid(bodies(walls.slice(0,4)),expected);
  assert.deepEqual(wallOutline(walls[4]),[
    pt([439,1034.012021186956]),...seated.slice(1,4),pt([432,1029.3879788130441])
  ]);
});

test("plain and regional sheets, layer bands and room area share the bevel",()=>{
  const walls=fixture();
  sameSolid(drawingSnapshot().walls.slice(0,4),expected);
  sameSolid(sheetSnapshot().walls.slice(0,4).flatMap(w=>w.bands.map(b=>b.poly)),expected);
  S.nodes.push(pt([634,676.14]));
  walls.push(wall([4,6,20],5),wall([6,0,20],6));
  const room=detectRooms()[0], clear=(624-507)*(976-686.14)/1e4;
  near(roomClearArea(S,room).area,clear);
  near(activeFloorArea().entries[0].area,clear);
});

test("a remote arm of the bevel invalidates the adjoining 3D body",()=>{
  const [v,,h]=fixture();
  const key=wallBuildKey(S,v);
  h.thickness+=2;
  assert.notEqual(wallBuildKey(S,v),key);
});

test("a room around the outside of a bevel subtracts its cut once",()=>{
  const walls=fixture();
  walls.pop();
  S.nodes.pop();
  S.nodes.push(...[[634,1200],[300,1200],[300,676.14]].map(pt));
  walls.push(...[[4,5],[5,6],[6,7],[7,0]].map(([a,b],i)=>wall([a,b,20],i+4)));
  const floor=[[487,686.14],[487,z],[x,1006],[624,1006],[624,1190],[310,1190],[310,686.14]].map(pt);
  const clear=area([floor])/1e4;
  near(activeFloorArea().entries[0].area,clear);
  near(roomClearArea(S,detectRooms()[0]).area,clear);
});

test("equal thickness bevels consume the inside face only when the two mitres meet",()=>{
  const walls=fixture().slice(0,3);
  S.walls=walls;
  walls[2].thickness=20;
  for(const length of [1,3,6,8,9,12,35,60]){
    const r=length/Math.SQRT2, cut=10*(Math.SQRT2-1);
    S.nodes=[[0,-180],[0,0],[r,r],[r+180,r]].map(pt);
    const inner=length<=2*cut ? [[10,r-10]] : [[r+cut,r-10],[10,-cut]];
    const ring=[[-10,-180],[-10,cut],[r-cut,r+10],[r+180,r+10],[r+180,r-10],...inner,[10,-180]].map(pt);
    sameSolid(bodies(walls),[ring]);
    near(wallClearLength({...walls[1],dimSide:-1}),Math.max(0,length-2*cut));
  }
});

test("the five walls rotate, reflect, reverse and reorder without changing the union or D",()=>{
  for (const angle of [.35,1.74,4.56]) for (const mirror of [-1,1]) for (let mask=0;mask<8;mask++) {
    const walls=fixture(), c=Math.cos(angle), s=Math.sin(angle);
    const move=({x,z})=>({x:mirror*x*c-z*s,z:mirror*x*s+z*c});
    S.nodes=S.nodes.map(move);
    for (let i=0;i<3;i++) if(mask & (1<<i)) [walls[i].a,walls[i].b]=[walls[i].b,walls[i].a];
    S.walls=walls.slice().reverse();
    sameSolid(bodies(walls.slice(0,4)),[expected[0].map(move)]);
    const outline=wallOutline(walls[4]);
    assert.equal(outline.length,seated.length);
    outline.forEach((p,i)=>near(dist(p,move(seated[mirror<0 ? 4-i : i])),0));
  }
});

test("the longer bevel at the opposite end retains both parallel faces",()=>{
  const [v]=fixture();
  S.nodes[0].z=676.142;
  S.nodes.push(pt([522.142,651]),pt([800,651]));
  const top=wall([6,0,20],5);
  S.walls.push(top,wall([7,6,20],6));
  const [a,b,c,d]=wallOutline(top);
  for (const p of [[518,641],[487,672],[526.3,661],[507,680.3]])
    assert.ok([a,b,c,d].some(q=>dist(q,pt(p))<.1));
  near(wallOutline(v)[1].z,z);
});

test("1–60 cm bevels with unequal turns and widths match the analytic face envelope",()=>{
  fixture();
  for(let length=1;length<=60;length++){
    const a=(17+length*13%53)*Math.PI/180, b=(20+length*29%55)*Math.PI/180;
    const ca=Math.cos(a), sa=Math.sin(a), cb=Math.cos(b), sb=Math.sin(b);
    const h=3+length%7, l=h+length%4, r=h+length%6;
    const left=[-250*ca,250*sa], right=[length+250*cb,250*sb];
    S.nodes=[left,[0,0],[length,0],right].map(pt);
    S.walls=[[0,1,2*l],[1,2,2*h],[2,3,2*r]].map(wall);
    const u=(l-h*ca)/sa, v=(r-h*cb)/sb;
    // Solve sa*x+ca*z=l, -sb*(x-length)+cb*z=r independently.
    const apex=[(l*cb-(r-length*sb)*ca)/(sa*cb+sb*ca),(l*sb+(r-length*sb)*sa)/(sa*cb+sb*ca)];
    const inside = length<=u+v ? [apex] : [[length-v,h],[u,h]];
    const ring=[[left[0]-sa*l,left[1]-ca*l],[-u,-h],[length+v,-h],
      [right[0]+sb*r,right[1]-cb*r],[right[0]-sb*r,right[1]+cb*r],
      ...inside,[left[0]+sa*l,left[1]+ca*l]].map(pt);
    sameSolid(bodies(S.walls),[ring]);
    near(wallClearLength({...S.walls[1],dimSide:1}),Math.max(0,length-u-v));
  }
});

test("a short reverse bend between parallel runs cannot turn inside out",()=>{
  fixture();
  const a=27*Math.PI/180, dx=200*Math.cos(a), dz=200*Math.sin(a);
  S.nodes=[[-dx,dz],[0,0],[1,0],[1+dx,-dz]].map(pt);
  S.walls=[[0,1,22],[1,2,9],[2,3,30]].map(wall);
  const [u,k,v]=bodies(S.walls);
  sameSolid([u,k,v],[[u[0],u[1],v[0],v[1],v[2],v[3],u[2],u[3]]]);
  assert.ok(area([k])>0);
});

test("sampled 3D prisms tile the plan by layer and stop joining above a remote half wall",()=>{
  const src=moduleSource("js/view3d.js");
  const args={THREE,S,wallGeom,wallBandOutline,tJoinStep,wallSolidAtNode,wallSolidTop,wallPointAt,wallTangentAt,bevelEnd,branchEnd};
  const names=["sampledEndCorners","sampledPrismGeometry","neighborJoinHeights","splitVerticalForJoins"];
  const code=names.map(name=>sourceFunctionText(src,name)).join("\n");
  const {sampledPrismGeometry,splitVerticalForJoins}=Function(...Object.keys(args),
    code+"\nreturn {sampledPrismGeometry,splitVerticalForJoins}")( ...Object.values(args));
  const walls=fixture(), [v,k,h]=walls;
  Object.assign(h,{kind:"half",halfHeight:110});
  const context=jointContext();
  assert.deepEqual(splitVerticalForJoins(v,[{bottom:0,top:270}],context).map(r=>r.top),[110,270]);
  const polys=walls.slice(0,4).flatMap(w=>{
    const half=w.thickness/2;
    return [[-half,-2],[-2,half]].map(([lo,hi])=>{
      const geo=sampledPrismGeometry(w,0,wallGeom(w).L,lo,hi,0,0,110,110,context);
      const p=geo.attributes.position;
      return [0,2,3,1].map(i=>({x:p.getX(i),z:p.getZ(i)}));
    });
  });
  // Float32 vertex buffers round the world coordinates by up to 0.00006 cm.
  near(area(polys,expected)+area(expected,polys),0,.05);
  const above=wallOutline(v,110,context);
  S.walls=[v,k];
  assert.deepEqual(above,wallOutline(v,110));
});

function caps(geo,height,group) {
  const p=geo.attributes.position, tris=[];
  for (let i=0;i<p.count;i+=3) {
    const tri=[i,i+1,i+2].map(j=>new THREE.Vector3().fromBufferAttribute(p,j));
    if (!tri.every(v=>Math.abs(v.y-height)<.001)) continue;
    tris.push(tri.map(v=>{
      if (group) v.applyMatrix4(group.matrix);
      return {x:v.x,z:v.z};
    }));
  }
  return tris;
}

test("M107: every draw-from line keeps its lengths, edits and locks at a short bevel",()=>{
  for (const type of BUILTIN_WALL_TYPES) for (const basis of WALL_DRAW_FROM) {
    fixture();
    S.nodes=[[0,0],[200,0],[210,10],[210,210]].map(pt);
    const walls=S.walls=[[0,1],[1,2],[2,3]].map(wall);
    for (const w of walls) {
      setWallType(w,type.id,S);
      Object.assign(w,{loc:basis.loc,dimSide:basis.dimSide});
      setWallDatum(w,basis.datum);
    }
    const expected=[200,Math.sqrt(200),200];
    for (const [i,w] of walls.entries()) {
      near(wallClearLength(w),expected[i]);
      captureLock(w);
      near(w.lockClearL,expected[i]);
      near(geometry.openFaceDist(w,5),5);
    }
    fitWallClearLength(walls[2],230,"b");
    near(S.nodes[3].z,240);
    near(wallClearLength(walls[2]),230);
  }
});

test("C76: a perpendicular reverse bend rejects the collinear section on all three pieces",()=>{
  fixture();
  S.nodes=[[-200,0],[0,0],[0,8],[200,8]].map(pt);
  const walls=S.walls=[[0,1,30],[1,2,10],[2,3,10]].map(wall);
  const ctx=jointContext();
  const original=[[[-200,15],[5,15],[5,-15],[-200,-15]],
    [[-5,7.8],[-5,13],[5,3],[5,7.8]],[[-5,13],[200,13],[200,3],[5,3]]];
  for(const [i,w] of walls.entries()){
    const poly=wallOutline(w,undefined,ctx);
    assert.ok(area([poly])>0);
    assert.deepEqual(poly,original[i].map(pt));
  }
});

test("C77: a bevel at one end keeps the mixed T at the other, even on a layer boundary",()=>{
  const walls=doorCorner(), d=walls[4];
  S.nodes.push(pt([435.5,800]));
  walls[5].thickness=20;
  walls.push(wall([5,7,10],6));
  for(let i=0;i<2;i++){
    const ctx=jointContext(), target=wallOutline(d,0,ctx);
    assert.equal(target.length,7);
    for (const cuts of [[-3.5,3.5],[-3.5,0,3.5],[-3.5,-2,1,3.5]]) {
      const parts=cuts.slice(1).map((hi,j)=>wallBandOutline(d,cuts[j],hi,0,false,ctx).points);
      sameSolid(parts,[target]);
    }
    [d.a,d.b]=[d.b,d.a];
  }
});

test("C78: the tip wins even beyond the high-zoom axis tolerance",()=>{
  const walls=doorCorner(), k=walls[1];
  assert.ok(geometry.pointInPoly(506,978,wallOutline(k)));
  assert.ok(geometry.wallProject(k,506,978).distance>k.thickness/2+.2);
  const hit=picker(walls,.2);
  assert.equal(hit(506,978),k);
  assert.equal(hit(508,975),null);
  walls.reverse();
  assert.equal(hit(506,978),k);
});

test("C78: the spatial index includes a tip beyond a whole thickness of padding",()=>{
  fixture();
  S.nodes=[[-150,150],[0,0],[1,0],[151,150]].map(pt);
  const walls=S.walls=[[0,1,30],[1,2,5],[2,3,30]].map(wall);
  const src=moduleSource("js/interaction.js");
  const args={...geometry,S,fin:Number.isFinite,layerOpen:()=>true,bevelEnd,branchEnd,
    layerRank:()=>1,hiddenSets:()=>({walls:{}}),tolCm:()=>.2};
  const names=["wallBoxOf","includeWallTips","planIndexRecords","hitWall"];
  const hit=Function(...Object.keys(args),names.map(n=>sourceFunctionText(src,n)).join("\n")+
    `\nconst records=planIndexRecords("structure");
    function nearRecs(x,z,r,kind) {
      return records.filter(b=>b.kind===kind && x+r>=b.minx && x-r<=b.maxx && z+r>=b.minz && z-r<=b.maxz);
    }
    return hitWall;`)(...Object.values(args));
  assert.equal(hit(.5,18),walls[1]);
});

test("C79: 300 dimensions and a drag snapshot each index the plan once",()=>{
  fixture();
  S.nodes=[]; S.walls=[]; S.showDims=true; S.SC=2;
  for(let i=0;i<100;i++){
    const x=i*500, a=S.nodes.length;
    S.nodes.push(...[[x,0],[x+200,0],[x+205,5],[x+205,205]].map(pt));
    for(let j=0;j<3;j++) S.walls.push({...wall([a+j,a+j+1,20],S.walls.length),dimSide:-1});
  }
  const expected=S.walls.map(w=>wallClearLength(w)), labels=[], noop=()=>{};
  let reads=0;
  const walls=S.walls;
  const src=moduleSource("js/plan2d.js");
  const args={...geometry,S,chromeOn:false,pc:new Proxy({},{get:()=>noop}),normalizeWall:noop,
    normalizeWallKind:noop,eraseHover:noop,markCol:noop,wallPhase:noop,isPresentation:noop,
    wallLayerBands:noop,inkWall:noop,fillWallBands:noop,ownedCores:noop,chainCoveredWall:noop,WALL_DIM_PX:12,
    planLen:n=>{labels.push(n);return String(n);},labelSize:()=>({w:30}),alignedLabel:noop,
    sx:noop,sz:noop,phaseWalls:()=>S.walls,modelInk:null,modelWallKey:null,modelBands:null};
  const paint=Function(...Object.keys(args),["drawWall","drawPlanWalls"].map(n=>sourceFunctionText(src,n)).join("\n")+
    "\nreturn drawPlanWalls")(...Object.values(args));
  S.walls=new Proxy(walls,{get(a,key){if(key==="forEach") reads++;return a[key];}});
  try {
    paint(walls,walls,1);
    assert.deepEqual(labels,expected.filter(length=>length>=20));
    assert.equal(reads,1);
    reads=0;
    const before=snapshotNodes();
    assert.deepEqual(Object.values(before.clear),expected);
    assert.equal(reads,2); // once for adjacency, once to read the lengths
    S.nodes[1].x++;
    assert.notEqual(snapshotNodes().clear[1],before.clear[1]);
  } finally { S.walls=walls; }
});

test("straight and sampled layers stop at the bevel even where the door jamb crosses the end",()=>{
  const [v,,, ,d]=doorCorner(), g=wallGeom(d), context=jointContext(), root=new THREE.Group();
  const src=moduleSource("js/view3d.js"), noop=()=>{}, door=S.openings[0], jambs=[];
  const layers=[{start:-3.5,end:-1},{start:-1,end:3.5}];
  const args={...geometry,THREE,S,bevelEnd,branchEnd,wallCoresAt,classifyOpeningCut,scene:{doors:[]},
    structureRoot:root,normalizeWall:noop,wallThickness:()=>7,cutH:()=>Infinity,paintRoughness:()=>.9,
    clamp:THREE.MathUtils.clamp,mepXray:()=>false,MAT_PROPS:{},WOOD:1,HANDLE:2,
    wallLayerBands:()=>layers,wallBandFinish:()=>new THREE.MeshBasicMaterial(),
    addWallCores:noop,addAutoSkirting:noop,addWallFraming:noop,addWallCaps:noop,initializeDoorPose:noop,
    frameSpec:()=>({jamb:3,head:3,depth:1}),localBox:(group,l,r,y)=>{if(y===0)jambs.push([l,r]);},box:noop};
  const names=["buildStraightWall","uprightUvs","straightWallCuts","straightOpeningFrames","clippedBandShape",
    "sampledPrismGeometry","sampledEndCorners","neighborJoinHeights","splitVerticalForJoins"];
  const api=Function(...Object.keys(args),names.map(n=>sourceFunctionText(src,n)).join("\n")+
    "\nreturn {buildStraightWall,sampledPrismGeometry,splitVerticalForJoins}")(...Object.values(args));
  api.buildStraightWall(d,0xffffff,null,context);
  const group=root.children[0], shapes=group.children.filter(c=>c.userData.wallLayer);
  group.updateMatrix();
  near(jambs[0][1],door.s-door.width/2);
  near(jambs[1][0],door.s+door.width/2);
  const target=[wallOutline(d)];
  function union(polys,cut=[]) {
    near(area(polys,target),0,.04);
    near(area(target,[...polys,...cut]),0,.04);
    near(area(polys),area(target,cut),.04);
  }
  const hole=extra=>[[1,1],[1,-1],[-1,-1],[-1,1]].map(([sign,side])=>{
    const s=door.s+sign*(door.width/2+extra);
    return {x:g.a.x+s*g.ux-side*5*g.uz,z:g.a.z+s*g.uz+side*5*g.ux};
  });
  union(shapes.flatMap(m=>caps(m.geometry,270,group)));
  union(shapes.flatMap(m=>caps(m.geometry,-2.5,group)),[hole(3)]);
  const slices=(s,t)=>layers.flatMap(({start,end})=>{
    const geo=api.sampledPrismGeometry(d,s,t,start,end,0,0,110,110,context);
    return geo ? caps(geo,110) : [];
  });
  union([...slices(0,g.L/2),...slices(g.L/2,g.L)]);
  union([...slices(0,door.s-door.width/2),...slices(door.s+door.width/2,g.L)],[hole(0)]);
  // Give the same branch a mixed T at its start. Both builders consume
  // the complete layer footprint including the two new centreline joints.
  S.nodes.push(pt([435.5,800]));
  S.walls[5].thickness=20;
  S.walls.push(wall([5,7,10],6));
  const stepped=jointContext();
  api.buildStraightWall(d,0xffffff,null,stepped);
  const group2=root.children[1];
  group2.updateMatrix();
  target[0]=wallOutline(d);
  assert.equal(target[0].length,7);
  union(group2.children.filter(c=>c.userData.wallLayer).flatMap(m=>caps(m.geometry,270,group2)));
  union(layers.flatMap(({start,end})=>caps(api.sampledPrismGeometry(d,0,g.L,start,end,0,0,110,110,stepped),110)));
  S.walls.pop();
  S.nodes.pop();
  S.walls[5].thickness=7;
  const key=wallBuildKey(S,d);
  Object.assign(v,{kind:"half",halfHeight:110});
  assert.notEqual(wallBuildKey(S,d),key);
  assert.deepEqual(api.splitVerticalForJoins(d,[{bottom:0,top:270}],jointContext()).map(r=>r.top),[110,270]);
  const above=wallOutline(d,110);
  S.walls=S.walls.slice(1);
  assert.deepEqual(above,wallOutline(d,110));
});

test("the short wall inside a slanted corner is built to its outline, with its texture running on from its neighbours",()=>{
  const walls=[[0,1],[1,2],[2,3]].map(([a,b],i)=>({id:i+1,a,b,thickness:20,height:270}));
  const nodes=[{x:0,z:0},{x:200,z:0},{x:205,z:5},{x:205,z:205}], saved=[S.nodes,S.walls,S.openings];
  Object.assign(S,{nodes,walls,openings:[]});
  try {
    const context=jointContext(), root=new THREE.Group(), noop=()=>{}, finishes=[], middle=walls[1];
    assert.equal(bevelEnd(middle,1,undefined,context)?.bridge,true);
    const args={...geometry,THREE,S,bevelEnd,wallCoresAt,classifyOpeningCut,scene:{doors:[]},structureRoot:root,normalizeWall:noop,
      wallThickness:()=>20,cutH:()=>Infinity,paintRoughness:()=>.9,clamp:THREE.MathUtils.clamp,mepXray:()=>false,MAT_PROPS:{},
      WALLC:0xffffff,WOOD:1,HANDLE:2,wallLayerBands:()=>[{start:-10,end:10}],trackSurfaceMaterial:build=>build(),
      wallBandFinish:(w,tex)=>{finishes.push(tex);return new THREE.MeshBasicMaterial();},addWallCores:noop,addAutoSkirting:noop,
      addWallFraming:noop,addWallCaps:noop,frameSpec:()=>({jamb:3,head:3,depth:1}),localBox:noop,box:noop};
    const src=moduleSource("js/view3d.js"), names=["buildStraightWall","uprightUvs","straightWallCuts","straightOpeningFrames","clippedBandShape"];
    const build=Function(...Object.keys(args),names.map(n=>sourceFunctionText(src,n)).join("\n")+"\nreturn buildStraightWall")(...Object.values(args));
    build(middle,0xffffff,"mat:tiles",context);
    assert.deepEqual(finishes,["mat:tiles"]);
    const group=root.children[0], mesh=group.children.find(c=>c.userData.wallLayer); group.updateMatrix();
    const polys=caps(mesh.geometry,270,group), target=[wallOutline(middle,undefined,context)];
    near(area(polys,target),0,.04); near(area(target,polys),0,.04);
    const {position:p,normal:n,uv}=mesh.geometry.attributes; let faces=0;
    for(let i=0;i<p.count;i++) if(Math.abs(n.getZ(i))>.75){ faces++; near(uv.getX(i),p.getX(i),1e-4); near(uv.getY(i),p.getY(i),1e-4); }
    assert.ok(faces>=6,"wall faces were checked");
  } finally { [S.nodes,S.walls,S.openings]=saved; }
});
