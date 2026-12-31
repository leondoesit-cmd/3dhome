import { firstFailedRegeneration, recoveredHistorySteps, replaceMissingFeatureReference, savedFeatureReference, savedTopologyLocation } from "../core/cad_history_recovery.js";
import { setHistoryRollback, updateFeatureDefinition } from "../core/parametric_document.js";
import { canonicalFeatureTopologyReferences } from "../core/feature_input_stage.js";
import { rebuildParametricDocument } from "../core/parametric_rebuild.js";
import { cloneDomain } from "../core/schema.js";
import { topologyReferenceFromEntry } from "../modeler_pick_geometry.js";
import { E, H, root, refreshAll } from "../modeler.js";
import { editReviewText as tr, openModelEditPreview } from "./cad_edit_review.js";
import { modelEditTarget } from "../core/cad_edit_preview.js";
import { currentHistoryNode, pushUndo } from "./document_history.js";
import { flash, report, showPickList } from "./drawing_sheet_touch.js";
import { btn } from "./editor_dom.js";
import { regenerateExactModel, scheduleExactRestore } from "./export_measure.js";
import { modelParameterOverrides } from "./inspector.js";
import { topologyEntriesForPart } from "./library_store.js";
import { resolveTopologyPick } from "./topology_pick.js";

const sessions=new WeakMap();
let picking=null;

export function showRebuildRecovery(host,openHistoryStep) {
  const doc=E.def;
  const editable=Object.keys(doc.parameters || {}).flatMap(parameter=>{
    const target=modelEditTarget(doc,{parameter},modelParameterOverrides());
    return target ? [{id:parameter,label:target.label,hint:String(target.value)}] : [];
  });
  if(editable.length) {
    const title=tr('Preview parameter change','תצוגה מקדימה של שינוי פרמטר');
    const preview=btn(title,()=>showPickList(title,title,editable,item=>openModelEditPreview({parameter:item.id})));
    preview.id='mdPreviewModelParameter';host.append(preview);
  }
  let saved=sessions.get(doc);
  if(saved && !saved.running && doc.rollbackIndex!==saved.index){sessions.delete(doc);saved=null;}
  if(saved) {
    const edit=btn(tr('Edit failed step','עריכת הפעולה שנכשלה'),()=>openHistoryStep(saved.first.targetId));
    edit.id='mdEditFailedStep';
    const retry=btn(tr('Retry regeneration','ניסיון בנייה מחדש'),()=>retryRegeneration(doc,saved));
    retry.id='mdRetryRebuild';retry.disabled=!!saved.running;
    host.append(edit);
    if(isTopologyRepairIssue(saved.issue)) {
      const replace=btn(tr('Pick replacement reference','בחירת הפניה חלופית'),()=>startFeatureReferenceRepair(saved.issue));
      replace.id='mdRepairFailedReference';host.append(replace);
    }
    host.append(retry);
    return;
  }
  const plan=firstFailedRegeneration(doc,E.coreRun);
  if(!plan)return;
  const start=btn('',()=>{
    sessions.set(doc,plan);
    pushUndo(tr('Roll back before failed step','חזרה לשלב שלפני הכשל'));
    setHistoryRollback(doc,plan.index);refreshAll();
    root.querySelector('#mdEditFailedStep')?.focus();
  });
  start.id='mdRepairRebuild';start.textContent=`${tr('Roll back before','חזרה לפני')} ${plan.first.name || plan.first.targetId}`;
  if(plan.issue)start.title=plan.issue.message;
  host.append(start);
}

async function retryRegeneration(doc,plan) {
  const title=tr('Retry regeneration','ניסיון בנייה מחדש');
  plan.running=true;
  if(doc.rollbackIndex!==plan.originalRollback){pushUndo(title);setHistoryRollback(doc,plan.originalRollback);}
  const node=currentHistoryNode();refreshAll();
  try {
    const exact=await regenerateExactModel('force',{restoreMode:'mesh'});
    if(E.def!==doc || currentHistoryNode()!==node)return;
    const {fixed,recovered}=recoveredHistorySteps(plan,E.coreRun);
    const names=recovered.map(id=>doc.history.find(entry=>entry.targetId===id)?.name || id);
    const status=exact?.ok && fixed ? tr('Regeneration recovered','הבנייה מחדש הצליחה') : tr('Review rebuild status','בדיקת מצב הבנייה מחדש');
    const results=[`${tr('Recovered downstream steps','פעולות תלויות ששוחזרו')} · ${names.length}`, ...names];
    if(!exact?.ok)results.push(tr('Exact regeneration did not complete. The count reflects editor history status.','הבנייה המדויקת לא הושלמה. הספירה משקפת את מצב היסטוריית העריכה.'));
    const remaining=firstFailedRegeneration(doc,E.coreRun);
    if(remaining?.issue)results.push(remaining.issue.message);
    report(title,status,results);
  } finally {
    sessions.delete(doc);
    if(E.def===doc)refreshAll();
  }
}

