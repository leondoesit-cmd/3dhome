// The model import dialog's two previews sit above a form. The app's global
// canvas rule is height: 100%, which stretched them over their own captions.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the import previews keep their own shape under the global canvas rule", () => {
  const css = readFileSync(new URL("../css/feature_model_tools.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = /\.mi-canvas\s*\{([^}]*)\}/.exec(css)?.[1] || "";
  assert.match(rule, /(^|;)\s*height:\s*auto\s*(;|$)/);
});
