import test from 'node:test';
import assert from 'node:assert/strict';
import {installCadWorkerBootstrap} from '../js/cad_worker.js';
import {readFileSync} from 'node:fs';
import {Worker} from 'node:worker_threads';
import {createCadWorkerClient} from '../js/core/cad_worker_client.js';

function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function fixture(loader){const messages=[],scope={postMessage:value=>messages.push(value)};installCadWorkerBootstrap(scope,loader);return {messages,send:(id,request={kind:'regenerate'})=>scope.onmessage({data:{id,request}}),cancel:ids=>scope.onmessage({data:{cancel:ids}})};}

test('the real worker entry acknowledges admission before delayed runtime import and serializes jobs',async()=>{
  const runtime=deferred(),loading=deferred(),first=deferred(),executing=deferred();let imports=0,creates=0;const started=[];
  const f=fixture(()=>{imports++;loading.resolve();return runtime.promise;});
  const a=f.send(1),b=f.send(2);
  assert.deepEqual(f.messages.map(m=>[m.id,m.progress.stage]),[[1,'queued'],[2,'queued']]);
  await loading.promise;
  assert.equal(imports,1);assert.ok(f.messages.some(m=>m.id===1 && m.progress.stage==='loading-runtime'));
  runtime.resolve({createCadWorkerExecutor(){creates++;return async request=>{started.push(request.kind);if(started.length===1){executing.resolve();await first.promise;}return started.length;};}});
  await executing.promise;assert.equal(started.length,1,'second job must remain queued while first native job runs');
  first.resolve();await Promise.all([a,b]);
  assert.equal(imports,1);assert.equal(creates,1);assert.deepEqual(f.messages.filter(m=>'result' in m).map(m=>m.result),[1,2]);
});

test('runtime import failure explicitly rejects its request and a later admission can retry',async()=>{
  let imports=0;const f=fixture(async()=>{if(++imports===1)throw new TypeError('Runtime module unavailable');return {createCadWorkerExecutor:()=>async()=>({ok:true})};});
  await f.send(1);assert.deepEqual(f.messages.at(-1),{id:1,error:{name:'TypeError',message:'Runtime module unavailable'}});
  await f.send(2);assert.equal(imports,2);assert.deepEqual(f.messages.at(-1),{id:2,result:{ok:true}});
});

test('a failed geometry request does not discard the loaded executor or strand the next job',async()=>{
  let imports=0;const f=fixture(async()=>{imports++;return {createCadWorkerExecutor:()=>async request=>{if(request.fail)throw new Error('Invalid feature');return {ok:true};}};});
  await Promise.all([f.send(1,{kind:'regenerate',fail:true}),f.send(2)]);
  assert.equal(imports,1);assert.equal(f.messages.find(m=>m.id===1 && m.error).error.message,'Invalid feature');
  assert.deepEqual(f.messages.at(-1),{id:2,result:{ok:true}});
});

