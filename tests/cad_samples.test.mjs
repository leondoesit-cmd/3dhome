/* The CAD editor's welcome-screen samples (js/core/cad_samples.js): each
   shipped document must rebuild through the same Node OpenCascade path the
   planchard tests use, be served by the relay, and open as a fresh copy that
   cannot replace a saved model. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CAD_SAMPLES, CAD_SAMPLE_DIR, CAD_SAMPLE_TEXT, cadSampleDocument,
  cadSampleDocumentUrl, cadSampleThumbUrl, shippedCadSample,
} from "../js/core/cad_samples.js";
import { compileKernelFeatureTree } from "../js/core/kernel_feature_adapter.js";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { validateBrepForExport } from "../js/cad_kernel.js";
import { rebuildParametricDocument } from "../js/core/parametric_rebuild.js";
import { ensureParametricDocument } from "../js/core/parametric_document.js";
import { sampleBodies } from "../js/core/sample_bodies.js";
import { partBounds } from "../js/modeler_part_geometry.js";
import { decodePNG } from "../tools/png.mjs";
import { CAD_SAMPLE_FIXTURES } from "../tools/cad_samples_build.mjs";

const root = new URL("../", import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));

for (const sample of CAD_SAMPLES) {
  test(`sample ${sample.id} rebuilds without kernel errors`, async () => {
    const shipped = readJson(cadSampleDocumentUrl(sample));
    const compiled = compileKernelFeatureTree(shipped);
    assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
    const run = await regenerateFeatures({ ...compiled.document, features: compiled.features });
    try {
      assert.equal(run.ok, true, JSON.stringify(run.issues));
      assert.deepEqual(run.issues.filter((issue) => issue.severity === "error"), []);
      assert.ok(run.finalShape, "the history ends in a solid");
      assert.equal((await validateBrepForExport(run.finalShape)).valid, true);
    } finally { releaseRegeneration(run); }
  });

  /* What the editor itself runs on open (openModeler -> rebuildParametricDocument):
     the Planchard BULB passes the kernel above yet fails here, its Dome face
     reference unresolved, so a sample must pass both. */
  test(`sample ${sample.id} opens without editor rebuild errors`, () => {
    const document = ensureParametricDocument(cadSampleDocument(readJson(cadSampleDocumentUrl(sample)), sample, { lang: "en", key: "cm_sample_test" }));
    const run = rebuildParametricDocument(document, {});
    assert.equal(run.ok, true, JSON.stringify(run.issues));
    assert.deepEqual(run.issues.filter((issue) => issue.severity === "error"), []);
    assert.equal(run.bodies.length, 1);
  });
}

/* An empty document.parts drew nothing: the history rebuilt, the view stayed
   empty and Rebuild asked for a part. */
test("each sample opens with the one body its features act on", () => {
  const records = (body) => [...(body.merges3d || []), ...(body.cuts3d || []), ...(body.exactOperations || [])].map((item) => item.featureId || item.id);
  for (const sample of CAD_SAMPLES) {
    const document = cadSampleDocument(readJson(cadSampleDocumentUrl(sample)), sample, { lang: "en", key: "k" });
    const before = JSON.stringify(document), bodies = sampleBodies(document);
    assert.equal(JSON.stringify(document), before, sample.id + ": the document is not changed");
    assert.equal(bodies.length, 1, sample.id);
    assert.equal(bodies[0].featureId, document.features[0].id);
    assert.deepEqual([...new Set(records(bodies[0]))], document.features.slice(1).map((feature) => feature.id), sample.id);
    if (bodies[0].kind === "ext") assert.ok(Object.values(partBounds(bodies[0])).every(Number.isFinite), sample.id);
  }
});

test("each sample ships its tutorial fixture's design intent and a thumbnail", () => {
  assert.ok(CAD_SAMPLES.length >= 3);
  assert.equal(new Set(CAD_SAMPLES.map((s) => s.id)).size, CAD_SAMPLES.length);
  for (const sample of CAD_SAMPLES) {
    const fixture = readJson("tests/fixtures/" + CAD_SAMPLE_FIXTURES[sample.id]);
    assert.deepEqual(readJson(cadSampleDocumentUrl(sample)), shippedCadSample(fixture), sample.id + " is out of date: node tools/cad_samples_build.mjs");
    const png = decodePNG(readFileSync(new URL(cadSampleThumbUrl(sample), root)));
    assert.deepEqual([png.width, png.height], [176, 124]);
    let opaque = 0;
    for (let i = 3; i < png.data.length; i += 4) if (png.data[i] > 200) opaque++;
    assert.ok(opaque > 400, sample.id + " thumbnail shows the part");
    for (const pair of [sample.title, sample.desc]) assert.ok(pair.length === 2 && pair.every((s) => typeof s === "string" && s.trim()));
  }
  for (const pair of Object.values(CAD_SAMPLE_TEXT)) assert.ok(pair.length === 2 && pair.every((s) => s.trim()));
});

test("samples are served by the relay and precached for offline use", () => {
  const { dirs } = readJson("server/public_paths.json");
  assert.ok(dirs.includes(CAD_SAMPLE_DIR.split("/")[0]));
  const assets = new Set(readJson("survey-assets.json").assets);
  for (const sample of CAD_SAMPLES) for (const url of [cadSampleDocumentUrl(sample), cadSampleThumbUrl(sample)])
    assert.ok(assets.has("/" + url), url + " missing from survey-assets.json");
});

test("opening a sample yields a fresh, named copy that cannot replace a saved model", () => {
  const sample = CAD_SAMPLES[0];
  const source = readJson("tests/fixtures/" + CAD_SAMPLE_FIXTURES[sample.id]);
  const shipped = { ...shippedCadSample(source), key: "cm_saved", id: "cm_saved", definitionId: "cm_saved", parts: [{ id: "stale" }] };
  const before = JSON.stringify(shipped);
  const english = cadSampleDocument(shipped, sample, { lang: "en", key: "cm_fresh" });
  assert.equal(JSON.stringify(shipped), before, "the shipped document is not mutated");
  assert.equal(english.key, "cm_fresh");
  assert.equal(english.id, undefined);
  assert.equal(english.definitionId, undefined);
  assert.deepEqual(english.parts, []);
  assert.equal(english.name, sample.title[1] + " (sample)");
  assert.equal(english.features.length, shipped.features.length);
  const hebrew = cadSampleDocument(shipped, sample, { lang: "he" });
  assert.match(hebrew.key, /^cm_[0-9a-z]+$/);
  assert.notEqual(hebrew.key, "cm_saved");
  assert.ok(hebrew.name.startsWith(sample.title[0]));
  assert.throws(() => cadSampleDocument({ sketches: [], features: [] }, sample, {}), /no feature history/);
});
