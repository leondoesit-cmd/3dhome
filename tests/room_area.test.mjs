import test from 'node:test';
import assert from 'node:assert/strict';
import {roomClearArea,floorClearAreas} from '../js/room_area.js';
import {roomCyclesOf} from '../js/geometry.js';
function fixture(){
 const nodes=[{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}];
 const walls=nodes.map((_,i)=>({id:i+1,a:i,b:(i+1)%4,thickness:[10,20,30,40][i]}));
 const room={key:'1,2,3,4',pts:nodes.slice(),area:120000};
 const state={nodes,walls,openings:[],items:[],roomMeta:{[room.key]:{hid:'r',name:'Original',floorTex:'custom'}},workspace:{id:'p',activeFloor:'f',guidance:{rooms:[{id:'entry',name:'Original',type:'bedroom',floorId:'f',roomHid:'r'}]}}};
 return {state,room};
}

const close=(state,room,m2,why)=>{const got=roomClearArea(state,room);assert.equal(got.reason,null,why);assert.ok(Math.abs(got.area-m2)<1e-6,`${got.area} is not ${m2} ${why||''}`);};

test('clear floor area uses individual wall faces and includes furniture without mutating state',()=>{
 const {state,room}=fixture();state.items.push({type:'sofa',x:100,z:100});
 const before=JSON.stringify(state);
 assert.equal(roomClearArea(state,room).area,10.36);
 assert.equal(JSON.stringify(state),before);
 state.walls.forEach(w=>{[w.a,w.b]=[w.b,w.a];});
 assert.equal(roomClearArea(state,room).area,10.36);
});
test('holes and walls standing in the room come off its floor',()=>{
 const {state,room}=fixture();
 state.slabOpenings=[{id:'far',x:5000,z:5000,w:40,d:40}];
 assert.equal(roomClearArea(state,room).area,10.36);
 state.slabOpenings=[{id:'void',x:200,z:150,w:40,d:40}];
 close(state,room,10.36-0.16);state.slabOpenings=[];
 state.nodes.push({x:100,z:100},{x:200,z:100});
 state.walls.push({id:5,a:4,b:5,thickness:10});
 close(state,room,10.36-0.1);
 state.nodes[4].z=state.nodes[5].z=1000;
 assert.equal(roomClearArea(state,room).area,10.36);
});
test('semantic outdoor types and unclassified rooms stay separate',()=>{
 const {state,room}=fixture();
 assert.equal(floorClearAreas(state,[room]).unclassified,10.36);
 state.roomMeta[room.key].roomType='balcony';
 assert.equal(floorClearAreas(state,[room]).outdoor,10.36);
 state.roomMeta[room.key].roomType='bedroom';
 const report=floorClearAreas(state,[room]);assert.equal(report.indoor,10.36);assert.equal(report.unresolved,0);
 state.walls[0].kind='half';assert.equal(floorClearAreas(state,[room]).unresolved,1);
});
test('overlapping derived rooms cannot be counted twice',()=>{
 const {state,room}=fixture();const report=floorClearAreas(state,[room,room]);
 assert.equal(report.unresolved,2);assert.equal(report.unclassified,0);
});

const radians = Math.PI / 6;
const rotate = ({x,z}) => ({x:100+x*Math.cos(radians)-z*Math.sin(radians),z:-300+x*Math.sin(radians)+z*Math.cos(radians)});

test('the finite arc and its wall faces determine whether it crosses the room',()=>{
 const {state,room}=fixture();
 state.nodes.push({x:100,z:-30},{x:300,z:-30});
 const arc={id:5,a:4,b:5,thickness:10,bulge:1};
 state.walls.push(arc);
 assert.equal(roomClearArea(state,room).area,10.36,'the circle reaches inside, the arc bends away');
 arc.bulge=-1;
 assert.equal(roomClearArea(state,room).reason,'solids','reversing the sweep moves the arc into the room');
 state.nodes[4].z=state.nodes[5].z=-101;
 arc.thickness=4;
 assert.equal(roomClearArea(state,room).area,10.36);
 arc.thickness=20;
 assert.equal(roomClearArea(state,room).reason,'solids','only the thick outer face enters the room');
 state.nodes=state.nodes.map(rotate);
 const rotated=roomCyclesOf(state.walls.slice(0,4),state.nodes)[0];
 assert.equal(roomClearArea(state,rotated).reason,'solids','the same crossing is detected in local axes');
});

test('a diagonal slab opening must cross the room polygon to affect its area',()=>{
 const {state,room}=fixture();
 state.slabOpenings=[{x:0,z:-15,w:100,d:10,rot:-45}];
 assert.equal(roomClearArea(state,room).area,10.36,'only the bounding boxes overlap');
 state.slabOpenings=[{x:200,z:0,w:800,d:10,rot:45}];
 const cut=roomClearArea(state,room).area;
 assert.ok(cut>0&&cut<10.36,'a long opening crosses room edges with all its corners outside');
 state.nodes=state.nodes.map(rotate);
 const rotated=roomCyclesOf(state.walls,state.nodes)[0];
 state.slabOpenings=[{...rotate({x:0,z:-15}),w:100,d:10,rot:-15}];
 assert.ok(Math.abs(roomClearArea(state,rotated).area-10.36)<1e-8);
 state.slabOpenings=[{...rotate({x:200,z:0}),w:800,d:10,rot:75}];
 close(state,rotated,cut);
});

