import test from 'node:test';
import assert from 'node:assert/strict';
import{mkdtemp,mkdir,writeFile,rm}from'node:fs/promises';
import{tmpdir}from'node:os';
import{join,resolve,sep}from'node:path';
import{EventEmitter}from'node:events';
import{createBlueprintVision,partialVisionAnalysis,readVisionReply,visionResponseSchema}from'../server/blueprint_vision.mjs';

const data={walls:[[20,20,380,20,8],[380,20,380,280,8],[380,280,20,280,8],[20,280,20,20,8]],rooms:[{label:'Kitchen',x:200,y:150}],furniture:[],doors:[],windows:[],dimensions:[]};
const payload={image:'data:image/png;base64,aGVsbG8=',width:400,height:300,widthCm:720};
async function fixture(t,reply={choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}]},inkling=false){
  const root=await mkdtemp(join(tmpdir(),'modelforge-vision-'));
  await mkdir(join(root,'.local','blueprint-vision'),{recursive:true});
  await writeFile(join(root,'.local','blueprint-vision','api-key'),'test-only-key');
  if(inkling){
    const dir=join(root,'.local','blueprint-vision');
    await mkdir(join(dir,'runtime-cuda'));
    for(const file of ['runtime-cuda/llama-server.exe','Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf','mmproj-Inkling-2-Mini-BF16.gguf'])
      await writeFile(join(dir,file),'fixture');
  }
  t.after(async()=>{assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep));await rm(root,{recursive:true,force:true});});
  const calls=[];
  const run=createBlueprintVision({root,env:{HOME3D_BLUEPRINT_MODEL:inkling?'inkling':'4b'},allowedOrigin:req=>req.headers.origin==='http://app.test',
    json:(res,status,value)=>{res.status=status;res.value=value;res.writableEnded=true;},readJsonBody:async req=>req.payload,
    fetchImpl:async(url,options)=>{calls.push({url,options});return url.endsWith('/health')?{ok:true}:{ok:true,json:async()=>typeof reply==='function'?reply(JSON.parse(options.body)):reply};}});
  const request=(method='POST',p=payload)=>Object.assign(new EventEmitter(),{method,headers:{origin:'http://app.test'},payload:p});
  const response=()=>Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false});
  return{run,calls,request,response,root};
}

test('grammar-clipped evidence cannot classify a container or bias a later child',async t=>{
 const symbols=[{id:'F0',x:200,y:150,w:100,d:100},{id:'F1',parent:'F0',x:200,y:150,w:25,d:25}];
 const f=await fixture(t,sent=>{
  const props=sent.response_format.json_schema.schema.properties.furniture.properties||{};
  if(props.F0)return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({furniture:{F0:{evidence:'x'.repeat(240),type:'bed'}}})}}]};
  if(props.F1){assert.doesNotMatch(JSON.stringify(sent.messages),/x{120}/);return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({furniture:{F1:{evidence:'basin with a faucet',type:'sink'}}})}}]};}
  return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,furniture:{}})}}]};
 }),res=f.response();
 await f.run(f.request('POST',{...payload,wallCandidates:data.walls,protectedWalls:[0,1,2,3],symbols,
  symbolBatches:[{ids:['F0','F1'],images:['data:image/jpeg;base64,aGVsbG8=','data:image/jpeg;base64,aGVsbG8=']}]}),res);
 assert.equal(res.status,200);assert.equal(res.value.reconstruction.walls.length,4);
 assert.deepEqual(res.value.reconstruction.items.map(i=>i.type),['sink']);
 assert.match(JSON.stringify(res.value),/descriptions reached the output limit/);
});

