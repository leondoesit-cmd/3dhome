import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {blueprintBasaltBase,blueprintRoomBoxToPixels} from '../server/blueprint_basalt.mjs';
import {createBlueprintVision} from '../server/blueprint_vision.mjs';

const image='data:image/png;base64,cGxhbg==';
const plan={mode:'automatic',task:'rooms',image,width:1200,height:800};
const bedroom={name:'ח. שינה',type:'bedroom',dims:'300 400',box:[100,250,600,750]};
const modelId='Qwen4-35B-A3B';

// the server's worked example is a private picture: these tests bring a made-up one
async function exampleRoot(t){
  const root=await mkdtemp(join(tmpdir(),'blueprint-example-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'bench','out'),{recursive:true});
  await writeFile(join(root,'bench','out','blueprint-room-example.json'),JSON.stringify(
    {image,width:1000,height:500,rooms:[{name:'Bedroom',type:'bedroom',dims:'300 400',box:[200,100,600,300]}]}));
  return root;
}

function fixture(root,{env={},healthy=true,models=[modelId],reply=()=>({rooms:[bedroom]})}={}){
  const calls=[];
  const run=createBlueprintVision({root,env,allowedOrigin:()=>true,readJsonBody:async request=>request.payload,
    json:(res,status,value)=>{res.status=status;res.value=value;res.writableEnded=true;},
    fetchImpl:async(url,options)=>{
      const {port,pathname}=new URL(url);
      calls.push({port,pathname,options});
      if(pathname==='/health')return {ok:port==='8079'||healthy};
      if(pathname==='/v1/models')return Response.json({data:models.map(id=>({id}))});
      const body=JSON.parse(options.body);
      const data=await reply(body,options);
      if(data instanceof Response)return data;
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}]});
    },
  });
  return {calls,async request(method='POST',payload=plan,url='/api/blueprint'){
    const req=Object.assign(new EventEmitter(),{method,payload,url,headers:{}});
    const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false});
    await run(req,res);
    return res;
  }};
}

test('Basalt only accepts HTTP(S) origins addressed to loopback',()=>{
  assert.equal(blueprintBasaltBase(),'http://127.0.0.1:8081');
  assert.equal(blueprintBasaltBase('http://localhost:9999/'),'http://127.0.0.1:9999');
  assert.equal(blueprintBasaltBase('https://[::1]:8081'),'https://[::1]:8081');
  for(const url of ['https://example.com','http://192.168.1.2','http://0.0.0.0','http://[::]','http://127.0.0.1.example.com',
    'http://127.0.0.1@example.com','http://user@127.0.0.1','file://127.0.0.1','http://127.0.0.1/v1','http://127.0.0.1/?model=x']){
    assert.equal(blueprintBasaltBase(url),null,url);
  }
});

test('room coordinates use their own image axis, clamp to its bounds and discard collapsed boxes',()=>{
  assert.deepEqual(blueprintRoomBoxToPixels([-30,250,1040,755],{width:1200,height:830},1000),[0,208,1200,627]);
  assert.deepEqual(blueprintRoomBoxToPixels([30,250,1040,1000],plan,null),[30,250,1040,800]);
  assert.equal(blueprintRoomBoxToPixels([30,250,10,1000],plan,1000),null);
  assert.equal(blueprintRoomBoxToPixels([30,250,NaN,1000],plan,1000),null);
});

test('Basalt status selects the advertised model and warm only rechecks health',async()=>{
  const f=fixture('.');
  const {status,value}=await f.request('GET');
  assert.equal(status,200);
  assert.deepEqual(value,{installed:true,ready:true,busy:false,engine:'basalt',model:modelId,roomBoxes:true});
  assert.deepEqual(f.calls.map(c=>c.pathname),['/health','/v1/models']);
  f.calls.length=0;
  assert.deepEqual((await f.request('POST',undefined,'/api/blueprint?warm=1')).value,value);
  assert.deepEqual(f.calls.map(c=>c.pathname),['/health']);
});