test('worker startup imports no runtime module before registering its message handler',()=>{
  const source=readFileSync(new URL('../js/cad_worker.js',import.meta.url),'utf8');
  assert.equal(/^\s*import\s+(?!\()/m.test(source),false);
  assert.match(source,/scope\.onmessage\s*=/);
});

test('superseded queued viewport snapshots skip native work without cancelling active or explicit tasks',async()=>{
 const started=[],busy=deferred(),running=deferred();
 const f=fixture(async()=>({createCadWorkerExecutor:()=>async request=>{started.push(request.label);if(request.label==='active'){running.resolve();await busy.promise;}return request.label;}}));
 const a=f.send(1,{kind:'regenerate',coalesceKey:'viewport:body',label:'active'});await running.promise;
 const old=f.send(2,{kind:'regenerate',coalesceKey:'viewport:body',label:'obsolete'});
 const save=f.send(3,{kind:'regenerate',label:'save'});
 const latest=f.send(4,{kind:'regenerate',coalesceKey:'viewport:body',label:'latest'});
 const other=f.send(5,{kind:'regenerate',coalesceKey:'viewport:other',label:'other'});
 busy.resolve();await Promise.all([a,old,save,latest,other]);
 assert.deepEqual(started,['active','save','latest','other']);
 assert.equal(f.messages.find(m=>m.id===2&&m.error).error.name,'AbortError');
 assert.equal(f.messages.find(m=>m.id===1&&'result' in m).result,'active');
});

test('scoped cancel: the worker skips a cancelled queued job and aborts a running one through its signal',async()=>{
  const gate=deferred(),seen=[];
  const f=fixture(async()=>({createCadWorkerExecutor:()=>async(request,progress,control)=>{
    seen.push(request.kind);
    if(request.kind==='slow'){await gate.promise;if(control.signal.aborted)throw new DOMException('Regeneration cancelled','AbortError');return 'slow done';}
    return request.kind+' done';
  }}));
  const scope=f;
  const running=f.send(1,{kind:'slow'}),queued=f.send(2,{kind:'skipped'}),after=f.send(3,{kind:'kept'});
  await new Promise(resolve=>setTimeout(resolve,0));
  scope.cancel([1,2]);
  gate.resolve();await Promise.all([running,queued,after]);
  const settled=Object.fromEntries(f.messages.filter(m=>!m.progress).map(m=>[m.id,m.error?m.error.name:m.result]));
  assert.deepEqual(settled,{1:'AbortError',2:'AbortError',3:'kept done'});
  assert.deepEqual(seen,['slow','kept'],'the cancelled queued job never reaches the executor');
});

test('a warm OCC rebuild handles cancellation between features and leaves a queued save alive', {timeout:15000}, async t=>{
  const bootstrap=new URL('../js/cad_worker.js',import.meta.url).href;
  const cancelPosted=new Int32Array(new SharedArrayBuffer(4));
  const thread=new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    import(workerData.bootstrap).then(({installCadWorkerBootstrap})=>{
      const scope={postMessage(message,transfer){
        parentPort.postMessage(message,transfer);
        // Model a native call that uses up the task slice after reporting progress.
        if(message.id===2 && message.progress?.featureId==='box0' && message.progress.stage==='rebuild'){
          const started=performance.now();
          Atomics.wait(workerData.cancelPosted,0,0,3000);
          Atomics.wait(workerData.cancelPosted,0,1,Math.max(0,25-(performance.now()-started)));
        }
      }};
      installCadWorkerBootstrap(scope);
      parentPort.on('message',data=>scope.onmessage({data}));
    }).catch(error=>{throw error;});`,{eval:true,workerData:{bootstrap,cancelPosted}});
  t.after(()=>thread.terminate());
  const replies=[],visited=[];
  let terminated=false;
  const worker={postMessage:message=>thread.postMessage(message),terminate(){terminated=true;void thread.terminate();}};
  thread.on('message',data=>{if(data.id===2){if(!data.progress)replies.push(data);if(data.progress?.stage==='rebuild')visited.push(data.progress.featureId);}worker.onmessage({data});});
  thread.on('error',error=>worker.onerror({message:error.message}));
  const client=createCadWorkerClient(()=>worker,{watchdogMs:500});
  const document={features:Array.from({length:16},(_,i)=>({id:'box'+i,type:'box',params:{w:4,h:4,d:4}}))};
  const request={kind:'regenerate',document,head:'box15',meshOnly:true};
  assert.equal((await client.request(request)).ok,true);
  const preview=client.request({...request,coalesceKey:'viewport:box15'},{scope:'preview',onProgress(value){
    if(value.stage==='rebuild' && value.featureId==='box0'){
      client.cancel('preview');
      Atomics.store(cancelPosted,0,1);
      Atomics.notify(cancelPosted,0);
    }
  }});
  const cancelled=assert.rejects(preview,{name:'AbortError'});
  const save=client.request({...request,head:'box0'},{scope:'save'});
  await cancelled;
  assert.equal((await save).ok,true);
  assert.equal(replies[0]?.error?.name,'AbortError','the worker itself acknowledged cancellation');
  assert.ok(visited.length<document.features.length,'the remaining cached steps were skipped');
  assert.equal(terminated,false);
});