test('complete evidence longer than the old cap retains its classification and child context',async t=>{
 const evidence='A rectangular cabinet supports a shallow basin and an integrated faucet. '.repeat(3).trim();
 assert.ok(evidence.length>120&&evidence.length<240);
 const symbols=[{id:'F0',x:200,y:150,w:100,d:100},{id:'F1',parent:'F0',x:200,y:150,w:25,d:25}];
 const f=await fixture(t,sent=>{
  const props=sent.response_format.json_schema.schema.properties.furniture.properties||{};
  if(props.F0)return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({furniture:{F0:{evidence,type:'kitchen counter'}}})}}]};
  if(props.F1){assert.ok(JSON.stringify(sent.messages).includes(evidence));return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({furniture:{F1:{evidence:'basin with a faucet',type:'sink'}}})}}]};}
  return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,furniture:{}})}}]};
 }),res=f.response();
 await f.run(f.request('POST',{...payload,wallCandidates:data.walls,protectedWalls:[0,1,2,3],symbols,
  symbolBatches:[{ids:['F0','F1'],images:['data:image/jpeg;base64,aGVsbG8=','data:image/jpeg;base64,aGVsbG8=']}]}),res);
 assert.equal(res.status,200);assert.deepEqual(res.value.reconstruction.items.map(i=>i.type),['base','sink']);
});
test('vision bridge stays on the fixed local host and keeps authentication out of the client result',async t=>{
  const f=await fixture(t),res=f.response();await f.run(f.request(),res);
  assert.equal(res.status,200);assert.equal(res.value.recognition.engine,'local-vision');
  assert.ok(f.calls.every(c=>c.url.startsWith('http://127.0.0.1:8078/')));
  const upstream=f.calls.find(c=>c.url.endsWith('/chat/completions'));
  assert.equal(upstream.options.headers.Authorization,'Bearer test-only-key');
  const sent=JSON.parse(upstream.options.body);assert.equal(sent.messages[1].content[1].image_url.url,payload.image);
  assert.doesNotMatch(JSON.stringify(res.value),/test-only-key/);
});
test('cross-origin and invalid image inputs cannot invoke inference',async t=>{
  const f=await fixture(t),req=f.request();req.headers.origin='https://unrelated.test';let res=f.response();await f.run(req,res);assert.equal(res.status,403);
  res=f.response();await f.run(f.request('POST',{...payload,image:'https://external.test/private.png'}),res);assert.equal(res.status,400);assert.equal(f.calls.length,0);
});
test('truncated and malformed model replies cannot become partial 3D projects',async t=>{
  const f=await fixture(t,{choices:[{finish_reason:'length',message:{content:'{"walls":['}}]}),res=f.response();await f.run(f.request(),res);
  assert.equal(res.status,422);assert.match(res.value.error,/output limit/);
});
test('automatic inference retains complete features from a token-capped response in one bounded call',async t=>{
  const content='{"furniture":[{"t":"sofa","x":95,"y":115,"w":65,"d":30,"r":0},{"t":"';
  const f=await fixture(t,{choices:[{finish_reason:'length',message:{content}}]}),res=f.response();
  await f.run(f.request('POST',{...payload,mode:'automatic',measuredGeometry:true}),res);
  assert.equal(res.status,200);
  assert.deepEqual(res.value.furniture,[{type:'sofa',x:95,y:115,w:65,d:30,rot:0}]);
  assert.match(res.value.warnings[0],/complete features/);
  const calls=f.calls.filter(c=>c.url.endsWith('/chat/completions'));
  assert.equal(calls.length,1);
  const sent=JSON.parse(calls[0].options.body);
  assert.equal(sent.max_tokens,560);
  assert.equal(sent.reasoning_budget,0);
  assert.deepEqual(sent.response_format.json_schema.schema.required,['furniture','rooms']);
  assert.equal(sent.messages[1].content.filter(p=>p.type==='image_url').length,1);
});
test('status and warm share the selected CUDA engine, and Inkling sends a room-box grammar',async t=>{
  const content=JSON.stringify({rooms:[
    {name:'ת. רחצה',type:'bathroom',dims:'180 220',box:[4,10,100,240]},
    {name:'ח.שינה / ממ״ד',type:'bedroom',dims:'',box:[110,40,215,160]},
    {name:'Living',type:'living',dims:'450',box:[90,180,410,310]},
    {name:'Bad box',type:'other',dims:'',box:[150,180,90,270]},
  ]});
  const f=await fixture(t,{choices:[{finish_reason:'stop',message:{content}}]},true);
  const status=f.response();await f.run(f.request('GET'),status);
  assert.equal(status.value.model,'inkling');assert.equal(status.value.roomBoxes,true);
  const warm=f.response(),request=f.request();request.url='/api/blueprint?warm=1';await f.run(request,warm);
  assert.equal(warm.status,200);assert.equal(warm.value.ready,true);
  assert.equal(f.calls.filter(c=>c.url.endsWith('/chat/completions')).length,0);
  const res=f.response();await f.run(f.request('POST',{...payload,task:'rooms',mode:'automatic'}),res);
  assert.equal(res.status,200);
  assert.deepEqual(res.value.rooms,[
    {label:'ת. רחצה',type:'bathroom',dims:'180 220',box:[4,10,100,240]},
    {label:'ח.שינה / ממ"ד',type:'bedroom',dims:'',box:[110,40,215,160]},
    {label:'Living',type:'living',dims:'450',box:[90,180,400,300]},
  ]);
  const replies=f.calls.filter(c=>c.url.endsWith('/chat/completions'));
  assert.equal(replies.length,1);
  const sent=JSON.parse(replies[0].options.body);
  assert.equal(sent.messages.length,1);
  const [{text:prompt},{image_url:planImage}]=sent.messages[0].content;
  assert.equal(planImage.url,payload.image);
  for(const expected of ['400 × 300 pixels','Hebrew abbreviations and punctuation','מסתור כביסה','includes its printed name']){
    assert.ok(prompt.includes(expected),expected);
  }
  assert.equal(sent.max_tokens,6000);assert.equal(sent.reasoning_effort,'low');
  assert.equal(sent.chat_template_kwargs,undefined);assert.equal(sent.reasoning_budget,undefined);
  assert.equal(sent.response_format.json_schema.schema.properties.rooms.items.properties.box.minItems,4);
});
test('Inkling uses one local worked example before the plan when it fits the context',async t=>{
  const f=await fixture(t,{choices:[{finish_reason:'stop',message:{content:'{"rooms":[]}'}}]},true);
  const image='data:image/png;base64,dHJhaW5pbmc=';
  const rooms=[{name:'ח.שינה / ממ״ד',type:'bedroom',dims:'',box:[10,20,100,200]}];
  const directory=join(f.root,'bench','out'),path=join(directory,'blueprint-room-example.json');
  await mkdir(directory,{recursive:true});
  await writeFile(path,JSON.stringify({image,width:300,height:250,rooms}));
  const run=(size={})=>f.run(f.request('POST',{...payload,...size,mode:'automatic',task:'rooms'}),f.response());
  await run();
  await run({width:4000,height:4000});
  await writeFile(path,JSON.stringify({image,width:300,height:250,rooms:[{...rooms[0],box:[10,20,301,200]}]}));
  await run();
  const replies=f.calls.filter(c=>c.url.endsWith('/chat/completions')).map(c=>JSON.parse(c.options.body));
  assert.equal(replies.length,3);
  const [example,answer,target]=replies[0].messages;
  assert.deepEqual(replies[0].messages.map(m=>m.role),['user','assistant','user']);
  assert.equal(example.content[1].image_url.url,image);
  assert.deepEqual(JSON.parse(answer.content),{rooms});
  assert.equal(target.content[1].image_url.url,payload.image);
  assert.equal(replies[1].messages.length,1);
  assert.equal(replies[2].messages.length,1);
});
test('Inkling Hebrew room labels resolve type conflicts and omit laundry concealment',async t=>{
  const rooms=[
    {name:'ח. דיור',type:'other',dims:'',box:[10,20,98,95]},
    {name:'ת. שיה',type:'other',dims:'',box:[95,20,190,95]},
    {name:'חדר רחצה הורים',type:'bedroom',dims:'',box:[185,20,275,95]},
    {name:'מסתור\nכביסה',type:'balcony',dims:'',box:[275,20,350,95]},
    {name:'חדר כביסה',type:'bathroom',dims:'',box:[275,95,350,150]},
  ];
  const f=await fixture(t,{choices:[{finish_reason:'stop',message:{content:JSON.stringify({rooms})}}]},true);
  const res=f.response();
  await f.run(f.request('POST',{...payload,mode:'automatic',task:'rooms'}),res);
  assert.equal(res.status,200);
  assert.deepEqual(res.value.rooms.map(({label,type})=>[label,type]),[
    ['ח. דיור','living'],['ת. שינה','bedroom'],['חדר רחצה הורים','bathroom'],['חדר כביסה','other'],
  ]);
});
test('partial reply handling preserves finished arrays and handles escapes inside records',()=>{
  const room={n:'חדר "א]"',x:12,y:22};
  const prefix='{"walls":[[1,2,3,4,5]],"rooms":['+JSON.stringify(room)+',{"n":"ח';
  const partial=partialVisionAnalysis(prefix);
  assert.deepEqual(partial,{walls:[[1,2,3,4,5]],rooms:[room]});
});
test('the contact-sheet route sends one image with bounded cell IDs and returns validated classifications',async t=>{
  const f=await fixture(t,{choices:[{finish_reason:'stop',message:{content:JSON.stringify({furniture:[
    {id:0,t:'bed',r:90,x:120},{id:1,t:'unknown',r:0},{id:2,t:'chair',r:0},{id:1,t:'sofa',r:45},
  ]})}}]}),res=f.response();
  await f.run(f.request('POST',{...payload,mode:'automatic',measuredGeometry:true,symbolCount:2}),res);
  assert.equal(res.status,200);
  assert.deepEqual(res.value,{symbols:[{id:0,type:'bed',rot:90}],warnings:[]});
  const sent=JSON.parse(f.calls.find(c=>c.url.endsWith('/chat/completions')).options.body);
  const symbols=sent.response_format.json_schema.schema.properties.furniture;
  assert.equal(symbols.maxItems,2);
  assert.equal(symbols.items.properties.id.maximum,1);
  assert.equal(sent.max_tokens,220);
});
test('an interrupted automatic stream retains completed deltas',async()=>{
  const content='{"rooms":[{"n":"Kitchen","x":50,"y":75}';
  const bytes=new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
  const body=new ReadableStream({start(controller){controller.enqueue(bytes);controller.close();}});
  const response=new Response(body,{headers:{'Content-Type':'text/event-stream'}});
  const reply=await readVisionReply(response,{allowPartial:true});
  assert.equal(reply.choices[0].finish_reason,'interrupted');
  assert.deepEqual(partialVisionAnalysis(reply.choices[0].message.content),{rooms:[{n:'Kitchen',x:50,y:75}]});
});
test('streamed replies survive arbitrary chunk boundaries and require a complete final event',async()=>{
  const text='data: '+JSON.stringify({choices:[{delta:{reasoning_content:'Internal analysis'},finish_reason:null}]})+'\n\n'
    +'data: '+JSON.stringify({choices:[{delta:{content:'{"label":"חדר"}'},finish_reason:null}]})+'\n\n'
    +'data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
  const bytes=new TextEncoder().encode(text);
  const response=new Response(new ReadableStream({start(controller){for(let i=0;i<bytes.length;i+=5)controller.enqueue(bytes.slice(i,i+5));controller.close();}}),{headers:{'Content-Type':'text/event-stream'}});
  const result=await readVisionReply(response);assert.equal(result.choices[0].message.content,'{"label":"חדר"}');
  await assert.rejects(()=>readVisionReply(new Response('data: {"choices":[]}\n\n',{headers:{'Content-Type':'text/event-stream'}})),/interrupted/);
});
test('pixel-measured openings and OCR readings survive missed model features',async t=>{
  const f=await fixture(t),res=f.response();
  await f.run(f.request('POST',{...payload,wallCandidates:data.walls,
    openingCandidates:[{type:'door',x:200,y:20,width:60},{type:'window',x:380,y:160,width:80}],
    ocr:{rooms:[{label:'Living',x:150,y:150}],dimensions:[{text:'720 cm',valueCm:720,x1:20,y1:290,x2:380,y2:290}]} }),res);
  assert.equal(res.status,200);assert.equal(res.value.reconstruction.openings.length,2);
  assert.equal(res.value.reconstruction.rooms[0].name,'Living');assert.equal(res.value.recognition.scale,'printed');
});
test('model-guessed dimensions never calibrate the scale once local OCR ran',async t=>{
  // The model "reads" 360 cm over 100 px (3.6 cm/px); OCR measured nothing.
  const guessed={...data,dimensions:[{text:'360',valueCm:360,x1:20,y1:290,x2:120,y2:290},{text:'360',valueCm:360,x1:120,y1:290,x2:220,y2:290}]};
  const f=await fixture(t,{choices:[{finish_reason:'stop',message:{content:JSON.stringify(guessed)}}]}),res=f.response();
  await f.run(f.request('POST',{...payload,wallCandidates:data.walls,protectedWalls:[0,1,2,3],ocr:{rooms:[],dimensions:[]}}),res);
  assert.equal(res.status,200);assert.equal(res.value.recognition.scale,'fallback');
  assert.equal(res.value.recognition.cmPerPx,720/360);
});

