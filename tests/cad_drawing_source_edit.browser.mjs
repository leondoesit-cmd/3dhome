import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";
import { designTablePart } from "./helpers/design_table_part.mjs";

test("editing an inserted drawing dimension previews, cancels, rebuilds and undoes on the source part",
  await findChrome() ? { timeout: 180000 } : { skip: "Chrome unavailable" }, async () => {
    const page = await openPage({ width: 1400, height: 950, lang: "en" });
    try {
      await page.waitForBoot();
      await page.eval(async doc => {
        const { openModeler } = await import("/js/modeler.js");
        openModeler(null, doc, null);
      }, designTablePart());
      await page.waitUntil(() => window.cadLiveEditSnapshot?.().bodies?.[0]?.triangles > 0,
        { ms: 60000, what: "the pin to rebuild" });
      await page.eval(() => document.querySelector('#mdModes [data-mode="drawing"]').click());
      await page.waitUntil(() => window.cadDrawingSheet?.scene().topologyIndex?.size > 0,
        { ms: 60000, what: "the drawing to acquire the pin topology" });
      const ownerKey = "sketch:profile:constraint:3";
      const id = await page.eval(async key => {
        document.querySelector("#mdSheetModelItems").click();
        const { E } = await import("/js/modeler.js");
        return E.def.drawing.dims.find(dim => dim.modelItem === key)?.id;
      }, ownerKey);
      assert.ok(id, "Insert Model Items should attach the diameter to its sketch constraint");

      async function openDimensionEditor() {
        return page.eval(dimId => {
          window.cadDrawingSheet.select({ kind: "dim", id: dimId });
          const button = document.querySelector("#mdSheetDrivingDimension");
          if (!button || button.disabled) throw new Error("The linked model dimension is unavailable");
          button.click();
        }, id);
      }
      async function typeValue(value) {
        return page.eval(text => {
          const field = document.querySelector("#mdQuickSettings input:not([type=hidden])");
          if (!field) throw new Error("The model dimension field did not open");
          field.value = text;
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }, value);
      }
      async function sourceValue() {
        return page.eval(async () => {
          const { E } = await import("/js/modeler.js");
          return E.def.sketches.find(sketch => sketch.id === "profile").constraints.find(c => c.id === 3).value;
        });
      }

      async function previewEdit() {
        await openDimensionEditor();
        await typeValue("50 mm");
        await page.eval(() => document.querySelector("#mdQuickSettings .md-quick-apply").click());
        await page.waitUntil(() => document.querySelector("#mdReport:not([hidden]) #mdPickList")?.textContent.includes("Apply model edit"),
          { what: "the change preview to be available" });
        assert.match(await page.eval(() => document.querySelector("#mdPickList").textContent), /Boss/);
      }
      await previewEdit();
      assert.equal(await sourceValue(), 4, "preview must preserve the live 40 mm constraint");
      await page.eval(() => document.querySelector("#mdReport [data-report-close]").click());
      assert.equal(await sourceValue(), 4, "cancel should preserve the original diameter");
      await previewEdit();
      await page.eval(() => document.querySelector("#mdPickList button").click());
      await page.waitUntil(() => Math.abs(window.cadLiveEditSnapshot().bodies[0]?.bounds?.x1 - 2.5) < .02,
        { ms: 60000, what: "the solid to grow to 50 mm diameter" });
      assert.equal(await sourceValue(), 5);
      const diameterLabel = () => page.eval(dimId =>
        window.cadDrawingSheet.scene().items.find(item => item.type === "text" && item.dimId === dimId)?.text, id);
      assert.match(await diameterLabel(), /50/);
      await page.eval(() => document.querySelector("#mdUndo").click());
      await page.waitUntil(() => Math.abs(window.cadLiveEditSnapshot().bodies[0]?.bounds?.x1 - 2) < .02,
        { ms: 60000, what: "Undo to restore the original solid" });
      assert.equal(await sourceValue(), 4);
      assert.match(await diameterLabel(), /40/);
    } finally {
      await page.close();
    }
  });
