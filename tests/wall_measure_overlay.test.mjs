import { sourceFunctionText } from "./helpers/source_function.mjs";
import test from "node:test";
import { moduleSource } from "./helpers/module_source.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripComments } from "./source.mjs";

const planSource = moduleSource("js/plan2d.js");
const interactionSource = moduleSource("js/interaction.js");
const measureSource = await readFile(new URL("../js/measure.js", import.meta.url), "utf8");
const cadHudSource = await readFile(new URL("../js/cad_hud.js", import.meta.url), "utf8");

test("the wall tool tracks a live preview point before the first click", () => {
  /* Read as code: this used to require the sentence "The four-way overlay" to
     sit between the two, so rewording a comment failed a test about a call. */
  assert.match(
    stripComments(interactionSource),
    /if \(editable && S\.tool === "wall"\) \{[\s\S]*?snapPoint\(px, pz, null\)/,
  );
  assert.match(interactionSource, /S\.tool === "arcwall"\) \{\s*var ap = snapPoint\(px, pz, null\)/);
  assert.match(interactionSource, /S\.tool === "rect" \|\| S\.tool === "slabvoid"\)\) \{\s*var rrp = snapPoint\(px, pz, null\)/);
});

test("the plan overlay measures from the wall-tool cursor even before drawing", () => {
  const overlay = sourceFunctionText(planSource, "drawMeasureOverlay");
  assert.match(
    overlay,
    /\(S\.tool === "wall" \|\| S\.tool === "arcwall" \|\| S\.tool === "rect" \|\| S\.tool === "slabvoid"\) && liveDraftPoint\(\)/,
  );
  assert.match(sourceFunctionText(planSource, "liveDraftPoint"), /return S\.previewPt;/);
  assert.doesNotMatch(overlay, /S\.drawing && S\.previewPt/);
  assert.match(planSource, /function drawLiveMeasureCross\(/);
  assert.match(
    planSource,
    /target: drafting && target === "nearest" \? "both" : target/,
  );
});

test("measure4 can report the nearest wall and the nearest item on the same ray", () => {
  assert.match(measureSource, /var both = target === "both"/);
  assert.match(measureSource, /pushHit\(wallT, "wall"\)/);
  assert.match(measureSource, /pushHit\(itemT, "item"\)/);
  assert.match(planSource, /r\.kind === "item"/);
});

test("the CAD snap readout is live while the wall tool is armed", () => {
  assert.match(
    cadHudSource,
    /live = S\.tool === "wall" \|\| S\.tool === "arcwall" \|\| S\.tool === "rect"/,
  );
});
