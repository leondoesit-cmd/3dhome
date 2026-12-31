import test from "node:test";
import assert from "node:assert/strict";
import { setLang } from "../js/i18n.js";
import { featureSpec } from "../js/core/feature_catalog.js";
import { featureTreeContext } from "../js/core/feature_browse.js";
import { hebrewText, hebrewTreeName } from "../js/modeler/hebrew_texts.js";
import { buildTreeModel, flattenTree } from "../js/core/tree_model.js";
import { createPartDocument, ensureParametricDocument } from "../js/core/parametric_document.js";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";

const nothing = new Proxy(function () {}, { get: (o, k) => k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === "forEach" ? () => {} : nothing, set: () => true, apply: () => nothing });
globalThis.document ??= nothing;
const cut = featureSpec("extrudeCut");

test("a step the app named is shown in Hebrew, a name the user typed stays", async () => {
  await setLang("he");
  assert.equal(hebrewTreeName(cut.label + " 2", cut, "חיתוך"), "חיתוך 2");
  assert.equal(hebrewTreeName("Extrude Cut for the pin", cut, "חיתוך"), "Extrude Cut for the pin");
  const feature = { type: "extrudeCut", params: { endCondition: "through-all", depth: 3 } };
  assert.equal(featureTreeContext(feature, {}, String, () => "חיתוך", hebrewText), "חיתוך · לכל העובי");
  await setLang("en");
  assert.equal(hebrewTreeName(cut.label + " 2", cut, "Cut"), cut.label + " 2");
});

test("a name the user typed is kept word for word, even when it looks like the app's own", () => {
  const feature = (id) => ({ id, type: "extrudeCut", name: cut.label + " 2", inputs: [], params: { depth: 3 } });
  const def = createPartDocument({ id: "p", features: [feature("a"), feature("b")] });
  def.features[0].nameTyped = true;
  const reopened = ensureParametricDocument(JSON.parse(JSON.stringify(def)));
  const rows = flattenTree(buildTreeModel(reopened, { authoringSystem: "parametric-v1" }).nodes).map((row) => row.node || row);
  const row = (id) => rows.find((item) => item.kind === "feature" && item.targetId === id);
  assert.equal(row("a").nameTyped, true);
  assert.equal(row("b").nameTyped, false);
  const [source] = modelerFunctionTexts(["treeDeps"]);
  const names = Function("el", "btn", "cadIcon", "namedButton", "t", "currentRollbackBar", "hebrewTreeName", "featureSpec", "featureTypeLabel",
    source + "; return treeDeps().nameOf")(null, null, null, null, null, null, () => "translated", featureSpec, String);
  assert.equal(names(row("a")), cut.label + " 2");
  assert.equal(names(row("b")), "translated");
});
