import { regenerateFeatures } from '../cad_feature_tree.js';
import { compileKernelFeatureTree } from './kernel_feature_adapter.js';
import { savedLoftSources } from './swept_sources.js';
import { stableStringify } from './dependency_graph.js';
import { createTopologyRegistry, resolveTopologyReference } from './topology.js';
import { resolveFinishFace } from './finish_face_reference.js';
import { workerInterference, workerAssemblyStep } from './worker_interference.js';
import {workerAssemblyPrint} from './worker_assembly_print.js';
import { isWorkerCacheBody, persistsWorkerCacheBody, workerCacheRecord } from './worker_body_cache.js';
import { createNativeBodyStore } from './native_body_store.js';
import { leavesInputStanding } from './rebuild.js';
import { toolFeatureRecipe } from './tool_recipe.js';
import {collectNativeSections} from './native_section_query.js';
import {nativeOperationRevision, nativeOperationRevisions} from './native_operation_revision.js';
import {finishCacheParameters} from './finish_cache_parameters.js';
import {featureBuildClock, span} from './trace_spans.js';
import {KernelError, classifyKernelError, largestThatFits, sizeMayNotFit, toWireError} from '../cad_kernel/errors.js';
import {
  serializeBrep, deserializeBrep, extractBrepTopology, hydrateSerializedBrepTopology, disposeBrep, shapeToMeshData, shapeMassProperties, shapeSolidCount, exportStep, setCadKernelModule,
  shellBrep, filletBrep, chamferBrep, domeBrep, draftBrep, makeBrepExtrusion, brepMaterialIntersection, brepFaceLineIntersections,
} from '../cad_kernel.js';

const resultFields=['kind','operation','invalid','approximate','looseTolerance','placement','threadGeometry','spec','points','mesh','annotation','sketchId','sectionRibs','sectionRibIssue'];
// Native algorithm changes must not resurrect older persisted results at
// identical dimensions. Version only changed operations to retain expensive
// unchanged upstream Shell and Boolean bodies.
// Authoring and Save can share or independently clone the same frame object.
// Object identity is not geometry; normalize the serializable protocol first.
function geometryKey(value){
  // Attached-frame resolution can differ by a few floating-point ULPs after
  // Save/reopen. Match topology stamps without rounding driving geometry.
  const normalizeFrames=(item,inFrame=false)=>{
    if(typeof item==='number' && inFrame && Number.isFinite(item))return Number(item.toFixed(12));
    if(Array.isArray(item))return item.map(entry=>normalizeFrames(entry,inFrame));
    if(item && typeof item==='object')return Object.fromEntries(Object.entries(item).map(([key,entry])=>[key,normalizeFrames(entry,inFrame || key==='frame' || key==='localFrame')]));
    return item;
  };
  return stableStringify(normalizeFrames(JSON.parse(JSON.stringify(value))));
}
function sketchGeometry(sketch){
  const value={...sketch};
  for(const field of ['name','diagnostics','status','repairs','lastEdit','material','mat','density','appearance','color','col'])delete value[field];
  return value;
}
function metadata(result) {
  return Object.fromEntries(resultFields.filter(key=>result[key]!==undefined).map(key=>[key,structuredClone(result[key])]));
}
// A fillet or chamfer the kernel refused for its size becomes a TooLarge
// KernelError naming the largest size that builds (at most 6 more kernel
// tries, stopped between tries by the job's cancel signal). Anything else
// keeps its message and gets its kind.
const SIZED_FINISHES=new Set(['fillet','chamfer']);
async function sizedFinishError(error,request,attempt,signal,progress=()=>{}) {
  const kind=classifyKernelError(error);
  if(!SIZED_FINISHES.has(request.type) || !sizeMayNotFit(error) || !(request.amount>0) || request.params?.fullRound)
    return error?.kind?error:new KernelError(kind,String(error?.message || error),{operation:request.type,requested:request.amount});
  progress({stage:'finish',name:request.type+' (largest that fits)'});
  const largest=await largestThatFits(async amount=>{
    let trial;
    try{trial=await attempt(amount);return !!trial?.shape && !trial.invalid;}
    catch{return false;}
    finally{if(trial)disposeBrep(trial);}
  },request.amount,{signal});
  if(signal?.aborted)return new KernelError('Cancelled','Exact CAD computation cancelled');
  if(largest==null)return new KernelError('NoRoom',String(error?.message || error),{operation:request.type,requested:request.amount});
  return new KernelError('TooLarge',String(error?.message || error),{operation:request.type,requested:request.amount,largest});
}

