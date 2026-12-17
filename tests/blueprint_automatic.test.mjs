import test from 'node:test';
import assert from 'node:assert/strict';
import {blueprintTextFeatures,normalizeBlueprintRoomLabel} from '../js/core/blueprint_text.js';
import {blueprintRoomRegions,closeBlueprintBalcony,openBlueprintPassages,reconcileBlueprintRooms,repairBlueprintDoorGaps} from '../js/core/blueprint_rooms.js';
import {compileAutomaticBlueprint} from '../js/core/blueprint_vision.js';
import {blueprintLoungeFromSymbols,placeBlueprintVisionSymbols} from '../js/core/blueprint_furniture.js';
import {BLUEPRINT_VISION_LONG_SIDE,blueprintVisionRoomsToCanvas,blueprintVisionSize} from '../js/core/blueprint_vision_image.js';
import {warmBlueprintVision} from '../js/blueprint.js';
import {blueprintDoorSwing} from '../js/core/blueprint_door_swing.js';

function image(width=400,height=320){
  return {width,height,data:new Uint8ClampedArray(width*height*4).fill(255)};
}
const line=(text,x,y,confidence=92)=>({text,confidence,bbox:{x0:x-12,x1:x+12,y0:y-4,y1:y+4}});
const box=(x,y,r,b,t=8)=>[[x,y,r,y,t],[r,y,r,b,t],[x,b,r,b,t],[x,y,x,b,t]];

test('vision scales a short long side to 1200, preserving aspect and native larger sizes',()=>{
  assert.equal(BLUEPRINT_VISION_LONG_SIDE,1200);
  assert.deepEqual(blueprintVisionSize(593,410),{width:1200,height:830});
  assert.deepEqual(blueprintVisionSize(225,450),{width:600,height:1200});
  assert.deepEqual(blueprintVisionSize(1200,742),{width:1200,height:742});
  assert.deepEqual(blueprintVisionSize(1803,1334),{width:1803,height:1334});
  const rooms=blueprintVisionRoomsToCanvas([{label:'Kitchen',box:[100,200,300,600]}],
    {width:600,height:1200},{width:301,height:600});
  assert.equal(rooms[0].label,'Kitchen');
  assert.ok(Math.abs(rooms[0].box[0]-301/6)<1e-12);
  assert.deepEqual(rooms[0].box.slice(1),[100,150.5,300]);
  assert.ok(Math.abs(rooms[0].x-301/3)<1e-12);
  assert.equal(rooms[0].y,200);
  const [straightened]=blueprintVisionRoomsToCanvas([{box:[10,20,30,60]}],
    {width:600,height:1200},{width:600,height:1200,H:[1,0,15,0,1,5,0,0,1]});
  assert.deepEqual(straightened.box,[25,25,45,65]);
});

test('vision warmup probes status and posts only when the runtime needs loading',async t=>{
  const calls=[];
  const mock=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls.push([url,opts.method]);
    return Response.json({installed:true,ready:calls.length>1,roomBoxes:true});
  });
  let loads=0;
  assert.equal((await warmBlueprintVision({onLoading:()=>loads++})).roomBoxes,true);
  assert.deepEqual(calls,[['/api/blueprint',undefined],['/api/blueprint?warm=1','POST']]);
  assert.equal(loads,1);
  await warmBlueprintVision({onLoading:()=>loads++});
  assert.equal(loads,1);
  assert.equal(mock.mock.callCount(),3);
});

test('room boxes preserve OCR spelling, ground a missed label and reject an exterior box',()=>{
  const walls=[...box(25,30,365,275),[180,30,180,275,8]];
  const result=compileAutomaticBlueprint({image:image(),measured:{walls},lines:[line('Guest bedroom',105,110)],
    vision:{rooms:[
      {label:'Bedroom',type:'bedroom',x:100,y:130,box:[30,35,170,225],dims:'300 × 400'},
      {label:'ת. רחצה',type:'bathroom',x:270,y:130,box:[187,40,352,220]},
      {label:'Storage',type:'other',x:13,y:132,box:[0,30,25,234]},
    ]}});
  assert.deepEqual(result.reconstruction.rooms.map(r=>r.name),['Guest bedroom','ת. רחצה']);
  assert.deepEqual(result.reconstruction.annotations.filter(a=>a.kind==='note').map(a=>a.text),['300 × 400']);
});

