/* The small "Rebuild times" card. js/core/rebuild_times.js holds the numbers. */
import { uiDir } from "../text_dir.js";
import { cadflowText } from "../cadflow_strings.js";
import { noteRebuildTimes, rebuildTimeReport } from "../core/rebuild_times.js";
import { formatBuildTime } from "../core/tree_issue_marks.js";
import { friendlyTreeName } from "../core/tree_model.js";
import { getLang } from "../i18n.js";
import { t } from "../modeler_strings.js";
import { openEvalCard } from "./export_measure.js";
import { el } from "./editor_dom.js";
import { selectTreeNode } from "./feature_tree.js";
import { E, root } from "../modeler.js";

let queued = false;

/** Called with every finished rebuild; draws only while the card is open. */
export function noteFeatureTimes(document, run) {
  if (!noteRebuildTimes(document, run) || E.evalCard !== "times" || queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; if (E.open && E.evalCard === "times") openRebuildTimes(); });
}

export function openRebuildTimes() {
  if (E.docType !== "part" || !E.def) return;
  const focused = globalThis.document.activeElement?.closest?.(".md-times-row")?.dataset.feature;
  const scroll = root.querySelector(".md-times-list")?.scrollTop || 0;
  const body = openEvalCard("times", t("cmdEvaluate"), cadflowText("timesCommand")), report = rebuildTimeReport(E.def);
  if (!body) return;
  const card = el("div", "md-times");
  card.dir = uiDir(getLang());
  body.append(card);
  if (!report.rows.length) { card.append(note(cadflowText("timesNone"))); return; }
  card.append(note(cadflowText("timesTotal", { time: formatBuildTime(report.total) })));
  const list = el("div", "md-times-list");
  for (const row of report.rows) {
    const button = el("button", "md-times-row"), name = el("bdi"), time = el("b"), bar = el("i");
    button.type = "button";
    button.dataset.feature = row.id;
    name.textContent = friendlyTreeName(row.name, row.type);
    time.textContent = formatBuildTime(row.ms);
    time.dir = "ltr";
    bar.style.inlineSize = Math.max(1, row.share * 100).toFixed(1) + "%";
    button.title = cadflowText(row.reused ? "timesReused" : "timesBuilt", { n: row.builds, longest: formatBuildTime(row.longest) });
    button.append(name, time, bar);
    button.onclick = () => selectTreeNode({ kind: "feature", targetId: row.id }, { mode: "canonical" }, null);
    list.append(button);
  }
  card.append(list);
  if (report.unknown.length) card.append(note(cadflowText("timesUnknown", { n: report.unknown.length })));
  list.scrollTop = scroll;
  if (focused) [...list.children].find(item => item.dataset.feature === focused)?.focus({ preventScroll: true });
}

function note(text) {
  const node = el("p", "md-times-note");
  node.textContent = text;
  return node;
}
