import {checkCutterReach, reviewDimensions, toleranceStack} from '../core/machining_review.js';
import {makeDimensionTolerance, toleranceFields} from '../core/dimension_tolerance.js';
import {flattenAssembly} from '../core/assembly_structure.js';
import {findTreeNode} from '../core/tree_model.js';
import {getLang} from '../i18n.js';
import {t} from '../modeler_strings.js';
import {E} from '../modeler.js';
import {btn, el} from './editor_dom.js';
import {openEvalCard} from './export_measure.js';
import {currentTreeModel, selectTreeNode} from './feature_tree.js';
import {componentDef} from './library_store.js';

const reviewText = (en, he) => getLang() === 'he' ? he : en;
const mm = cm => `${Number((cm * 10).toPrecision(10))} mm`;
const numberText = value => `${Number(value.toPrecision(9))} mm`;

function reviewField(container, title, kind, initial) {
  const label = el('label', 'md-row md-row-wide');
  const input = el(kind === 'select' ? 'select' : 'input');
  if (kind !== 'select') { input.type = kind; input.step = 'any'; input.value = initial; }
  label.append(el('span', 't', title), input); container.appendChild(label);
  return input;
}

function option(select, value, label) {
  const item = el('option'); item.value = value; item.textContent = label; select.appendChild(item);
}

function stackDimensions() {
  if (E.docType !== 'assembly') return reviewDimensions(E.def);
  const selected = new Set(E.componentSel?.map(component => component.id));
  return flattenAssembly(E.assembly, {visibleOnly:true}).flatMap(occurrence => {
    if (selected.size && !selected.has(occurrence.path[0])) return [];
    const component = occurrence.component, document = componentDef(component);
    return !document ? [] : reviewDimensions(document).map(dimension => ({...dimension,
      id: JSON.stringify([occurrence.path, dimension.id]), label: `${component.name || component.id} · ${dimension.label}`}));
  });
}

export function openToleranceStack() {
  const panel = openEvalCard('tolerancestack', t('cmdEvaluate'), t('toleranceStack'));
  if (!panel) return;
  const dimensions = stackDimensions();
  if (!dimensions.length) {
    panel.appendChild(el('p', '', reviewText('Add a length dimension in the model to start a tolerance chain.', 'כדי להתחיל שרשרת סבילויות, הוסיפו מידת אורך במודל.')));
    return;
  }
  const target = reviewField(panel, reviewText('Minimum required clearance (mm)', 'מרווח מזערי נדרש (מ״מ)'), 'number', 0);
  const rows = el('div'), report = el('p');
  report.setAttribute('role', 'status'); report.dataset.toleranceStackResult = '';
  const chain = [];
  const summarize = () => {
    try {
      const terms = chain.map(row => {
        const dimension = dimensions[Number(row.dimension.value)];
        const tolerance = makeDimensionTolerance(row.upper.value, row.lower.value, 'mm');
        return {...tolerance, nominal: dimension.nominal, sign: Number(row.direction.value)};
      });
      const minimum = target.valueAsNumber / 10;
      const result = toleranceStack(terms, minimum);
      const explanation = {fits:reviewText('Fits in worst case', 'מתאים גם במקרה הגרוע'), 'at-risk':reviewText('Some tolerance combinations fail', 'חלק מצירופי הסבילויות אינם מתאימים'), impossible:reviewText('Fit impossible across the tolerance range', 'אין התאמה בכל טווח הסבילויות')};
      report.textContent = reviewText('Nominal', 'נומינלי') + ' ' + mm(result.nominal) + ' · ' +
        reviewText('Worst case', 'טווח מרבי') + ' ' + mm(result.min) + ' … ' + mm(result.max) + ' · ' + explanation[result.status];
      report.dataset.fit = result.status;
    } catch {
      delete report.dataset.fit;
      report.textContent = reviewText('Choose dimensions and enter valid signed deviations. Upper deviation must be at least the lower deviation.', 'בחרו מידות והזינו סטיות עם סימן. הסטייה העליונה חייבת להיות גדולה או שווה לסטייה התחתונה.');
    }
  };
  const add = (selected, sign) => {
    const row = el('fieldset');
    const dimension = reviewField(row, reviewText('Model dimension', 'מידת מודל'), 'select');
    dimensions.forEach((item, i) => option(dimension, i, `${item.label} · ${mm(item.nominal)}`));
    dimension.value = String(selected);
    const direction = reviewField(row, reviewText('Chain direction', 'כיוון בשרשרת'), 'select');
    option(direction, '1', reviewText('+ Adds clearance', '+ מוסיף מרווח'));
    option(direction, '-1', reviewText('− Reduces clearance', '− מפחית מרווח'));
    direction.value = String(sign);
    const lower = reviewField(row, reviewText('Lower deviation (mm)', 'סטייה תחתונה (מ״מ)'), 'number', 0);
    const upper = reviewField(row, reviewText('Upper deviation (mm)', 'סטייה עליונה (מ״מ)'), 'number', 0);
    const saved = () => {
      const fields = toleranceFields(dimensions[Number(dimension.value)].tolerance, 'mm');
      lower.value = fields.lower; upper.value = fields.upper;
    };
    const term = {row, dimension, direction, lower, upper};
    chain.push(term); saved();
    dimension.addEventListener('change', () => { saved(); summarize(); });
    row.addEventListener('input', event => { if (event.target !== dimension) summarize(); });
    row.appendChild(btn(reviewText('Remove dimension', 'הסרת מידה'), () => { chain.splice(chain.indexOf(term), 1); row.remove(); summarize(); }));
    rows.appendChild(row); summarize();
  };
  target.addEventListener('input', summarize);
  panel.append(rows, btn(reviewText('Add model dimension', 'הוספת מידת מודל'), () => add(0, 1)), report);
  const selected = dimensions.map((item, i) => ({...item, i})).filter(item =>
    (E.authoring?.featureSelection || []).some(id => item.id.startsWith(`feature:${id}:`)) ||
    (E.authoring?.sketchSelection || []).some(id => item.id.startsWith(`sketch:${id}:`)));
  add(selected[0]?.i ?? 0, 1);
}