test('bounded model output omits work already grounded by OCR and pixel walls',()=>{
  const schema=visionResponseSchema(payload,true,{rooms:[{}],dimensions:[{}]});
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(schema.required,['ignoredWalls','doors','windows','furniture']);
  assert.equal(schema.properties.furniture.maxItems,100);
  const fallback=visionResponseSchema(payload,false,null);
  for(const name of ['walls','rooms','dimensions'])assert.ok(fallback.properties[name]);
});

test('model vetoes cannot erase protected exterior walls; structured output permits repeated types',async t=>{
  const f=await fixture(t,{choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,ignoredWalls:[0,1,2,3]})}}]}),res=f.response();
  await f.run(f.request('POST',{...payload,wallCandidates:data.walls,protectedWalls:[0,1,2,3],ocr:{textBoxes:[{privateDiagnostic:'not for prompt'}]}}),res);
  assert.equal(res.status,200);assert.equal(res.value.recognition.geometry,'raster');
  const sent=JSON.parse(f.calls.find(c=>c.url.endsWith('/chat/completions')).options.body);
  assert.equal(sent.temperature,0);assert.equal(sent.presence_penalty,0);assert.equal(sent.repeat_penalty,1);
  assert.doesNotMatch(JSON.stringify(sent.messages),/privateDiagnostic/);
});

