import { modelEditTarget, previewModelEdit, commitPreviewedModelEdit } from "../core/cad_edit_preview.js";
import { evaluateFeatureNumber } from "../modeler_feature_form.js";
import { E, refreshAll } from "../modeler.js";
import { pushUndo, currentHistoryNode } from "./document_history.js";
import { sheetForm } from "./drawing_sheet_forms.js";
import { flash, report, showPickList } from "./drawing_sheet_touch.js";
import { scheduleExactRestore } from "./export_measure.js";
import { modelParameterOverrides } from "./inspector.js";
import { syncSketchDrivenParts } from "./sketch_entities.js";
import { isCanonicalAuthoring, modelLengthText, modelLengthUnit } from "./sketch_workflow.js";

export const editReviewText = (en, he) => E.lang === 'he' ? he : en;

export async function openModelEditPreview(source, initialValue) {
  const document = E.def, node = currentHistoryNode(), current = () => E.def === document && currentHistoryNode() === node;
  const overrides = modelParameterOverrides();
  const caption = editReviewText('Preview model edit', 'תצוגה מקדימה של עריכת המודל');
  const target = document && modelEditTarget(document, source, overrides);
  if (!target || !isCanonicalAuthoring()) {
    flash(editReviewText('This value has no editable driving dimension in this model.', 'לערך זה אין מידה מניעה הניתנת לעריכה במודל.'));
    return;
  }
  const format = value => target.unit === 'length' ? `${modelLengthText(value, 7)} ${modelLengthUnit()}`
    : `${value}${target.unit === 'angle' ? '°' : ''}`;
  const answer = initialValue === undefined ? await sheetForm(caption, [{key:'value',label:target.label,value:format(target.value)}],
    editReviewText('Enter the proposed value to review which features and linked views it affects.', 'הזינו את הערך המוצע כדי לראות את הפעולות והמבטים המקושרים שיושפעו.')) : {value: initialValue};
  if (!answer || !current()) return;
  try {
    const value = typeof answer.value === 'number' ? answer.value : target.unit === 'length' || target.unit === 'angle'
      ? evaluateFeatureNumber(String(answer.value).replace(/°\s*$/, ''), {key:'value', unit:target.unit,inputUnit:modelLengthUnit()}) : Number(answer.value);
    if (!Number.isFinite(value) || !String(answer.value).trim()) throw new Error(editReviewText('Enter a numeric value or a length with units.', 'הזינו ערך מספרי או אורך עם יחידות.'));
    if (target.constraintId != null && target.unit==='length' && value<=0) throw new Error(editReviewText('Enter a positive length.', 'הזינו אורך חיובי.'));
    const preview = previewModelEdit(document, {...source,value}, overrides);
    if (!preview) return;
    const change = `${target.label} · ${format(target.value)} → ${format(value)}`;
    const group = (en, he, items) => `${editReviewText(en, he)} · ${items.map(item => item.name || item.label || item.id).join(', ') || '—'}`;
    const details = [change, group('Sketches', 'סקיצות', preview.sketches), group('Downstream features', 'פעולות תלויות', preview.features),
      group('Known linked drawing views', 'מבטים מקושרים בשרטוט', preview.views),
      editReviewText('Preview checks dependency and sketch rebuild. Exact geometry regenerates after applying.', 'התצוגה בודקת תלויות ובנייה מחדש של הסקיצה. הגאומטריה המדויקת נבנית לאחר ההחלה.')];
    if (preview.issues.length) { report(caption, editReviewText('Rebuild issues', 'בעיות בבנייה מחדש'), [...details, ...preview.issues.map(issue => issue.message)]); return; }
    showPickList(caption, change, [{ id:'apply',label:editReviewText('Apply model edit', 'החלת עריכת המודל'),hint:details.slice(1).join(' · ') }], () => {
      if (!current() || modelEditTarget(document, source, overrides)?.value !== target.value) return;
      pushUndo(caption);
      if (!commitPreviewedModelEdit(document, preview, overrides)) return;
      syncSketchDrivenParts();
      refreshAll();
      scheduleExactRestore();
    });
  } catch (error) { flash(String(error.message || error), 4500); }
}
