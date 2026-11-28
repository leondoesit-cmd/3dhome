import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeBodyCacheEvictions,createNativeBodyStore} from '../js/core/native_body_store.js';
import {cadWorkerGeometryKeys,createCadWorkerExecutor} from '../js/core/cad_worker_runtime.js';
import {benchModels} from '../tools/bench_edit.mjs';

// Queue requests in transaction order and commit both stores together. Success
// callbacks can enqueue more work (the eviction deletes), until the queue drains.
function countingIndexedDB() {
  const rows=new Map(),transactions=[];
  const fake={rows,transactions,abortNext:null};
  const db={
    createObjectStore(name){rows.set(name,new Map());},
    transaction(names,mode){
      const stores=new Map([names].flat().map(name=>[name,new Map(rows.get(name))]));
      const counts={mode,reads:[],writes:[],removed:[],scans:0,bytes:0,aborted:false};
      const pending=[];
      transactions.push(counts);
      function enqueue(operation){
        const request={};
        pending.push(()=>{
          request.result=operation();
          request.onsuccess?.();
        });
        return request;
      }
      const tx={
        abort(){counts.aborted=true;},
        objectStore(name){
          const store=stores.get(name);
          return {
            get(key){counts.reads.push(key);return enqueue(()=>structuredClone(store.get(key)));},
            put(record){
              if(name==='bodies')counts.writes.push(record.key);
              else counts.bytes+=record.bytes;
              return enqueue(()=>store.set(record.key,structuredClone(record)));
            },
            getAll(){counts.scans++;return enqueue(()=>[...store.keys()].sort().map(key=>structuredClone(store.get(key))));},
            delete(key){
              if(name==='bodies')counts.removed.push(key);
              return enqueue(()=>store.delete(key));
            },
          };
        },
      };
      setImmediate(()=>{
        for(const run of pending){
          if(counts.aborted)break;
          run();
        }
        if(fake.abortNext===mode){fake.abortNext=null;tx.abort();}
        if(counts.aborted){tx.onabort?.();return;}
        if(mode==='readwrite')for(const [name,store] of stores)rows.set(name,store);
        tx.oncomplete?.();
      });
      return tx;
    },
  };
  fake.database={open(){
    const request={result:db};
    queueMicrotask(()=>{
      if(!rows.size)request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }};
  return fake;
}

function transactionCounts({transactions}) {
  return {
    reads:transactions.filter(tx=>tx.mode==='readonly').length,
    writes:transactions.filter(tx=>tx.mode==='readwrite').length,
    scans:transactions.reduce((sum,tx)=>sum+tx.scans,0),
  };
}

const payload=(size=1)=>({bytes:new Uint8Array(size),metadata:{},topology:[]});
const joinedBoxes=()=>({features:[
  {id:'a',type:'box',params:{w:3,h:3,d:3},inputs:[]},
  {id:'b',type:'box',params:{x:2,w:3,h:3,d:3},inputs:[]},
  {id:'joined',type:'union',params:{},inputs:['a','b']},
]});

test('native persisted cache evicts oldest entries for byte and count limits',()=>{
  const records=[{key:'new',at:3,bytes:6},{key:'old',at:1,bytes:4},{key:'middle',at:2,bytes:4}];
  assert.deepEqual(nativeBodyCacheEvictions(records,10,24),['old']);
  assert.deepEqual(nativeBodyCacheEvictions(records,64,1),['old','middle']);
  assert.deepEqual(nativeBodyCacheEvictions(records,5,24),['old','middle','new']);
  assert.deepEqual(records.map(r=>r.key),['new','old','middle']);
});

test('unavailable local persistence only disables the cache optimization',async()=>{
  const store=createNativeBodyStore(null);
  await store.put('key',{bytes:new Uint8Array([1,2]),metadata:{}});
  assert.equal(await store.get('key'),null);
  await store.putMany([['key',payload()]]);
  assert.deepEqual(await store.getMany(['key','missing']),new Map([['key',null],['missing',null]]));
  await store.remove('key');
});

test('batched reads filter invalid entries, return misses and discard results on abort',async()=>{
  const fake=countingIndexedDB(),store=createNativeBodyStore(fake.database);
  await store.put('valid',payload());
  const bodies=fake.rows.get('bodies');
  bodies.set('invalid',{payload:{...payload(),metadata:{invalid:true}}});
  bodies.set('approximate',{payload:{...payload(),metadata:{approximate:true}}});
  bodies.set('empty',{payload:payload(0)});
  fake.transactions.length=0;
  const keys=['valid','invalid','approximate','empty','missing'];
  assert.deepEqual(await store.getMany(keys),new Map(keys.map(key=>[key,key==='valid'?payload():null])));
  assert.deepEqual(transactionCounts(fake),{reads:1,writes:0,scans:0});
  assert.deepEqual(fake.transactions[0].reads,keys);
  fake.abortNext='readonly';
  assert.deepEqual(await store.getMany(keys),new Map(keys.map(key=>[key,null])));
  assert.equal(await store.get('invalid'),null);
  assert.deepEqual(await store.get('valid'),payload());
  await store.remove('valid');
  assert.equal(fake.rows.get('bodies').has('valid'),false);
  assert.equal(fake.rows.get('sizes').has('valid'),false);
});

test('batched writes include the text estimate in the 16 MiB cap',async()=>{
  const fake=countingIndexedDB(),store=createNativeBodyStore(fake.database);
  const mib=1024*1024;
  await store.putMany([
    ['a',payload(6*mib)],['b',payload(6*mib)],['c',payload(4*mib)],['d',payload(16*mib)],['e',payload()],
  ]);
  assert.deepEqual(transactionCounts(fake),{reads:0,writes:2,scans:2});
  assert.deepEqual(fake.transactions.map(tx=>tx.writes),[['a','b'],['c','e']]);
  assert.ok(fake.transactions.every(tx=>tx.bytes<=16*mib));
  assert.deepEqual([...fake.rows.get('bodies').keys()],['a','b','c','e']);
});

test('a batch evicts from both stores to meet the configured entry and byte limits',async()=>{
  for(const [limits,remaining] of [
    [{maxEntries:2},['b','c']],
    [{maxBytes:155},['c']],
  ]){
    const fake=countingIndexedDB(),store=createNativeBodyStore(fake.database,limits);
    await store.put('a',payload());
    fake.rows.get('sizes').get('a').at=1;
    await store.putMany([['b',payload(100)],['c',payload(10)]]);
    assert.deepEqual([...fake.rows.get('bodies').keys()],remaining);
    assert.deepEqual([...fake.rows.get('sizes').keys()],remaining);
    const total=[...fake.rows.get('sizes').values()].reduce((sum,record)=>sum+record.bytes,0);
    assert.ok(total<=(limits.maxBytes ?? Infinity));
  }
});

test('the cold sketched plate reads and writes six bodies in one transaction each',async()=>{
  const {request}=benchModels().find(model=>model.name==='sketched-plate');
  for(const batched of [false,true]){
    const fake=countingIndexedDB(),store=createNativeBodyStore(fake.database);
    const bodyStore=batched?store:{get:store.get,put:store.put,remove:store.remove};
    const result=await createCadWorkerExecutor({bodyStore})(request);
    assert.equal(result.ok,true);
    assert.ok(result.results[0][1].meshData.positions.length);
    const count=batched?1:6;
    assert.deepEqual(transactionCounts(fake),{reads:count,writes:count,scans:count});
    assert.equal(fake.transactions.flatMap(tx=>tx.reads).length,6);
    assert.equal(fake.transactions.flatMap(tx=>tx.writes).length,6);
  }
});

test('an aborted write rolls back the cache and leaves the rebuilt body usable',async()=>{
  const fake=countingIndexedDB(),bodyStore=createNativeBodyStore(fake.database);
  fake.abortNext='readwrite';
  const execute=createCadWorkerExecutor({bodyStore});
  const request={kind:'regenerate',document:joinedBoxes(),head:'joined'};
  const result=await execute(request);
  assert.equal(result.ok,true);
  assert.ok(result.results[0][1].bytes.byteLength);
  assert.ok(result.results[0][1].meshData.positions.length);
  assert.deepEqual(transactionCounts(fake),{reads:1,writes:1,scans:1});
  assert.equal(fake.transactions[1].aborted,true);
  assert.equal(fake.rows.get('bodies').size,0);
  assert.equal(fake.rows.get('sizes').size,0);
  assert.equal((await execute(request)).ok,true);
  assert.deepEqual(transactionCounts(fake),{reads:1,writes:1,scans:1});
});

test('a corrupt persisted BREP is removed before its replacement is written',async()=>{
  const fake=countingIndexedDB(),bodyStore=createNativeBodyStore(fake.database);
  const document=joinedBoxes(),key=cadWorkerGeometryKeys(document,document.features).get('joined');
  await bodyStore.put(key,payload());
  fake.transactions.length=0;
  const request={kind:'regenerate',document,head:'joined'};
  const result=await createCadWorkerExecutor({bodyStore})(request);
  assert.equal(result.ok,true);
  assert.deepEqual(fake.transactions.map(tx=>[tx.mode,tx.removed.length,tx.writes.length]),[
    ['readonly',0,0],['readwrite',1,0],['readwrite',0,1],
  ]);
  assert.deepEqual(fake.transactions[1].removed,[key]);
  assert.ok((await bodyStore.get(key)).bytes.byteLength>1);
});
