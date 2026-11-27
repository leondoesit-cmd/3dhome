#!/usr/bin/env node
/* Theme token gate (part of `npm run check`), after SolidCraft's token rules.
 *
 * 1. Contrast. For every theme block in css/styles_01_base.css (light, dark,
 *    soft, mid, chrome), resolve the colour tokens (a theme inherits what it
 *    does not set from the light block; var() references are followed;
 *    translucent panels are composited over the app background) and check
 *    the pairs the interface actually draws: text needs 4.5:1 (WCAG 2.1 AA),
 *    controls, borders and status marks need 3:1.
 * 2. Literal colours. A component rule should take its colour from a token,
 *    so every theme applies. Each stylesheet's count of hard-coded colours
 *    outside the theme blocks may only go down.
 *
 * Today's misses are recorded in tools/token_baseline.json, which may only
 * shrink (`--ratchet` rewrites it after a fix), like tools/size_check.mjs.
 *
 *   node tools/token_check.mjs            # the gate
 *   node tools/token_check.mjs --report   # every pair with its ratio
 *   node tools/token_check.mjs --ratchet  # tighten the baseline after a fix
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASE = "css/styles_01_base.css";
const BASELINE = "tools/token_baseline.json";

// [foreground, background, minimum ratio, what it is]
export const PAIRS = [
  ["--text-main", "--bg-app", 4.5, "body text on the app"],
  ["--text-main", "--bg-panel", 4.5, "body text on a panel"],
  ["--text-main", "--input-bg", 4.5, "typed text"],
  ["--text-main", "--btn-bg", 4.5, "button label"],
  ["--text-muted", "--bg-panel", 4.5, "secondary text on a panel"],
  ["--text-muted", "--bg-app", 4.5, "secondary text on the app"],
  ["--hud-fg", "--hud-bg", 4.5, "viewport HUD text"],
  ["--on-accent", "--accent", 4.5, "label on an accent button"],
  ["--on-danger", "--danger", 4.5, "label on a danger button"],
  ["--on-warn", "--warn", 4.5, "label on a warning badge"],
  ["--on-success", "--success", 4.5, "label on a success badge"],
  ["--accent", "--bg-panel", 3, "accent control on a panel"],
  ["--danger", "--bg-panel", 3, "error mark on a panel"],
  ["--warn", "--bg-panel", 3, "warning mark on a panel"],
  ["--success", "--bg-panel", 3, "success mark on a panel"],
  ["--input-border", "--input-bg", 3, "field boundary"],
];

// ---- colours -----------------------------------------------------------
export function parseColor(text) {
  const value = String(text || "").trim().toLowerCase();
  let match = value.match(/^#([0-9a-f]{3,8})$/);
  if (match) {
    let hex = match[1];
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map(c => c + c).join("");
    const n = parseInt(hex.slice(0, 6), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1 };
  }
  match = value.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (match) {
    const alpha = match[4] == null ? 1 : match[4].endsWith("%") ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
    return { r: +match[1], g: +match[2], b: +match[3], a: alpha };
  }
  if (value === "white") return { r: 255, g: 255, b: 255, a: 1 };
  if (value === "black") return { r: 0, g: 0, b: 0, a: 1 };
  return null;
}

export function composite(top, under) {
  const a = top.a;
  return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 };
}

const channel = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export function luminance(c) { return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b); }
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---- theme blocks --------------------------------------------------------
// Every rule whose selector names [data-theme="…"] (or :root), with its
// custom properties. The first block (:root / light / classic) is the base.
export function themeBlocks(css) {
  const blocks = [];
  const pattern = /([^{}]*\[data-theme="([a-z]+)"\][^{}]*|:root[^{}]*)\{([^{}]*)\}/g;
  for (const match of css.matchAll(pattern)) {
    const selector = match[1].trim();
    if (/[#.]|\s(?!\[)/.test(selector.replace(/,\s*/g, ",").replace(/\[data-theme="[a-z]+"\]/g, "").replace(/:root/g, ""))) continue;
    const names = [...selector.matchAll(/\[data-theme="([a-z]+)"\]/g)].map(m => m[1]);
    const tokens = {};
    for (const prop of match[3].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) tokens[prop[1]] = prop[2].trim();
    blocks.push({ names: names.length ? names : ["root"], tokens, start: match.index, end: match.index + match[0].length });
  }
  return blocks;
}

export function resolveTheme(base, overrides = {}) {
  const tokens = { ...base, ...overrides };
  const resolve = (name, seen = new Set()) => {
    if (seen.has(name)) return null;
    seen.add(name);
    const value = tokens[name];
    if (value == null) return null;
    const ref = value.match(/^var\(\s*(--[a-z0-9-]+)\s*(?:,\s*([^)]+))?\)$/);
    if (ref) return resolve(ref[1], seen) || (ref[2] ? parseColor(ref[2]) : null);
    return parseColor(value);
  };
  return resolve;
}