// Which parameters a cache key must hold. A parameter read only as `$name` in
// feature params belongs to the keys of the features that read it and every
// feature after them (keys are cumulative), so editing a late feature's
// parameter no longer misses every earlier cached body. Sketch equations are
// document-wide (one sketch's dimension can be written in terms of another's),
// so a parameter any sketch constraint or variable names stays in every key, as
// does one whose name is not a plain identifier. A used parameter's expression
// brings in the parameters it reads. Matching is by identifier token over the
// key text, so a name that merely appears is included: a spare miss, never a
// stale hit.
const identifierTokens=text=>String(text || '').match(/[\p{L}_][\p{L}\p{N}_]*/gu) || [];
// Tokens inside the JSON string VALUES of a key text ("$w", "w*2",
// {"parameter":"w"}), never its object keys, which name fields, not parameters.
const valueTokens=text=>{
  const tokens=[];
  for(const match of String(text || '').matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?/g))if(!match[2])tokens.push(...identifierTokens(match[1]));
  return tokens;
};
export function createParameterScope(document,overrides) {
  const parameters=document.parameters || {},names=Object.keys(parameters);
  const scoped=new Set(names.filter(name=>/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)));
  const dependsOn=new Map(names.map(name=>{
    const parameter=parameters[name],expression=parameter && typeof parameter==='object'?parameter.expression:'';
    return [name,identifierTokens(expression).filter(token=>token!==name && Object.prototype.hasOwnProperty.call(parameters,token))];
  }));
  const used=new Set();
  const use=name=>{if(used.has(name) || !Object.prototype.hasOwnProperty.call(parameters,name))return;used.add(name);dependsOn.get(name).forEach(use);};
  const useTokens=tokens=>{for(const token of tokens)if(scoped.has(token))use(token);};
  names.filter(name=>!scoped.has(name)).forEach(use);
  for(const sketch of [...(document.sketches || []),...(document.sketch?[document.sketch]:[])])for(const constraint of sketch?.constraints || []){
    if(constraint?.parameter)use(constraint.parameter);
    useTokens(identifierTokens(constraint?.expr));
  }
  for(const variable of Array.isArray(document.variables)?document.variables:[])useTokens(identifierTokens(variable?.expr));
  const seen=new Set();
  return {
    read(...texts){for(const text of texts.flat())if(text && !seen.has(text)){seen.add(text);useTokens(valueTokens(text));}},
    used:()=>new Set(used),
    fields(){
      const pick=source=>source && typeof source==='object'?Object.fromEntries(Object.entries(source).filter(([name])=>used.has(name))):source;
      const fields=[geometryKey({parameters:pick(parameters)}).slice(1,-1)];
      if(overrides!==undefined)fields.push(geometryKey({parameterOverrides:pick(overrides)}).slice(1,-1));
      return fields.filter(Boolean);
    },
  };
}
export function cadWorkerGeometryKeys(document,features,options={}) {
  const prefix=[],keys=new Map(),owners=new Set(),usedSketches=new Set(),usedReferences=new Set();
  // Serialize each input once, then assemble the same collision-free canonical
  // JSON prefixes. Never use object identity or a short hash to accept a body:
  // authoring mutates recipes in place and even tiny driving edits must miss.
  const sketchKeys=(document.sketches || []).map(item=>[item.id,geometryKey(sketchGeometry(item))]);
  const referenceKeys=(document.references || []).map(item=>[item.id,geometryKey(item)]);
  const referenceGeometryKeys=(document.referenceGeometry || []).map(item=>[item,geometryKey(item)]);
  const common={localFrame:document.localFrame,attachments:document.attachments,variables:document.variables};
  const commonFields=Object.entries(common).map(([name,value])=>geometryKey({[name]:value}).slice(1,-1)).filter(Boolean);
  const parameterScope=createParameterScope(document,options.parameterOverrides);
  const legacySketchKey=document.sketch?geometryKey(sketchGeometry(document.sketch)):null;
  const arrayField=(name,values)=>JSON.stringify(name)+':['+values.join(',')+']';
  let usesLegacySketch=false;
  const sketches=new Map((document.sketches || []).map(item=>[item.id,item]));
  const references=new Map((document.references || []).map(item=>[item.id,item]));
  const visit=value=>{
    if(Array.isArray(value)){value.forEach(visit);return;}
    if(value && typeof value==='object'){Object.values(value).forEach(visit);return;}
    if(typeof value!=='string')return;
    if(sketches.has(value) && !usedSketches.has(value)){usedSketches.add(value);visit(sketches.get(value));}
    if(references.has(value) && !usedReferences.has(value)){usedReferences.add(value);visit(references.get(value));}
  };
  for(const feature of features){
    const params={...feature.params};
    // These snapshots are overwritten by resolveSketchSources on every exact
    // rebuild. Hash the actual source sketches/frames instead of a stale live
    // display projection that cannot affect the requested solid.
    if(params.sketchSources){
      if(feature.type==='loft' && params.sketchSources.kind==='loft'){
        const sources=savedLoftSources(params.sketchSources,params.sectionSegments);
        // The former unversioned key could hold either topology. Name both
        // formats explicitly so neither can restore an ambiguous old union.
        params.sketchSources={...sources,exactEllipseSections:sources.exactEllipseSections ?? false};
      }
      const derived=feature.type==='loft'?['sections','sectionSegments']:feature.type==='sweep'?['profile','profileSegments','path','pathSegments']:[];
      derived.forEach(key=>delete params[key]);
    }
    const kernelRevision=nativeOperationRevision(feature,document);
    prefix.push(geometryKey({id:feature.id,type:feature.type,params,inputs:feature.inputs,references:feature.references,suppressed:feature.suppressed,...(kernelRevision?{kernelRevision}:{})}));
    owners.add(feature.id);visit(feature);
    const resolvesProfile=['extrude','revolve'].includes(feature.type)
      && (params.profileEntityIds?.length || params.regionProfileEntityIds?.some(ids=>ids?.length));
    const resolvesHole=feature.type==='holeTool' && params.sketchId && (!params.layout || params.layout==='sketch');
    if ((resolvesProfile || resolvesHole) && !sketches.has(params.sketchId)) {
      // Native profile resolvers fall back to the single legacy sketch only
      // when their named source is absent. The editor's active sketch is not
      // a dependency of an explicitly named canonical profile.
      if(document.sketch)usesLegacySketch=true;
      else if(resolvesProfile && document.sketches?.[0])visit(document.sketches[0].id);
    }
    const usedSketchKeys=sketchKeys.filter(([id])=>usedSketches.has(id)).map(([,key])=>key);
    const usedReferenceKeys=referenceKeys.filter(([id])=>usedReferences.has(id)).map(([,key])=>key);
    const usedReferenceGeometryKeys=referenceGeometryKeys.filter(([item])=>usedReferences.has(item.id) || owners.has(item.ownerFeatureId) || owners.has(item.featureId)).map(([,key])=>key);
    parameterScope.read(prefix[prefix.length-1],usedSketchKeys,usedReferenceKeys,usedReferenceGeometryKeys,usesLegacySketch?legacySketchKey:'');
    const fields=[arrayField('features',prefix),arrayField('sketches',usedSketchKeys),arrayField('references',usedReferenceKeys),
      arrayField('referenceGeometry',usedReferenceGeometryKeys),...parameterScope.fields()];
    if(usesLegacySketch)fields.push('"sketch":'+legacySketchKey);
    // Merge already sorted common fields with the dynamic fields without
    // parsing, normalizing or walking the growing feature history again.
    fields.push(...commonFields);
    keys.set(feature.id,'{'+fields.sort().join(',')+'}');
  }
  return keys;
}
function targetKey(targets=[]) {
  return targets.map(({kind,persistentId,ownerFeatureId,semantic,descriptor})=>({kind,persistentId,ownerFeatureId,semantic,descriptor}));
}
function finishKey(sourceKey,type,params,targets) {return geometryKey({sourceKey,type,params:finishCacheParameters(type,params),targets:targetKey(targets)});}
export function nativeWorkerHeads(document,run,requestedHead) {
  if(requestedHead)return new Set([requestedHead]);
  const consumed=new Set((document.features || []).filter(feature=>!feature.suppressed && run.results.has(feature.id) && !leavesInputStanding(document,feature)).flatMap(feature=>feature.inputs || []));
  return new Set([...run.results].filter(([id,body])=>body?.shape && (!consumed.has(id) || body===run.finalShape)).map(([id])=>id));
}
async function packBody(body,mesh=false,mass=false,meshOnly=false,serialized) {
  if(!body?.shape)return {metadata:metadata(body || {}),topology:body?.topology || []};
  const payload={metadata:metadata(body),topology:structuredClone(body.topology || [])};
  if(!body.invalid && !body.approximate)payload.metadata.nativeSolidCount=await shapeSolidCount(body);
  if(meshOnly && !body.invalid && !body.approximate)payload.proof='exact-native-mesh';
  else payload.bytes=serialized || await serializeBrep(body);
  if(mesh)payload.meshData=await shapeToMeshData(body,{deflection:.24,angle:.16});
  if(payload.meshData && payload.metadata.nativeSolidCount!==undefined)payload.meshData.nativeSolidCount=payload.metadata.nativeSolidCount;
  if(mass)payload.massProperties=await shapeMassProperties(body);
  return payload;
}
async function restoreBody(payload,ownerFeatureId) {
  const body=Object.assign(await deserializeBrep(payload.bytes),payload.metadata);
  try {
    const {upgraded}=hydrateSerializedBrepTopology(body,payload.topology || [],{ownerFeatureId});
    return {body,upgraded};
  }
  catch(error){disposeBrep(body);throw error;}
}

