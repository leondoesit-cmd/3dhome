// Local exact-body reuse across worker idle release and page reload. The key
// is the complete canonical geometry prefix, never a shortened hash or ID.
const WRITE_BATCH_BYTES = 16 * 1024 * 1024;

function validPayload(payload) {
  return payload?.bytes?.byteLength && !payload.metadata?.invalid && !payload.metadata?.approximate;
}

function persistedBytes(key,payload) {
  // Count the binary shape and serialized naming metadata/key. Meshes are
  // not persisted here. Conservatively count text as UTF-16.
  return payload.bytes.byteLength+2*(key.length+JSON.stringify({metadata:payload.metadata,topology:payload.topology}).length);
}

export function nativeBodyCacheEvictions(records,maxBytes,maxEntries) {
  const entries=records.slice().sort((a,b)=>a.at-b.at),removed=[];
  let bytes=entries.reduce((sum,entry)=>sum+entry.bytes,0);
  while(entries.length>maxEntries || bytes>maxBytes){const entry=entries.shift();bytes-=entry.bytes;removed.push(entry.key);}
  return removed;
}
export function createNativeBodyStore(database = typeof indexedDB === 'undefined' ? null : indexedDB, {maxBytes=64*1024*1024,maxEntries=24}={}) {
  let opening;
  const open=()=>{
    if(!database)return Promise.resolve(null);
    if(!opening)opening=new Promise((resolve)=>{
      const request=database.open('home3d_native_body_cache',1);
      request.onupgradeneeded=()=>{
        request.result.createObjectStore('bodies',{keyPath:'key'});
        request.result.createObjectStore('sizes',{keyPath:'key'});
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>resolve(null);
      request.onblocked=()=>resolve(null);
    });
    return opening;
  };
  async function getMany(keys) {
    const results=new Map(Array.from(keys,key=>[key,null]));
    if(!results.size)return results;
    try {
      const db=await open();if(!db)return results;
      return await new Promise(resolve=>{
        const tx=db.transaction('bodies','readonly'),bodies=tx.objectStore('bodies');
        tx.oncomplete=()=>resolve(results);
        tx.onabort=()=>{
          for(const key of results.keys())results.set(key,null);
          resolve(results);
        };
        try {
          for(const key of results.keys()){
            const request=bodies.get(key);
            request.onsuccess=()=>{
              const payload=request.result?.payload;
              if(validPayload(payload))results.set(key,payload);
            };
          }
        }catch{tx.abort();}
      });
    }catch{return results;}
  }
  async function writeBatch(db,batch) {
    await new Promise(resolve=>{
      const tx=db.transaction(['bodies','sizes'],'readwrite');
      tx.oncomplete=tx.onabort=()=>resolve();
      try {
        const bodies=tx.objectStore('bodies'),sizes=tx.objectStore('sizes');
        for(const {key,payload,bytes} of batch){
          bodies.put({key,payload});
          sizes.put({key,bytes,at:Date.now()});
        }
        const request=sizes.getAll();
        request.onsuccess=()=>{
          try{
            for(const key of nativeBodyCacheEvictions(request.result,maxBytes,maxEntries)){
              bodies.delete(key);sizes.delete(key);
            }
          }catch{tx.abort();}
        };
      }catch{tx.abort();}
    });
  }
  async function putMany(entries) {
    try {
      const db=await open();if(!db)return;
      let batch=[],batchBytes=0;
      for(const [key,payload] of entries){
        if(!validPayload(payload))continue;
        let bytes;
        try{bytes=persistedBytes(key,payload);}catch{continue;}
        // A single oversized body cannot fit in a bounded transaction.
        if(bytes>WRITE_BATCH_BYTES)continue;
        if(batchBytes+bytes>WRITE_BATCH_BYTES){
          await writeBatch(db,batch);
          batch=[];batchBytes=0;
        }
        batch.push({key,payload,bytes});batchBytes+=bytes;
      }
      if(batch.length)await writeBatch(db,batch);
    }catch{/* A disabled/full local store only removes the optimization. */}
  }
  return {
    getMany,putMany,
    async get(key) {return (await getMany([key])).get(key);},
    put(key,payload) {return putMany([[key,payload]]);},
    async remove(key) {
      try{
        const db=await open();if(!db)return;
        await new Promise(resolve=>{
          const tx=db.transaction(['bodies','sizes'],'readwrite');
          tx.oncomplete=tx.onabort=()=>resolve();
          try{
            tx.objectStore('bodies').delete(key);
            tx.objectStore('sizes').delete(key);
          }catch{tx.abort();}
        });
      }catch{}
    },
  };
}