test('unhealthy, unlisted and disallowed Basalt configurations preserve the Inkling fallback',async t=>{
  const root=await mkdtemp(join(tmpdir(),'modelforge-basalt-'));
  t.after(async()=>{assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep));await rm(root,{recursive:true,force:true});});
  const dir=join(root,'.local','blueprint-vision');
  await mkdir(join(dir,'runtime-cuda'),{recursive:true});
  for(const file of ['api-key','runtime-cuda/llama-server.exe','Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf','mmproj-Inkling-2-Mini-BF16.gguf']){
    await writeFile(join(dir,file),'fixture');
  }
  const cases=[
    [{healthy:false},['8081','8079']],
    [{env:{HOME3D_BLUEPRINT_MODEL:'basalt'},models:['SomeOtherModel']},['8081','8081','8079']],
    [{env:{HOME3D_BLUEPRINT_BASALT_URL:'http://example.com'}},['8079']],
    [{env:{HOME3D_BLUEPRINT_MODEL:'inkling'}},['8079']],
  ];
  for(const [config,ports] of cases){
    const f=fixture(root,config);
    const {value}=await f.request('GET');
    assert.equal(value.engine,'local-vision');
    assert.equal(value.model,'inkling');
    assert.equal(value.ready,true);
    assert.deepEqual(f.calls.map(c=>c.port),ports);
  }
});

test('Qwen4 receives the worked example and plan in the benchmark request format',async t=>{
  const f=fixture(await exampleRoot(t),{
    reply:()=>({rooms:[bedroom,{...bedroom,name:'Bad box',box:[800,900,700,960]}]}),
  });
  const {status,value}=await f.request();
  assert.equal(status,200);
  assert.deepEqual(value,{rooms:[{label:bedroom.name,type:'bedroom',dims:'300 400',box:[120,200,720,600]}],warnings:[]});
  const {options}=f.calls.find(c=>c.pathname==='/v1/chat/completions');
  assert.equal(options.redirect,'error');
  assert.deepEqual(options.headers,{'Content-Type':'application/json'});
  const {messages,response_format,...settings}=JSON.parse(options.body);
  assert.deepEqual(settings,{model:modelId,temperature:0,max_tokens:6000,stream:false,chat_template_kwargs:{enable_thinking:false}});
  assert.equal(response_format.type,'json_schema');
  const {name,strict,schema}=response_format.json_schema;
  assert.equal(name,'rooms');assert.equal(strict,true);
  assert.equal(schema.properties.rooms.maxItems,80);
  assert.deepEqual(schema.properties.rooms.items.properties.box.items,{type:'integer',minimum:0,maximum:1000});
  assert.deepEqual(messages.map(m=>m.role),['user','assistant','user']);
  const [example,answer,target]=messages;
  assert.match(example.content[0].image_url.url,/^data:image\/png;base64,/);
  assert.deepEqual(target.content[0],{type:'image_url',image_url:{url:image}});
  assert.equal(example.content[1].text,target.content[1].text);
  assert.ok(target.content[1].text.includes('Give boxes on a 0–1000 grid: (0,0) is the image top-left and (1000,1000) the bottom-right.'));
  assert.deepEqual(JSON.parse(answer.content).rooms[0].box,[200,200,600,600]);
});

test('a configured pixels-only Basalt model keeps both example and reply in image pixels',async t=>{
  const id='Inkling-2-Mini';
  const f=fixture(await exampleRoot(t),{models:[id],env:{HOME3D_BLUEPRINT_MODEL:'basalt',HOME3D_BLUEPRINT_BASALT_MODEL:id,HOME3D_BLUEPRINT_BASALT_GRID:'pixels'}});
  const {value}=await f.request();
  assert.deepEqual(value.rooms[0].box,bedroom.box);
  const sent=JSON.parse(f.calls.at(-1).options.body);
  assert.equal(sent.model,id);
  assert.deepEqual(JSON.parse(sent.messages[1].content).rooms[0].box,[200,100,600,300]);
  assert.match(sent.messages[2].content[1].text,/1200 × 800 pixels/);
});

test('Basalt accepts the measured-symbol contact sheet without using room coordinates',async()=>{
  const f=fixture('.',{reply:()=>({furniture:[{id:0,t:'bed',r:90},{id:1,t:'unknown',r:0}]})});
  const {status,value}=await f.request('POST',{...plan,task:'symbols',measuredGeometry:true,symbolCount:2});
  assert.equal(status,200);
  assert.deepEqual(value,{symbols:[{id:0,type:'bed',rot:90}],warnings:[]});
  const sent=JSON.parse(f.calls.at(-1).options.body);
  assert.deepEqual(sent.response_format.json_schema.schema.required,['furniture']);
  assert.equal(sent.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(part=>part.type==='image_url').length,1);
});

test('Basalt inference returns an actionable service error when upstream stops responding',async()=>{
  for(const [reply,expected] of [
    [()=>new Response(null,{status:503}),/Basalt.*503/],
    [()=>{throw new TypeError('fetch failed');},/Basalt.*unreachable/],
  ]){
    const f=fixture('.',{reply});
    const {status,value}=await f.request();
    assert.equal(status,503);
    assert.match(value.error,expected);
    assert.ok(f.calls.at(-1).options.signal instanceof AbortSignal);
  }
});
