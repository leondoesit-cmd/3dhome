import { regenerateFeatures } from '../cad_feature_tree.js';
import { compileKernelFeatureTree } from './kernel_feature_adapter.js';
import { savedLoftSources } from './swept_sources.js';
import { stableStringify } from './dependency_graph.js';
import { collectSymbols } from '../sketch_equations.js';
import { createTopologyRegistry, resolveTopologyReference } from './topology.js';
import { resolveFinishFace } from './finish_face_reference.js';
import { workerInterference, workerAssemblyStep } from './worker_interference.js';
import {workerAssemblyPrint} from './worker_assembly_print.js';
import { carriesMeshes, EVALUATE_KINDS, runEvaluateRequest } from './worker_analysis.js';
import { isWorkerCacheBody, persistsWorkerCacheBody, workerCacheRecord } from './worker_body_cache.js';
import { createNativeBodyStore } from './native_body_store.js';
import { leavesInputStanding, resolveParameters } from './rebuild.js';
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
async function sizedFinishError(error,request,attempt,{signal,cancellationCheckpoint},progress=()=>{}) {
  const kind=classifyKernelError(error);
  if(!SIZED_FINISHES.has(request.type) || !sizeMayNotFit(error) || !(request.amount>0) || request.params?.fullRound)
    return error?.kind?error:new KernelError(kind,String(error?.message || error),{operation:request.type,requested:request.amount});
  progress({stage:'finish',name:request.type+' (largest that fits)'});
  const largest=await largestThatFits(async amount=>{
    const pause=cancellationCheckpoint?.();
    if(pause)await pause;
    if(signal?.aborted)return false;
    let trial;
    try{trial=await attempt(amount);return !!trial?.shape && !trial.invalid;}
    catch{return false;}
    finally{if(trial)disposeBrep(trial);}
  },request.amount,{signal});
  const pause=cancellationCheckpoint?.();
  if(pause)await pause;
  if(signal?.aborted)return new KernelError('Cancelled','Exact CAD computation cancelled');
  if(largest==null)return new KernelError('SearchExhausted',String(error?.message || error),{operation:request.type,requested:request.amount});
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
// Sketch equations can read named dimensions anywhere in the document, even
// beyond the requested rollback head. Follow those symbols from used sketches.
function sketchEquationScope(document,overrides) {
  let sketches=document.sketches || [];
  // Parameter-linked dimensions get their value before the solver collects
  // symbols. That can make a dimension with no saved value available by name.
  if(sketches.some(sketch=>(sketch.constraints || []).some(constraint=>constraint.parameter))){
    const {values}=resolveParameters(document,overrides || {});
    sketches=sketches.map(sketch=>({...sketch,constraints:(sketch.constraints || []).map(constraint=>
      constraint.parameter && Object.hasOwn(values,constraint.parameter)?{...constraint,value:values[constraint.parameter]}:constraint)}));
  }
  const symbols=collectSymbols({sketches,variables:Array.isArray(document.variables)?document.variables:[]});
  const seen=new Set(),dimensions=new Map();
  let field;
  return {
    visit(sketch){
      const pending=(sketch.constraints || []).flatMap(constraint=>identifierTokens(constraint.expr));
      while(pending.length){
        const name=pending.pop();
        if(seen.has(name))continue;
        seen.add(name);
        const entry=symbols.get(name);
        if(!entry)continue;
        const {expr,value,parameter,type,exprUnit}=entry.node;
        if(entry.kind==='dimension'){dimensions.set(name,{expr,value,parameter,type,exprUnit});field=undefined;}
        pending.push(...identifierTokens(expr));
      }
    },
    field:()=>field ??= dimensions.size?geometryKey({equationDimensions:Object.fromEntries(dimensions)}).slice(1,-1):null,
  };
}
export function cadWorkerRollbackPrefix(features,rollbackId) {
  const headIndex=rollbackId?features.findIndex(feature=>feature.id===rollbackId):-1;
  return headIndex<0?features:features.slice(0,headIndex+1);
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
  const equationScope=sketchEquationScope(document,options.parameterOverrides);
  const legacySketchKey=document.sketch?geometryKey(sketchGeometry(document.sketch)):null;
  const arrayField=(name,values)=>JSON.stringify(name)+':['+values.join(',')+']';
  let usesLegacySketch=false;
  const sketches=new Map((document.sketches || []).map(item=>[item.id,item]));
  const references=new Map((document.references || []).map(item=>[item.id,item]));
  const visit=value=>{
    if(Array.isArray(value)){value.forEach(visit);return;}
    if(value && typeof value==='object'){Object.values(value).forEach(visit);return;}
    if(typeof value!=='string')return;
    if(sketches.has(value) && !usedSketches.has(value)){
      const sketch=sketches.get(value);
      usedSketches.add(value);equationScope.visit(sketch);visit(sketch);
    }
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
    const equationField=equationScope.field();
    if(equationField)fields.push(equationField);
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
const DISPLAY_MESH_OPTIONS={deflection:.24,angle:.16};

function displayMeshOptions(request) {
  return {
    deflection:request.meshOptions?.deflection ?? DISPLAY_MESH_OPTIONS.deflection,
    angle:request.meshOptions?.angle ?? DISPLAY_MESH_OPTIONS.angle,
  };
}

// Account for the typed buffers and estimate the retained plain data, including
// the face ranges and triangle index lists. JS object overhead varies by engine.
function displayMeshSize(value) {
  if(ArrayBuffer.isView(value))return value.byteLength;
  if(Array.isArray(value))return value.reduce((bytes,item)=>bytes+displayMeshSize(item),16);
  if(value && typeof value==='object')return Object.entries(value).reduce(
    (bytes,[name,item])=>bytes+name.length*2+displayMeshSize(item),16);
  return typeof value==='string'?value.length*2:8;
}

function copyDisplayMesh(mesh,retain=false) {
  const {positions,subshapeMap,...rest}=mesh;
  const coordinates=retain?Float64Array.from(positions):new Array(positions.length);
  if(!retain)for(let i=0;i<positions.length;i++)coordinates[i]=positions[i];
  const trianglesByFace=Object.create(null);
  for(const [id,triangles] of Object.entries(subshapeMap))trianglesByFace[id]=triangles.slice();
  return {...structuredClone(rest),positions:coordinates,subshapeMap:trianglesByFace};
}

// Retained meshes belong to live entries. Run pins only own native handles.
function createDisplayMeshCache(liveEntry,displayMeshBytes=32*1024*1024) {
  const byteLimit=Number.isFinite(displayMeshBytes)?Math.max(0,displayMeshBytes):0;
  const lru=new Set();
  let meshBytes=0,peakMeshBytes=0,mesherCalls=0;
  function drop(entry){
    if(!entry.displayMesh)return;
    meshBytes-=entry.displayMesh.bytes;
    delete entry.displayMesh;
    lru.delete(entry);
  }
  function refresh(entry){
    lru.delete(entry);
    lru.add(entry);
  }
  function checkBinding(entry){
    const packed=entry.displayMesh;
    // Extraction and hydration replace both containers when names are rebound.
    if(packed && (packed.topology!==entry.body.topology || packed.subshapes!==entry.body.subshapes))drop(entry);
  }
  async function pack(body,key,options=DISPLAY_MESH_OPTIONS){
    const entry=byteLimit && liveEntry(key);
    if(entry?.body===body){
      checkBinding(entry);
      const packed=entry.displayMesh;
      if(packed && packed.deflection===options.deflection && packed.angle===options.angle){
        refresh(entry);
        // The wire detaches typed buffers. Preserve the public plain positions
        // array and give each reply its own copies of the other mesh fields.
        return copyDisplayMesh(packed.mesh);
      }
    }
    const {topology,subshapes}=body;
    mesherCalls+=1;
    const mesh=await shapeToMeshData(body,options);
    if(entry?.body!==body || liveEntry(key)!==entry || topology!==body.topology || subshapes!==body.subshapes)return mesh;
    drop(entry);
    const {positions,...attributes}=mesh;
    const bytes=positions.length*Float64Array.BYTES_PER_ELEMENT+displayMeshSize(attributes);
    if(bytes>byteLimit)return mesh;
    while(meshBytes+bytes>byteLimit)drop(lru.values().next().value);
    entry.displayMesh={...options,topology,subshapes,bytes,mesh:copyDisplayMesh(mesh,true)};
    refresh(entry);
    meshBytes+=bytes;
    peakMeshBytes=Math.max(peakMeshBytes,meshBytes);
    return mesh;
  }
  return {pack,drop,checkBinding,stats:()=>({mesherCalls,displayMeshBytes:meshBytes,peakDisplayMeshBytes:peakMeshBytes})};
}

async function packBody(body,{mesh,meshOnly=false,serialized,topologyOnly=false}={}){
  if(!body?.shape)return {metadata:metadata(body || {}),topology:body?.topology || []};
  const payload={metadata:metadata(body),topology:structuredClone(body.topology || [])};
  if(!body.invalid && !body.approximate)payload.metadata.nativeSolidCount=await shapeSolidCount(body);
  if(topologyOnly)return {...payload,topologyOnly:true};
  if(meshOnly && !body.invalid && !body.approximate)payload.proof='exact-native-mesh';
  else payload.bytes=serialized || await serializeBrep(body);
  if(mesh)payload.meshData=await mesh(body);
  if(payload.meshData && payload.metadata.nativeSolidCount!==undefined)payload.meshData.nativeSolidCount=payload.metadata.nativeSolidCount;
  return payload;
}
function massHeadRebuildError(id,document,issues) {
  // A single-head display used the first regeneration failure in its rollback prefix.
  const prefix=new Set(cadWorkerRollbackPrefix(document.features || [],id).map(feature=>feature.id));
  return issues.find(issue=>issue.code==='regeneration-failed' && prefix.has(issue.feature))?.message
    || 'The displayed body could not be rebuilt';
}
async function restoreBody(payload,ownerFeatureId) {
  const body=Object.assign(await deserializeBrep(payload.bytes),payload.metadata);
  try {
    const {upgraded}=hydrateSerializedBrepTopology(body,payload.topology || [],{ownerFeatureId});
    return {body,upgraded};
  }
  catch(error){disposeBrep(body);throw error;}
}

function serializedBodySource(cache,feature,key,keys) {
  if(cache.has(key) || feature.type!=='shell')return key;
  const targets=Array.isArray(feature.references)?feature.references:feature.references?.topology;
  const previewKey=finishKey(keys.get(feature.inputs?.[0]),'shell',feature.params,targets);
  return cache.has(previewKey)?previewKey:key;
}
async function prefetchPersistentBodies(bodyStore,features,keys,cache,liveEntry) {
  const memory=new Map(),missing=new Set();
  for(const feature of features)if(persistsWorkerCacheBody(feature.type)){
    const key=keys.get(feature.id);
    if(liveEntry(key))continue;
    const sourceKey=serializedBodySource(cache,feature,key,keys),payload=cache.get(sourceKey);
    // An earlier restore can evict a later in-memory hit from the LRU.
    if(payload)memory.set(key,{sourceKey,payload});
    else missing.add(key);
  }
  if(missing.size){
    try{
      const persisted=await bodyStore.getMany([...missing]);
      if(persisted)return {memory,persisted};
    }catch{/* Rebuild the bodies when persistence is unavailable. */}
  }
  return {memory,persisted:new Map()};
}

export function cadWorkerFailureOutcome(result) {
  const issues=(result?.issues || []).filter(issue=>issue.code==='regeneration-failed' || issue.severity==='error');
  return result?.ok===false || issues.length ? {issues} : null;
}

// The worker retains exact serialized results, not mesh stand-ins. Restoring a
// cached Shell gives every run its own handles, so releasing a run is safe.
export function createCadWorkerExecutor({bodyStore=createNativeBodyStore(),kernelModule,measureMassProperties=shapeMassProperties,displayMeshBytes}={}) {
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
  // evicted, and at most LIVE_MAX cache entries are held. An assembly can own
  // several runs at once, independently of which cache entries survive.
  const LIVE_RUNS=8,LIVE_MAX=1024,live=new Map(),shapeOwners=new Map(),runBodies=new WeakMap();
  const displayMeshes=createDisplayMeshCache(liveEntry,displayMeshBytes);
  let generation=0;
  function retainShape(shape){shapeOwners.set(shape,(shapeOwners.get(shape) || 0)+1);}
  function releaseShape(shape,body){
    const count=shapeOwners.get(shape)-1;
    if(count){shapeOwners.set(shape,count);return;}
    shapeOwners.delete(shape);
    if(body.shape===shape && !shape.isDeleted?.())disposeBrep(body);
  }
  function dropLive(key){
    const entry=live.get(key);
    if(!entry)return;
    displayMeshes.drop(entry);
    live.delete(key);releaseShape(entry.shape,entry.body);
  }
  function liveEntry(key) {
    const entry=key && live.get(key);if(!entry)return null;
    const {body,shape}=entry;
    if(body.shape!==shape || shape.isDeleted?.() || body.invalid || body.approximate){dropLive(key);return null;}
    return entry;
  }
  async function massPropertiesForBody(key,body) {
    const entry=liveEntry(key);
    if(entry?.body!==body)return measureMassProperties(body);
    if(entry.massProperties!==undefined)return structuredClone(entry.massProperties);
    const mass=await measureMassProperties(body);
    // A rebuild may have evicted this entry while measurement was pending.
    if(liveEntry(key)===entry)entry.massProperties=mass;
    return structuredClone(mass);
  }
  async function attachHeadMass(payload,id,body,keys,document,issues,control) {
    const pause=control.cancellationCheckpoint?.();
    if(pause)await pause;
    control.signal?.throwIfAborted();
    if(!body?.shape || body.invalid || body.approximate){
      payload.error=massHeadRebuildError(id,document,issues);
      return;
    }
    try{payload.massProperties=await massPropertiesForBody(keys.get(id),body);}
    catch(error){payload.error=String(error?.message || error);}
    control.signal?.throwIfAborted();
  }
  function rememberLive(key,body,record){
    const prior=live.get(key);
    if(prior?.body===body){displayMeshes.checkBinding(prior);prior.used=generation;return;}
    dropLive(key);
    if(!record)return;
    const shape=body.shape;
    retainShape(shape);
    live.set(key,{body,shape,used:generation,record});
  }
  function retain(bodies,body){
    const shape=body?.shape;
    if(!shape || bodies.has(shape))return;
    bodies.set(shape,body);
    retainShape(shape);
  }
  function releaseBodies(bodies){
    for(const [shape,body] of bodies)releaseShape(shape,body);
  }
  function evictLive() {
    for(const [key,entry] of live)if(entry.used<generation-LIVE_RUNS+1)dropLive(key);
    if(live.size<=LIVE_MAX)return;
    const oldest=[...live].sort(([,a],[,b])=>a.used-b.used);
    for(const [key] of oldest.slice(0,live.size-LIVE_MAX))dropLive(key);
  }
  function releaseRun(run) {
    const bodies=runBodies.get(run);
    if(!bodies)return;
    runBodies.delete(run);releaseBodies(bodies);
  }
  async function rebuild(document,options,progress) {
    generation+=1;evictLive();
    // Key and restore the same prefix regeneration runs. Keep the full document
    // available for dependencies such as equations driven by later sketches.
    const features=cadWorkerRollbackPrefix(document.features || [],options.rollbackId);
    const keys=cadWorkerGeometryKeys(document,features,options),cachedResults=new Map();
    const serialized=new WeakMap(),canonicalHits=new WeakSet(),bodies=new Map(),restoredExtrusions=[];
    const clock=featureBuildClock(progress);
    try {
      const {memory,persisted}=typeof bodyStore.getMany==='function'
        ? await prefetchPersistentBodies(bodyStore,features,keys,cache,liveEntry) : {};
      for(const feature of features)if(isWorkerCacheBody(feature.type)){
        const key=keys.get(feature.id),entry=liveEntry(key);
        if(entry){
          entry.used=generation;cachedResults.set(feature.id,entry.body);canonicalHits.add(entry.body);
          retain(bodies,entry.body);
          if(entry.record?.resolvedExtrusion)restoredExtrusions.push([feature.id,structuredClone(entry.record.resolvedExtrusion)]);
          progress({stage:'cache',name:feature.name || feature.type});continue;
        }
        if(!persistsWorkerCacheBody(feature.type))continue;
        let sourceKey=serializedBodySource(cache,feature,key,keys),payload=cache.get(sourceKey);
        const pinned=memory?.get(key);
        memory?.delete(key);
        if(!payload && pinned){({sourceKey,payload}=pinned);}
        if(!payload){
          if(persisted){
            payload=persisted.get(key);
            persisted.delete(key);
          }else{
            try{payload=await bodyStore.get(key);}catch{}
          }
          if(payload)remember(key,payload);
        }
        if(payload){
          try{
            const {body,upgraded}=await restoreBody(payload,feature.id);
            retain(bodies,body);
            cachedResults.set(feature.id,body);serialized.set(body,payload.bytes);
            if(sourceKey===key && !upgraded){
              canonicalHits.add(body);
              // Keep a hot native entry recent without serializing or writing it again.
              if(cache.get(key)===payload){cache.delete(key);cache.set(key,payload);}
            }
            progress({stage:'cache',name:feature.name || 'Shell'});
          }
          catch{
            evict(sourceKey);
            if(sourceKey===key){try{await bodyStore.remove?.(key);}catch{}}
          }
        }
      }
      const run=await regenerateFeatures(document,{...options,cachedResults,restoredExtrusions,onProgress:clock.onProgress});
      for(const body of run.results.values())retain(bodies,body);
      run.buildMs=clock.finish();run.reused=[...cachedResults.keys()];
      for(const feature of features)if(isWorkerCacheBody(feature.type)){
        const body=run.results.get(feature.id),key=keys.get(feature.id),prior=liveEntry(key);
        if(!key || !body?.shape || body.approximate || body.invalid)continue;
        // A restored body keeps the record it was stored with; a new one gets
        // its record from this run, or is not kept when it cannot be replayed.
        const record=prior?.body===body?prior.record:workerCacheRecord(feature,run,document);
        rememberLive(key,body,record);
      }
      evictLive();
      const writes=typeof bodyStore.putMany==='function'?[]:null;
      for(const feature of features)if(persistsWorkerCacheBody(feature.type)){
        const body=run.results.get(feature.id),key=keys.get(feature.id);
        if(!key || !body?.shape || body.approximate || body.invalid)continue;
        if(!canonicalHits.has(body)){
          const payload=await packBody(body,{serialized:serialized.get(body)});
          remember(key,payload);
          if(writes)writes.push([key,payload]);
          else{try{await bodyStore.put(key,payload);}catch{}}
          serialized.set(body,payload.bytes);
        }
      }
      if(writes?.length){try{await bodyStore.putMany(writes);}catch{}}
      runBodies.set(run,bodies);
      return {run,keys,serialized};
    } catch(error){
      clock.finish();
      releaseBodies(bodies);
      throw error;
    }
  }
  // Failure dumps (K7): the last few requests the kernel refused or partly
  // failed, as replayable JSON for tools/replay_failure.mjs.
  const failures=[];
  const recordFailure=(request,outcome)=>{
    if(['failure-dumps','trace'].includes(request?.kind) || carriesMeshes(request?.kind))return;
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
      const failure=cadWorkerFailureOutcome(result);
      if(failure)recordFailure(request,failure);
      return result;
    }catch(error){
      if(classifyKernelError(error)!=='Cancelled')recordFailure(request,{error:toWireError(error)});
      throw error;
    }
  };
  execute.cacheStats=()=>({liveBodies:live.size,serializedBodies:cache.size,serializedBytes:cacheBytes,generation,
    ...displayMeshes.stats()});
  execute.failureDumps=()=>failures.slice();
  return execute;
  async function executeRequest(request,progress,control) {
    const rebuildWithControl=(document,options,notify)=>rebuild(document,{...options,...control},notify);
    const own={interference:workerInterference,'assembly-step':workerAssemblyStep}[request.kind];
    if(own)return own(request.components,rebuildWithControl,progress,{release:releaseRun});
    if(EVALUATE_KINDS.has(request.kind))return runEvaluateRequest(request,rebuildWithControl,progress,control,{release:releaseRun}); else if(request.kind==='assembly-print')return workerAssemblyPrint(request.components,request.settings,rebuildWithControl,progress,{release:releaseRun});
    progress({stage:'start',name:request.kind==='finish'?request.type:'Exact model'});
    let document=request.document;
    if(request.canonical){const compiled=compileKernelFeatureTree(document);if(!compiled.ok)throw new Error(compiled.issues[0]?.message || 'Invalid feature history');document={...compiled.document,features:compiled.features};}
    const {run,keys,serialized}=await rebuildWithControl(document,{...request.options,...(request.head?{rollbackId:request.head}:{})},progress);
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
        let targets,neutral;
        try{
          targets=request.targets.map(reference=>request.params?.fullRound?resolveFinishFace(reference,body.topology):rebind(reference));
          neutral=request.type==='draft' && request.params?.neutralFace?rebind(request.params.neutralFace):null;
        }catch(error){
          throw new KernelError('Invalid',String(error?.message || error),{operation:request.type,requested:request.amount});
        }
        const options={...request.params,edgePersistentIds:targets.filter(item=>item.kind==='edge').map(item=>item.persistentId),
          facePersistentIds:targets.filter(item=>item.kind==='face' && (!neutral || item.persistentId!==neutral.persistentId)).map(item=>item.persistentId)};
        if(neutral)options.neutralFaceId=neutral.persistentId;
        const operation={shell:shellBrep,fillet:filletBrep,chamfer:chamferBrep,dome:domeBrep,draft:draftBrep}[request.type];
        if(!operation)throw new Error('Unsupported worker finish operation');
        progress({stage:'finish',name:request.type});
        let finished;
        try {
          try{finished=await operation(body,request.amount,options);}
          catch(error){throw await sizedFinishError(error,request,amount=>operation(body,amount,options),control,progress);}
          extractBrepTopology(finished,{ownerFeatureId:'preview:'+request.type});
          const payload=await packBody(finished,{mesh:displayMeshes.pack});
          if(request.type==='shell')remember(key,payload);
          return {body:payload};
        }finally{if(finished)disposeBrep(finished);}
      }
      // Selective meshing filters payloads after regeneration, so all rebuilt
      // features still contribute topology, bindings and diagnostics.
      const meshHeads=Array.isArray(request.meshHeads)?new Set(request.meshHeads):null;
      const massHeads=Array.isArray(request.massHeads)?new Set(request.massHeads):null;
      const nativeHeads=meshHeads?null:nativeWorkerHeads(document,run,request.head);
      const meshOptions=displayMeshOptions(request);
      const results=[];let finalId=null;
      for(const [id,body] of run.results){
        if(body===run.finalShape)finalId=id;
        if(request.head && id!==request.head && !massHeads?.has(id))continue;
        const meshOnly=!!request.meshOnly || !nativeHeads?.has(id);
        const topologyOnly=!!meshHeads && (!meshHeads.has(id) || body?.invalid || body?.approximate);
        // The wire transfer detaches its buffer. Keep retained cache bytes owned by the worker.
        const wireBytes=meshOnly?undefined:serialized.get(body)?.slice();
        progress({stage:'transfer',featureId:id,name:document.features?.find(feature=>feature.id===id)?.name || id});
        const payload=await packBody(body,{meshOnly,serialized:wireBytes,topologyOnly,
          mesh:()=>displayMeshes.pack(body,keys.get(id),meshOptions)});
        if(massHeads?.delete(id)){
          if(topologyOnly)payload.topologyOnly=true;
          await attachHeadMass(payload,id,body,keys,document,run.issues,control);
        }else if(request.massProperties && body?.shape)payload.massProperties=await massPropertiesForBody(keys.get(id),body);
        results.push([id,payload]);
      }
      for(const id of massHeads || []){
        const payload={metadata:{},topology:[],topologyOnly:true};
        await attachHeadMass(payload,id,null,keys,document,run.issues,control);
        results.push([id,payload]);
      }
      return {ok:run.ok,results,finalId,topology:run.topology,topologyBindings:run.topologyBindings,
        resolvedExtrusions:[...run.resolvedExtrusions],boundaryUpdates:[...run.boundaryUpdates],referenceUpdates:run.referenceUpdates,issues:run.issues,buildMs:run.buildMs || {},reused:run.reused || []};
    }finally{releaseRun(run);}
  }
}
