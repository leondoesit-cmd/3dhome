import test from 'node:test';
import assert from 'node:assert/strict';
import {
  worseSeverity, recordIssues, recordSeverity, markTreeSeverity, formatBuildTime,
  issueTooltip, issueClipboardText, authoringBuildTimes,
} from '../js/core/tree_issue_marks.js';
import { buildTreeModel, findTreeNode } from '../js/core/tree_model.js';
import { publishRebuildStatus, withKernelFailures } from '../js/core/parametric_rebuild.js';
import { stableStringify } from '../js/core/dependency_graph.js';

test('an error outranks a warning and a failed feature is an error', () => {
  assert.equal(worseSeverity(null, 'warning'), 'warning');
  assert.equal(worseSeverity('warning', 'error'), 'error');
  assert.equal(worseSeverity('error', 'warning'), 'error');
  assert.equal(recordSeverity({}), null);
  assert.equal(recordSeverity({ diagnostics: [{ severity: 'warning', message: 'loose shell' }] }), 'warning');
  assert.equal(recordSeverity({ error: 'Fillet failed', diagnostics: [{ severity: 'warning', message: 'x' }] }), 'error');
  assert.deepEqual(recordIssues({ error: 'Same', diagnostics: [{ severity: 'error', message: 'Same' }, { code: 'only-code' }] }),
    [{ severity: 'error', message: 'Same' }, { severity: 'warning', message: 'only-code' }], 'duplicates are listed once');
});

test('a folder carries the worst mark of what is inside it, and the count', () => {
  const tree = [{ issues: [], children: [
    { severity: 'warning', issues: [{ severity: 'warning', message: 'w' }], children: [] },
    { issues: [], children: [{ severity: 'error', issues: [{ severity: 'error', message: 'e' }], children: [] }] },
  ] }];
  markTreeSeverity(tree);
  assert.equal(tree[0].worst, 'error');
  assert.equal(tree[0].issueCount, 2);
  assert.equal(tree[0].children[0].worst, 'warning');
  assert.equal(tree[0].children[1].worst, 'error', 'a nested error lifts every level above it');
});

test('assembly row tooltips identify the broken occurrence even before solids are measured', () => {
  for (const parent of ['cold', 'hot']) {
    const detail = '0 body projections · solid count not yet measured';
    const error = parent + ' / sleeve · Missing context occurrence';
    const row = { name: 'Faucet', detail, error };
    const t = key => key === 'treeIssueError' ? 'Error' : key;
    const expected = 'Faucet · ' + detail + '\nError: ' + error;
    assert.equal(issueTooltip(row, t), expected);
    assert.equal(issueTooltip({ ...row, issues: recordIssues(row) }, t), expected);
  }
});

test('the tooltip lists issues by severity, issues inside and the build time', () => {
  const t = key => ({ treeIssueError: 'Error', treeIssueWarning: 'Warning', treeIssuesInside: 'Issues inside', treeBuiltIn: 'Built in' })[key] || key;
  const row = { name: 'Fillet1', detail: 'Fillet', issues: [{ severity: 'error', message: 'Radius too large' }], issueCount: 1, buildMs: 42.4 };
  assert.equal(issueTooltip(row, t), 'Fillet1 · Fillet\nError: Radius too large\nBuilt in 42 ms');
  const folder = { name: 'Holes', detail: 'Holes', issues: [], issueCount: 3, buildMs: null };
  assert.equal(issueTooltip(folder, t), 'Holes\nIssues inside: 3');
  assert.equal(formatBuildTime(0.3), '<1 ms');
  assert.equal(formatBuildTime(2345), '2.35 s');
  assert.equal(formatBuildTime(NaN), '');
});

