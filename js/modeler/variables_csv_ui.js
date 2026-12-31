/* Export and import of variables as CSV: the file dialogs and the review table.
   The format and the all-or-nothing plan live in js/core/variables_csv.js. */
import { cadflowText } from "../cadflow_strings.js";
import { applyVariablesImport, CSV_ROW_LIMIT, decodeCsvBytes, exportVariablesCsv, planVariablesImport, previewNumber } from "../core/variables_csv.js";
import { documentLengthUnit, lengthToDocument } from "../core/document_length_units.js";
import { collectSymbols, dimensionUnit } from "../sketch_equations.js";
import { openQuickForm } from "./command_manager.js";
import { currentHistoryNode, pushUndo } from "./document_history.js";
import { flash } from "./drawing_sheet_touch.js";
import { el } from "./editor_dom.js";
import { downloadBytes } from "./export_measure.js";
import { getLang } from "../i18n.js";
import { resolveSketch } from "./sketch_entities.js";
import { E, refreshAll, root } from "../modeler.js";
import { uid } from "../state.js";

const FILE_LIMIT = 2_000_000;

export function openVariablesExport() {
  const def = E.def;
  if (!collectSymbols(def).size) { flash(cadflowText("csvNothing")); return; }
  openQuickForm({
    action: "variablesexport", icon: "ph-file-csv", title: cadflowText("csvExport"), hint: cadflowText("csvHint"), presentationOnly: true,
    fields: [{ key: "style", label: cadflowText("csvStyle"), type: "select", value: "comma", choices: [{ value: "comma", label: cadflowText("csvComma") }, { value: "semicolon", label: cadflowText("csvSemicolon") }] }],
    onApply: values => {
      if (E.def !== def) return false;
      const text = exportVariablesCsv(def, {
        decimalComma: values.style === "semicolon",
        headers: ["colName", "colKind", "colExpression", "colUnit", "colValue"].map(key => cadflowText(key)),
        kinds: { ...(getLang() === "he" ? {length:"אורך",angle:"זווית",number:"מספר"} : {length:"Length",angle:"Angle",number:"Number"}), variable: cadflowText("kind_variable"), dimension: cadflowText("kind_dimension") },
      });
      downloadBytes(text, (def.name || "part").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_") + "-variables.csv", "text/csv;charset=utf-8");
      flash("✓ " + cadflowText("csvSaved", { n: collectSymbols(def).size }));
      return true;
    },
  });
}

export function chooseVariablesFile() {
  const input = document.createElement("input"), def = E.def;
  input.type = "file";
  input.accept = ".csv,.txt,.tsv,text/csv,text/plain";
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > FILE_LIMIT) { flash(cadflowText("csvTooBig"), 6000); return; }
    try {
      const text = decodeCsvBytes(new Uint8Array(await file.arrayBuffer()));
      if (E.def !== def) { flash(cadflowText("csvMoved"), 6000); return; }
      reviewVariablesImport(text, file.name);
    } catch (error) { flash(cadflowText("csvReadFailed", { why: error.message || error }), 6000); }
  });
  input.click();
}

function shownValue(kind, node, value, unit) {
  if (value == null || !node || (kind !== "dimension" && !node.exprUnit) || node.kind === "number") return previewNumber(value);
  return node.kind === "angle" || dimensionUnit(node) === "angle" ? previewNumber(value) + "°" : previewNumber(lengthToDocument(value, unit)) + " " + unit;
}

