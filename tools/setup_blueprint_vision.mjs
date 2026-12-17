// Install a pinned, checksum-verified local model. No Python or cloud API key.
import {mkdir,writeFile,access,rename,unlink,mkdtemp,rm,copyFile} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {basename,join,dirname} from 'node:path';

if(process.platform!=='win32')throw new Error('This portable runtime setup targets Windows.');
const root=join(dirname(fileURLToPath(import.meta.url)),'..'),dir=join(root,'.local','blueprint-vision');
await mkdir(dir,{recursive:true});
const quality=!process.argv.includes('--light'),legacy8b=process.argv.includes('--legacy-8b'),legacy4b=process.argv.includes('--legacy-4b');
const gemma=process.argv.includes('--gemma-e4b')?'e4b':process.argv.includes('--gemma-12b')?'12b':null;
const inklingQ2=process.argv.includes('--inkling-q2');
const inkling=inklingQ2||process.argv.includes('--inkling')||quality&&!legacy8b&&!legacy4b&&!gemma&&!process.argv.includes('--9b');
const inklingUrl='https://huggingface.co/ISTA-DASLab/Inkling-2-Mini-GSQ-RCO-GGUF/resolve/f0da109/';
const inklingModel=inklingQ2?{
  name:'Inkling-2-Mini-GSQ-RCO-Q2_K_XL.gguf',sha:'df264db473adf61660f1968726646a73599e295e882d6a120f675363bd8179e0',
}:{
  name:'Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf',sha:'8a3515374c3cd9b65a1677b17e805bb1e32df8e98756e5f0d2fe1837d62aa4cb',
};
const inklingFiles=[inklingModel,{
  name:'mmproj-Inkling-2-Mini-BF16.gguf',sha:'4f8608d079a581c585b502b456630d935066e2382c53aa4b2aef0a231505b4ba',
}].map(file=>({...file,url:inklingUrl+file.name}));
const files=[
  {name:'runtime.zip',url:'https://github.com/ggml-org/llama.cpp/releases/download/b11669/llama-b11669-bin-win-vulkan-x64.zip',sha:'2c07574e7bde71321cb785282b20cc821e951132149eeceeea32ddebdbf0598e'},
  ...(gemma==='e4b'?[
  {name:'gemma-4-E4B-it-Q4_K_M.gguf',url:'https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/bfc15c382204943c3a8fff0c750b94ae2364d7a3/gemma-4-E4B-it-Q4_K_M.gguf',sha:'85a896a047553e842f25297ee5b031d64ff30147d9c4af17b1e4b394cd1fab87'},
  {name:'gemma-4-E4B-it-mmproj-F16.gguf',url:'https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/bfc15c382204943c3a8fff0c750b94ae2364d7a3/mmproj-F16.gguf',sha:'ddf46c21d7078e95338cfc22306b19b276a29a5ad089023449dd54d4b6170a51'},
  ]:gemma==='12b'?[
  {name:'gemma-4-12b-it-Q4_K_M.gguf',url:'https://huggingface.co/unsloth/gemma-4-12b-it-GGUF/resolve/fc034cfff751157913579611efad8462ac1be606/gemma-4-12b-it-Q4_K_M.gguf',sha:'0a270ec9fe6b34f4a0d33992b6135117b484ebc4766ab76b51d4ae8c457e4c42'},
  {name:'gemma-4-12b-it-mmproj-F16.gguf',url:'https://huggingface.co/unsloth/gemma-4-12b-it-GGUF/resolve/fc034cfff751157913579611efad8462ac1be606/mmproj-F16.gguf',sha:'91f086971e56d7a7d8d39e271873fccdb49541bd259d6e02c401a4f1cb7a219e'},
  ]:quality&&!legacy8b&&!legacy4b?[
  {name:'Qwen3.5-9B-Q4_K_M.gguf',url:'https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/Qwen3.5-9B-Q4_K_M.gguf',sha:'03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8'},
  {name:'mmproj-Qwen3.5-9B-F16.gguf',url:'https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/mmproj-F16.gguf',sha:'f70dc3509053962b0d0d3ee8a7eacebf5d60aa560cad78254ae8698516ae029f'},
  ]:!legacy8b&&!legacy4b?[
  {name:'Qwen3.5-4B-Q4_K_M.gguf',url:'https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf',sha:'00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4'},
  {name:'mmproj-Qwen3.5-4B-F16.gguf',url:'https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/mmproj-F16.gguf',sha:'cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864'},
  ]:legacy8b?[
  {name:'Qwen3VL-8B-Instruct-Q4_K_M.gguf',url:'https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct-GGUF/resolve/f982a07559d4a2f6c8744d840bf6fccab30eea96/Qwen3VL-8B-Instruct-Q4_K_M.gguf',sha:'67d1659bfe71b89d50b45a4ad1a9e5b997e5bb16ce5da66a6a6167abd569e9e2'},
  {name:'mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf',url:'https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct-GGUF/resolve/f982a07559d4a2f6c8744d840bf6fccab30eea96/mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf',sha:'c6ba85508d82f42590e6eb77d5340369ab6fecf107a7561d809523d8aa5f3bfd'},
  ]:[
  {name:'Qwen3VL-4B-Instruct-Q4_K_M.gguf',url:'https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/1cd86afb9a95c410a6038ab3b40d8b578c892266/Qwen3VL-4B-Instruct-Q4_K_M.gguf',sha:'66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a'},
  {name:'mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf',url:'https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/1cd86afb9a95c410a6038ab3b40d8b578c892266/mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf',sha:'30ba2c7dd3127a4561b6cba9d13d0f711c91bdb38742e2f56d73c8cb596bd06d'},
  ]),
];
const cudaArchiveBase='https://github.com/ggml-org/llama.cpp/releases/download/b12859/';
const cudaArchives=['llama-b12859-bin-win-cuda-13.5-x64.zip','cudart-llama-bin-win-cuda-13.5-x64.zip'];
// Verify the extracted runtime against the installed b12859 binaries.
const cudaFiles={
  'cublas64_13.dll':'db5a1d5a0ed0ef126e005fc7449d3584353aaeb8739a18d716fe74be1254a3da',
  'cublasLt64_13.dll':'ca478e1ea932f883ef4fc284f8f33d910079df4e77f9a2ec38d9b4387795f96f',
  'cudart64_13.dll':'16ab35d8150b6105b7e49da264d360db4ece090157ad48d226c1dc7254136008',
  'ggml-base.dll':'b7be44f0d93900df3eb859054da04caddaf1351f1decee41ac16ce7bbbe90fc6',
  'ggml-cpu-alderlake.dll':'7c8907be97da26e27f629a38a9f59e7eec4b81c651695955e1980cf70c0b595a',
  'ggml-cpu-cannonlake.dll':'06f19b7cff328c615f3e28f2c2c976d25df2024f67b7ac408ae95ada4463bfec',
  'ggml-cpu-cascadelake.dll':'438c4e7d11f857aa0d45142862c829df91311d81d285dd022de02080756cb32a',
  'ggml-cpu-cooperlake.dll':'9951d4cdd559f200d2f52186aaf7d3620e2bfccc760515ea957c504a62a43bf3',
  'ggml-cpu-haswell.dll':'87c17afe033b72dfd8befce1a85f76cc4d2f8fca5bd9e28d2dd6fedd819637e4',
  'ggml-cpu-icelake.dll':'015163a88e90d1a860d77ad0ce6c1003ce7e0c12b6fa8504c0ebf87241c2b0d5',
  'ggml-cpu-ivybridge.dll':'4c9c5eee30989085bd945fbb880e9884d42867f289d5ab05dd1e7dbe67e6f364',
  'ggml-cpu-piledriver.dll':'57e68dfa0ba8774240888fc58946c6628f74eb3d56e6c16aa0bb72e4e5c4160e',
  'ggml-cpu-sandybridge.dll':'bc64cf28f853b3650db6725a52dd0721b943bbae7bf28fb250881c2bf2ef470d',
  'ggml-cpu-sapphirerapids.dll':'8f47ffa00b034677593839297d614032073871d91535a977da683d90744d939f',
  'ggml-cpu-skylakex.dll':'f15cc09ea1b24a17dca51ac1777217d512fa6869827502a07b2cc66f2741d643',
  'ggml-cpu-sse42.dll':'20c9f0123513e2d8b22ce526f31eb8c2c33f01d0be1537977e357e043fe80375',
  'ggml-cpu-x64.dll':'eeab67b96ad18032fd8c866945701276ead9833d0575279d353c55b6a8d36fc5',
  'ggml-cpu-zen4.dll':'cfa69141f1b4a4916e16f73a4e9cbb399bee22eb23c4c2226f87901eee379396',
  'ggml-cuda.dll':'569f91228a4dca2bc9af81141c9635d4ea944c17482017d9ba8bed7c3d64c359',
  'ggml.dll':'00002bb9638c7f9f008c6b40900f49c5a5ea8f8914472c76a90c58c4a5167d6b',
  'libomp.dll':'1e4222f195d84e7355109d778e751dfe3c085e42c947f7fe3d7853181329dd40',
  'llama-common.dll':'99608ba7060532a3dd2d8a2fb85a835c05ea855027c0c25b24ed5185f4da1a96',
  'llama.dll':'f5e02fdd383a148bf119e4a9ac01ff6b6c6cffb50cae1b85ba28c87ebcd8debd',
  'llama-server-impl.dll':'96371f2d9bc0f270104dce33f81d43c9b43a1c098816c3a9d114f6826c702b4e',
  'mtmd.dll':'c8cebfb17a6c6bcb97f3a1db9a280c396008c90b92c8f944ff6fb179e20d4d3f',
  'llama-server.exe':'c98657c7bc61a76c6ebaf7026df9eb50a1ba5899e9b77f029fb746617868b072',
};
async function digest(path){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
const matches=(path,sha)=>digest(path).then(value=>value===sha,()=>false);
const tar=join(process.env.SystemRoot||'C:/Windows','System32','tar.exe');
function extract(archive,dest){
  execFileSync(tar,['-xf',archive,'-C',dest],{windowsHide:true,stdio:'inherit'});
}
async function download(url,path){
  const response=await fetch(url);
  if(!response.ok)throw new Error('Download failed: '+response.status);
  await pipeline(Readable.fromWeb(response.body),createWriteStream(path));
}
async function installCudaRuntime(){
  const runtime=join(dir,'runtime-cuda'),entries=Object.entries(cudaFiles);
  async function verify(path){
    for(const [name,sha] of entries)if(!await matches(join(path,name),sha))return name;
    return null;
  }
  if(!await verify(runtime)){console.log('llama.cpp b12859 CUDA: verified');return;}
  const stage=await mkdtemp(join(dir,'cuda-stage-'));
  try{
    for(const name of cudaArchives){
      const archive=join(stage,name);
      console.log('Downloading '+name+' (local vision runtime)…');
      await download(cudaArchiveBase+name,archive);
      extract(archive,stage);
    }
    const mismatch=await verify(stage);
    if(mismatch)throw new Error('CUDA runtime checksum mismatch: '+mismatch);
    await mkdir(runtime,{recursive:true});
    for(const [name] of entries)await copyFile(join(stage,name),join(runtime,name));
  }finally{
    if(dirname(stage)===dir&&basename(stage).startsWith('cuda-stage-'))await rm(stage,{recursive:true,force:true});
  }
}
const selected=inkling?inklingFiles:files;
for(const file of selected){
  const path=join(dir,file.name);
  if(await matches(path,file.sha)){console.log(file.name+': verified');continue;}
  console.log('Downloading '+file.name+' (local vision assets)…');
  const temp=path+'.partial';
  try{
    await download(file.url,temp);
    if(await digest(temp)!==file.sha)throw new Error('Checksum mismatch: '+file.name);
    await rename(temp,path);
  }catch(error){await unlink(temp).catch(()=>{});throw error;}
}
if(inkling)await installCudaRuntime();
else{
  const runtime=join(dir,'runtime');
  await mkdir(runtime,{recursive:true});
  try{await access(join(runtime,'llama-server.exe'));}catch{extract(join(dir,'runtime.zip'),runtime);}
}
try{await access(join(dir,'api-key'));}catch{await writeFile(join(dir,'api-key'),randomBytes(32).toString('hex'),{mode:0o600});}
await writeFile(join(dir,'installation.json'),JSON.stringify({runtime:inkling?'llama.cpp b12859 CUDA':'llama.cpp b11669',
  model:selected.find(file=>file.name.endsWith('.gguf')).name.replace(/\.gguf$/,''),files:selected},null,2));
console.log('Local blueprint vision is ready. npm start starts it on demand. Keep .local private and out of Git.');
