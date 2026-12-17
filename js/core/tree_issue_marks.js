// Issue marks for the CAD history tree (after SolidCraft's timeline chips).
//
// A row is marked with the worst of its own issues: an error (the feature
// failed, or a diagnostic of severity "error") beats a warning (any other
// diagnostic). A folder or section is marked with the worst mark inside it, so
// a collapsed folder still tells you something under it needs attention. The
// tooltip names the row, its issues by severity and how long it took to build.
// Pure functions: no DOM, no editor state.

const RANK = { error: 2, warning: 1 };

export function worseSeverity(a, b) {
  return (RANK[b] || 0) > (RANK[a] || 0) ? b : a || null;
}

// The issues of a feature or sketch record, each {severity, message}.
export function recordIssues(record) {
  const issues = [];
  if (record?.error) issues.push({ severity: "error", message: String(record.error) });
  for (const issue of record?.diagnostics || []) {
    const message = String(issue?.message || issue?.code || "");
    if (!message || issues.some(item => item.message === message)) continue;
    issues.push({ severity: issue.severity === "error" ? "error" : "warning", message });
  }
  return issues;
}

export function recordSeverity(record) {
  return recordIssues(record).reduce((worst, issue) => worseSeverity(worst, issue.severity), null);
}

// Set `worst` (own severity or worst descendant) and `issueCount` (issues in
// the subtree) on every node, children first. Returns the nodes.
export function markTreeSeverity(nodes) {
  const visit = node => {
    let worst = node.severity || null, count = (node.issues || []).length;
    for (const child of node.children || []) {
      visit(child);
      worst = worseSeverity(worst, child.worst);
      count += child.issueCount;
    }
    node.worst = worst;
    node.issueCount = count;
    return node;
  };
  (nodes || []).forEach(visit);
  return nodes;
}

export function formatBuildTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return Math.round(ms) + " ms";
  return (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + " s";
}

// The row tooltip: the name and type, then each issue on its own line by
// severity, then the build time. A folder with problems inside says how many.
export function issueTooltip(node, t = key => key) {
  const lines = [node.detail && node.detail !== node.name ? node.name + " · " + node.detail : node.name];
  for (const issue of node.issues || []) lines.push((issue.severity === "error" ? t("treeIssueError") : t("treeIssueWarning")) + ": " + issue.message);
  const nested = (node.issueCount || 0) - (node.issues || []).length;
  if (nested > 0) lines.push(t("treeIssuesInside") + ": " + nested);
  const built = formatBuildTime(node.buildMs);
  if (built) lines.push(t("treeBuiltIn") + " " + built);
  return lines.filter(Boolean).join("\n");
}

// The text "Copy error message" puts on the clipboard: every issue of the row
// and, for a folder, of what is inside it, each with the row it belongs to.
export function issueClipboardText(node) {
  const lines = [];
  const visit = item => {
    for (const issue of item.issues || []) lines.push(item.name + " — " + issue.severity + ": " + issue.message);
    (item.children || []).forEach(visit);
  };
  visit(node);
  return lines.join("\n");
}

// Per-feature build times from a worker run, by authoring feature: lowered
// steps ("boss:tool" and "boss") add up to "boss"; sketch markers
// ("feature:sketch:…") are not features and are left out.
export function authoringBuildTimes(buildMs) {
  if (!buildMs || typeof buildMs !== "object") return null;
  const times = {};
  for (const [id, ms] of Object.entries(buildMs)) {
    if (!Number.isFinite(ms) || id.startsWith("feature:")) continue;
    const owner = id.split(":")[0];
    times[owner] = (times[owner] || 0) + ms;
  }
  return Object.keys(times).length ? times : null;
}
