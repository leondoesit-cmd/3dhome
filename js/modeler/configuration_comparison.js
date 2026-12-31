import { configurationComparisonSource, changedConfigurationParameters, configurationSectionDelta, configurationSilhouetteDelta } from "../core/cad_configuration_comparison.js";
import { rebuildParametricDocument } from "../core/parametric_rebuild.js";
import { compileKernelFeatureTree } from "../core/kernel_feature_adapter.js";
import { regenerateInCadWorker } from "../core/cad_worker_client.js";
import { meshDataTriangles } from "../core/part_tessellate.js";
import { releaseRegeneration } from "../cad_feature_tree.js";
import { E, root } from "../modeler.js";
import { editReviewText as tr } from "./cad_edit_review.js";
import { currentHistoryNode } from "./document_history.js";
import { sheetForm } from "./drawing_sheet_forms.js";
import { flash, report } from "./drawing_sheet_touch.js";
import { modelLengthText, modelLengthUnit } from "./sketch_workflow.js";

async function computeConfiguration(source,id,signal) {
  const {document,config}=configurationComparisonSource(source,id),overrides=document.parameterOverrides || {};
  const run=rebuildParametricDocument(document,overrides), compiled=compileKernelFeatureTree(document);
  if(!run.ok || !compiled.ok)throw new Error((run.issues.find(issue=>issue.severity==='error') || compiled.issues[0])?.message || config.name);
  const heads=[...new Set(run.bodies.map(body=>body.featureId))];
  if(!heads.length)return {document,config,run,geometry:[]};
  const native=await regenerateInCadWorker({...compiled.document,features:compiled.features},{restoreMode:'mesh',meshHeads:heads,scope:'configuration-comparison',parameterOverrides:overrides,signal});
  try {
    if(!native.ok)throw new Error(native.issues?.find(issue=>issue.severity==='error')?.message || config.name);
    const geometry=heads.map(id=>{
      const body=native.results.get(id);
      if(!body?.verifiedSerializedExact || !body.workerMeshData?.positions?.length)throw new Error(`${config.name} · ${tr('Geometry unavailable','הגאומטריה אינה זמינה')}`);
      return meshDataTriangles(body.workerMeshData);
    });
    return {document,config,run,geometry};
  } finally {releaseRegeneration(native);}
}

function paintConfigurationDelta(canvas,delta) {
  canvas.width=delta.width;canvas.height=delta.height;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(delta.width,delta.height);
  const colors=[[255,255,255,255],[175,70,25,255],[0,123,111,255],[165,172,180,255]];
  delta.pixels.forEach((pixel,i)=>image.data.set(colors[pixel],i*4));ctx.putImageData(image,0,0);
}

function configurationSectionControls(before,after) {
  const section=document.createElement('section');section.id='mdConfigurationSection';
  const title=document.createElement('h3');title.textContent=tr('Material section','חתך החומר');
  const controls=document.createElement('div');controls.style.cssText='display:flex;align-items:center;flex-wrap:wrap;gap:.65rem';
  const axis=document.createElement('select');axis.setAttribute('aria-label',tr('Section plane','מישור חתך'));
  const axes={front:'Z',top:'Y',right:'X'};
  for(const [view,label] of Object.entries(axes))axis.add(new Option(tr(`Along ${label}`,`לאורך ${label}`),view));
  const slider=document.createElement('input');slider.type='range';slider.min='0';slider.max='1000';slider.value='500';
  slider.setAttribute('aria-label',tr('Section position','מיקום החתך'));
  const position=document.createElement('output');
  const status=document.createElement('p'),canvas=document.createElement('canvas');
  canvas.setAttribute('aria-label',tr('Added and removed material in the section','חומר שנוסף והוסר בחתך'));
  let frame=0;
  function draw() {
    frame=0;
    const delta=configurationSectionDelta(before.geometry,after.geometry,axis.value,Number(slider.value)/1000);
    if(delta) {
      position.textContent=`${axes[axis.value]} = ${modelLengthText(delta.coordinate,5)} ${modelLengthUnit()}`;
      paintConfigurationDelta(canvas,delta);
    } else position.textContent='';
    canvas.hidden=!delta;
    status.textContent=!delta ? tr('No solid section is available.','אין חתך גוף זמין.') : delta.openRows
      ? tr('Open mesh spans in this section were omitted.','קטעים פתוחים ברשת בחתך זה הושמטו.') : '';
  }
  slider.addEventListener('input',()=>{if(!frame)frame=requestAnimationFrame(draw);});axis.addEventListener('change',draw);
  controls.append(axis,slider,position);section.append(title,controls,status,canvas);draw();return section;
}