export function isTopologyRepairIssue(issue) {
  return !!issue?.reference && ['missing-topology-reference','ambiguous-topology-reference'].includes(issue.code);
}

function matchingRepairCandidates(document,feature,old,issue) {
  const inputs=new Set((feature.inputs || []).map(item=>typeof item==='object'?item.id || item.targetId:item));
  inputs.add(old.ownerFeatureId);
  const rank=entry=>{
    const at=savedTopologyLocation(entry), origin=savedTopologyLocation(old);
    return at&&origin ? Math.hypot(at.x-origin.x,at.y-origin.y,at.z-origin.z) : Infinity;
  };
  const candidates=(document.parts || []).flatMap(topologyEntriesForPart).filter(entry=>entry.kind===old.kind &&
    entry.persistentId!==old.persistentId && (inputs.has(entry.ownerFeatureId) || issue.candidates?.includes(entry.persistentId)));
  return [...new Map(candidates.map(entry=>[entry.persistentId,entry])).values()]
    .sort((a,b)=>Number(!!issue.candidates?.includes(b.persistentId))-Number(!!issue.candidates?.includes(a.persistentId)) || rank(a)-rank(b));
}

function endFeatureReferenceRepair() {
  if(!picking)return;
  const state=picking;picking=null;
  state.control.remove();document.removeEventListener('keydown',escapeFeatureReferenceRepair,true);
  if(E.def!==state.document)return;
  E.authoring.repairMarker=null;E.topologySelection=state.selection;
  refreshAll();
}

function escapeFeatureReferenceRepair(event) {
  if(event.key!=='Escape')return;
  if(!E.open || picking?.document!==E.def){endFeatureReferenceRepair();return;}
  event.preventDefault();event.stopImmediatePropagation();endFeatureReferenceRepair();
}

export function startFeatureReferenceRepair(issue) {
  if(!isTopologyRepairIssue(issue))return false;
  endFeatureReferenceRepair();
  const model=E.def,feature=(model.features || []).find(item=>item.id===issue.featureId);
  const old=savedFeatureReference(feature,issue.reference);
  if(!old)return false;
  if(E.mode!=='3d')root.querySelector('#mdModes [data-mode="3d"]')?.click();
  const candidates=matchingRepairCandidates(model,feature,old,issue);
  const control=btn(tr('Cancel reference repair','ביטול תיקון הפניה'),endFeatureReferenceRepair);
  control.id='mdCancelReferenceRepair';
  root.querySelector('#mdModes')?.append(control);
  picking={document:model,node:currentHistoryNode(),feature,old,control,selection:E.topologySelection,candidates};
  const origin=savedTopologyLocation(old);
  E.authoring.repairMarker=origin ? {origin,reference:old.persistentId} : null;
  E.topologySelection=candidates.slice(0,12).map(topologyReferenceFromEntry);
  document.addEventListener('keydown',escapeFeatureReferenceRepair,true);
  refreshAll();
  const location=origin ? tr('Amber marks the last known location.','הסימון הענברי מציין את המיקום האחרון.') :
    tr('This reference has no saved location.','להפניה זו אין מיקום שמור.');
  flash(candidates.length ? `${tr('Pick a highlighted replacement in the viewport.','בחרו תחליף מודגש בחלון התצוגה.')} ${location}` :
    tr('No compatible topology is visible at this history stage.','אין גאומטריה מתאימה הנראית בשלב זה של ההיסטוריה.'),6500);
  return true;
}

export function pickFeatureReferenceRepair(event,view) {
  const state=picking;
  if(!state)return false;
  if(state.document!==E.def || state.node!==currentHistoryNode()) {endFeatureReferenceRepair();return false;}
  const found=resolveTopologyPick(event,view,{prefer:state.old.kind})?.reference;
  if(!state.candidates.some(item=>item.persistentId===found?.persistentId && item.kind===found.kind)) {
    flash(tr('Pick a compatible highlighted reference.','בחרו הפניה מודגשת מתאימה.'));return true;
  }
  const [reference]=canonicalFeatureTopologyReferences(E.def,[found]);
  const next=replaceMissingFeatureReference(state.feature,state.old,reference);
  if(!next)return true;
  try {
    const draft=cloneDomain(E.def);updateFeatureDefinition(draft,next.id,next);
    const saved=sessions.get(E.def);
    if(saved)draft.rollbackIndex=saved.originalRollback;
    const trial=rebuildParametricDocument(draft,modelParameterOverrides());
    const failed=trial.issues.find(issue=>issue.featureId===next.id && issue.severity==='error' &&
      (!isTopologyRepairIssue(issue) || [state.old.persistentId,reference.persistentId].includes(issue.reference)));
    if(failed)throw new Error(failed.message);
    pushUndo(tr('Repair feature reference','תיקון הפניה בפעולה'));
    updateFeatureDefinition(E.def,next.id,next);
    endFeatureReferenceRepair();scheduleExactRestore();
    flash(tr('Feature reference replaced.','ההפניה בפעולה הוחלפה.'));
  } catch(error) {flash(String(error.message || error),6000);}
  return true;
}
