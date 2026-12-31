import test from 'node:test';
import assert from 'node:assert/strict';
import {openPage,findChrome} from '../tools/browser_harness.mjs';
import {installModelerDraftFixture} from './browser_modeler_fixture.mjs';
const chrome=await findChrome();
test('cabinet inspector, resize dialog and model-editor save and reload remain usable and parametric',{skip:!chrome},async()=>{
 const page=await openPage({width:1280,height:720,lang:'en'});
 try{
  await installModelerDraftFixture(page);
  await page.eval(async()=>{
   const {S}=await import('/js/state.js'),{makeSpec}=await import('/js/cabinet.js'),{openCabinet}=await import('/js/ui_cabinet.js');
   S.items=[{id:'cabinet-ui-test',type:'cabsys',x:100,z:100,w:120,h:240,d:60,rot:0,cab:makeSpec('w_classic',120,240,60)}];
   openCabinet(S.items[0]);
  });
  const height=await page.eval(()=>document.querySelector('.cb-right .cb-fill').clientHeight);assert.ok(height>=240);
  await page.eval(()=>{const field=document.querySelector('#cbD');field.value='200 mm';field.dispatchEvent(new Event('change',{bubbles:true}));});
  assert.equal(await page.eval(()=>document.activeElement.textContent),'Keep current size');
  await page.eval(()=>document.activeElement.click());
  await page.eval(()=>[...document.querySelectorAll('#cabdes button')].find(b=>b.textContent.includes('3 · Model editor')).click());
  await page.waitUntil(()=>!!document.querySelector('#mdInsp .md-cab-parameters input'),{what:'cabinet parameters'});
  await page.eval(()=>{if(document.getElementById('modeler').classList.contains('md-right-collapsed'))document.getElementById('mdToggleRight').click();});
  const imported=await page.eval(()=>[...document.querySelectorAll('.md-cab-parameters label')].map(e=>({label:e.textContent,value:e.querySelector('input')?.value})));
  assert.equal(await page.eval(()=>document.querySelector('.md-cab-parameters').previousElementSibling.textContent),'Cabinet parameters (mm)');
  assert.ok(imported.some(e=>e.label==='Overall width'&&e.value==='1200'),JSON.stringify(imported));
  assert.equal(await page.eval(()=>getComputedStyle(document.querySelector('.md-cab-parameters')).gridTemplateColumns.trim().split(/\s+/).length),1);
  await page.eval(()=>{const field=[...document.querySelectorAll('.md-cab-parameters label')].find(e=>e.textContent==='Overall width').querySelector('input');field.value='1600';field.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.waitUntil(async()=>{
   const definition=(await window.currentModelerDraftForTest())?.def;
   return definition?.parameters?.width?.value===160&&definition.metadata?.generatedParameters?.width===160;
  },{what:'resized cabinet geometry'});
  await page.eval(()=>document.querySelector('#mdSave').click());
  try{
   await page.waitUntil(()=>!document.querySelector('#mdSave').classList.contains('is-dirty'),{what:'cabinet saved',ms:90000});
  }catch(error){
   const diagnostic=await page.eval(()=>({status:document.querySelector('#mdStatus')?.textContent,report:document.querySelector('#mdReport')?.textContent,decision:document.querySelector('#mdDecision')?.textContent}));
   throw new Error('Cabinet save did not finish: '+JSON.stringify(diagnostic),{cause:error});
  }
  const saved=await page.eval(async()=>{const{S}=await import('/js/state.js');const item=S.items[0],def=S.parametric.definitions[item.definitionId];return{w:item.w,h:item.h,parameter:def.parameters.width.value,generated:def.metadata.generatedParameters.width,parts:def.parts.length};});
  assert.equal(saved.w,160);assert.equal(saved.h,240);assert.equal(saved.parameter,160);assert.equal(saved.generated,160);assert.ok(saved.parts>10);
  const project=await page.eval(async()=>JSON.parse((await import('/js/ui.js')).serialize()));
  await page.goto('/');
  const restored=await page.eval(async data=>{
   await (await import('/js/ui.js')).applyData(data);
   const {S}=await import('/js/state.js');const item=S.items.find(i=>i.id==='cabinet-ui-test');
   const def=S.parametric.definitions[item.definitionId];
   (await import('/js/ui_cabinet.js')).openCabinet(item);
   return {w:item.w,h:item.h,parameter:def.parameters.width.value,generated:def.metadata.generatedParameters.width,
    parts:def.parts.length,field:document.querySelector('#cbW').value};
  },project);
  assert.deepEqual({...restored,field:undefined},{...saved,field:undefined});
  const displayUnit=await page.eval(async()=>(await import('/js/display_units.js')).displayUnit('cabinet'));
  const expectedField={mm:1600,cm:160,m:1.6,in:160/2.54,ft:160/30.48}[displayUnit];
  assert.ok(Math.abs(Number(restored.field)-expectedField)<0.000001,'restored field uses the current cabinet display unit');

 }finally{await page.close();}
});
