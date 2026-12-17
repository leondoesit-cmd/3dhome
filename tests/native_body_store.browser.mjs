import test from 'node:test';
import assert from 'node:assert/strict';
import {findChrome,openPage} from '../tools/browser_harness.mjs';

const chrome=await findChrome();
test('native-body batches complete and roll back atomically in real IndexedDB',{skip:!chrome && 'Chrome unavailable'},async()=>{
  const page=await openPage({width:1280,height:900});
  try{
    await page.goto('/js/core/native_body_store.js',{boot:false});
    const result=await page.eval(async()=>{
      const {createNativeBodyStore}=await import('/js/core/native_body_store.js');
      const transactions=[],transaction=IDBDatabase.prototype.transaction;
      const getAll=IDBObjectStore.prototype.getAll,put=IDBObjectStore.prototype.put;
      let scans=0,failKey;
      IDBDatabase.prototype.transaction=function(names,mode){
        transactions.push(mode);
        return transaction.call(this,names,mode);
      };
      IDBObjectStore.prototype.getAll=function(...args){
        if(this.name==='sizes')scans++;
        return getAll.apply(this,args);
      };
      IDBObjectStore.prototype.put=function(record){
        if(this.name==='sizes' && record.key===failKey)throw new DOMException('Full','QuotaExceededError');
        return put.call(this,record);
      };
      try{
        const store=createNativeBodyStore();
        const entries=Array.from({length:6},(_,i)=>[`key${i}`,{bytes:Uint8Array.of(i+1)}]);
        const keys=entries.map(([key])=>key);
        await store.putMany(entries);
        const reopened=createNativeBodyStore();
        const found=Array.from((await reopened.getMany(keys)).values(),payload=>payload?.bytes[0]);
        const initial={transactions:transactions.slice(),scans};
        failKey='key1';
        await store.putMany(entries.map(([key])=>[key,{bytes:Uint8Array.of(99)}]));
        const afterAbort=Array.from((await reopened.getMany(keys)).values(),payload=>payload?.bytes[0]);
        return {initial,found,afterAbort};
      }finally{
        IDBDatabase.prototype.transaction=transaction;
        IDBObjectStore.prototype.getAll=getAll;
        IDBObjectStore.prototype.put=put;
      }
    });
    assert.deepEqual(result,{
      initial:{transactions:['readwrite','readonly'],scans:1},
      found:[1,2,3,4,5,6],afterAbort:[1,2,3,4,5,6],
    });
  }finally{await page.close();}
});
