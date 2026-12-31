/* The CAD editor's finish targets, split out of js/modeler/finish_preview.js.
   It shares the editor's state through live imports from ./finish_preview.js.
   */
import { featureControlValue } from "../modeler_feature_form.js";
import { finishTarget, initialFinishAmount } from "../modeler_finish_preview.js";
import { partBounds, partSupportsExactMesh } from "../modeler_part_geometry.js";
import { t } from "../modeler_strings.js";
import { E, FINISH_FEATURES, REPEATABLE_AMOUNT } from "../modeler.js";
import { fin } from "../state.js";
import { el } from "./editor_dom.js";
import { cutTargetFeatureId, featureField, selectedFeatureIds } from "./feature_create.js";
import { dependencyReferenceId } from "./feature_tree.js";
import { refreshLivePreview } from "./library_panel.js";
import { activeParts } from "./library_store.js";
import { selectedSolid } from "./part_commands.js";
import { modelLengthText, modelLengthUnit } from "./sketch_workflow.js";
import {
  authoritativeFinishTopology, finishFeatureTargets, queueNewFeaturePreview,
  syncActiveFeatureSelectionFeedback,
} from "./finish_preview.js";

function trackFinishAmount(type,state,controls) {
  const key=REPEATABLE_AMOUNT[type];
  if (!key) return;
  state.finishControls=controls;
  const control=controls.find(item=>item.field.key===key);
  control?.input.addEventListener("input",function(){
    state.amountEdited=true;
    const value=featureControlValue(control);
    if(value>0)rememberFinishAmount(type,{[key]:value});
  });
}

function rememberFinishAmount(type, params) {
  var key = REPEATABLE_AMOUNT[type];
  if (!key || !params || !fin(Number(params[key]))) return;
  E.lastFinishAmount = Object.assign({}, E.lastFinishAmount);
  E.lastFinishAmount[type] = Number(params[key]);
}

function finishBodyTargetChoices() {
  return activeParts(E.def).filter(partSupportsExactMesh).map(function(part){
    var head=cutTargetFeatureId(part),feature=(E.def.features || []).find(function(item){return item.id===head;});
    return {part:part,value:part.id,head:head,label:(part.name || part.id)+(feature?" · "+feature.name:"")};
  }).filter(function(choice){return !!choice.head;});
}

function finishBodyForTreeSelection(choices,selectedIds) {
  if(selectedIds.length!==1)return null;
  var features=new Map((E.def.features || []).map(function(feature){return [feature.id,feature];}));
  var reaches=function(id,wanted,seen){
    if(id===wanted)return true;if(seen.has(id))return false;seen.add(id);
    return (features.get(id)?.inputs || []).some(function(input){return reaches(dependencyReferenceId(input),wanted,seen);});
  };
  var matches=choices.filter(function(choice){return reaches(choice.head,selectedIds[0],new Set());});
  return matches.length===1 ? matches[0].part : null;
}

function addFinishBodyTargetControl(host,type,state) {
  if(!FINISH_FEATURES.includes(type) && !["hole","extrudeCut","pattern","mirror"].includes(type))return null;
  var choices=finishBodyTargetChoices();
  var selectBody=function(){
    var picks=(E.topologySelection || []).filter(ref=>["face","edge"].includes(ref.kind));
    var body=finishTarget(choices,picks,selectedSolid(),finishBodyForTreeSelection(choices,selectedFeatureIds()));
    if(body && E.sel!==body){
      if(choices.length>1 && !finishTarget(choices,picks,null,null))E.topologySelection=[];
      E.sel=body;E.ssel=[];E.authoring.finishEdgePool=[];
    }
    return body;
  };
  var selected=selectBody(),key=REPEATABLE_AMOUNT[type];
  var seed=function(){
    if(!key || !state.params || state.amountEdited || state.repeated)return;
    var part=selectedSolid();
    if(!part)return;
    var topology=authoritativeFinishTopology(part) || [];
    var picks=E.topologySelection || [];
    var signature=picks.map(ref=>ref.persistentId).join("|");
    if(state.seedPart===part && state.seedTopology===topology && state.seedPicks===signature)return;
    state.seedPart=part;state.seedTopology=topology;state.seedPicks=signature;
    var amount=initialFinishAmount(partBounds(part),topology,
      finishFeatureTargets(type,state.params),modelLengthUnit(),E.lastFinishAmount?.[type],state.params[key]);
    if(state.params[key]===amount)return;
    state.params[key]=amount;
    if(type==="fillet")state.params.endRadius=amount;
    for(var control of state.finishControls || []){
      if(control.field.key===key || type==="fillet" && control.field.key==="endRadius")
        control.input.value=modelLengthText(amount);
    }
  };
  seed();
  state.seedFinishAmount=seed;
  if(choices.length<2)return null;
  var group=el("div");host.appendChild(group);
  group.hidden=!!selected && E.topologySelection.some(ref=>ref.kind==="edge" || ref.kind==="face");
  var picker=featureField(group,{key:"$finishTargetBody",label:t("finishTargetBody"),type:"select",choices:[{value:"",label:t("finishChooseBody")}].concat(choices)},selected?.id || "");
  group.appendChild(el("p","md-field-hint",t("finishTargetBodyHint")));
  picker.value=String(selected?.id ?? "");
  picker.addEventListener("change",function(){
    var chosen=finishBodyTargetChoices().find(function(choice){return String(choice.value)===picker.value;});
    E.sel=chosen?.part || null;E.ssel=[];E.topologySelection=[];E.authoring.finishEdgePool=[];
    E.authoring.featureSelection=[];seed();
    syncActiveFeatureSelectionFeedback();
    queueNewFeaturePreview(type,state,E.authoring.featurePreviewBadge);refreshLivePreview();
  });
  state.syncFinishBodyTarget=function(){
    var body=selectBody();
    group.hidden=!!body && E.topologySelection.some(ref=>ref.kind==="edge" || ref.kind==="face");
    if(picker.value===String(body?.id ?? ""))return;
    picker.value=body?.id || "";
    seed();
    queueNewFeaturePreview(type,state,E.authoring.featurePreviewBadge);
  };
  return picker;
}

export { addFinishBodyTargetControl, rememberFinishAmount, trackFinishAmount };
