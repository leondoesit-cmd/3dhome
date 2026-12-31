import test from 'node:test';
import assert from 'node:assert/strict';
import { compileAutomaticBlueprint, blueprintDimensionScale } from '../js/core/blueprint_vision.js';
import { measureBands, bevelCorners } from '../js/core/blueprint_bands.js';
import { chainSpan, printedThickness } from '../js/core/blueprint_dimensions.js';
import { blueprintTask } from '../js/blueprint_tasks.js';
import { warmBlueprintVision } from '../js/blueprint.js';
import { unclaimedBlueprintRoom } from '../js/core/blueprint_rooms.js';
import { roomCyclesOf } from '../js/geometry.js';

const blank=()=>({width:400,height:320,data:new Uint8ClampedArray(400*320*4).fill(255)});
const frame=[[20,20,380,20,10],[380,20,380,300,10],[20,300,380,300,10],[20,20,20,300,10]];
test('import trims short continuations, keeps free ends and deduplicates split partitions',()=>{
  const walls=[...frame,[200,8,200,312,10],[200,20,200,300,10],
    [20,140,90,140,10],[380,160,399,160,10]];
  const openings=[4,5].map(wallIndex=>({type:'door',wallIndex,x:200,y:100,width:60}));
  const {reconstruction:g}=compileAutomaticBlueprint({image:blank(),measured:{walls,openings,filled:true}},{widthCm:379});
  assert.equal(g.openings.length,1);
  assert.equal(roomCyclesOf(g.walls,g.nodes).length,2);
  assert.ok(g.nodes.every(p=>p.z>=12&&p.z<=292));
  assert.ok(g.nodes.some(p=>p.x===70));
  assert.ok(g.nodes.some(p=>p.x===379));
  assert.equal(g.walls.length,new Set(g.walls.map(w=>[w.a,w.b].sort().join(','))).size);
});

test('an unclaimed WC with a door gets a floor while cavities and narrow shafts stay empty',()=>{
  const room=(w,d)=>({key:'1,2,3,4',area:w*d,pts:[{x:0,z:0},{x:w,z:d}],cx:w/2,cz:d/2});
  const door=[{type:'door',wall:2}];
  assert.equal(unclaimedBlueprintRoom(room(90,150),door).name,'to name');
  assert.equal(unclaimedBlueprintRoom(room(240,300),[]).name,'to name');
  assert.equal(unclaimedBlueprintRoom(room(40,140),[]),null);
  assert.equal(unclaimedBlueprintRoom(room(50,300),[]),null);
  assert.equal(unclaimedBlueprintRoom(room(900,900),door),null);
});
const boxes=[{name:'',type:'bedroom',box:[25,25,195,295],x:110,y:160},
  {name:'ממ״ד',type:'bedroom',box:[205,25,375,295],x:290,y:160}];
function draw(image,x0,y0,x1,y1,value=0){
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const p=4*(y*image.width+x);
    image.data.fill(value,p,p+3);
  }
}

test('model names and unnamed types survive, and an open outline has no floor seed',()=>{
  const result=compileAutomaticBlueprint({image:blank(),measured:{walls:[...frame,[200,20,200,300,8]]},
    vision:{reader:'qwen-browser',rooms:[...boxes,{name:'Terrace',type:'balcony',box:[0,25,19,300],x:9,y:100}]}});
  assert.equal(result.status.reader,'qwen-browser');
  assert.deepEqual(result.reconstruction.rooms.map(r=>r.roomType),['bedroom','safeRoom']);
  assert.equal(result.reconstruction.rooms[1].floor,'tiles');
  assert.equal(result.unclosedRooms[0].unclosed,true);
  assert.deepEqual(result.unclosedRooms[0].box,[0,25,19,300]);
});

