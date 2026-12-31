import {S} from './state.js';
import {wallClearLength, wallGeom} from './geometry.js';
import {ceilingHeight, wallElevationSpan} from './elevation.js';
import {getLang} from './i18n.js';
import {displayUnit} from './display_units.js';
import {formatCabinetDimension, parseCabinetDimension} from './cabinet_units.js';
import {CAB_LIMITS, requestCabinetDimension} from './parametric_cabinet.js';
import {cabinetNicheSource, cabinetWidthBinding, previewCabinetWidth} from './core/cabinet_width_binding.js';

const words = (en, he) => getLang() === 'he' ? he : en;

function widthWalls() {
  return S.walls.map(wall => {
    const geom = wallGeom(wall);
    return {id:wall.id, lengthCm:wallClearLength(wall), ...(geom?.kind === 'line' ? {a:geom.a, b:geom.b} : {}),
      h:wallElevationSpan(wall).top, t:Number(wall.thickness) || 10};
  });
}

export function mountCabinetWidthBinding(host, getItem, onAccept, onUnlink) {
  const node = (tag, text) => {const element = document.createElement(tag); if (text) element.textContent = text; return element;};
  const root = node('details'); root.id = 'cbWidthBinding';
  root.appendChild(node('summary', words('Linked cabinet width', 'רוחב ארון מקושר')));
  const field = (tag, title) => {
    const label = node('label'); label.className = 'cb-row';
    const input = node(tag); label.append(node('span', title), input); root.appendChild(label); return input;
  };
  const name = field('input', words('Binding name', 'שם הקישור'));
  const kind = field('select', words('Measure', 'מידה'));
  const wall = field('select', words('Source wall', 'קיר מקור'));
  const unit = displayUnit('cabinet');
  const clearance = field('input', words('Total clearance', 'מרווח כולל') + ` (${unit})`);
  const status = node('p'); status.setAttribute('role', 'status'); status.dataset.cabinetWidthStatus = '';
  const choices = node('div');
  const unlink = node('button', words('Remove binding', 'הסרת קישור')); unlink.type = 'button';
  root.append(status, choices, unlink); host.appendChild(root);
  const add = (select, value, text) => {const option = node('option', text); option.value = value; select.appendChild(option);};
  add(kind, 'wall', words('Wall clear length', 'אורך קיר פנוי'));
  add(kind, 'niche', words('Niche at cabinet position', 'נישה במיקום הארון'));
  const formatted = value => formatCabinetDimension(value, unit) + ` ${unit}`;
  let current;

  const draftBinding = (item, walls) => {
    const saved = item.cabinetWidthBinding;
    const sourceWall = walls.find(candidate => String(candidate.id) === wall.value);
    const source = saved?.source?.kind === kind.value && String(saved.source.id) === wall.value ? saved.source :
      kind.value === 'wall' ? {kind:'wall', id:wall.value || null} : cabinetNicheSource(sourceWall, item);
    const draft = cabinetWidthBinding(name.value, source, parseCabinetDimension(clearance.value, unit));
    if (draft && saved?.source === source) draft.appliedSourceCm = saved.appliedSourceCm;
    return draft;
  };
  const preview = () => {
    choices.replaceChildren();
    const item = getItem(); if (!item) return;
    const walls = widthWalls();
    let binding;
    try { binding = draftBinding(item, walls); } catch { }
    const result = previewCabinetWidth(binding, item, walls, S.openings);
    status.dataset.cabinetWidthStatus = result.status;
    const statuses = {invalid:words('Enter a name, source and nonnegative clearance.', 'הזינו שם, מקור ומרווח לא שלילי.'),
      'missing-source':words('Source wall is missing. Choose a new source to restore the binding.', 'קיר המקור חסר. בחרו מקור חדש לשחזור הקישור.'),
      'unsupported-source':words('This source cannot be measured as a niche.', 'לא ניתן למדוד את המקור הזה כנישה.'),
      'blocked-source':words('There is no measurable niche at the stored position.', 'אין נישה שניתן למדוד במיקום השמור.'),
      'invalid-width':words('Clearance leaves no usable width.', 'המרווח אינו מותיר רוחב שמיש.')};
    if (statuses[result.status]) { status.textContent = statuses[result.status]; return; }
    status.textContent = `${formatted(result.measurement)} − ${formatted(binding.clearanceCm)} = ${formatted(result.width)} · ` +
      words('Current cabinet', 'ארון נוכחי') + ` ${formatted(item.w)}`;
    if (result.status === 'source-changed') status.textContent += ' · ' + words('Source changed from', 'המקור השתנה מ־') + ' ' + formatted(result.previous);
    if (result.width < CAB_LIMITS.width.min || result.width > CAB_LIMITS.width.max) {
      status.textContent += ' · ' + words('Outside the cabinet width range', 'מחוץ לטווח רוחב הארון'); return;
    }
    const resize = Math.abs(result.width - item.w) >= 1e-6 ? requestCabinetDimension(item, 'width', result.width, ceilingHeight()) : null;
    const alternatives = !resize || resize.status === 'applied' ? [{id:null, label:words('Accept linked width', 'אישור הרוחב המקושר')}] : resize.alternatives || [];
    if (!alternatives.length) status.textContent += ` · ${resize.message}`;
    for (const alternative of alternatives) {
      const button = node('button', alternative.label); button.type = 'button';
      button.dataset.cabinetWidthAccept = '';
      if (alternative.reason) button.title = alternative.reason;
      button.addEventListener('click', () => {
        const latest = previewCabinetWidth(binding, item, widthWalls(), S.openings);
        if (item !== getItem() || latest.measurement !== result.measurement) { preview(); return; }
        if (onAccept({...binding, appliedSourceCm:result.measurement}, resize, alternative.id)) refresh(true);
        else preview();
      });
      choices.appendChild(button);
    }
  };
  const refresh = force => {
    const item = getItem(); if (!item) return;
    const binding = item.cabinetWidthBinding;
    if (item !== current || force) {
      current = item;
      name.value = binding?.name || words('Cabinet clear width', 'רוחב פנוי לארון');
      kind.value = binding?.source.kind || 'wall';
      clearance.value = formatCabinetDimension(binding?.clearanceCm ?? 0, unit);
    }
    const selected = binding?.source.id ?? wall.value;
    wall.replaceChildren();
    add(wall, '', words('Select a wall', 'בחרו קיר'));
    const walls = widthWalls();
    walls.forEach(candidate => add(wall, String(candidate.id), `${words('Wall', 'קיר')} ${candidate.id} · ${formatted(candidate.lengthCm)}`));
    if (selected && !walls.some(candidate => String(candidate.id) === String(selected))) add(wall, String(selected), `${words('Missing wall', 'קיר חסר')} ${selected}`);
    wall.value = String(selected);
    unlink.hidden = !binding;
    preview();
    if (binding && ['source-changed','missing-source','blocked-source'].includes(status.dataset.cabinetWidthStatus)) root.open = true;
  };
  for (const control of [name, kind, wall, clearance]) control.addEventListener('input', preview);
  root.addEventListener('toggle', () => { if (root.open) preview(); });
  unlink.addEventListener('click', () => { onUnlink(); refresh(true); });
  return refresh;
}