test('the enclosed portion of a vision box places a seed whose midpoint lies on a wall',()=>{
  const pixels=image(),walls=box(100,30,365,275);
  const {rooms}=reconcileBlueprintRooms(pixels,walls,{},[],[
    {label:'Kitchen',type:'kitchen',x:100,y:120,box:[45,40,155,200]},
  ]);
  assert.equal(rooms[0].label,'Kitchen');
  assert.ok(rooms[0].x>100);
});

test('measured OCR dimensions in a room take precedence over vision numbers',()=>{
  const walls=box(25,30,365,275);
  const result=compileAutomaticBlueprint({image:image(),measured:{walls},lines:[line('332 × 237',185,140)],
    vision:{rooms:[{label:'Bedroom',type:'bedroom',x:180,y:140,box:[32,35,350,260],dims:'300 × 400'}]}});
  assert.deepEqual(result.reconstruction.annotations.filter(a=>a.kind==='note'),[]);
  assert.deepEqual(result.reconstruction.annotations.map(a=>a.sourceValueCm).sort(),[237,332]);
});

test('an unlabeled vision box cannot add a fabricated room name or balcony rail',()=>{
  const pixels=image(),walls=box(25,30,365,275);
  const result=compileAutomaticBlueprint({image:pixels,measured:{walls},vision:{rooms:[
    {label:'',type:'living',x:100,y:110,box:[30,35,170,225]},
    {label:'',type:'balcony',x:270,y:130,box:[187,40,352,220]},
  ]}});
  assert.deepEqual(result.reconstruction.rooms,[]);
  assert.equal(result.recognition.enclosedRegions,1);
  assert.equal(result.reconstruction.walls.length,4);
});

test('the gap between adjacent vision boxes guides the divider through the open space',()=>{
  const pixels=image(),walls=box(20,30,370,285),wallKinds={};
  const found=reconcileBlueprintRooms(pixels,walls,wallKinds,[],[
    {label:'Living',type:'living',x:90,y:145,box:[25,35,150,255]},
    {label:'Kitchen',type:'kitchen',x:280,y:145,box:[200,35,360,255]},
  ]);
  assert.deepEqual(found.rooms.map(room=>room.label),['Living','Kitchen']);
  assert.equal(wallKinds[4],'roomDivider');
  assert.deepEqual(walls[4],[175,30,175,285,1]);
});

test('Hebrew room abbreviations and known OCR artifacts normalize without translating',()=>{
  const inputs=['Room 3','ROOM #04','R שינה','ח.שיה','חשינה','חדר שינה','ת.רחצה','ממ״ד','ת.שינה ממ״ד',
    '. רחצה','מרפססח','וכל','פ.אוכל','מבח','סלון','כניסה','Guest bedroom'];
  const expected=['','','ת. שינה','ח.שינה','ח.שינה','חדר שינה','ת. רחצה','ממ"ד','ת. שינה ממ"ד',
    'ת. רחצה','מרפסת','פ. אוכל','פ. אוכל','מטבח','סלון','כניסה','Guest bedroom'];
  assert.deepEqual(inputs.map(normalizeBlueprintRoomLabel),expected);
  assert.deepEqual(['פינת אוכל','ד. אוכל','רחצה'].map(normalizeBlueprintRoomLabel),['פינת אוכל','ד. אוכל','רחצה']);
  assert.equal(normalizeBlueprintRoomLabel('חדר הורים'),'חדר הורים');
});

test('a room box overlapping the printed shelter heading cannot label the neighboring bedroom',()=>{
  const walls=[...box(25,30,365,275),[170,30,170,275,8]];
  const result=compileAutomaticBlueprint({image:image(),measured:{walls},
    lines:[line('ממ"ד',160,125),line('חדר הורים',260,140)],
    vision:{rooms:[{label:'חדר שינה',type:'bedroom',x:172,y:125,box:[107,55,237,195]}]}});
  assert.deepEqual(result.reconstruction.rooms.map(r=>r.name),['ממ"ד','חדר הורים']);
});

test('text inside each wall cycle supplies its name when vision omits it or returns a placeholder',()=>{
  const walls=[...box(32,25,350,250),[180,25,180,250,8]];
  const result=compileAutomaticBlueprint({image:image(),measured:{walls},lines:[line('ח.שיה',105,110),line('ת.רחצה',265,120)],
    vision:{rooms:[{label:'Room 3',x:120,y:100},{label:'',x:250,y:110},{label:'Store room',x:372,y:290}]}});
  assert.deepEqual(result.reconstruction.rooms.map(r=>r.name),['ח.שינה','ת. רחצה']);
  assert.equal(result.recognition.enclosedRegions,2);
});

