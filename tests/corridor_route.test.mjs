import test from 'node:test';
import assert from 'node:assert/strict';
import {routeCorridor} from '../js/corridor_route.js';
import {dockFaces} from '../js/room_dock.js';
import {sourceFunctionText} from './helpers/source_function.mjs';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const box=(x,z,w,d)=>[{x,z},{x:x+w,z},{x:x+w,z:z+d},{x,z:z+d}];
test('a proposed drag corridor needs full wall contact on both sides',()=>{
 const source=readFileSync(new URL('../js/interaction/room_tools.js',import.meta.url),'utf8');
 const check=runInNewContext('('+sourceFunctionText(source,'corridorHasBothWalls')+')',{dockFaces});
 const state={nodes:[{x:0,z:0},{x:0,z:170},{x:120,z:0},{x:120,z:70},{x:120,z:170}],
   walls:[{id:1,a:0,b:1},{id:2,a:2,b:3},{id:3,a:3,b:4}]};
 const gap={x0:0,x1:120,z0:0,z1:170}, dock={axis:'v',mode:'corridor'};
 assert.equal(check(gap,dock,state),true);
 state.nodes[4].x=240;
 assert.equal(check(gap,dock,state),false);
});
test('bounded orthogonal routing returns a validated corridor without carving rooms',()=>{
 const params={permitted:box(0,0,1000,800),start:{x:100,z:100},end:{x:900,z:700},rooms:[{pts:box(400,200,200,400)}],width:80,thickness:10,step:50};
 const a=routeCorridor(params),b=routeCorridor(params);assert.equal(a.ok,true,JSON.stringify(a));assert.deepEqual(a,b);assert.ok(a.path.length>=3);
});
test('missing permission area and infeasible endpoints fail without a candidate',()=>{
 assert.equal(routeCorridor({permitted:[],start:{x:0,z:0},end:{x:100,z:100}}).ok,false);
 assert.equal(routeCorridor({permitted:box(0,0,100,100),start:{x:10,z:10},end:{x:90,z:90}}).reason,'blocked-endpoint');
});
test('a floor void or loose solid spanning the permitted area blocks circulation',()=>{
 const params={permitted:box(0,0,600,300),start:{x:100,z:150},end:{x:500,z:150},width:80,step:20};
 assert.equal(routeCorridor(params).ok,true);
 assert.equal(routeCorridor({...params,obstacles:[box(280,0,40,300)]}).reason,'no-route');
});
test('existing exterior doors can terminate the corridor without carving either room',()=>{
 const a={center:{x:300,z:150},normal:{x:1,z:0}},b={center:{x:800,z:150},normal:{x:-1,z:0}};
 const result=routeCorridor({permitted:box(-100,-100,1300,800),start:{x:382,z:150},end:{x:718,z:150},rooms:[{pts:box(0,0,300,300)},{pts:box(800,0,300,300)}],width:94,thickness:10,connections:{start:a,end:b}});
 assert.equal(result.ok,true,JSON.stringify(result));assert.deepEqual(result.path[0],a.center);assert.deepEqual(result.path.at(-1),b.center);
});