test('copy puts every issue of the row and what is inside it on the clipboard', () => {
  const folder = { name: 'Folder', issues: [], children: [
    { name: 'Cut1', issues: [{ severity: 'error', message: 'Tool missed the body' }], children: [] },
    { name: 'Sketch2', issues: [{ severity: 'warning', message: 'Sketch2 has 3 degrees of freedom' }], children: [] },
  ] };
  assert.equal(issueClipboardText(folder), 'Cut1 — error: Tool missed the body\nSketch2 — warning: Sketch2 has 3 degrees of freedom');
});

test('worker step times add up per authoring feature and leave sketch markers out', () => {
  assert.deepEqual(authoringBuildTimes({ 'boss:tool': 3, boss: 4, plate: 10, 'feature:sketch:s1': 1 }), { boss: 7, plate: 10 });
  assert.equal(authoringBuildTimes(null), null);
  assert.equal(authoringBuildTimes({ 'feature:sketch:s1': 1 }), null);
});

const canonicalDoc = () => ({
  metadata: { authoringSystem: 'parametric-v1' },
  sketches: [{ id: 's1', name: 'Sketch1', referenceId: 'plane:top', entities: [{ id: 'e1' }] }],
  features: [
    { id: 'f1', name: 'Boss', type: 'extrude', params: {}, inputs: [], references: { sketches: ['s1'] } },
    { id: 'f2', name: 'Round', type: 'fillet', params: {}, inputs: ['f1'], references: {} },
    { id: 'f3', name: 'Cut', type: 'extrudeCut', params: {}, inputs: ['f2'], references: {} },
  ],
  history: [{ id: 'h:s1', kind: 'sketch', targetId: 's1' }, { id: 'h:f1', kind: 'feature', targetId: 'f1' },
    { id: 'h:f2', kind: 'feature', targetId: 'f2' }, { id: 'h:f3', kind: 'feature', targetId: 'f3' }],
});

test('tree rows tell a warning from an error, folders show the worst inside, and build times come from lastRebuild', () => {
  const doc = canonicalDoc();
  doc.features[1].diagnostics = [{ severity: 'warning', code: 'loose-shell-tolerance', message: 'Edges are loose' }];
  doc.features[2].error = 'Cut tool missed the body';
  doc.lastRebuild = { buildMs: { f1: 12, f2: 30 } };
  const model = buildTreeModel(doc, { folders: [{ id: 'fold', name: 'Finish', memberIds: ['f2', 'f3'] }] });
  const round = findTreeNode(model.nodes, 'feature:f2'), cut = findTreeNode(model.nodes, 'feature:f3');
  assert.equal(round.severity, 'warning');
  assert.equal(cut.severity, 'error');
  assert.equal(findTreeNode(model.nodes, 'feature:f1').buildMs, 12);
  assert.equal(round.buildMs, 30);
  const folder = findTreeNode(model.nodes, 'folder:fold');
  assert.equal(folder.worst, 'error');
  assert.equal(folder.issueCount, 2);
  assert.equal(findTreeNode(model.nodes, 'section:history').worst, 'error');
});

test('build times reach lastRebuild without entering any signature', () => {
  const doc = canonicalDoc();
  const kernelRun = { issues: [], buildMs: { 'f1:tool': 2, f1: 5, f2: 9, 'feature:sketch:s1': 1 } };
  const run = withKernelFailures({ ok: true, issues: [], status: [] }, kernelRun);
  assert.deepEqual(run.buildMs, { f1: 7, f2: 9 });
  const before = stableStringify(doc);
  publishRebuildStatus(doc, run);
  assert.deepEqual(doc.lastRebuild.buildMs, { f1: 7, f2: 9 });
  assert.equal(doc.features.some(feature => 'buildMs' in feature), false, 'never written on a feature record');
  publishRebuildStatus(doc, { ...run, buildMs: { f1: 99, f2: 1 } });
  const once = stableStringify(doc);
  publishRebuildStatus(doc, { ...run, buildMs: { f1: 3, f2: 4 } });
  assert.equal(stableStringify(doc), once, 'a new timing alone changes no stamp');
  assert.ok(before.length > 0);
});