test('a shared edge recovers a measured partition and its gap, never a wall from empty paper',()=>{
  const image=blank(),parse=()=>compileAutomaticBlueprint({image,measured:{walls:frame},vision:{rooms:boxes}});
  const before=parse();
  assert.equal(before.reconstruction.rooms.length,1);
  assert.equal(before.unclosedRooms.length,1);
  draw(image,197,20,204,120);
  draw(image,197,175,204,301);
  const result=parse();
  assert.equal(result.reconstruction.rooms.length,2);
  assert.equal(result.reconstruction.openings.length,1);
  assert.equal(result.reconstruction.openings[0].type,'door');
});

test('unavailable reader has a machine-readable reason and walls only',()=>{
  const result=compileAutomaticBlueprint({image:blank(),measured:{walls:frame},
    vision:{reader:'none',reason:'missing model'},lines:[{text:'Bedroom',confidence:98,bbox:{x0:30,x1:110,y0:40,y1:55}}]});
  assert.deepEqual(result.status,{reader:'none',reason:'missing model'});
  assert.equal(result.reconstruction.rooms.length,0);
});

test('transverse ink rejects a hairline and dash pattern, and measures past a crossing',()=>{
  const mask=new Uint8Array(400*320);
  for(let p=20;p<200;p++){
    mask[30*400+p]=1;
    if(p%40<16||p%40===25)for(let y=50;y<55;y++)mask[y*400+p]=1;
    for(let y=90;y<98;y++)mask[y*400+p]=1;
  }
  for(let y=70;y<114;y++)mask[y*400+90]=1;
  const bands=measureBands(mask,400,320,[30,52,94].map(c=>({a:20,b:199,c,vertical:false,thickness:12})),3);
  assert.equal(bands.length,1);
  assert.equal(bands[0].thickness,8);
  assert.equal(bands[0].c,93.5);
});

test('a diagonal ribbon cuts off a square corner',()=>{
  const image=blank(),mask=new Uint8Array(400*320);
  for(let y=0;y<320;y++)for(let x=0;x<400;x++){
    if(x>=80&&Math.abs(y-60)<=5||y>=80&&Math.abs(x-60)<=5||
      x>=55&&y>=55&&x<=85&&y<=85&&Math.abs(x+y-140)<=7)mask[y*400+x]=1;
  }
  const walls=[[60,60,300,60,10],[60,60,60,220,10]];
  bevelCorners(image,mask,walls,[]);
  assert.equal(walls.length,3);
  assert.equal(Math.abs(walls[2][0]-walls[2][2]),Math.abs(walls[2][1]-walls[2][3]));
});

test('printed chains use marks on a faint continuous line, report spread and reject an outlier',()=>{
  const image=blank();
  draw(image,20,100,380,101,200);
  for(const x of [40,140,240,340])draw(image,x-2,95,x+3,106);
  const span=chainSpan(image,{x0:75,x1:110,y0:84,y1:99},false);
  assert.deepEqual([span.x1,span.x2],[40,140]);
  const readings=[100,101,99,160].map((valueCm,i)=>({...span,y1:100+i,y2:100+i,valueCm}));
  const result=blueprintDimensionScale(readings);
  assert.equal(result.scale,1);
  assert.equal(result.consistent.length,3);
  assert.ok(result.spread>result.consensusSpread);
  const wall=[40,20,40,140,23];
  printedThickness([wall],[{text:'20',confidence:92,bbox:{x0:52,x1:70,y0:80,y1:89}}],result.scale);
  assert.equal(wall[4],20);
});

test('ready-only service check does not warm an installed but idle server',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    return Response.json({installed:true,ready:false});
  });
  assert.equal((await warmBlueprintVision({readyOnly:true})).ready,false);
  assert.deepEqual(calls,['/api/blueprint']);
});

test('cancel terminates a running worker and preserves the abort reason',async t=>{
  let terminated=false;
  const previous=globalThis.Worker;
  t.after(()=>{globalThis.Worker=previous;});
  globalThis.Worker=class {
    postMessage(){}
    terminate(){terminated=true;}
  };
  const abort=new AbortController();
  const work=blueprintTask('ocr',{}, {signal:abort.signal});
  abort.abort();
  await assert.rejects(work,{name:'AbortError'});
  assert.equal(terminated,true);
});
