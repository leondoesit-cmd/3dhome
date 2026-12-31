import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";
import { synthPdf } from "../tools/plan_synth_pdf.mjs";

const options = { skip: !await findChrome(), timeout: 120000 };
const pdf = Buffer.from(synthPdf(4, { style: "poche" }).pdf).toString("base64");

async function openImportFixture(t) {
  const page = await openPage({ width: 1160, height: 820 });
  t.after(() => page.close());
  // Exercise the supported offline recognition path without running the optional
  // window-classification models. Wall recognition and application are real.
  await page.send("Network.enable");
  await page.send("Network.setBlockedURLs", { urls: ["*/models/*/config.json"] });
  await page.eval(async data => {
    const { applyData } = await import("/js/ui.js");
    const { importPdfPlanFile } = await import("/js/ui_pdf_plan_import.js");
    const { S } = await import("/js/state.js");
    const floors = await import("/js/floors.js");
    const scene = { nodes: [], walls: [], openings: [], items: [], idc: 20 };
    const chair = { id: 12, type: "chair", x: 50, z: 50, h: 80, w: 45, d: 45, rot: 0 };
    const note = { id: 13, kind: "text", x: 40, z: 40, text: "Keep me" };
    await applyData({ ...scene, items: [chair], annotations: [note], workspace: {
      id: "pdf-flow", documentKey: "pdf-flow-doc", activeFloor: "source",
      floors: [{ id: "source", name: "Source", elevation: 0, scene },
        { id: "upstairs", name: "Upstairs", elevation: 300,
          scene: { ...scene, items: [{ ...chair, id: 14 }] } }],
    } });
    const file = new File([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], "floor.pdf",
      { type: "application/pdf" });
    window.pdfFixture = { S, floors, file, importPdfPlanFile };
  }, pdf);
  return page;
}

test("PDF adds walls alongside existing items and notes and undoes in one step", options, async t => {
  const page = await openImportFixture(t);
  const result = await page.evalWithTimeout(80000, async () => {
    const { S, file, importPdfPlanFile } = window.pdfFixture;
    const snapshot = () => [S.walls.length, S.items.map(it => it.id), S.annotations.map(a => a.text)];
    const before = snapshot();
    await importPdfPlanFile(file);
    const after = snapshot();
    (await import("/js/history.js")).undo();
    return { before, after, restored: snapshot() };
  });
  assert.deepEqual(result.before, [0, [12], ["Keep me"]]);
  assert.ok(result.after[0] > 0, "the PDF contains recognized walls");
  assert.deepEqual(result.after.slice(1), result.before.slice(1));
  assert.deepEqual(result.restored, result.before);
});

test("delayed PDF completes on its original storey while edits continue upstairs", options, async t => {
  const page = await openImportFixture(t);
  const result = await page.evalWithTimeout(80000, async () => {
    const { S, floors, file, importPdfPlanFile } = window.pdfFixture;
    let release, signalRead;
    const reading = new Promise(resolve => { signalRead = resolve; });
    const resume = new Promise(resolve => { release = resolve; });
    const read = file.arrayBuffer.bind(file);
    file.arrayBuffer = async () => { signalRead(); await resume; return read(); };
    const pending = importPdfPlanFile(file);
    await reading;
    await floors.switchFloorAndWait("upstairs");
    S.items[0].x = 275;
    release();
    await pending;
    const upstairs = [S.workspace.activeFloor, S.walls.length, S.items[0]?.id, S.items[0]?.x];
    await floors.switchFloorAndWait("source");
    return { upstairs, source: [S.walls.length, S.items[0]?.id, S.annotations[0]?.text] };
  });
  assert.deepEqual(result.upstairs, ["upstairs", 0, 14, 275]);
  assert.ok(result.source[0] > 0);
  assert.deepEqual(result.source.slice(1), [12, "Keep me"]);
});

test("changing projects while the PDF is read leaves the replacement plan untouched", options, async t => {
  const page = await openImportFixture(t);
  const result = await page.eval(async () => {
    const { S, file, importPdfPlanFile } = window.pdfFixture;
    const { applyData } = await import("/js/ui.js");
    const read = file.arrayBuffer.bind(file);
    file.arrayBuffer = async () => {
      // Simulate loading another project with a floor bearing the same id.
      await applyData({ nodes: [], walls: [], items: [], workspace: {
        id: "replacement", documentKey: "other-project", activeFloor: "source", floors: [],
      } });
      return read();
    };
    await importPdfPlanFile(file);
    return { project: S.workspace.documentKey, wallCount: S.walls.length };
  });
  assert.deepEqual(result, { project: "other-project", wallCount: 0 });
});
