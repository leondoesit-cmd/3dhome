import test from 'node:test';
import assert from 'node:assert/strict';
import {openPage,findChrome} from '../tools/browser_harness.mjs';
const chrome=await findChrome();
for (const lang of ["en", "he"]) {
  test("workshop exports, counts and responsive controls in " + lang, { skip: !chrome }, async () => {
    const page = await openPage({ width: 1440, height: 900, lang });
    try {
      const result = await page.eval(async () => {
        const { S } = await import("/js/state.js");
        const { makeSpec } = await import("/js/cabinet.js");
        const { openNest } = await import("/js/ui_nest.js");
        const { shopCount } = await import("/js/cabinet_shop_strings.js");
        const item = { id: 113, type: "cabsys", x: 0, y: 0, w: 240, h: 220, d: 60, rot: 0, cab: makeSpec("w_classic", 240, 220, 60) };
        const base = { ...item, id: 114, w: 60, h: 82, d: 58, cab: makeSpec("k_base_door", 60, 82, 58) };
        S.items = [item, base];
        openNest();
        const buttons = [...document.querySelector("#nzShop").parentElement.querySelectorAll(":scope > button")];
        const selects = [...document.querySelectorAll("#nzMat select, #nzSaw select")];
        const counts = ["poDone", "cabinets", "findings", "wouldChange", "changes"].map(key => [shopCount(key, 1), shopCount(key, 2)]);
        return {
          counts, ids: buttons.map(b => b.id), accents: buttons.filter(b => b.classList.contains("btn-accent")).map(b => b.id),
          controls: selects.map(s => s.clientWidth >= s.parentElement.clientWidth - 2 && s.getBoundingClientRect().top >= s.previousElementSibling.getBoundingClientRect().bottom),
          suppliers: document.querySelector("#nzSup").textContent,
        };
      });
      assert.deepEqual(result.ids, ["nzShop", "nzQuoteDoc", "nzPo", "nzCsv", "nzDrill", "nzDxf", "nzPng", "nzManufacturingJson"]);
      assert.deepEqual(result.accents, ["nzShop"]);
      assert.ok(result.controls.length >= 6 && result.controls.every(Boolean));
      assert.ok(result.suppliers.includes(lang === "en" ? "Hardware - no supplier chosen" : "פרזול - לא נבחר ספק"));
      assert.ok(result.suppliers.includes(lang === "en" ? "Lead time excludes hardware" : "זמן האספקה אינו כולל פרזול"));
      assert.deepEqual(result.counts, lang === "en" ? [
        ["1 purchase order downloaded", "2 purchase orders downloaded"], ["1 Cabinet", "2 Cabinets"],
        ["1 review finding", "2 review findings"], ["1 cabinet would change.", "2 cabinets would change."], ["1 change", "2 changes"],
      ] : [
        ["הורדה הזמנת רכש אחת", "הורדו 2 הזמנות רכש"], ["1 ארון", "2 ארונות"],
        ["1 ממצא בדיקה", "2 ממצאי בדיקה"], ["1 ארון ישתנה.", "2 ארונות ישתנו."], ["1 שינוי", "2 שינויים"],
      ]);
      await page.eval(() => document.querySelector("#nzShop").click());
      for (const tab of ["client", "install"]) {
        await page.resize(1440, 900);
        await page.eval(async tab => {
          document.querySelector('[data-tab="' + tab + '"]').click();
          const frame = document.querySelector(".cs-doc-frame");
          // Load the same preview in a readable frame for layout measurements.
          const copy = frame.cloneNode();
          copy.removeAttribute("sandbox");
          await new Promise(resolve => { copy.onload = resolve; frame.replaceWith(copy); });
        }, tab);
        for (const width of [1440, 660]) {
          await page.resize(width, 900, { mobile: false });
          const fits = await page.eval(() => {
            const frame = document.querySelector(".cs-doc-frame");
            const doc = frame.contentDocument, root = doc.documentElement;
            return frame.offsetWidth <= frame.parentElement.clientWidth && root.scrollWidth <= root.clientWidth &&
              [...doc.querySelectorAll("img, svg, table")].every(el => el.getBoundingClientRect().right <= root.clientWidth + 1);
          });
          assert.ok(fits, tab + " at " + width);
        }
      }
    } finally { await page.close(); }
  });
}
test('review package UI binds supplemental evidence, verifies archives and blocks modified content',{skip:!chrome},async()=>{
 const page=await openPage({width:1280,height:900,lang:'en'});
 try{
  await page.eval(async()=>{
   const {S}=await import('/js/state.js'),{makeSpec}=await import('/js/cabinet.js'),{openNest}=await import('/js/ui_nest.js');
   const item={id:'handoff-cabinet',type:'cabsys',x:0,y:0,w:80,h:160,d:60,rot:0,cab:makeSpec('w_classic',80,160,60)};
   window.handoffTest={item};S.items=[item];openNest(item);
  });
  await page.waitUntil(()=>!!document.getElementById('nzProductionPackageExport'),{what:'review package controls'});
  const exported=await page.eval(async()=>{
   document.getElementById('nzProductionCoverageRefresh').click();const coverage=document.getElementById('nzProductionCoverageRows').textContent;
   document.getElementById('nzProductionSnapshot').click();
   const original=URL.createObjectURL,click=HTMLAnchorElement.prototype.click,blobs=[],names=[];
   URL.createObjectURL=blob=>{blobs.push(blob);return 'blob:handoff-test';};HTMLAnchorElement.prototype.click=function(){names.push(this.download);};
   try{document.getElementById('nzProductionPackageExport').click();document.getElementById('nzProductionPackageDocument').click();const contents=await Promise.all(blobs.map(blob=>blob.text()));window.handoffTest.package=JSON.parse(contents[0].replace(/^\uFEFF/,''));return {coverage,names,contents,status:document.getElementById('nzProductionPackageStatus').textContent};}
   finally{URL.createObjectURL=original;HTMLAnchorElement.prototype.click=click;}
  });
  assert.match(exported.coverage,/Missing|Generic \/ partial/);assert.equal(exported.names[0],'cabinet-review-package-handoff-cabinet.json');assert.equal(exported.names.length,2);assert.match(exported.status,/integrity checked/);
  const archive=JSON.parse(exported.contents[0].replace(/^\uFEFF/,''));assert.equal(archive.machineReady,false);assert.equal(archive.supplemental.standardsContext.market,'international');assert.ok(archive.coverage.parts.length>0);
  const importArchive=async(tampered)=>{
   await page.eval(({tampered})=>{
    const value=JSON.parse(JSON.stringify(window.handoffTest.package));if(tampered)value.files[0].content+='tampered';
    const data=new DataTransfer();data.items.add(new File([JSON.stringify(value)],'review.json',{type:'application/json'}));
    const input=document.getElementById('nzProductionPackageImport');input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));
   },{tampered});
   await page.waitUntil(()=>document.getElementById('nzProductionPackageImport').files.length===0,{what:'package verification'});
   return page.eval(()=>({status:document.getElementById('nzProductionPackageStatus').textContent,count:document.getElementById('nzProductionPackageFiles').options.length}));
  };
  const checked=await importArchive(false);assert.match(checked.status,/integrity checked/);assert.ok(checked.count>0);
  const rejected=await importArchive(true);assert.equal(rejected.count,0);assert.doesNotMatch(rejected.status,/integrity checked/);
  const stale=await page.eval(()=>{
   window.handoffTest.item.w+=10;document.getElementById('nzProductionPackageExport').click();return document.getElementById('nzProductionStatus').textContent;
  });assert.match(stale,/design changed/);
 }finally{await page.close();}
});
