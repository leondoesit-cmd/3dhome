import assert from 'node:assert/strict';
import test from 'node:test';
import { findChrome, openPage } from '../tools/browser_harness.mjs';
import { ensureParametricDocument, createSketchDefinition, createFeatureDefinition } from '../js/core/parametric_document.js';
import { createTopologyReference } from '../js/core/topology.js';

function failedFeatureDocument() {
  const doc=ensureParametricDocument({key:'recovery-demo',name:'Recover fillet',parts:[{id:'blank',featureId:'base',kind:'ext',axis:'y',from:0,to:8,
    pts:[{u:0,v:0},{u:12,v:0},{u:12,v:10},{u:0,v:10}],holes:[]}]});
  const points=doc.parts[0].pts.map(({u,v},i)=>({id:`p${i}`,x:u,y:v,fixed:true}));
  createSketchDefinition(doc,{id:'profile',referenceId:'plane:top',plane:'top',points,
    entities:points.map((point,i)=>({id:`e${i}`,type:'line',a:point.id,b:points[(i+1)%points.length].id})),constraints:[]});
  createFeatureDefinition(doc,'extrude',{id:'base',name:'Base',params:{depth:8,axis:'y',from:0,to:8,profileEntityIds:['e0','e1','e2','e3']},references:{sketches:['profile']}});
  const target=createTopologyReference('base','edge','base:removed-edge',{curve:'line',semantic:'removed-edge',endpoints:[{x:50,y:50,z:50},{x:52,y:50,z:50}]});
  createFeatureDefinition(doc,'fillet',{id:'broken',name:'Broken fillet',params:{radius:.8,targets:[target]},inputs:['base'],references:{features:['base'],topology:[target]}});
  return doc;
}

test('history recovery rolls back, picks a new edge on the prior solid, then rebuilds and undoes the reference',
  await findChrome()?{timeout:180000}:{skip:'Chrome unavailable'},async()=>{
    const page=await openPage({width:1400,height:950,lang:'en'});
    let step='boot';
    try {
      await page.waitForBoot();
      await page.eval(async doc=>{
        const {openModeler}=await import('/js/modeler.js');openModeler(null,doc,null);
      },failedFeatureDocument());
      step='find failed step';
      await page.waitUntil(()=>!!document.querySelector('#mdRepairRebuild'),{ms:60000,what:'first failed step'});
      await page.eval(()=>{
        document.querySelector('#modeler [data-tab="hist"]').click();
        document.querySelector('#mdRepairRebuild').click();
      });
      const rolled=await page.eval(async()=>{
        const {E}=await import('/js/modeler.js');return {index:E.def.rollbackIndex,body:E.coreRun.bodies?.[0]?.featureId};
      });
      assert.deepEqual(rolled,{index:2,body:'base'});
      step='pick on rolled-back geometry';
      await page.waitUntil(()=>window.cadLiveEditSnapshot?.().bodies?.[0]?.triangles>0,{ms:60000,what:'base preview geometry'});
      await page.eval(()=>document.querySelector('#mdRepairFailedReference').click());
      const chosen=await page.eval(async()=>{
        const {E}=await import('/js/modeler.js');
        const {projectToScreen,viewportRect}=await import('/js/modeler_pick_geometry.js');
        const {resolveTopologyPick}=await import('/js/modeler/topology_pick.js');
        const {savedTopologyLocation}=await import('/js/core/cad_history_recovery.js');
        const view=E.pv,rect=viewportRect(view);
        for(const candidate of E.topologySelection){
          const point=projectToScreen(view,savedTopologyLocation(candidate),rect);
          if(!point || point.x<rect.left+12 || point.x>rect.right-12 || point.y<rect.top+12 || point.y>rect.bottom-12)continue;
          const picked=resolveTopologyPick({clientX:point.x,clientY:point.y,pointerType:'mouse'},view,{prefer:'edge'})?.reference;
          if(picked?.persistentId===candidate.persistentId)return {...point,id:picked.persistentId};
        }
        return null;
      });
      assert.ok(chosen,'the prior solid offers a visible persistent edge');
      for(const type of ['mouseMoved','mousePressed','mouseReleased'])
        await page.send('Input.dispatchMouseEvent',{type,x:chosen.x,y:chosen.y,button:type==='mouseMoved'?'none':'left',clickCount:1});
      await page.waitUntil(()=>!document.querySelector('#mdCancelReferenceRepair'),{what:'the viewport repair to apply'});
      const reference=()=>page.eval(async()=>{
        const {E}=await import('/js/modeler.js');return E.def.features.find(item=>item.id==='broken').references.topology[0].persistentId;
      });
      assert.equal(await reference(),chosen.id);
      step='retry native regeneration';
      await page.eval(()=>document.querySelector('#mdRetryRebuild').click());
      await page.waitUntil(()=>!!document.querySelector('#mdReport:not([hidden]) #mdReportTitle'),{ms:60000,what:'the recovery report'});
      const result=await page.eval(async()=>{
        const {E}=await import('/js/modeler.js');return {result:E.coreRun.status.find(item=>item.targetId==='broken')?.state,exact:E.brepRun?.ok,
          buildTime:document.querySelector('#mdHistDesign [data-history-target="broken"] [data-build-ms]')?.dataset.buildMs,title:document.querySelector('#mdReportTitle').textContent};
      });
      assert.equal(result.result,'rebuilt');assert.equal(result.exact,true);assert.match(result.title,/recovered/);
      assert.ok(result.buildTime!==undefined && Number(result.buildTime)>=0,'history exposes the measured kernel operation duration');
      step='undo repair';
      await page.eval(()=>{document.querySelector('#mdReport [data-report-close]').click();document.querySelector('#mdUndo').click();document.querySelector('#mdUndo').click();});
      assert.equal(await reference(),'base:removed-edge');
    } catch(error) {throw new Error(`History recovery failed during ${step}`,{cause:error});}
    finally {await page.close();}
  });
