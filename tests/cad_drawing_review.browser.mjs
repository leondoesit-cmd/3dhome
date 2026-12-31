import test from 'node:test';
import assert from 'node:assert/strict';
import { findChrome, openPage } from '../tools/browser_harness.mjs';
import { designTablePart } from './helpers/design_table_part.mjs';

test('drawing review locates a print issue and compares revisions reopened from the local model library',
  await findChrome() ? {timeout:180000} : {skip:'Chrome unavailable'}, async()=>{
    const page=await openPage({width:1400,height:950,lang:'en'});
    let step='boot';
    try {
      await page.waitForBoot();
      await page.eval(async doc=>{
        const {openModeler}=await import('/js/modeler.js');openModeler(null,doc,null);
      },designTablePart());
      await page.waitUntil(()=>window.cadLiveEditSnapshot?.().bodies?.[0]?.triangles>0,{ms:60000,what:'pin body'});
      step='enter drawing';
      await page.eval(()=>document.querySelector('#mdModes [data-mode="drawing"]').click());
      await page.waitUntil(()=>window.cadDrawingSheet?.scene().topologyIndex?.size>0,{ms:60000,what:'drawing topology'});
      step='print preflight';
      await page.eval(async()=>{
        const {E}=await import('/js/modeler.js');
        document.querySelector('#mdSheetModelItems').click();
        E.def.drawing.notes.push({id:'preflight-note',x:50,y:25,text:'Small printed note',size:1.5});
        window.cadDrawingSheet.invalidateLayout();
        document.querySelector('#mdSheetPreflight').click();
      });
      await page.waitUntil(()=>document.querySelector('#mdReport:not([hidden]) #mdPickList')?.textContent.includes('Small printed note'),{what:'preflight note issue'});
      await page.eval(()=>[...document.querySelectorAll('#mdPickList button')].find(button=>button.textContent.includes('Small printed note')).click());
      assert.equal(await page.eval(()=>window.cadDrawingSheet.selection()?.id),'preflight-note');
      async function capture(name,count){
        step=`capture ${name}`;
        await page.eval(()=>document.querySelector('#mdSheetRevisions').click());
        await page.eval(()=>[...document.querySelectorAll('#mdPickList button')].find(button=>button.textContent.includes('Save current drawing revision')).click());
        await page.waitUntil(()=>!!document.querySelector('#mdQuickSettings input[data-parameter="name"]'),{what:'revision name field'});
        await page.eval(value=>{
          const input=document.querySelector('#mdQuickSettings input[data-parameter="name"]');
          input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
          document.querySelector('#mdQuickSettings .md-quick-apply').click();
        },name);
        await page.waitUntil(count===1
          ? ()=>document.querySelector('#mdReport:not([hidden]) #mdPickList')?.textContent.includes('Save current drawing revision')
          : ()=>document.querySelector('#mdReport:not([hidden]) #mdPickList')?.textContent.includes('Compare saved revisions'),{what:'captured drawing revision'});
        await page.eval(()=>document.querySelector('#mdReport [data-report-close]').click());
      }
      await capture('Before',1);
      await page.eval(async()=>{
        const {E}=await import('/js/modeler.js');
        E.def.drawing.dims.find(dim=>dim.modelItem==='sketch:profile:constraint:3').text='40 mm CHECK';
        window.cadDrawingSheet.invalidateLayout();
      });
      await capture('After',2);
      step='store and reopen';
      const saved=await page.eval(async()=>{
        const modeler=await import('/js/modeler.js');
        const library=await import('/js/core/model_library_store.js');
        await library.putModelLibraryRecord({...modeler.E.def,key:'revision-browser-test'});
        const stored=(await library.loadModelLibrary()).find(model=>model.key==='revision-browser-test');
        const names=stored.drawing.revisions.map(item=>item.name);
        modeler.closeModeler();modeler.openModeler(stored.key,stored,null,true);
        return names;
      });
      assert.deepEqual(saved,['Before','After']);
      step='open change sheet';
      await page.eval(()=>document.querySelector('#mdModes [data-mode="drawing"]').click());
      await page.eval(()=>{
        document.querySelector('#mdSheetRevisions').click();
        [...document.querySelectorAll('#mdPickList button')].find(button=>button.textContent.includes('Compare saved revisions')).click();
        [...document.querySelectorAll('#mdPickList button')].find(button=>button.textContent.includes('Before')).click();
        [...document.querySelectorAll('#mdPickList button')].find(button=>button.textContent.includes('After')).click();
      });
      await page.waitUntil(()=>!!document.querySelector('#mdDrawingChangeSheet[open]') || document.querySelector('#mdReport:not([hidden]) #mdReportTitle')?.textContent==='Change sheet unavailable',{what:'change sheet'});
      const failure=await page.eval(()=>document.querySelector('#mdReport:not([hidden]) #mdReportBody:not([hidden])')?.textContent);
      assert.ok(!failure,failure);
      const svg=await page.eval(()=>fetch(document.querySelector('#mdDrawingChangeSheet img').src).then(response=>response.text()));
      assert.match(svg,/Before → After/);assert.match(svg,/40 mm CHECK/);
      assert.ok(await page.eval(()=>!!document.querySelector('#mdDrawingChangeSheet a[download]')));
    } catch(error) {throw new Error(`Drawing review failed during ${step}`,{cause:error});}
    finally {await page.close();}
  });

