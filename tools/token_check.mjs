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
    if (/data-palette/.test(selector)) continue;            // palettes are overlays, read by paletteBlocks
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

const EXPECTED_THEMES = ["light", "dark", "soft", "mid", "chrome"];

export function contrastIssues(css, pairs = PAIRS, requiredThemes = EXPECTED_THEMES) {
  const blocks = themeBlocks(css);
  const base = blocks.find(block => block.names.includes("light") || block.names.includes("root"));
  if (!base) throw new Error("no base theme block in " + BASE);
  const themes = new Map();
  for (const block of blocks) for (const name of block.names) if (name !== "root" && name !== "classic") themes.set(name, block.tokens);
  const missing = requiredThemes.filter(theme => !themes.has(theme));
  if (missing.length) throw new Error("Missing theme blocks in " + BASE + ": " + missing.join(", "));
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

// ---- studio looks -----------------------------------------------------------
// css/studio_tokens.css: `html[data-look="x"][data-theme="light|dark"] body:is(.studio, .st-phone)`,
// on top of that theme's own tokens. Each look holds the same pairs, and the
// fills only the studio layout draws.
const LOOK_FILE = "css/studio_tokens.css";
export const LOOK_PAIRS = [
  ["--st-on-ink", "--st-on", 4.5, "label of the open task"],
  ["--st-share-ink", "--st-share", 4.5, "Share"],
  ["--st-mark", "--bg-panel", 3, "selection mark on a panel"],
  ["--text-muted", "--btn-bg", 4.5, "secondary text on a control"],
];
export function lookContrast(css, lookCss, looks = ["studio", "precision", "friendly"]) {
  const blocks = themeBlocks(css), base = blocks.find(b => b.names.includes("light")).tokens, rows = [];
  for (const look of looks) for (const theme of ["light", "dark"]) {
    const match = lookCss.match(new RegExp(`html\\[data-look="${look}"\\]\\[data-theme="${theme}"\\] body:is\\(\\.studio, \\.st-phone\\) \\{([^{}]*)\\}`));
    if (!match) throw new Error(`no ${theme} tokens for the ${look} look in ${LOOK_FILE}`);
    const own = Object.fromEntries([...match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
    const under = theme === "light" ? {} : blocks.find(b => b.names.includes(theme)).tokens;
    const color = resolveTheme(base, { ...under, ...own });
    for (const [fg, bg, min, what] of [...PAIRS, ...LOOK_PAIRS]) {
      const fore = color(fg), back = color(bg);
      const ratio = fore && back ? contrastRatio(fore.a < 1 ? composite(fore, back) : fore, back) : null;
      rows.push({ theme: look + "/" + theme, fg, bg, min, what, ratio: ratio && Math.round(ratio * 100) / 100, ok: ratio >= min });
    }
  }
  return rows;
}

// ---- colour-vision palettes -------------------------------------------------
// Overlay blocks `:root[data-palette="x"][data-theme="t"]` (no theme = light).
export function paletteBlocks(css) {
  const palettes = new Map();
  const pattern = /([^{}]*data-palette="([a-z]+)"[^{}]*)\{([^{}]*)\}/g;
  for (const match of css.matchAll(pattern)) {
    const tokens = {};
    for (const prop of match[3].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) tokens[prop[1]] = prop[2].trim();
    for (const part of match[1].split(",")) {
      const palette = (part.match(/data-palette="([a-z]+)"/) || [])[1];
      if (!palette) continue;
      const theme = (part.match(/data-theme="([a-z]+)"/) || [])[1] || "light";
      if (!palettes.has(palette)) palettes.set(palette, new Map());
      palettes.get(palette).set(theme, { ...(palettes.get(palette).get(theme) || {}), ...tokens });
    }
  }
  return palettes;
}

// Colour-vision simulation (Machado, Oliveira & Fernandes 2009, severity 1) on
// linear RGB, and CIE76 colour difference in Lab.
const CVD = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
};
const toLinear = v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export function simulateCvd(color, kind) {
  const rgb = [color.r, color.g, color.b].map(toLinear), m = CVD[kind];
  if (!m) return rgb;
  return m.map(row => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));
}
function linearToLab([r, g, b]) {
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, y = 0.2126 * r + 0.7152 * g + 0.0722 * b, z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
export function deltaE(a, b, kind = "normal") {
  const [la, lb] = [a, b].map(color => linearToLab(simulateCvd(color, kind === "normal" ? null : kind)));
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}
export const STATUS_TOKENS = ["--danger", "--warn", "--success"];
// 15: errors and warnings also differ by icon (octagon / triangle), so colour is
// never their only signal; under protan/deutan vision a red and an orange dark
// enough for 3:1 on white cannot be told apart by more.
export const CVD_MIN_DELTA_E = 15;

// For a palette: every theme's contrast pairs with the overlay applied, and the
// status colours told apart under protan and deutan vision.
export function paletteIssues(css, palette, pairs = PAIRS) {
  const blocks = themeBlocks(css), overlays = paletteBlocks(css).get(palette) || new Map();
  const base = blocks.find(block => block.names.includes("light") || block.names.includes("root"));
  const themes = new Map();
  for (const block of blocks) for (const name of block.names) if (name !== "root" && name !== "classic") themes.set(name, block.tokens);
  const rows = [], distinct = [];
  for (const [theme, overrides] of themes) {
    const overlay = overlays.get(theme) || overlays.get("light") || {};
    const color = resolveTheme(base.tokens, { ...(theme === "light" ? {} : overrides), ...overlay });
    const app = color("--bg-app"), opaque = c => (c && c.a < 1 && app ? composite(c, app) : c);
    for (const [fg, bg, min, what] of pairs) {
      const back = opaque(color(bg)), fore = color(fg);
      const ratio = back && fore ? contrastRatio(fore.a < 1 ? composite(fore, back) : fore, back) : null;
      rows.push({ theme: theme + "+" + palette, fg, bg, min, what, ratio: ratio == null ? null : Math.round(ratio * 100) / 100, ok: ratio != null && ratio >= min });
    }
    for (let i = 0; i < STATUS_TOKENS.length; i++) for (let j = i + 1; j < STATUS_TOKENS.length; j++) for (const kind of ["normal", "protan", "deutan"]) {
      const a = color(STATUS_TOKENS[i]), b = color(STATUS_TOKENS[j]);
      const difference = a && b ? Math.round(deltaE(a, b, kind) * 10) / 10 : null;
      distinct.push({ theme: theme + "+" + palette, pair: STATUS_TOKENS[i] + "/" + STATUS_TOKENS[j], kind, deltaE: difference, ok: difference != null && difference >= CVD_MIN_DELTA_E });
    }
  }
  return { rows, distinct };
}

// ---- literal colours -------------------------------------------------------
// Hex, rgb()/rgba()/hsl() literals in a stylesheet, outside its theme blocks
// and comments. A literal inside a var() fallback counts too: it is what a
// missing token falls back to.
export function literalColorCount(css) {
  let text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const block of themeBlocks(text).sort((a, b) => b.start - a.start)) text = text.slice(0, block.start) + text.slice(block.end);
  // palette overlays and the studio looks define tokens too
  text = text.replace(/html\[data-look[^{}]*\{[^{}]*\}/g, "");
  text = text.replace(/[^{}]*data-palette="[a-z]+"[^{}]*\{[^{}]*\}/g, "");
  const literals = text.match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g) || [];
  return literals.length;
}

function stylesheets() {
  return readdirSync(join(ROOT, "css")).filter(name => name.endsWith(".css")).map(name => "css/" + name).sort();
}

const PALETTE_FILE = "css/styles_19_color_vision.css";
const STATUS_PAIR = row => STATUS_TOKENS.includes(row.fg) || STATUS_TOKENS.includes(row.bg) || /^--on-(danger|warn|success)$/.test(row.fg);

export function measure(root = ROOT) {
  const css = readFileSync(join(root, BASE), "utf8");
  const contrast = contrastIssues(css);
  contrast.push(...lookContrast(css, readFileSync(join(root, LOOK_FILE), "utf8")));
  const literals = Object.fromEntries(stylesheets().map(file => [file, literalColorCount(readFileSync(join(root, file), "utf8"))]));
  let palette = null;
  try {
    const overlay = readFileSync(join(root, PALETTE_FILE), "utf8");
    const accessible = paletteIssues(css + overlay, "cvd");
    // the overlay changes only status colours: those pairs are its to keep
    palette = { rows: accessible.rows.filter(STATUS_PAIR), distinct: accessible.distinct, standard: paletteIssues(css, "none").distinct };
  } catch { palette = null; }
  return { contrast, literals, palette };
}

export function compareToBaseline(current, baseline) {
  const problems = [];
  const allowed = new Set(baseline.contrast || []);
  for (const row of current.contrast) {
    const key = row.theme + " " + row.fg + " on " + row.bg;
    if (!row.ok && !allowed.has(key)) problems.push(`contrast ${key}: ${row.ratio ?? "unresolved"} < ${row.min} (${row.what})`);
  }
  // The accessible status palette must hold contrast and keep error, warning
  // and success apart under protan and deutan vision, in every theme.
  for (const row of current.palette?.rows || []) if (!row.ok) problems.push(`palette ${row.theme} ${row.fg} on ${row.bg}: ${row.ratio} < ${row.min}`);
  for (const row of current.palette?.distinct || []) if (!row.ok) problems.push(`palette ${row.theme} ${row.pair} under ${row.kind}: deltaE ${row.deltaE} < ${CVD_MIN_DELTA_E}`);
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
    const worst = list => list && list.length ? Math.min(...list.map(row => row.deltaE)) : null;
    if (current.palette) {
      console.log("status colours, worst deltaE under normal/protan/deutan vision: standard " + worst(current.palette.standard) + ", accessible " + worst(current.palette.distinct) + " (gate " + CVD_MIN_DELTA_E + " on the accessible palette)");
      for (const row of current.palette.standard.filter(item => !item.ok)) console.log("  standard " + row.theme + " " + row.pair + " " + row.kind + " " + row.deltaE);
    }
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
  console.log(`tokens ok: ${current.contrast.length} theme pairs (${misses} known misses), accessible status palette ok in ${current.palette ? current.palette.distinct.length / 9 : 0} themes, literal colours within baseline in ${Object.keys(current.literals).length} stylesheets`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
