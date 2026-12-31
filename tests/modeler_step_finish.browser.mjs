import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

const file = "3HOLES-9.1-browser-2026-09-28.step";
test("Open a STEP plate, round its front face and export a binary STL", {
  skip: !await findChrome(), timeout: 180000
}, async t => {
  const bytes = await readFile(new URL("../artifacts/planchard/" + file, import.meta.url));
  const page = await openPage({width:1280, height:800, lang:"en", mobile:false, touch:false});
  t.after(() => page.close());
  await page.waitForBoot();
  await page.eval(() => document.getElementById("openModelerTop").click());
  await page.waitUntil(() => {
    const welcome = document.querySelector("#mdWelcome");
    if (welcome && !welcome.hidden && getComputedStyle(welcome).display !== "none") {
      welcome.querySelector('[data-welcome-start="continue"],.md-welcome-close')?.click();
      return false;
    }
    return !!window.cadOpenFeatureForm && !!document.querySelector("#mdQuickSettings");
  });
  const opened = await page.evalWithTimeout(60000, async (name, data) => {
    const {E} = await import("./js/modeler.js");
    const {openModelFile} = await import("./js/modeler/open_file.js");
    E.def.context.units.length = "mm";
    await openModelFile(new File([new Uint8Array(data)],name));
    const message = document.querySelector("#mdHint").textContent;
    const part = E.def.parts[0];
    if (!part) return {message};
    const front = part.meshData.topology.filter(ref => ref.kind === "face" && ref.descriptor.surface === "plane")
      .sort((a,b) => b.descriptor.measure - a.descriptor.measure)[0];
    window.cadSelectTopologyById(front.persistentId);
    window.cadOpenFeatureForm("fillet");
    return {message, unit:E.def.context.units.length, edges:E.topologySelection.length,
      radius:window.cadFinishPreviewSnapshot().params.radius,
      picker:[...document.querySelectorAll("#mdQuickSettings .md-quick-field")].some(row=>row.textContent.includes("Target body")),
      endRadius:[...document.querySelectorAll("#mdQuickSettings .md-quick-field")].find(row=>row.textContent.includes("End radius"))?.hidden};
  },file,Array.from(bytes));
  assert.match(opened.message,/38\.1 × 12\.7 × 2\.3 mm/);
  assert.equal(opened.unit,"mm");
  assert.equal(opened.edges,7);
  assert.equal(opened.radius,.05);
  assert.equal(opened.picker,false);
  assert.equal(opened.endRadius,true);
  await page.waitUntil(() => ["exact","error"].includes(window.cadFinishPreviewSnapshot().badge?.state),
    {timeout:60000,what:"the exact fillet preview"});
  const badge=await page.eval(() => window.cadFinishPreviewSnapshot().badge);
  assert.equal(badge.state,"exact",badge.text);
  await page.eval(() => document.querySelector("#mdQuickSettings .md-quick-apply").click());
  await page.waitUntil(async () => {
    const {E}=await import("./js/modeler.js");
    return !E.authoring.featureType && !E.exactRestoring;
  }, {timeout:60000,what:"fillet recovery"});
  assert.deepEqual(await page.eval(() => window.cadFeatureTreeSnapshot().map(f=>f.type)),["import","fillet"]);
  const restored=await page.evalWithTimeout(60000,async()=>{
    const {E,H,openModeler}=await import("./js/modeler.js");
    const {saveModel}=await import("./js/modeler/document_io.js");
    const {loadLib}=await import("./js/modeler/library_store.js");
    H.undo();
    const undo=E.def.features.map(f=>f.type);
    H.redo();
    const redo=E.def.features.map(f=>f.type);
    await saveModel();
    const saved=loadLib().find(item=>item.key===E.def.key);
    if(!saved)return {undo,redo,error:document.querySelector("#mdHint").textContent};
    await openModeler(null,structuredClone(saved),null,true);
    return {undo,redo,reopened:E.def.features.map(f=>f.type),unit:E.def.context.units.length};
  });
  assert.deepEqual(restored,{undo:["import"],redo:["import","fillet"],reopened:["import","fillet"],unit:"mm"});
  await page.waitUntil(async()=>!(await import("./js/modeler.js")).E.exactRestoring,
    {timeout:60000,what:"restoring the saved plate"});
  await page.eval(async () => {
    const {runCommand}=await import("./js/modeler/part_commands.js");
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){
      if(!this.download.endsWith(".stl")) return click.call(this);
      fetch(this.href).then(r=>r.arrayBuffer()).then(buffer=>{
        window.plateStl={length:buffer.byteLength,triangles:new DataView(buffer).getUint32(80,true)};
      });
    };
    runCommand("stlout");
    const form=document.querySelector("#mdQuickSettings");
    const apply=form.querySelector(".md-quick-apply");
    window.exportDetails={label:apply.textContent.trim(),summary:form.querySelector("small").textContent,
      more:form.querySelector("details:last-of-type").open};
    apply.click();
  });
  const details=await page.eval(()=>window.exportDetails);
  assert.equal(details.label,"Export STL");
  assert.match(details.summary,/\.stl .* mm/);
  assert.equal(details.more,false);
  await page.waitUntil(()=>!!window.plateStl,{timeout:60000,what:"the STL download"});
  const stl=await page.eval(()=>window.plateStl);
  assert.ok(stl.triangles>0);
  assert.equal(stl.length,84+50*stl.triangles);
});