export function reviewVariablesImport(text, fileName) {
  const def = E.def, marker = currentHistoryNode(), plan = planVariablesImport(def, text), unit = documentLengthUnit(def.context?.units?.length);
  root.querySelector("#mdVariablesImport")?.remove();
  const dialog = el("dialog", "pro-dialog md-csv-review"), symbols = collectSymbols(plan.trial);
  const rtl = getLang() === "he";
  dialog.id = "mdVariablesImport";
  dialog.dir = rtl ? "rtl" : "ltr";
  dialog.setAttribute("aria-labelledby", "mdVariablesImportTitle");
  const say = (tag, className, message, role) => { const node = el(tag, className); node.textContent = message; if (role) node.setAttribute("role", role); return node; };
  const heading = say("h2", "", cadflowText("csvReview"));
  heading.id = "mdVariablesImportTitle";
  dialog.append(heading);
  const count = status => plan.rows.filter(row => row.status === status).length;
  if (plan.error) dialog.append(say("p", "md-csv-bad", plan.error === "empty" ? cadflowText("csvEmpty") : cadflowText("csvTooMany", { n: CSV_ROW_LIMIT }), "alert"));
  else {
    dialog.append(say("p", "", cadflowText("csvSummary", { file: fileName, add: count("add"), change: count("change"), same: count("same") })));
    if (count("error")) dialog.append(say("p", "md-csv-bad", cadflowText("csvBad", { n: count("error") }), "alert"));
    else if (!plan.ok) dialog.append(say("p", "md-csv-bad", cadflowText("csvBreaks"), "alert"));
  }
  if (plan.rows.length) {
    const scroll = el("div", "md-csv-scroll"), table = el("table"), head = el("tr"), body = el("tbody"), thead = el("thead");
    for (const key of ["colLine", "colName", "colExpression", "colBefore", "colAfter", "colStatus"]) { const th = say("th", "", cadflowText(key)); th.scope = "col"; head.append(th); }
    thead.append(head);
    // What stops the import comes first, then what will change.
    const rank = { error: 0, change: 1, add: 1, same: 2 };
    const line = (cells, status, note) => {
      const tr = el("tr", "md-csv-" + status);
      cells.forEach((value, index) => {
        const td = el("td");
        if (index > 1 && index < 5) td.className = "md-csv-num";
        [].concat(value).forEach((part, at) => { const text = el("bdi"); text.textContent = part; if (at) td.append(rtl ? " ← " : " → "); td.append(text); });
        tr.append(td);
      });
      const td = el("td");
      td.append(say("b", "", cadflowText("st_" + status)));
      if (note) td.append(say("small", "", note));
      tr.append(td);
      body.append(tr);
    };
    const nodeOf = name => symbols.get(name);
    for (const row of plan.rows.slice().sort((a, b) => rank[a.status] - rank[b.status] || a.line - b.line)) {
      const node = nodeOf(row.name)?.node, before = row.before == null ? "" : shownValue(row.kind, node, row.before, unit);
      line([String(row.line), row.name || "—", row.previous && row.previous !== row.expression ? [row.previous, row.expression] : row.expression, before,
        row.status === "error" ? "" : shownValue(row.kind, node, row.after, unit)], row.status, row.error ? cadflowText("er_" + row.error, { detail: row.detail || "" })
          // the same expression can still give a new number, through a variable the file changes
          : row.status === "same" && Math.abs((Number(row.before) || 0) - (Number(row.after) || 0)) > 1e-9 ? cadflowText("csvAffected") : "");
    }
    for (const item of plan.affected) {
      const entry = nodeOf(item.name);
      if (item.message) line(["", item.unnamed ? cadflowText("csvUnnamed", { sketch: item.name }) : item.name, entry?.node.expr || "", "", ""], "error", cadflowText("er_badExpression", { detail: item.message }));
      else line(["", item.name, entry?.node.expr || "", shownValue(entry?.kind, entry?.node, item.before, unit), shownValue(entry?.kind, entry?.node, item.after, unit)], "change", cadflowText("csvAffected"));
    }
    table.append(thead, body);
    scroll.append(table);
    scroll.tabIndex = 0;
    dialog.append(scroll);
    if (plan.kept.length) dialog.append(say("p", "md-csv-note", cadflowText("csvKept", { n: plan.kept.length })));
  }
  const actions = el("div", "md-csv-actions"), apply = say("button", "", plan.changes ? cadflowText("csvApply", { n: plan.changes }) : cadflowText("csvNoChange")), cancel = say("button", "", cadflowText(plan.ok ? "cancel" : "close"));
  apply.type = "submit";
  cancel.type = "button";
  apply.disabled = !plan.ok || !plan.changes;
  cancel.onclick = () => dialog.close();
  apply.onclick = () => {
    dialog.close();
    if (E.def !== def || currentHistoryNode() !== marker) { flash(cadflowText("csvMoved"), 6000); return; }
    pushUndo(cadflowText("csvImport"));
    const applied = applyVariablesImport(E.def, plan, () => "var_" + uid());
    resolveSketch(false);
    refreshAll();
    flash("✓ " + cadflowText("csvDone", { n: applied }));
  };
  if (plan.ok && plan.changes) actions.append(apply);
  actions.append(cancel);
  dialog.append(actions);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  // Keys typed here are the dialog's, not the editor's shortcuts.
  dialog.addEventListener("keydown", event => event.stopPropagation());
  root.append(dialog);
  dialog.showModal();
  return plan;
}
