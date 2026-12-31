import test from 'node:test';
import assert from 'node:assert/strict';
import {findChrome, openPage} from '../tools/browser_harness.mjs';

test('insertion and saved motion both stop at an intermediate obstacle and restore their opening poses',
  await findChrome() ? {timeout:150000} : {skip:'Chrome unavailable'}, async () => {
    const page = await openPage({width:1440, height:960, lang:'en'});
    try {
      await page.waitForBoot();
      await page.eval(async () => {
        const {E, openModeler, refreshAll} = await import('/js/modeler.js');
        const {setDocumentType} = await import('/js/modeler/document_save.js');
        const {fitPreview} = await import('/js/modeler/view_modes.js');
        const {topologyReference} = await import('/js/cad_mates.js');
        const {createMotionStudy, addLinearMotor} = await import('/js/cad_motion_study.js');
        openModeler();
        document.querySelector('[data-welcome-start="continue"]')?.click();
        setDocumentType('assembly');
        const component = (id, name, x, grounded, x0 = -1, x1 = 1) => ({id, name, grounded, visible:true,
          transform:{x,y:0,z:0}, def:{name,parts:[{id:'body',kind:'box',x0,x1,y0:0,y1:2,z0:-1,z1:1}]}});
        E.assembly.components = [component('rail', 'Guide rail', 0, true), component('carriage', 'Sliding carriage', 4, false),
          component('stop', 'Thin stop', 8, true, 0, .05)];
        E.assembly.topologyMates = ['x','y','z'].map(axis => {
          const frame = {surface:'plane',origin:{x:0,y:0,z:0},normal:{x:0,y:0,z:0,[axis]:1}};
          return {id:axis,type:axis === 'x' ? 'limit' : 'coincident',aligned:true,min:2,max:20,
            a:topologyReference('rail','face','rail-'+axis,frame),b:topologyReference('carriage','face','carriage-'+axis,frame)};
        });
        E.componentSel = [E.assembly.components[1]]; E.sel = E.componentSel[0];
        const study = createMotionStudy(E.assembly, 'Slide toward stop');
        addLinearMotor(study,'carriage',12,2,{x:1,y:0,z:0}); study.time = 2;
        refreshAll(); fitPreview();
      });
      await page.waitUntil(async () => !!(await import('/js/modeler.js')).E.pv?.rr, {what:'the assembly viewport'});
      const pose = () => page.eval(async () => {
        const {E} = await import('/js/modeler.js');
        return {document:E.assembly.components[1].transform.x,
          display:E.pv.grp.children.find(group => group.userData.cadComponent === 'carriage')?.position.x,
          highlights:E.pv.grp.children.filter(group => group.userData.cadInterference === 'travel').length};
      });
      const click = name => page.eval(text => {
        const button = [...document.querySelectorAll('#mdQuickSettings button')].find(item => item.textContent.trim() === text);
        if (!button) throw new Error(`Missing command button ${text}`);
        button.click();
      }, name);
      const status = () => page.eval(() => document.querySelector('#mdQuickSettings [role="status"], #mdQuickSettings .md-note')?.textContent);
      const measured = value => Math.abs(value - 7) < .001;

      await page.eval(() => window.__modelerRunCommand('insertioncheck'));
      await page.waitUntil(() => !!document.querySelector('[data-insertion-progress]'), {what:'the insertion scrubber'});
      assert.match(await status(), /First measured obstruction.*Thin stop.*solid boxes/);
      assert.equal((await pose()).document, 4);
      assert.ok(measured((await pose()).display));
      assert.equal((await pose()).highlights, 3);
      await page.eval(() => {
        const control = document.querySelector('[data-insertion-progress]');
        control.value = '.1'; control.dispatchEvent(new Event('input', {bubbles:true}));
      });
      assert.ok(Math.abs((await pose()).display - 5) < .0001);
      await page.eval(() => document.querySelector('#mdQuickSettings .md-quick-cancel').click());
      assert.deepEqual(await pose(), {document:4,display:4,highlights:0});

      await page.eval(() => window.__modelerRunCommand('motion'));
      await click('Preview saved motion');
      await page.eval(() => document.querySelector('[data-motion-contact]').click());
      await page.waitUntil(() => document.querySelector('#mdQuickSettings .md-note')?.textContent.includes('First measured obstruction'),
        {what:'the first motion obstruction report'});
      assert.match(await status(), /Sliding carriage ↔ Thin stop.*solid boxes.*Sampling interval/);
      assert.ok(measured((await pose()).display));
      assert.equal((await pose()).highlights, 3);
      await click('Reset');
      await page.waitUntil(async () => (await import('/js/modeler.js')).E.assembly.components[1].transform.x === 4, {what:'the motion baseline pose'});
      assert.deepEqual(await pose(), {document:4,display:4,highlights:0});
      await page.eval(() => document.querySelector('[data-motion-contact]').click());
      await page.waitUntil(() => document.querySelector('#mdQuickSettings .md-note')?.textContent.includes('First measured obstruction'),
        {what:'the recomputed motion obstruction report'});
      await click('Cancel preview');
      assert.deepEqual(await pose(), {document:4,display:4,highlights:0});
    } finally {
      await page.close();
    }
  });
