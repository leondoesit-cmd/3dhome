import { cloneDomain } from "./schema.js";
import { partDependencyGraph } from "./dependency_visualization.js";
import { featureTopologyReferences } from "./topology.js";

export function firstFailedRegeneration(document,run) {
  const status=new Map((run?.status || []).map(item=>[item.targetId,item.state]));
  const limit=document.rollbackIndex ?? document.history?.length ?? 0;
  const failed=(document.history || []).slice(0,limit).findIndex(entry=>!entry.suppressed && status.get(entry.targetId)==='failed');
  if(failed<0)return null;
  const entries=document.history.slice(failed,limit), first=entries[0];
  const depends=partDependencyGraph(document).edges,descendants=new Set([first.targetId]);
  for(const id of descendants)for(const edge of depends)if(edge.from===id)descendants.add(edge.to);
  return {first,index:failed,originalRollback:document.rollbackIndex ?? null,
    blocked:entries.slice(1).filter(entry=>!entry.suppressed && descendants.has(entry.targetId) && status.get(entry.targetId)==='failed').map(entry=>entry.targetId),
    issue:(run.issues || []).find(issue=>issue.severity==='error' && (issue.featureId===first.targetId || issue.sketchId===first.targetId))};
}

export function recoveredHistorySteps(plan,run) {
  const active=new Set((run?.status || []).filter(entry=>['rebuilt','warning'].includes(entry.state)).map(entry=>entry.targetId));
  return {fixed:active.has(plan.first.targetId),recovered:plan.blocked.filter(id=>active.has(id))};
}

export function savedFeatureReference(feature,id) {
  return featureTopologyReferences(feature).find(reference=>reference.persistentId===id) || null;
}

export function savedTopologyLocation(reference) {
  const d=reference?.descriptor;
  if(!d)return null;
  const ends=d.endpoints;
  const middle=ends?.length===2 ? Object.fromEntries(['x','y','z'].map(axis=>[axis,(ends[0][axis]+ends[1][axis])/2])) : null;
  return [d.point,d.center,d.centre,middle,d.origin].find(p=>p && [p.x,p.y,p.z].every(Number.isFinite)) || null;
}

export function replaceMissingFeatureReference(feature,old,replacement) {
  if(old.kind!==replacement.kind || old.persistentId===replacement.persistentId)return null;
  const next=cloneDomain(feature);
  const replace=value=>{
    if(!value || typeof value!=='object')return value;
    if(value.kind===old.kind && value.ownerFeatureId===old.ownerFeatureId && value.persistentId===old.persistentId) {
      const ref=cloneDomain(replacement);
      if(value.stageFeatureId)ref.stageFeatureId=ref.ownerFeatureId;
      return ref;
    }
    for(const key of Object.keys(value))value[key]=replace(value[key]);
    return value;
  };
  for(const key of ['params','references','topologyReferences'])if(next[key])next[key]=replace(next[key]);
  return next;
}