test('named configurations display native silhouettes and list changed parameters',
  await findChrome() ? {timeout:180000} : {skip:'Chrome unavailable'}, async()=>{
    const page=await openPage({width:1400,height:950,lang:'en'});
    let step='boot';
    const model=designTablePart();
    model.configurations.find(config=>config.name==='Long').modelValues.sketches[0].constraints.find(c=>c.id===3).value=6;
    try {
      await page.waitForBoot();
      await page.eval(async doc=>{
        const {openModeler}=await import('/js/modeler.js');openModeler(null,doc,null);
      },model);
      await page.waitUntil(()=>window.cadLiveEditSnapshot?.().bodies?.[0]?.triangles>0,{ms:60000,what:'pin body'});
      step='choose saved configurations';
      await page.eval(async()=>{
        const {showConfigurations}=await import('/js/modeler/feature_create.js');showConfigurations();
        [...document.querySelectorAll('#mdPickList button')].find(button=>button.textContent.includes('Compare configurations')).click();
        document.querySelector('#mdQuickSettings .md-quick-apply').click();
      });
      step='wait for native meshes';
      await page.waitUntil(()=>!!document.querySelector('#mdConfigurationComparison[open] canvas') || document.querySelector('#mdReport:not([hidden]) #mdReportTitle')?.textContent==='Comparison unavailable',{ms:60000,what:'named configuration comparison'});
      const failure=await page.eval(()=>document.querySelector('#mdReport:not([hidden]) #mdReportBody:not([hidden])')?.textContent);
      assert.ok(!failure,failure);
      const observed=await page.eval(async()=>{
        const {E}=await import('/js/modeler.js');
        const dialog=document.querySelector('#mdConfigurationComparison');
        return {changed:[...dialog.querySelectorAll('li')].map(item=>item.textContent),
          count:dialog.querySelectorAll('canvas').length,section:!!dialog.querySelector('#mdConfigurationSection input[type=range]'),diameter:E.def.sketches.find(s=>s.id==='profile').constraints.find(c=>c.id===3).value};
      });
      assert.deepEqual(observed.changed,['Profile · PinDiameter · 4 → 6']);
      assert.equal(observed.count,4);
      assert.equal(observed.section,true);
      assert.equal(observed.diameter,4);
    } catch(error) {throw new Error(`Configuration comparison failed during ${step}`,{cause:error});}
    finally {await page.close();}
  });