test('ID classification fixes coordinates to measured symbols and permits abstention',async t=>{
 const symbols=[{id:'F0',x:100,y:100,w:50,d:80},{id:'F1',x:200,y:200,w:30,d:40}];
 const schema=visionResponseSchema({...payload,symbols},true,null);
 assert.deepEqual(schema.properties.furniture.required,['F0','F1']);
 assert.ok(schema.properties.furniture.properties.F0.properties.type.enum.includes('unknown'));
 const f=await fixture(t,{choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,furniture:{F0:{type:'bed',rot:90},F1:{type:'unknown',rot:0}}})}}]}),res=f.response();
 await f.run(f.request('POST',{...payload,symbols,symbolImage:'data:image/jpeg;base64,aGVsbG8='}),res);
 assert.equal(res.status,200);const items=res.value.reconstruction.items;assert.equal(items.length,1);
 assert.equal(items[0].w,160);assert.equal(items[0].d,100);assert.equal(items[0].rot,90);
});


test('crop classification stays isolated per ID and cannot use model coordinates',async t=>{
 const symbols=[{id:'F0',x:100,y:100,w:50,d:80},{id:'F1',x:200,y:150,w:30,d:40}];
 const f=await fixture(t,sent=>{
  const keys=Object.keys(sent.response_format.json_schema.schema.properties.furniture.properties||{});
  const result=keys.length?{furniture:{[keys[0]]:keys[0]==='F0'?'bed':'sink'}}:{...data,furniture:{}};
  return {choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]};
 }),res=f.response();
 await f.run(f.request('POST',{...payload,symbols,symbolImage:'data:image/jpeg;base64,aGVsbG8=',symbolBatches:[{ids:['F0','F1'],images:['data:image/jpeg;base64,aGVsbG8=','data:image/jpeg;base64,aGVsbG8=']}]}),res);
 assert.equal(res.status,200);assert.deepEqual(res.value.reconstruction.items.map(i=>i.type),['bed','sink']);
 const sent=f.calls.filter(c=>c.url.endsWith('/chat/completions')).map(c=>JSON.parse(c.options.body));
 assert.equal(sent.length,3);
 for(const call of sent.slice(1)){
  assert.equal(call.messages[1].content.filter(c=>c.type==='image_url').length,1);
  assert.equal(Object.keys(call.response_format.json_schema.schema.properties.furniture.properties).length,1);
 }
});

