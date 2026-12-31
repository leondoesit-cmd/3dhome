import {BOARD_ROLES, roleLabelHe} from './cabinet.js';
import {cabinetPanelLayoutIds, cabinetPartIdentity} from './cabinet_production_parts.js';
import {getLang} from './i18n.js';
import {THREE} from './three_lazy.js';

let selected = null;
const drawingTargets = new WeakMap();
const meshHighlights = new WeakMap();
const panelEvents = new EventTarget();
const text = (en, he) => getLang() === 'he' ? he : en;

export function selectedCabinetPanel() { return selected; }

export function selectCabinetPanel(id) {
  if (selected === id) return;
  selected = id;
  panelEvents.dispatchEvent(new Event('change'));
}

export function onCabinetPanelSelection(callback, options) {
  panelEvents.addEventListener('change', callback, options);
}

export function cabinetPanelDescription(panel) {
  const measure = value => `${Number(value.toFixed(2))} mm`;
  const dimensions = panel.finished ? [panel.finished.length, panel.finished.width, panel.finished.thickness].map(measure).join(' × ') : text('Unsupported envelope', 'מעטפת שאינה נתמכת');
  const grain = panel.grain == null ? text('Grain unknown', 'כיוון סיבים לא ידוע') : panel.grain ?
    (panel.finished ? text('Grain along', 'סיבים לאורך') + ' ' + measure(panel.finished.alongGrain)
      : text('Directional stock', 'חומר עם כיוון סיבים')) : text('No grain direction', 'ללא כיוון סיבים');
  const edges = panel.edges && Object.entries(panel.edges).filter(([, edge]) => edge.thicknessMm > 0);
  const sides = {lengthStart:text('length start', 'תחילת אורך'),lengthEnd:text('length end', 'סוף אורך'),widthStart:text('width start', 'תחילת רוחב'),widthEnd:text('width end', 'סוף רוחב')};
  const bands = edges?.length ? edges.map(([key, edge]) => `${sides[key] || key} ${edge.stockId} ${measure(edge.thicknessMm)}`).join(', ') :
    panel.banding.lengthMm ? `${measure(panel.banding.lengthMm)} · ${text('layout estimate', 'אומדן לפי פריסה')}` : text('None', 'ללא');
  return `${dimensions} · ${grain} · ${text('Edge banding', 'קנטים')} ${bands}`;
}

export function fitPanelSelectionButtons(container) {
  container.querySelectorAll('button[data-cabinet-panel-id]').forEach(button => {
    const active = button.dataset.cabinetPanelId === selected;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('on', active);
  });
}

export function showCabinetPanelSelection(host, panels) {
  const panel = panels.find(candidate => candidate.id === selected);
  host.hidden = !panel;
  if (!panel) { delete host.dataset.cabinetPanelId; host.textContent = ''; return; }
  host.dataset.cabinetPanelId = panel.id;
  host.textContent = `${cabinetPanelLabel(panel)} · ${cabinetPanelDescription(panel)}`;
}

function cabinetPanelLabel(panel) {
  const role = roleLabelHe(panel.role);
  const unit = /^cabpart:[^:]+:unit_(\d+):(\d+)$/.exec(panel.partId);
  if (unit) return `${role} · ${text('Unit', 'יחידה')} ${Number(unit[1]) + 1} · #${unit[2]}`;
  const fixed = /^cabpart:[^:]+:fixed:(\d+)$/.exec(panel.partId);
  return `${role} · ${fixed ? '#' + fixed[1] : panel.partId}`;
}

export function cabinetPanelButton(panel, prefix) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'cb-wide'; button.dataset.cabinetPanelId = panel.id;
  button.setAttribute('aria-pressed', String(panel.id === selected));
  button.classList.toggle('on', panel.id === selected);
  button.textContent = (prefix ? prefix + ' · ' : '') + cabinetPanelLabel(panel);
  button.title = cabinetPanelDescription(panel);
  button.addEventListener('click', () => selectCabinetPanel(panel.id));
  return button;
}

export function pickCabinetMesh(event, view) {
  const rect = event.currentTarget.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const picker = new THREE.Raycaster();
  picker.setFromCamera(new THREE.Vector2(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height), view.cam);
  for (const hit of picker.intersectObject(view.grp, true)) {
    let node = hit.object;
    while (node && node !== view.grp && !node.userData.cabinetPanelId) node = node.parent;
    if (node?.userData.cabinetPanelId) { selectCabinetPanel(node.userData.cabinetPanelId); break; }
  }
}

export function highlightCabinetMesh(group) {
  if (!group || !THREE) return;
  const previous = meshHighlights.get(group) || [];
  previous.forEach(outline => {
    outline.removeFromParent(); outline.geometry.dispose(); outline.material.dispose();
  });
  const meshes = [];
  if (selected) group.traverse(mesh => { if (mesh.isMesh && mesh.userData.cabinetPanelId === selected) meshes.push(mesh); });
  const current = meshes.map(mesh => {
    const edges = new THREE.EdgesGeometry(mesh.geometry);
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || 'blue';
    const outline = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({color,depthTest:false}));
    outline.raycast = () => {};
    outline.renderOrder = 85; mesh.add(outline); return outline;
  });
  meshHighlights.set(group, current);
}

function hull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const envelope = side => {
    const edge = [];
    for (const p of side) {
      while (edge.length > 1) {
        const a = edge[edge.length - 2], b = edge.at(-1);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-7) break;
        edge.pop();
      }
      edge.push(p);
    }
    return edge.slice(0, -1);
  };
  return envelope(sorted).concat(envelope(sorted.reverse()));
}

export function drawCabinetPanelTargets(editor, layout, corners, project, color, skip) {
  if (editor.thumbPass || editor.it.id == null) return;
  const ids = cabinetPanelLayoutIds(layout), context = editor.cx;
  const targets = [];
  layout.parts.forEach((panel, index) => {
    if (!BOARD_ROLES.includes(panel.role) || skip?.[panel.role]) return;
    const id = cabinetPartIdentity(editor.it.id, ids[index]);
    const points = corners(panel, layout).map(project);
    const perimeter = hull(points);
    if (perimeter.length < 3) return;
    const path = new Path2D();
    perimeter.forEach(([x, y], i) => i ? path.lineTo(x, y) : path.moveTo(x, y)); path.closePath();
    targets.push({id, path, depth:Math.max(...points.map(point => point[2]))});
    if (id !== selected) return;
    context.save(); context.strokeStyle = color; context.lineWidth = 3; context.setLineDash([6, 3]); context.stroke(path); context.restore();
  });
  drawingTargets.set(editor.cv, targets.sort((a, b) => b.depth - a.depth));
}

export function pickCabinetPanelDrawing(editor, event) {
  if (!editor.open || editor.mode === '3d' || (editor.tool !== 'panelpick' && !event.altKey)) return false;
  const rect = editor.cv.getBoundingClientRect();
  const x = (event.clientX - rect.left) * editor.cv.width / rect.width;
  const y = (event.clientY - rect.top) * editor.cv.height / rect.height;
  const hit = drawingTargets.get(editor.cv)?.find(target => editor.cx.isPointInPath(target.path, x, y));
  if (hit) selectCabinetPanel(hit.id);
  return true;
}
