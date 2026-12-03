import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseColor, contrastRatio, composite, themeBlocks, resolveTheme, contrastIssues,
  literalColorCount, compareToBaseline, baselineFrom, measure,
} from '../tools/token_check.mjs';

test('colours parse and contrast ratios match WCAG reference values', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.equal(Math.round(contrastRatio(parseColor('#000'), parseColor('#fff')) * 10) / 10, 21);
  assert.equal(Math.round(contrastRatio(parseColor('#777'), parseColor('#fff')) * 100) / 100, 4.48);
  const half = composite(parseColor('rgba(0,0,0,0.5)'), parseColor('#fff'));
  assert.ok(Math.abs(half.r - 127.5) < 1e-9);
});

const css = `
:root, [data-theme="light"] { --bg-app: #ffffff; --bg-panel: rgba(255,255,255,.9); --text-main: #111111; --text-muted: var(--text-main); --accent: #8899ee; }
[data-theme="dark"] { --bg-app: #000000; --bg-panel: rgba(20,20,20,.9); --text-main: #eeeeee; }
.button { color: #123456; background: var(--accent, #fff); }
/* #ignored in a comment */
`;

test('themes inherit from the light block and follow var() references', () => {
  const blocks = themeBlocks(css);
  assert.deepEqual(blocks.map(block => block.names), [['light'], ['dark']]);
  const light = blocks[0].tokens, dark = resolveTheme(light, blocks[1].tokens);
  assert.deepEqual(dark('--text-muted'), parseColor('#eeeeee'), 'var(--text-main) resolves in the dark theme');
  assert.deepEqual(dark('--accent'), parseColor('#8899ee'), 'an unset token is inherited');
});

test('a pair under its minimum is reported, translucent panels composited over the app', () => {
  const rows = contrastIssues(css, [['--text-main', '--bg-panel', 4.5, 'text'], ['--accent', '--bg-app', 7, 'strict']], ['light', 'dark']);
  const row = (theme, fg) => rows.find(item => item.theme === theme && item.fg === fg);
  assert.equal(row('light', '--text-main').ok, true);
  assert.equal(row('dark', '--text-main').ok, true);
  assert.equal(row('light', '--accent').ok, false, '#8899ee on white is under 7:1');
  assert.ok(row('dark', '--accent').ratio > 1);
});

test('the contrast gate reports a missing Chrome theme even when the other themes can be measured', async () => {
  const { readFile } = await import('node:fs/promises');
  const base = await readFile(new URL('../css/styles_01_base.css', import.meta.url), 'utf8');
  const chrome = themeBlocks(base).find(block => block.names.includes('chrome'));
  assert.ok(chrome);
  const missingChrome = base.slice(0, chrome.start) + base.slice(chrome.end);
  assert.throws(() => contrastIssues(missingChrome), /Missing theme blocks.*chrome/);
});

test('literal colours are counted outside theme blocks and comments only', () => {
  assert.equal(literalColorCount(css), 2, 'the rule\'s colour and its var() fallback');
});

test('the baseline only lets known misses through and counts may only go down', () => {
  const current = { contrast: [{ theme: 'dark', fg: '--a', bg: '--b', ok: false, ratio: 2, min: 3, what: 'x' }], literals: { 'css/a.css': 3 } };
  const baseline = baselineFrom(current);
  assert.deepEqual(compareToBaseline(current, baseline), []);
  assert.equal(compareToBaseline({ ...current, literals: { 'css/a.css': 4 } }, baseline).length, 1, 'one more literal fails');
  assert.equal(compareToBaseline({ ...current, literals: { 'css/a.css': 3, 'css/new.css': 1 } }, baseline).length, 1, 'a new file starts at zero');
  assert.equal(compareToBaseline({ contrast: [{ ...current.contrast[0], theme: 'light' }], literals: {} }, baseline).length, 1, 'a new contrast miss fails');
});

test('the real stylesheets pass the gate against the committed baseline', async () => {
  const { readFile } = await import('node:fs/promises');
  const baseline = JSON.parse(await readFile(new URL('../tools/token_baseline.json', import.meta.url), 'utf8'));
  const current = measure();
  assert.deepEqual(compareToBaseline(current, baseline), []);
  assert.ok(current.contrast.length >= 80, 'five themes, sixteen pairs');
});