test('invalid crop coverage and nested geometry cannot invoke classification',async t=>{
 const f=await fixture(t),res=f.response();
 await f.run(f.request('POST',{...payload,symbols:[{id:'F0',x:100,y:100,w:20,d:20,core:{x:200,y:200,w:30,d:30}}],symbolImage:'data:image/jpeg;base64,aGVsbG8='}),res);
 assert.equal(res.status,422);assert.equal(f.calls.filter(c=>c.url.endsWith('/chat/completions')).length,0);
});

test('parents are classified before children even when crop batches arrive reversed',async t=>{
 const order=[],symbols=[{id:'F0',x:200,y:140,w:160,d:100},{id:'F1',parent:'F0',x:210,y:140,w:20,d:20}];
 const f=await fixture(t,sent=>{
  const keys=Object.keys(sent.response_format.json_schema.schema.properties.furniture.properties||{});
  if(!keys.length)return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,furniture:{}})}}]};
  const id=keys[0];order.push(id);if(id==='F1')assert.match(JSON.stringify(sent.messages),/kitchen counter.*measured worktop/);
  return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({furniture:{[id]:{evidence:id==='F0'?'measured worktop':'basin and tap',type:id==='F0'?'base':'sink'}}})}}]};
 }),res=f.response();
 await f.run(f.request('POST',{...payload,symbols,symbolBatches:[{ids:['F1','F0'],images:['data:image/jpeg;base64,aGVsbG8=','data:image/jpeg;base64,aGVsbG8=']}]}),res);
 assert.equal(res.status,200);assert.deepEqual(order,['F0','F1']);
 assert.deepEqual(res.value.reconstruction.items.map(i=>i.type),['base','sink']);
});