function showConfigurationDelta(title,before,after) {
  const dialog=document.createElement('dialog');dialog.id='mdConfigurationComparison';dialog.setAttribute('aria-label',title);
  dialog.style.cssText='width:min(92vw,80rem);max-height:92vh;overflow:auto;padding:1rem';
  const append=(tag,text,parent=dialog)=>{const node=document.createElement(tag);node.textContent=text;parent.append(node);return node;};
  append('h2',`${before.config.name} → ${after.config.name}`);
  append('p',tr('Removed · Orange | Added · Teal | Shared · Gray','הוסר · כתום | נוסף · טורקיז | משותף · אפור'));
  append('p',tr('Sections and silhouettes are sampled from native meshes at a shared scale and origin. Use the section to inspect material inside the model.','חתכים וצלליות נדגמים מרשתות מקוריות, באותו קנה מידה ובאותה נקודת מוצא. השתמשו בחתך לבדיקת החומר בתוך המודל.'));
  dialog.append(configurationSectionControls(before,after));
  append('h3',tr('Silhouettes','צלליות'));
  const views=append('div','');views.style.cssText='display:flex;align-items:flex-start;flex-wrap:wrap;gap:1rem';
  for(const delta of configurationSilhouetteDelta(before.geometry,after.geometry)) {
    const figure=append('figure','',views);figure.style.margin='0';
    const canvas=append('canvas','',figure);
    const label=({front:tr('Front','חזית'),top:tr('Top','על'),right:tr('Right','ימין')})[delta.view];
    canvas.setAttribute('aria-label',label);
    paintConfigurationDelta(canvas,delta);
    append('figcaption',label,figure);
  }
  append('h3',tr('Changed parameters','פרמטרים שהשתנו'));
  const changed=changedConfigurationParameters(before,after);
  if(changed.length) {
    const number=value=>typeof value==='number'?String(Number(value.toPrecision(10))):value ?? '—';
    const list=append('ul','');
    for(const item of changed)append('li',`${item.label} · ${number(item.before)} → ${number(item.after)}`,list);
  } else append('p',tr('No changed parameters','אין פרמטרים שהשתנו'));
  const close=append('button',tr('Close','סגירה'));close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});root.append(dialog);dialog.showModal();
}

export async function compareNamedConfigurations(source) {
  const node=currentHistoryNode(),title=tr('Compare configurations','השוואת תצורות');
  const current=()=>E.def===source && currentHistoryNode()===node;
  const choices=source.configurations.map(item=>({value:item.id,label:item.name}));
  const answer=await sheetForm(title,[
    {key:'before',label:tr('Previous configuration','תצורה קודמת'),type:'select',choices,value:choices[0].value},
    {key:'after',label:tr('Current configuration','תצורה נוכחית'),type:'select',choices,value:choices[1].value},
  ],tr('Choose two saved configurations. The comparison rebuilds each in the same model coordinates.','בחרו שתי תצורות שמורות. כל תצורה תיבנה באותן קואורדינטות של המודל.'));
  if(!answer || !current() || answer.before===answer.after)return;
  const progress=document.createElement('dialog'),status=document.createElement('p');
  status.textContent=tr('Rebuilding configurations…','בונה מחדש את התצורות…');
  const stop=document.createElement('button');stop.textContent=tr('Cancel','ביטול');stop.onclick=()=>progress.close();
  const controller=new AbortController();progress.append(status,stop);
  progress.addEventListener('close',()=>{controller.abort();progress.remove();},{once:true});
  root.append(progress);progress.showModal();
  try {
    const before=await computeConfiguration(source,answer.before,controller.signal);
    if(!current() || controller.signal.aborted)return;
    const after=await computeConfiguration(source,answer.after,controller.signal);
    if(current() && !controller.signal.aborted){progress.close();showConfigurationDelta(title,before,after);}
  } catch(error) {
    if(current() && !controller.signal.aborted){progress.close();report(title,tr('Comparison unavailable','ההשוואה אינה זמינה'),String(error.message || error));}
  } finally {if(progress.open)progress.close();}
}
