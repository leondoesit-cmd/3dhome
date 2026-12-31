// Basalt is an externally managed, loopback-only OpenAI-compatible service.
export function blueprintBasaltBase(value='http://127.0.0.1:8081'){
  try{
    const url=new URL(value);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)return null;
    if(url.hostname==='localhost')url.hostname='127.0.0.1';
    if(url.hostname!=='[::1]'&&!/^127\.\d+\.\d+\.\d+$/.test(url.hostname))return null;
    return url.origin;
  }catch{return null;}
}

export class BlueprintBasaltError extends Error {
  constructor(message,status=503){
    super(message);
    this.status=status;
  }
}

export function createBlueprintBasalt(env,fetchImpl){
  const base=blueprintBasaltBase(env.HOME3D_BLUEPRINT_BASALT_URL);
  const id=env.HOME3D_BLUEPRINT_BASALT_MODEL?.trim()||'Qwen4-35B-A3B';
  const configuredGrid=env.HOME3D_BLUEPRINT_BASALT_GRID;
  const grid=configuredGrid==='pixels'?null:Number(configuredGrid||1000);
  if(!base||grid!==null&&(!Number.isSafeInteger(grid)||grid<1))return null;

  async function healthy(signal=AbortSignal.timeout(1500)){
    try{return (await fetchImpl(base+'/health',{signal,redirect:'error'})).ok;}
    catch{return false;}
  }

  async function available(){
    const signal=AbortSignal.timeout(1500);
    if(!await healthy(signal))return false;
    try{
      const response=await fetchImpl(base+'/v1/models',{signal,redirect:'error'});
      if(!response.ok)return false;
      const {data}=await response.json();
      return Array.isArray(data)&&data.some(model=>model?.id===id);
    }catch{return false;}
  }

  async function infer({schema,schemaName,system,content,maxTokens,signal,examples}){
    try{
      const response=await fetchImpl(base+'/v1/chat/completions',{
        method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json'},
        body:JSON.stringify({model:id,temperature:0,max_tokens:maxTokens,stream:false,
          chat_template_kwargs:{enable_thinking:false},
          response_format:{type:'json_schema',json_schema:{name:schemaName,strict:true,schema}},
          messages:[...(system?[{role:'system',content:system}]:[]),...examples,{role:'user',content}]}),
      });
      if(!response.ok)throw new BlueprintBasaltError('Basalt vision inference failed (HTTP '+response.status+').',response.status===503?503:502);
      return response;
    }catch(error){
      signal.throwIfAborted();
      if(error instanceof BlueprintBasaltError)throw error;
      throw new BlueprintBasaltError('Basalt vision server is unreachable. Check that it is running and retry.');
    }
  }

  return {id,grid,base,healthy,available,infer,basalt:true,installed:true};
}

export function blueprintRoomBoxToPixels(box,{width,height},grid){
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite))return null;
  const pixels=box.map((value,i)=>{
    const side=i%2?height:width;
    return Math.max(0,Math.min(grid?Math.round(value*side/grid):value,side));
  });
  return pixels[2]>pixels[0]&&pixels[3]>pixels[1]?pixels:null;
}