test('a failed crop preserves measured geometry and later fixtures; one OCR reading cannot exclude types',async t=>{
 const symbols=[{id:'F0',x:100,y:100,w:50,d:80},{id:'F1',x:200,y:150,w:30,d:40}];
 const f=await fixture(t,sent=>{
  const props=sent.response_format.json_schema.schema.properties.furniture.properties||{};
  if(props.F0)throw new Error('crop decode failed');
  if(props.F1){assert.match(JSON.stringify(sent.messages),/Scale unknown/);return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({furniture:{F1:{evidence:'basin and tap',type:'washbasin'}}})}}]};}
  return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,furniture:{}})}}]};
 }),res=f.response();
 await f.run(f.request('POST',{...payload,wallCandidates:data.walls,protectedWalls:[0,1,2,3],symbols,
  ocr:{dimensions:[{text:'misread',valueCm:140,x1:20,y1:290,x2:380,y2:290}]},
  symbolBatches:[{ids:['F0','F1'],images:['data:image/jpeg;base64,aGVsbG8=','data:image/jpeg;base64,aGVsbG8=']}]}),res);
 assert.equal(res.status,200);assert.ok(res.value.reconstruction.walls.length>=4);
 assert.deepEqual(res.value.reconstruction.items.map(i=>i.type),['sink']);
 assert.match(JSON.stringify(res.value),/geometry was preserved/);
});