export function contrastIssues(css, pairs = PAIRS) {
  const blocks = themeBlocks(css);
  const base = blocks.find(block => block.names.includes("light") || block.names.includes("root"));
  if (!base) throw new Error("no base theme block in " + BASE);
  const themes = new Map();
  for (const block of blocks) for (const name of block.names) if (name !== "root" && name !== "classic") themes.set(name, block.tokens);
  const rows = [];
  for (const [theme, overrides] of themes) {
    const color = resolveTheme(base.tokens, theme === "light" ? {} : overrides);
    const app = color("--bg-app");
    const opaque = c => (c && c.a < 1 && app ? composite(c, app) : c);
    for (const [fg, bg, min, what] of pairs) {
      const back = opaque(color(bg)), fore = color(fg);
      if (!back || !fore) { rows.push({ theme, fg, bg, min, what, ratio: null, ok: false, reason: "unresolved" }); continue; }
      const ratio = contrastRatio(fore.a < 1 ? composite(fore, back) : fore, back);
      rows.push({ theme, fg, bg, min, what, ratio: Math.round(ratio * 100) / 100, ok: ratio >= min });
    }
  }
  return rows;
}

// ---- literal colours -------------------------------------------------------
// Hex, rgb()/rgba()/hsl() literals in a stylesheet, outside its theme blocks
// and comments. A literal inside a var() fallback counts too: it is what a
// missing token falls back to.
export function literalColorCount(css) {
  let text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const block of themeBlocks(text).sort((a, b) => b.start - a.start)) text = text.slice(0, block.start) + text.slice(block.end);
  const literals = text.match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g) || [];
  return literals.length;
}

function stylesheets() {
  return readdirSync(join(ROOT, "css")).filter(name => name.endsWith(".css")).map(name => "css/" + name).sort();
}

export function measure(root = ROOT) {
  const css = readFileSync(join(root, BASE), "utf8");
  const contrast = contrastIssues(css);
  const literals = Object.fromEntries(stylesheets().map(file => [file, literalColorCount(readFileSync(join(root, file), "utf8"))]));
  return { contrast, literals };
}

export function compareToBaseline(current, baseline) {
  const problems = [];
  const allowed = new Set(baseline.contrast || []);
  for (const row of current.contrast) {
    const key = row.theme + " " + row.fg + " on " + row.bg;
    if (!row.ok && !allowed.has(key)) problems.push(`contrast ${key}: ${row.ratio ?? "unresolved"} < ${row.min} (${row.what})`);
  }
  for (const [file, count] of Object.entries(current.literals)) {
    const limit = baseline.literals?.[file];
    if (limit == null ? count > 0 : count > limit) problems.push(`${file}: ${count} literal colours (allowed ${limit ?? 0}); use a theme token`);
  }
  return problems;
}

export function baselineFrom(current) {
  return {
    contrast: current.contrast.filter(row => !row.ok).map(row => row.theme + " " + row.fg + " on " + row.bg).sort(),
    literals: Object.fromEntries(Object.entries(current.literals).filter(([, count]) => count > 0)),
  };
}

function main() {
  const args = process.argv.slice(2), current = measure();
  if (args.includes("--report")) {
    for (const row of current.contrast) console.log((row.ok ? "ok  " : "LOW ") + row.theme.padEnd(7) + " " + (row.fg + " on " + row.bg).padEnd(34) + " " + String(row.ratio).padStart(6) + " / " + row.min + "  " + row.what);
    return;
  }
  let baseline = {};
  try { baseline = JSON.parse(readFileSync(join(ROOT, BASELINE), "utf8")); } catch { baseline = {}; }
  if (args.includes("--ratchet") || args.includes("--init")) {
    const next = baselineFrom(current);
    if (args.includes("--ratchet")) {
      // only ever tighten: keep a contrast miss only if it was allowed, a count only down
      next.contrast = next.contrast.filter(key => (baseline.contrast || []).includes(key));
      for (const [file, count] of Object.entries(next.literals)) if (baseline.literals?.[file] != null) next.literals[file] = Math.min(count, baseline.literals[file]);
    }
    writeFileSync(join(ROOT, BASELINE), JSON.stringify(next, null, 2) + "\n");
    console.log("token baseline written: " + next.contrast.length + " contrast misses, " + Object.keys(next.literals).length + " stylesheets with literals");
    return;
  }
  const problems = compareToBaseline(current, baseline);
  if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
  const misses = current.contrast.filter(row => !row.ok).length;
  console.log(`tokens ok: ${current.contrast.length} theme pairs (${misses} known misses), literal colours within baseline in ${Object.keys(current.literals).length} stylesheets`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
