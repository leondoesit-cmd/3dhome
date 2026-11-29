// The gold set: harvested plan pages (tools/plan_harvest.mjs, sorted by
// tools/plan_triage.mjs) traced by hand into ground truth, to measure the
// recognizer and every model trained later. Gold pages are kept out of all
// training data (<harvest>/gold.json lists them).
//
//   node tools/plan_gold.mjs select --dir bench/harvest/il [--n 40] [--seed 1] [--per-site 4]
//   node tools/plan_gold.mjs register
//
// select picks a varied set of vector pages — sites, drawing styles (fill or
// line walls) and triage verdicts (train, review, reject) mixed, one page per
// PDF — and sets each up for tools/plan_gt.mjs under bench/plans/gold/<id>/:
// the PDF, a sources.tsv row, and a gt.edit.json seeded with the page, the
// plan's crop box and the triage scale (check it with `plan_gt.mjs scale`).
// Trace each with plan_gt draft → edit → build; register then lists every
// gold page that has a truth.json in bench/plans/manifest.json, so
// tools/plan_bench.mjs scores the recognizer on it.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PLANS = "bench/plans";

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) { out._.push(argv[i]); continue; }
    out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
  }
  return out;
}

const jsonl = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/** Deterministic shuffle (mulberry32). */
export function shuffled(list, seed = 1) {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Pick n pages from triage rows: only vector plan pages (not raster, at least
 * 8 walls), one page per PDF, at most perSite per site, taken round-robin
 * over the strata verdict × method so no single kind dominates.
 * rows: triage rows with `site` added.
 */
export function pickGold(rows, { n = 40, seed = 1, perSite = 4 } = {}) {
  const usable = rows.filter((r) => r.status !== "raster" && (r.walls || 0) >= 8 && r.crop);
  const strata = new Map();
  for (const r of shuffled(usable, seed)) {
    const key = `${r.status}/${r.method || "graph"}`;
    if (!strata.has(key)) strata.set(key, []);
    strata.get(key).push(r);
  }
  const keys = [...strata.keys()].sort();
  const picked = [], pdfs = new Set(), sites = new Map();
  let progress = true;
  while (picked.length < n && progress) {
    progress = false;
    for (const key of keys) {
      if (picked.length >= n) break;
      const list = strata.get(key);
      while (list.length) {
        const r = list.shift();
        if (pdfs.has(r.sha) || (sites.get(r.site) || 0) >= perSite) continue;
        picked.push(r);
        pdfs.add(r.sha);
        sites.set(r.site, (sites.get(r.site) || 0) + 1);
        progress = true;
        break;
      }
    }
  }
  return picked;
}

export function goldId(r) {
  const site = String(r.site || "x").replace(/^www\./, "").split(".")[0].replace(/[^a-z0-9]+/gi, "").slice(0, 12).toLowerCase();
  return `${site}-${r.sha.slice(0, 8)}-p${r.page}`;
}

function select(o) {
  const dir = o.dir || "bench/harvest/il";
  const site = new Map(jsonl(join(dir, "manifest.jsonl")).filter((m) => m.sha256).map((m) => [m.sha256, { site: m.site, url: m.url }]));
  const rows = readdirSync(join(dir, "triage")).filter((f) => /^triage-\d+\.jsonl$/.test(f)).flatMap((f) => jsonl(join(dir, "triage", f)))
    .map((r) => ({ ...r, site: site.get(r.sha)?.site || "unknown", url: site.get(r.sha)?.url || "" }));
  const goldFile = join(dir, "gold.json");
  const gold = existsSync(goldFile) ? JSON.parse(readFileSync(goldFile, "utf8")) : [];
  const taken = new Set(gold.map((g) => g.sha));
  const picked = pickGold(rows.filter((r) => !taken.has(r.sha)), { n: Number(o.n) || 40, seed: Number(o.seed) || 1, perSite: Number(o["per-site"]) || 4 });
  const sourcesFile = join(PLANS, "sources.tsv");
  const known = new Set(readFileSync(sourcesFile, "utf8").split(/\r?\n/).map((l) => l.split("\t")[1]));
  for (const r of picked) {
    const id = goldId(r), out = join(PLANS, "gold", id);
    mkdirSync(out, { recursive: true });
    copyFileSync(join(dir, "files", r.sha + ".pdf"), join(out, r.sha.slice(0, 8) + ".pdf"));
    if (!known.has(id)) appendFileSync(sourcesFile, `gold\t${id}\t${r.url}\t${r.sha.slice(0, 8)}.pdf\n`);
    const pad = 0.03 * Math.max(r.crop[2] - r.crop[0], r.crop[3] - r.crop[1]);
    const edit = {
      page: r.page,
      region: [r.crop[0] - pad, r.crop[1] - pad, r.crop[2] + pad, r.crop[3] + pad].map((v) => Math.round(v)),
      cmPerUnit: r.cmPerUnit,
      scaleNote: `triage scale: ${r.scale} (CHECK with plan_gt.mjs scale ${id})`,
      triage: { status: r.status, method: r.method, reasons: r.reasons },
      accept: [], reject: [], add: [],
      openings: { reject: [], retype: {}, add: [] },
      openingsAnnotated: false,
    };
    if (!existsSync(join(out, "gt.edit.json"))) writeFileSync(join(out, "gt.edit.json"), JSON.stringify(edit, null, 1));
    gold.push({ id, sha: r.sha, page: r.page, site: r.site, status: r.status, method: r.method });
  }
  writeFileSync(goldFile, JSON.stringify(gold, null, 1));
  const count = (key) => Object.entries(picked.reduce((m, r) => ((m[r[key]] = (m[r[key]] || 0) + 1), m), {})).map(([k, v]) => `${k} ${v}`).join(", ");
  console.log(`picked ${picked.length}: ${count("status")} | ${count("method")} | ${new Set(picked.map((r) => r.site)).size} sites`);
  for (const r of picked) console.log(`  ${goldId(r).padEnd(32)} ${r.status.padEnd(7)} ${String(r.method).padEnd(5)} ${r.scale}`);
}

function register() {
  const manifestFile = join(PLANS, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const have = new Set(manifest.map((e) => e.id));
  let added = 0;
  for (const id of readdirSync(join(PLANS, "gold"))) {
    const truth = join(PLANS, "gold", id, "truth.json");
    if (!existsSync(truth) || have.has("gold-" + id)) continue;
    const t = JSON.parse(readFileSync(truth, "utf8"));
    const pdf = readdirSync(join(PLANS, "gold", id)).find((f) => f.endsWith(".pdf"));
    manifest.push({ id: "gold-" + id, file: `gold/${id}/${pdf}`, page: t.page || 1, truth: `gold/${id}/truth.json`, region: "gold" });
    added++;
  }
  writeFileSync(manifestFile, "[\n" + manifest.map((e) => " " + JSON.stringify(e)).join(",\n") + "\n]\n");
  console.log(`registered ${added} gold pages (${manifest.filter((e) => e.region === "gold").length} in the bench)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = args(process.argv.slice(2));
  const run = { select, register }[o._[0]];
  if (!run) { console.log("usage: node tools/plan_gold.mjs select|register [--dir bench/harvest/il] [--n 40]"); process.exit(1); }
  run(o);
}