test('adjacent rotated rooms can both count when their bounding boxes overlap',()=>{
 const nodes=[{x:0,z:0},{x:400,z:0},{x:800,z:0},{x:800,z:300},{x:400,z:300},{x:0,z:300}].map(rotate);
 const walls=[[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[1,4]].map(([a,b],i)=>({id:i+1,a,b,thickness:10,height:270}));
 const rooms=roomCyclesOf(walls,nodes);
 assert.equal(rooms.length,2);
 const report=floorClearAreas({nodes,walls},rooms);
 assert.equal(report.unresolved,0);
 assert.ok(Math.abs(report.unclassified-22.62)<1e-8);
 const [a,b]=report.entries.map(entry=>entry.bounds);
 assert.ok(a.x1>b.x0 && b.x1>a.x0 && a.z1>b.z0 && b.z1>a.z0);
});

// an outline of the form [[x,z],...], each edge one wall
function shape(points,thickness){
 const nodes=points.map(([x,z])=>({x,z}));
 const walls=nodes.map((_,i)=>({id:i+1,a:i,b:(i+1)%nodes.length,thickness:Array.isArray(thickness)?thickness[i]:thickness}));
 return {nodes,walls,openings:[],slabOpenings:[]};
}
const ELL=[[0,0],[500,0],[500,200],[300,200],[300,400],[0,400]];

test('an L-shaped room gets its clear area, outside corner included, at any angle and winding',()=>{
 // 490x190 above, and 290x200 below it
 for(const points of [ELL,[...ELL].reverse()]){
  const state=shape(points,10),room=roomCyclesOf(state.walls,state.nodes)[0];
  close(state,room,(490*190+290*200)/10000);
  state.nodes=state.nodes.map(rotate);
  close(state,roomCyclesOf(state.walls,state.nodes)[0],(490*190+290*200)/10000,'turned');
 }
 // walls of two thicknesses meet at the outside corner: 10 above it, 30 beside it
 const state=shape(ELL,[10,10,10,30,10,10]),room=roomCyclesOf(state.walls,state.nodes)[0];
 close(state,room,(490*190+280*200)/10000);
});
test('a stub wall joined to the room boundary comes off the floor',()=>{
 const nodes=[{x:0,z:0},{x:200,z:0},{x:450,z:0},{x:450,z:300},{x:0,z:300},{x:200,z:150}];
 const walls=[[0,1],[1,2],[2,3],[3,4],[4,0],[1,5]].map(([a,b],i)=>({id:i+1,a,b,thickness:10}));
 const state={nodes,walls},room=roomCyclesOf(walls,nodes)[0];
 close(state,room,(440*290-10*145)/10000);
});
test('a coincident partition cannot cut either adjacent room short',()=>{
 const nodes=[[0,0],[200,0],[400,0],[400,300],[200,300],[0,300]].map(([x,z])=>({x,z}));
 const walls=[[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[1,4],[4,1]]
   .map(([a,b],i)=>({a,b,id:i+1,thickness:10}));
 const rooms=roomCyclesOf(walls,nodes);
 assert.deepEqual(rooms.map(r=>r.key),['1,5,6,7','2,3,4,7']);
 for(const room of rooms){
   assert.equal(room.area,60000);
   assert.equal(room.pts.length,4);
   for(const [i,p] of room.pts.entries()){
     const q=room.pts[(i+1)%room.pts.length];
     assert.ok(p.x===q.x||p.z===q.z);
   }
 }
});
test('inside and outside spurs at collinear T-joints preserve all four corners',()=>{
 const nodes=[[0,0],[200,0],[400,0],[400,300],[0,300],[200,30],[200,-30],[30,30]]
   .map(([x,z])=>({x,z}));
 const walls=[[0,1],[1,2],[2,3],[3,4],[4,0],[1,5],[1,6],[0,7]]
   .map(([a,b],i)=>({a,b,id:i+1,thickness:10}));
 const rooms=roomCyclesOf(walls,nodes);
 assert.equal(rooms.length,1);
 const [room]=rooms;
 assert.equal(room.area,120000);
 assert.equal(room.key,'1,2,3,4,5,6,6,8,8');
 for(const i of [0,2,3,4])assert.ok(room.pts.some(p=>p.x===nodes[i].x&&p.z===nodes[i].z));
});
test('a room out of square is measured to its faces',()=>{
 const state=shape([[0,0],[400,0],[0,300]],10),room=roomCyclesOf(state.walls,state.nodes)[0];
 // a 3-4-5 triangle has inradius 100: stepping in by 5 scales it by 95/100
 close(state,room,6*0.95*0.95);
});
test('what has no exact answer stays unresolved',()=>{
 const read=state=>roomClearArea(state,roomCyclesOf(state.walls.slice(0,6),state.nodes)[0]).area;
 const ring=shape(ELL,10);
 [[50,50],[150,50],[150,150],[50,150]].forEach(([x,z])=>ring.nodes.push({x,z}));
 [[6,7],[7,8],[8,9],[9,6]].forEach(([a,b])=>ring.walls.push({id:ring.walls.length+1,a,b,thickness:10}));
 assert.equal(read(ring),(490*190+290*200-110*110)/10000,'subtract the island through its outside mitres');
 const half=shape(ELL,10);half.walls[0].kind='half';
 assert.equal(read(half),null,'a half wall');
 const gone=shape(ELL,10);gone.walls[0].phase='demolition';
 assert.equal(read(gone),null,'a wall to be demolished');
});
