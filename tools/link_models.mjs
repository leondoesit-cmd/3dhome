#!/usr/bin/env node
/* Put the browser models (not in git) into this checkout.
     node tools/link_models.mjs <other checkout>/models [--dry]
   Hard links: the files are really here, so `npm start` serves them, and they
   take no extra disk space. A symbolic link or junction does NOT work: the
   relay refuses files whose real place is outside the checkout
   (safeStaticFile), and the assistant then says its model is not installed.
   Existing files are left alone; a folder link in the way is reported. */
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** What the app fetches from /models/ (js/agent, js/blueprint_qwen.js, js/ml). */
export const USED = [
  "assistant", "qwen-plan-q4f16-r12-08b-eu-he-ar-chunk",
  "web/transformers", "web/ort", "web/qwen_plan_fast.js",
  "gaps_v1", "label_v4", "doors_v1", "hebocr", "mirage",
];

export function linkModels(from, to, { names = USED, dry = false } = {}) {
  const report = { linked: 0, kept: 0, missing: [], blocked: [] };
  function walk(source, target) {
    if (statSync(source).isDirectory()) {
      if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) return report.blocked.push(target);
      for (const name of readdirSync(source)) walk(join(source, name), join(target, name));
    } else if (existsSync(target)) report.kept++;
    else {
      if (!dry) { mkdirSync(dirname(target), { recursive: true }); linkSync(source, target); }
      report.linked++;
    }
  }
  for (const name of names) {
    const source = join(from, name);
    if (existsSync(source)) walk(source, join(to, name));
    else report.missing.push(name);
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const from = process.argv.slice(2).find(a => !a.startsWith("--"));
  if (!from) { console.error("usage: node tools/link_models.mjs <other checkout>/models [--dry]"); process.exit(2); }
  const to = join(dirname(fileURLToPath(import.meta.url)), "..", "models");
  const r = linkModels(resolve(from), to, { dry: process.argv.includes("--dry") });
  console.log(`${r.linked} linked, ${r.kept} already here`);
  if (r.missing.length) console.log("not in the source:", r.missing.join(", "));
  if (r.blocked.length) console.log("folder links in the way (remove them first):\n  " + r.blocked.join("\n  "));
  process.exit(r.blocked.length ? 1 : 0);
}