export function openCutterReach() {
  const panel = openEvalCard('cutterreach', t('cmdEvaluate'), t('cutterReach'));
  if (!panel) return;
  const part = E.def;
  const radius = reviewField(panel, reviewText('Cutter radius (mm)', 'רדיוס כרסום (מ״מ)'), 'number', 3);
  const flute = reviewField(panel, reviewText('Usable flute length (mm)', 'אורך שפת חיתוך פעילה (מ״מ)'), 'number', 12);
  const rows = el('div'); rows.setAttribute('role', 'status'); panel.appendChild(rows);
  const render = () => {
    rows.replaceChildren();
    try {
      const tool = {radiusMm:radius.valueAsNumber, fluteMm:flute.valueAsNumber};
      const findings = checkCutterReach(part, tool);
      if (!findings.length) rows.appendChild(el('p', '', reviewText('No active cutting features found.', 'לא נמצאו מאפייני חיתוך פעילים.')));
      for (const finding of findings) {
        const status = {unreachable:reviewText('Tool cannot reach', 'הכלי אינו מגיע'), reachable:reviewText('Passes radius and flute checks', 'עובר בדיקות רדיוס ואורך שפת חיתוך'), unsupported:reviewText('Geometry requires manual review', 'הגאומטריה דורשת בדיקה ידנית')};
        const row = el('div', 'md-eval-row');
        row.dataset.cutterFeature = finding.id ?? '';
        row.dataset.status = finding.status;
        const label = el('div');
        const title = el('b'); title.textContent = finding.name || '';
        const radiusLabel = finding.radiusMm == null ? reviewText('Unknown internal radius', 'רדיוס פנימי לא ידוע') : reviewText('Internal radius', 'רדיוס פנימי') + ' ' + numberText(finding.radiusMm) + ' / ' + reviewText('tool', 'כלי') + ' ' + numberText(tool.radiusMm);
        const depthLabel = finding.depthMm == null ? reviewText('Unknown depth', 'עומק לא ידוע') : reviewText('Depth', 'עומק') + ' ' + numberText(finding.depthMm) + ' / ' + reviewText('flute', 'שפת חיתוך') + ' ' + numberText(tool.fluteMm);
        label.append(title, el('div', '', status[finding.status]), el('div', '', radiusLabel), el('div', '', depthLabel));
        row.appendChild(label);
        if (finding.id) row.appendChild(btn(reviewText('Select feature', 'בחירת מאפיין'), () => {
          if (E.def !== part) return;
          const model = currentTreeModel();
          const node = findTreeNode(model.nodes, 'feature:' + finding.id);
          if (node) selectTreeNode(node, model);
        }));
        rows.appendChild(row);
      }
    } catch {
      rows.appendChild(el('p', '', reviewText('Enter a positive radius and flute length.', 'הזינו רדיוס ואורך שפת חיתוך חיוביים.')));
    }
  };
  radius.addEventListener('input', render); flute.addEventListener('input', render); render();
}
