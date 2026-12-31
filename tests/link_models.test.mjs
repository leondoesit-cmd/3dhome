import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linkModels } from "../tools/link_models.mjs";
import { safeStaticFile } from "../server/security.mjs";

test("linked models are served by the relay, a folder link is not", async t => {
  const base = mkdtempSync(join(tmpdir(), "models-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const from = join(base, "source"), app = join(base, "app"), to = join(app, "models");
  mkdirSync(join(from, "assistant"), { recursive: true });
  mkdirSync(to, { recursive: true });
  writeFileSync(join(from, "assistant", "model.json"), "{}");
  const allow = { files: new Set(), dirs: new Set(["models"]) }, url = "/models/assistant/model.json";

  symlinkSync(join(from, "assistant"), join(to, "assistant"), "junction");
  assert.equal(await safeStaticFile(app, url, { allow }), null);
  assert.equal(linkModels(from, to, { names: ["assistant"] }).blocked.length, 1);

  rmSync(join(to, "assistant"), { force: true, recursive: false });
  assert.deepEqual(linkModels(from, to, { names: ["assistant", "none"] }), { linked: 1, kept: 0, missing: ["none"], blocked: [] });
  assert.ok(await safeStaticFile(app, url, { allow }));
  assert.equal(linkModels(from, to, { names: ["assistant"] }).kept, 1);
  assert.equal(readFileSync(join(from, "assistant", "model.json"), "utf8"), "{}", "the source is untouched");
});
