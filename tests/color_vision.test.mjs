import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paletteIssues, paletteBlocks, deltaE, parseColor, CVD_MIN_DELTA_E } from '../tools/token_check.mjs';

const base = readFileSync(new URL('../css/styles_01_base.css', import.meta.url), 'utf8');
const overlay = readFileSync(new URL('../css/styles_19_color_vision.css', import.meta.url), 'utf8');

test('the accessible palette keeps error, warning and success apart under protan and deutan vision in every theme', () => {
  const { distinct } = paletteIssues(base + overlay, 'cvd');
  assert.equal(new Set(distinct.map(row => row.theme)).size, 5);
  for (const row of distinct) assert.ok(row.deltaE >= CVD_MIN_DELTA_E, `${row.theme} ${row.pair} ${row.kind}: ${row.deltaE}`);
});

test('it is a real improvement: the standard palette confuses status colours somewhere, the accessible one nowhere', () => {
  const worst = rows => Math.min(...rows.map(row => row.deltaE));
  const standard = paletteIssues(base, 'none').distinct, accessible = paletteIssues(base + overlay, 'cvd').distinct;
  assert.ok(worst(standard) < CVD_MIN_DELTA_E, 'the reason the option exists');
  assert.ok(worst(accessible) > worst(standard) * 2);
});

test('the overlay changes only status tokens and covers light and dark themes', () => {
  const blocks = paletteBlocks(overlay).get('cvd');
  for (const theme of ['light', 'soft', 'dark', 'mid', 'chrome']) assert.ok(blocks.has(theme), theme);
  for (const tokens of blocks.values()) for (const name of Object.keys(tokens)) assert.match(name, /^--(on-)?(danger|warn|success)(-soft)?$/, name);
});

test('colour-vision simulation behaves: pure red and green collapse for deutan, black and white never do', () => {
  assert.ok(deltaE(parseColor('#ff0000'), parseColor('#00aa00'), 'deutan') < deltaE(parseColor('#ff0000'), parseColor('#00aa00'), 'normal') / 2);
  assert.ok(deltaE(parseColor('#000000'), parseColor('#ffffff'), 'protan') > 90);
});

test('the setting is wired: boot applies the stored choice, Settings > General offers it, the stylesheet is linked', () => {
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const site = readFileSync(new URL('../js/ui_site.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(main, /^applyStoredStatusPalette\(\);$/m);
  assert.match(site, /\.concat\(buildStatusPaletteSetting\(\)\)\.forEach\(function \(n\) \{\s*generalPane\.appendChild\(n\);/);
  assert.match(html, /href="css\/styles_19_color_vision\.css"/);
});
