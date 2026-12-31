/* The CAD editor welcome screen's Samples row in a real page: a sample card
   never replaces unsaved work the user chose to keep, and once accepted it
   opens as a fresh, unsaved document that rebuilds into a solid.

   Skips itself when Chrome is absent — set CHROME_PATH to point at a binary. */
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";

const chrome = await findChrome();
const opts = chrome ? {} : { skip: "no Chrome found (set CHROME_PATH)" };
const NO_GL = /getSupportedExtensions|WebGL|WebGPU|GPUAdapter|three\.webgpu|GPU backend|3D backend/i;
let page = null;

test.after(async () => { if (page) await page.close(); });

async function showWelcome() {
  await page.eval(async () => {
    const { openWelcome } = await import("/js/modeler/welcome_coach.js");
    openWelcome();
  });
  await page.waitUntil(() => document.querySelectorAll('#mdWelcomeSamples [data-welcome-sample]').length > 0,
    { what: "the welcome screen's sample cards" });
}

test("a welcome sample opens as a fresh document and never replaces kept work", opts, async () => {
  page = await openPage({ width: 1280, height: 800, lang: "en", mobile: false, touch: false });
  page.consoleErrors.length = 0;
  await page.eval(async () => {
    const { openModeler } = await import("/js/modeler.js");
    openModeler();
  });
  await page.waitUntil(() => {
    const el = document.getElementById("modeler");
    return !!el && getComputedStyle(el).display !== "none";
  }, { what: "the model editor to open" });
  await showWelcome();
  const cards = await page.eval(() => [...document.querySelectorAll("#mdWelcomeSamples [data-welcome-sample]")].map((tile) => ({
    id: tile.dataset.welcomeSample,
    title: tile.querySelector("b")?.textContent,
    thumb: tile.querySelector("img")?.getAttribute("src"),
  })));
  assert.ok(cards.length >= 3, "the Samples row lists the shipped samples");
  assert.ok(cards.every((card) => card.title && /^assets\/cad-samples\/.+\.png$/.test(card.thumb)));
  await page.waitUntil(() => [...document.querySelectorAll("#mdWelcomeSamples img")].every((img) => img.complete && img.naturalWidth > 0),
    { what: "the sample thumbnails to load" });

  // Unsaved work: the card asks first, and "keep editing" keeps it.
  const before = await page.eval(async () => {
    const { E } = await import("/js/modeler.js");
    const { pushUndo } = await import("/js/modeler/document_history.js");
    const { loadLib } = await import("/js/modeler/library_store.js");
    E.def.name = "My unsaved part";
    pushUndo("rename");
    return { key: E.def.key, libraryCount: loadLib().length };
  });
  await page.eval(() => document.querySelector('[data-welcome-sample="soap-case"]').click());
  await page.waitUntil(() => !!document.querySelector('#mdDecision [data-decision="cancel"]'), { what: "the discard question" });
  await page.eval(() => document.querySelector('#mdDecision [data-decision="cancel"]').click());
  const kept = await page.eval(async () => {
    const { E } = await import("/js/modeler.js");
    return { key: E.def.key, name: E.def.name };
  });
  assert.deepEqual(kept, { key: before.key, name: "My unsaved part" });

  // Accepted: the sample is the open document, under a new key, unsaved.
  await showWelcome();
  await page.eval(() => document.querySelector('[data-welcome-sample="soap-case"]').click());
  await page.waitUntil(() => !!document.querySelector('#mdDecision [data-decision="accept"]'), { what: "the discard question" });
  await page.eval(() => document.querySelector('#mdDecision [data-decision="accept"]').click());
  await page.waitUntil(async () => {
    const { E } = await import("/js/modeler.js");
    return E.def && E.def.name === "Soap case (sample)";
  }, { what: "the sample to open" });
  await page.waitUntil(async () => {
    const { E } = await import("/js/modeler.js");
    return !!E.coreRun && E.coreRun.ok && E.coreRun.bodies.length === 1;
  }, { ms: 60000, what: "the sample to rebuild into a solid" });
  const opened = await page.eval(async () => {
    const { E } = await import("/js/modeler.js");
    const { hasResidentEdits } = await import("/js/modeler/document_history.js");
    const { loadLib } = await import("/js/modeler/library_store.js");
    return {
      key: E.def.key,
      features: E.def.features.map((feature) => feature.type),
      welcomeHidden: document.getElementById("mdWelcome").hidden,
      dirty: hasResidentEdits(),
      libraryCount: loadLib().length,
      errors: (E.coreRun?.issues || []).filter((issue) => issue.severity === "error"),
      bodies: document.querySelector('[data-node-id="section:bodies"] .md-tree-name')?.textContent,
    };
  });
  assert.notEqual(opened.key, before.key);
  assert.deepEqual(opened.features, ["extrude", "fillet", "shell"]);
  assert.equal(opened.welcomeHidden, true);
  assert.equal(opened.dirty, false, "a freshly opened sample has nothing to save yet");
  assert.equal(opened.libraryCount, before.libraryCount, "opening a sample saves nothing over the library");
  assert.deepEqual(opened.errors, []);
  await page.waitUntil(async () => {
    const { E } = await import("/js/modeler.js");
    return E.def.parts.length === 1 && (E.def.parts[0].meshData?.positions || []).length > 0;
  }, { ms: 60000, what: "the sample's exact body to be drawn" });
  assert.match(opened.bodies || "", /\(1\)$/, "the feature tree lists the rebuilt solid body");
  assert.deepEqual(page.consoleErrors.filter((line) => !NO_GL.test(line)), []);
});