test('open dining, kitchen and living labels establish separate zones without physical partitions',()=>{
  const walls=box(20,30,370,285);
  const result=compileAutomaticBlueprint({image:image(),measured:{walls},lines:[
    line('Dining',100,90),line('Kitchen',290,90),line('Living',280,227),line('כניסה',382,65),
  ]});
  const graph=result.reconstruction;
  assert.deepEqual(graph.rooms.map(r=>r.name),['Dining','Kitchen','Living']);
  assert.equal(new Set(graph.walls.filter(w=>w.kind==='roomDivider').map(w=>w.sourceLayer)).size,2);
  assert.equal(result.recognition.enclosedRegions,3);
  assert.deepEqual(graph.annotations.filter(a=>a.kind==='note').map(a=>a.text),['כניסה']);
  assert.equal(walls.length,4);
});

test('a measured railing with a balcony label closes a real exterior zone',()=>{
  const pixels=image(),walls=[...box(30,30,345,160),[70,160,70,262,8],[345,160,345,264,8]];
  const ocr=[{label:'מרפסת',x:135,y:190}];
  const kinds={};
  closeBlueprintBalcony(pixels,walls,ocr,kinds);
  assert.equal(walls.length,6);
  for(let y=162;y<262;y++)for(let x=71;x<345;x++){
    const off=(y*pixels.width+x)*4;
    pixels.data[off]=209;pixels.data[off+1]=190;pixels.data[off+2]=175;
  }
  closeBlueprintBalcony(pixels,walls,ocr,kinds);
  assert.equal(kinds[6],'railing');
  const labels=reconcileBlueprintRooms(pixels,walls,kinds,ocr);
  assert.deepEqual(labels.rooms.map(r=>r.label),['מרפסת']);
  assert.ok(blueprintRoomRegions(pixels,walls).regionAt(135,190));
});

test('an open white recess is exterior and never becomes an ungrounded room',()=>{
  const walls=[...box(150,120,360,285),[30,120,150,120,8],[150,35,150,120,8]];
  const result=compileAutomaticBlueprint({image:image(),measured:{walls},lines:[line('Kitchen',230,170)],
    vision:{rooms:[{label:'ROOM 4',x:75,y:58}]}});
  assert.equal(blueprintRoomRegions(image(),walls).regionAt(75,58),0);
  assert.equal(result.recognition.enclosedRegions,1);
  assert.deepEqual(result.reconstruction.rooms.map(r=>r.name),['Kitchen']);
});

test('matched jambs and private room labels recover a doorway across a faint connection',()=>{
  const pixels=image(460,400),walls=[...box(20,25,330,305),[20,150,285,150,8],[285,150,285,220,8]];
  const openings=[];
  assert.equal(repairBlueprintDoorGaps(pixels,walls,openings),0);
  assert.equal(walls[4][2],285);
  const labels=[{label:'ת. רחצה',x:110,y:106},{label:'ח.שינה',x:115,y:192}];
  assert.equal(repairBlueprintDoorGaps(pixels,walls,openings,labels),1);
  assert.equal(walls[4][2],330);
  assert.equal(openings[0].type,'door');
  const {regionAt}=blueprintRoomRegions(pixels,walls);
  assert.notEqual(regionAt(110,106),regionAt(115,192));
});

test('an arc beside a wall that already meets a cross wall cannot add an unlabelled room',()=>{
  const pixels=image(600,600);
  const ink=(x,y)=>{
    for(let j=y-1;j<=y+1;j++)for(let i=x-1;i<=x+1;i++)pixels.data.set([175,175,175,255],(j*pixels.width+i)*4);
  };
  for(let y=125;y<=185;y++)ink(85,y);
  for(let i=0;i<=180;i++){
    const angle=i*Math.PI/360;
    ink(Math.round(85+60*Math.cos(angle)),Math.round(125+60*Math.sin(angle)));
  }
  assert.ok(blueprintDoorSwing(pixels,{x:85,y:125},{x:145,y:125},4));
  const walls=[[20,125,85,125,8],[85,90,85,185,8],[145,90,145,185,8]],openings=[];
  repairBlueprintDoorGaps(pixels,walls,openings);
  assert.deepEqual(walls[0],[20,125,85,125,8]);
  assert.deepEqual(openings,[]);
});

