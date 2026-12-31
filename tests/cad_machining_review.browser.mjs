import test from "node:test";
import assert from "node:assert/strict";
import {openPage, findChrome} from "../tools/browser_harness.mjs";
import {createFeatureDefinition, createSketchDefinition} from "../js/core/parametric_document.js";
import {designTablePart} from "./helpers/design_table_part.mjs";

test("tolerance and cutter commands read model dimensions in mm and select the limiting hole",
  await findChrome() ? {timeout: 90000} : {skip: "Chrome unavailable"}, async () => {
    const doc = designTablePart();
    const sketch = createSketchDefinition(doc, {id:"position", referenceId:"plane:top", offset:2,
      points:[{id:"c",x:0,y:0,fixed:true}], entities:[{id:"circle",type:"circle",c:"c",r:.4}]});
    createFeatureDefinition(doc, "hole", {id:"bore", name:"Blind bore", inputs:["boss"],
      references:{sketches:[sketch.id],features:["boss"]}, params:{sketchId:sketch.id, profileEntityIds:["circle"],
        diameterMm:8, depthMm:10, drillPointAngle:180, endCondition:"blind", direction:"reverse"}});
    const page = await openPage({width:1400,height:960,lang:"en"});
    try {
      await page.waitForBoot();
      await page.eval(async part => (await import("/js/modeler.js")).openModeler(null,part,null), doc);
      await page.eval(() => window.__modelerRunCommand("tolerancestack"));
      await page.waitUntil(() => !!document.querySelector("[data-tolerance-stack-result]"), {what:"the tolerance card"});
      const chain = await page.eval(() => {
        const panel = document.querySelector("#mdEvalBody");
        const set = (control,value,event="input") => {
          control.value=value; control.dispatchEvent(new Event(event,{bubbles:true}));
        };
        const choose = (row, name) => {
          const select = row.querySelector("select");
          const option = Array.from(select.options).find(item => item.textContent.includes(name));
          set(select,option.value,"change");
        };
        Array.from(panel.querySelectorAll("button")).find(button => button.textContent.includes("Add model dimension")).click();
        const [pin,depth] = panel.querySelectorAll("fieldset");
        choose(pin,"PinDiameter"); choose(depth,"Boss · depth");
        set(depth.querySelectorAll("select")[1],"-1");
        set(pin.querySelectorAll("input")[0],"-.2"); set(pin.querySelectorAll("input")[1],".2");
        set(depth.querySelectorAll("input")[0],"-.15"); set(depth.querySelectorAll("input")[1],".15");
        const minimum = panel.querySelector("input"), result=panel.querySelector("[data-tolerance-stack-result]");
        const statuses = [9,10,11].map(required => {set(minimum,required);return result.dataset.fit;});
        return {statuses,text:result.textContent};
      });
      assert.deepEqual(chain.statuses, ["fits","at-risk","impossible"]);
      assert.match(chain.text,/9\.65 mm.*10\.35 mm/);
      await page.eval(() => window.__modelerRunCommand("cutterreach"));
      await page.waitUntil(() => !!document.querySelector('[data-cutter-feature="bore"]'), {what:"the bore tooling result"});
      const cutter = await page.eval(async () => {
        const panel=document.querySelector("#mdEvalBody"), flute=panel.querySelectorAll("input")[1];
        const bore=()=>panel.querySelector('[data-cutter-feature="bore"]');
        const before=bore().dataset.status;
        flute.value="7"; flute.dispatchEvent(new Event("input",{bubbles:true}));
        const after=bore().dataset.status, report=bore().textContent;
        bore().querySelector("button").click();
        return {before,after,report,selected:(await import("/js/modeler.js")).E.authoring.featureSelection};
      });
      assert.equal(cutter.before,"reachable"); assert.equal(cutter.after,"unreachable");
      assert.match(cutter.report,/Depth 10 mm.*flute 7 mm/); assert.deepEqual(cutter.selected,["bore"]);
    } finally { await page.close(); }
  });