// The worker retains exact serialized results, not mesh stand-ins. Restoring a
// cached Shell gives every run its own handles, so releasing a run is safe.
export function createCadWorkerExecutor({bodyStore=createNativeBodyStore(),kernelModule}={}) {
  if(kernelModule)setCadKernelModule(kernelModule);
  const cache=new Map();let cacheBytes=0;
  function evict(key) {
    const prior=cache.get(key);
    if(prior){cacheBytes-=prior.bytes.byteLength;cache.delete(key);}
  }
  function remember(key,payload) {
    if(!key || !payload.bytes || payload.metadata.approximate || payload.metadata.invalid)return;
    evict(key);cache.set(key,payload);cacheBytes+=payload.bytes.byteLength;
    while(cacheBytes>64*1024*1024 || cache.size>24)evict(cache.keys().next().value);
  }
  // Live bodies: the native results of the last runs, kept by geometry key and
  // handed straight back to the next rebuild (no serialization). An entry no
  // run used in the last LIVE_RUNS rebuilds (enough for a few undo steps) is
  // disposed, and at most LIVE_MAX are held. A retained body is
  // never released with its run; one whose shape is gone is dropped unused.
  const LIVE_RUNS=8,LIVE_MAX=1024,live=new Map();let generation=0;
  const liveShapes=()=>new Set([...live.values()].map(entry=>entry.body.shape));
  function liveEntry(key) {
    const entry=key && live.get(key);if(!entry)return null;
    if(!entry.body?.shape || entry.body.shape.isDeleted?.()){live.delete(key);return null;}
    return entry;
  }
  function disposeUnlessHeld(body,held=liveShapes()){if(body?.shape && !held.has(body.shape))disposeBrep(body);}
  function evictLive() {
    const stale=[...live].filter(([,entry])=>entry.used<generation-LIVE_RUNS+1);
    const overflow=Math.max(0,live.size-stale.length-LIVE_MAX);
    const doomed=[...stale,...[...live].filter(([,entry])=>entry.used>=generation-LIVE_RUNS+1).slice(0,overflow)];
    for(const [key] of doomed)live.delete(key);
    const held=liveShapes();
    for(const [,entry] of doomed)disposeUnlessHeld(entry.body,held);
  }
  // Release a run's results, except bodies the live cache still holds.
  function releaseRun(run) {
    if(!run?.results)return;
    const held=liveShapes(),seen=new Set();
    run.results.forEach(result=>{if(result?.shape && !seen.has(result.shape) && !held.has(result.shape)){seen.add(result.shape);disposeBrep(result);}});
  }
  async function rebuild(document,options,progress) {
    generation+=1;evictLive();
    const keys=cadWorkerGeometryKeys(document,document.features || [],options),cachedResults=new Map();
    const serialized=new WeakMap(),canonicalHits=new WeakSet(),liveHits=new Map(),restoredExtrusions=[];
    // Restore only what regeneration will run: the same rollback prefix as
    // regenerateFeatures (a missing head rebuilds, so restores, everything).
    const allFeatures=document.features || [],headIndex=options.rollbackId?allFeatures.findIndex(feature=>feature.id===options.rollbackId):-1;
    for(const feature of headIndex<0?allFeatures:allFeatures.slice(0,headIndex+1))if(isWorkerCacheBody(feature.type)){
      const key=keys.get(feature.id),entry=liveEntry(key);
      if(entry){
        entry.used=generation;cachedResults.set(feature.id,entry.body);canonicalHits.add(entry.body);liveHits.set(feature.id,key);
        if(entry.record?.resolvedExtrusion)restoredExtrusions.push([feature.id,structuredClone(entry.record.resolvedExtrusion)]);
        progress({stage:'cache',name:feature.name || feature.type});continue;
      }
      if(!persistsWorkerCacheBody(feature.type))continue;
      const targets=Array.isArray(feature.references)?feature.references:feature.references?.topology;
      const previewKey=feature.type==='shell'?finishKey(keys.get(feature.inputs?.[0]),'shell',feature.params,targets):null;
      const sourceKey=!cache.has(key) && cache.has(previewKey)?previewKey:key;
      let payload=cache.get(sourceKey);
      if(!payload){payload=await bodyStore.get(key);if(payload)remember(key,payload);}
      if(payload){
        try{
          const {body,upgraded}=await restoreBody(payload,feature.id);
          cachedResults.set(feature.id,body);serialized.set(body,payload.bytes);
          if(sourceKey===key && !upgraded){
            canonicalHits.add(body);
            // Keep a hot native entry recent without serializing or writing it again.
            if(cache.get(key)===payload){cache.delete(key);cache.set(key,payload);}
          }
          progress({stage:'cache',name:feature.name || 'Shell'});
        }
        catch{evict(sourceKey);if(sourceKey===key)await bodyStore.remove?.(key);}
      }
    }
    let run;const clock=featureBuildClock(progress);
    try {
      run=await regenerateFeatures(document,{...options,cachedResults,restoredExtrusions,onProgress:clock.onProgress});run.buildMs=clock.finish();
      const resultBodies=new Set(run.results.values());
      // A live body the run did not keep (its feature failed after restore)
      // may have been disposed by the rebuild: forget it, never reuse it.
      for(const [id,key] of liveHits)if(run.results.get(id)!==cachedResults.get(id))live.delete(key);
      for(const [id,body] of cachedResults)if(!resultBodies.has(body) && !liveHits.has(id))disposeBrep(body);
      for(const feature of document.features || [])if(isWorkerCacheBody(feature.type)){
        const body=run.results.get(feature.id),key=keys.get(feature.id);
        if(!key || !body?.shape || body.approximate || body.invalid)continue;
        // A restored body keeps the record it was stored with; a new one gets
        // its record from this run, or is not kept when it cannot be replayed.
        const prior=live.get(key),record=prior?.body===body?prior.record:workerCacheRecord(feature,run,document);
        if(record){live.set(key,{body,used:generation,record});}
        else if(prior && prior.body!==body){live.delete(key);}
        if(prior && prior.body!==body && !resultBodies.has(prior.body))disposeUnlessHeld(prior.body);
        if(persistsWorkerCacheBody(feature.type) && !canonicalHits.has(body)){
          const payload=await packBody(body,false,false,false,serialized.get(body));
          remember(key,payload);await bodyStore.put(key,payload);
          serialized.set(body,payload.bytes);
        }
      }
      return {run,keys,serialized};
    } catch(error){
      if(run)releaseRun(run);
      else for(const [id,body] of cachedResults)if(!liveHits.has(id))disposeBrep(body);
      throw error;
    }
  }
  // Failure dumps (K7): the last few requests the kernel refused or partly
  // failed, as replayable JSON for tools/replay_failure.mjs.
  const failures=[];
  const recordFailure=(request,outcome)=>{
    if(request?.kind==='failure-dumps' || request?.kind==='trace')return;
    try{
      failures.push(JSON.parse(JSON.stringify({at:new Date().toISOString(),kernelRevision:nativeOperationRevisions,request,outcome})));
      while(failures.length>5)failures.shift();
    }catch{/* an unserializable request is not worth a dump */}
  };
  // Every request is one 'command' span; its features and kernel calls nest inside.
  const execute=async(request,progress=()=>{},control={})=>{
    if(request?.kind==='failure-dumps')return {dumps:failures.slice()};
    try{
      const result=await span('command',request?.kind || 'regenerate',()=>executeRequest(request,progress,control));
      const failed=(result?.issues || []).filter(issue=>issue.code==='regeneration-failed');
      if(failed.length)recordFailure(request,{issues:failed});
      return result;
    }catch(error){
      if(classifyKernelError(error)!=='Cancelled')recordFailure(request,{error:toWireError(error)});
      throw error;
    }
  };
  // For tests and the profiler: how many native bodies the live cache holds.
  execute.cacheStats=()=>({liveBodies:live.size,serializedBodies:cache.size,serializedBytes:cacheBytes,generation});
  execute.failureDumps=()=>failures.slice();
  return execute;
  async function executeRequest(request,progress,control) {
    if(request.kind==='interference')return workerInterference(request.components,rebuild,progress,{release:releaseRun});
    if(request.kind==='assembly-step')return workerAssemblyStep(request.components,rebuild,progress,{release:releaseRun});
    if(request.kind==='assembly-print')return workerAssemblyPrint(request.components,request.settings,rebuild,progress,{release:releaseRun});
    progress({stage:'start',name:request.kind==='finish'?request.type:'Exact model'});
    let document=request.document;
    if(request.canonical){const compiled=compileKernelFeatureTree(document);if(!compiled.ok)throw new Error(compiled.issues[0]?.message || 'Invalid feature history');document={...compiled.document,features:compiled.features};}
    const {run,keys,serialized}=await rebuild(document,{...request.options,...(request.head?{rollbackId:request.head}:{}),...(control.signal?{signal:control.signal}:{})},progress);
    try {
      if(request.kind==='part-step'){
        if(!run.ok || !run.finalShape?.shape)throw new Error(run.issues.find(issue=>issue.severity==='error')?.message || 'No supported solid features');
        progress({stage:'export',name:'Writing STEP'});
        return {bytes:await exportStep(run.finalShape,request.name || 'model.step')};
      }
      if(request.kind==='topology'){
        const body=run.results.get(request.head) || run.finalShape;
        if(!body?.shape)throw new Error(run.issues.find(issue=>issue.code==='regeneration-failed')?.message || 'The upstream body could not be rebuilt');
        return {topology:body.topology || []};
      }
      if(request.kind==='surface-sections'){
        progress({stage:'surface-sections',name:'Trimmed surface intersections'});
        return collectNativeSections(document,run,request.sketch,request.edge,brepFaceLineIntersections);
      }
      if(request.kind==='cut-intersection'){
        const body=run.results.get(request.head) || run.finalShape;
        if(!body?.shape)throw new Error(run.issues.find(issue=>issue.code==='regeneration-failed')?.message || 'The cut target could not be rebuilt');
        const recipe=toolFeatureRecipe(request.cut);
        if(recipe?.type!=='extrude')throw new Error('Unsupported cut preflight tool');
        let tool;
        try{progress({stage:'intersection',name:'Cut preflight'});tool=await makeBrepExtrusion(recipe.params);return await brepMaterialIntersection(body,tool);}
        finally{if(tool)disposeBrep(tool);}
      }
      if(request.kind==='finish'){
        const body=run.results.get(request.head);if(!body?.shape)throw new Error(run.issues.find(issue=>issue.code==='regeneration-failed')?.message || 'The displayed body could not be rebuilt');
        const key=finishKey(keys.get(request.head),request.type,request.params,request.targets),cached=cache.get(key);
        if(cached){progress({stage:'cache',name:request.type});return {body:cached};}
        const registry=createTopologyRegistry(body.topology || []);
        const rebind=reference=>{
          const descriptor=structuredClone(reference.descriptor || {});delete descriptor.semantic;
          const resolution=resolveTopologyReference({persistentId:reference.persistentId,kind:reference.kind,descriptor},registry,{threshold:.05});
          if(!resolution.topology || ['missing','ambiguous'].includes(resolution.status))throw new Error('The selected geometry could not be matched to the rebuilt body');
          return resolution.topology;
        };
        const targets=request.targets.map(reference=>request.params?.fullRound?resolveFinishFace(reference,body.topology):rebind(reference));
        const neutral=request.type==='draft' && request.params.neutralFace?rebind(request.params.neutralFace):null;
        const options={...request.params,edgePersistentIds:targets.filter(item=>item.kind==='edge').map(item=>item.persistentId),
          facePersistentIds:targets.filter(item=>item.kind==='face' && (!neutral || item.persistentId!==neutral.persistentId)).map(item=>item.persistentId)};
        if(neutral)options.neutralFaceId=neutral.persistentId;
        const operation={shell:shellBrep,fillet:filletBrep,chamfer:chamferBrep,dome:domeBrep,draft:draftBrep}[request.type];
        if(!operation)throw new Error('Unsupported worker finish operation');
        progress({stage:'finish',name:request.type});
        let finished;
        try {
          try{finished=await operation(body,request.amount,options);}
          catch(error){throw await sizedFinishError(error,request,amount=>operation(body,amount,options),control.signal,progress);}
          extractBrepTopology(finished,{ownerFeatureId:'preview:'+request.type});
          const payload=await packBody(finished,true);
          if(request.type==='shell')remember(key,payload);
          return {body:payload};
        }finally{if(finished)disposeBrep(finished);}
      }
      const results=[],nativeHeads=nativeWorkerHeads(document,run,request.head);let finalId=null;
      for(const [id,body] of run.results){
        if(body===run.finalShape)finalId=id;
        if(request.head && id!==request.head)continue;
        const meshOnly=!!request.meshOnly || !nativeHeads.has(id);
        // The wire transfer detaches its buffer. Keep retained cache bytes owned by the worker.
        const wireBytes=meshOnly?undefined:serialized.get(body)?.slice();
        progress({stage:'transfer',featureId:id,name:document.features?.find(feature=>feature.id===id)?.name || id});
        results.push([id,await packBody(body,!!body?.shape,!!request.massProperties,meshOnly,wireBytes)]);
      }
      return {ok:run.ok,results,finalId,topology:run.topology,topologyBindings:run.topologyBindings,
        resolvedExtrusions:[...run.resolvedExtrusions],boundaryUpdates:[...run.boundaryUpdates],referenceUpdates:run.referenceUpdates,issues:run.issues,buildMs:run.buildMs || {}};
    }finally{releaseRun(run);}
  }
}