test('a shelter suffix stays attached to the intended bedroom in its offset enclosure',()=>{
  const walls=[[35,160,112,160,12],[112,160,112,201,10],[112,201,180,201,10],
    [180,201,180,292,15],[35,292,180,292,15],[35,160,35,292,15]];
  const pixels=image();
  const lines=[line('חשינה',97,227),line('מי',98,241)];
  const ocr=blueprintTextFeatures(lines,pixels,walls);
  assert.deepEqual(ocr.rooms.map(r=>r.label),['ח.שינה ממ"ד']);
  const result=compileAutomaticBlueprint({image:pixels,measured:{walls},lines});
  assert.equal(result.reconstruction.rooms[0].name,'ח.שינה ממ"ד');
  const {regionAt}=blueprintRoomRegions(pixels,walls);
  assert.equal(regionAt(150,185),0);
  assert.equal(regionAt(150,255),regionAt(80,177));
  const thin=walls.map(w=>[...w.slice(0,4),5]);
  assert.deepEqual(blueprintTextFeatures(lines,pixels,thin).rooms.map(r=>r.label),['ח.שינה']);
});

test('a shelter marking and bedroom heading merge in printed order when they share a room',()=>{
  const pixels=image(),walls=box(25,30,365,275);
  const lines=[line('ממ"ד',180,120,80),line('חדר שינה',180,139,84)];
  const result=compileAutomaticBlueprint({image:pixels,measured:{walls},lines});
  assert.deepEqual(result.reconstruction.rooms.map(room=>room.name),['ממ"ד חדר שינה']);
  const divided=[...walls,[25,130,365,130,8]];
  const split=compileAutomaticBlueprint({image:pixels,measured:{walls:divided},lines});
  assert.deepEqual(split.reconstruction.rooms.map(room=>room.name),['חדר שינה','ממ"ד']);
});

test('a blank circulation pocket opens to the common area while doors to named rooms stay',()=>{
  const pixels=image(),walls=[...box(20,20,365,300),[180,20,180,300,8],
    [20,135,180,135,8],[20,185,180,185,8],[131,135,131,185,8]];
  const openings=[{type:'door',wallIndex:4,x:180,y:160,width:40},
    {type:'door',wallIndex:5,x:152,y:135,width:35},{type:'door',wallIndex:6,x:152,y:185,width:35}];
  const labels=[{label:'Kitchen',x:240,y:155},{label:'Bathroom',x:80,y:75},{label:'Bedroom',x:82,y:230}];
  const materials=walls.map(()=>null);
  openBlueprintPassages(pixels,walls,openings,labels,materials);
  assert.equal(openings.length,2);
  const {regionAt}=blueprintRoomRegions(pixels,walls);
  assert.equal(regionAt(150,160),regionAt(240,155));
  assert.notEqual(regionAt(80,75),regionAt(150,160));
  assert.notEqual(regionAt(82,230),regionAt(150,160));
});

test('an observed seating cluster gives an unlabeled lounge a seed inside the open room',()=>{
  const labels=[{label:'מטבח',x:300,y:150},{label:'פ. אוכל',x:105,y:75}];
  const {regionAt,regions}=blueprintRoomRegions(image(),box(20,20,365,300));
  const cluster={id:'F0',x:115,y:220,w:120,d:105,area:3800};
  const seats=[{id:'F1',parent:'F0',x:110,y:201,w:22,d:20,area:380},{id:'F2',parent:'F0',x:143,y:202,w:23,d:21,area:405}];
  assert.equal(blueprintLoungeFromSymbols([cluster],labels,regionAt,regions),null);
  assert.deepEqual(blueprintLoungeFromSymbols([cluster,...seats],labels,regionAt,regions),{label:'סלון',x:115,y:220});
  assert.equal(blueprintLoungeFromSymbols([cluster,...seats],[...labels,{label:'סלון',x:113,y:225}],regionAt,regions),null);
});

test('classified symbols keep the browser-measured footprint and reject duplicate or absent IDs',()=>{
  const symbols=[{x:42,y:68,w:31,d:50}];
  const classifications=[{id:7,type:'bed',rot:0},{id:0,type:'bed',rot:90,x:170,y:171,w:3,d:3},{id:0,type:'chair',rot:0}];
  assert.deepEqual(placeBlueprintVisionSymbols(symbols,classifications),[{type:'bed',x:42,y:68,w:50,d:31,rot:90}]);
});
