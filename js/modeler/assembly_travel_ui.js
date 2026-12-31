import {firstInsertionContact, mateMotionGuides, travelContactScan, trialGuidePose} from '../core/assembly_travel.js';
import {travelCollisionGeometry, travelSurfaceContact} from '../core/travel_collision_geometry.js';
import {flattenAssembly} from '../core/assembly_structure.js';
import {createMateTrial, publishTrialPoses} from '../core/assembly_context.js';
import {copyMotionStudy, evaluateMotionStudy} from '../cad_motion_study.js';
import {solveAssemblyMates} from '../cad_mate_solver.js';
import {getLang} from '../i18n.js';
import {featureControlValue} from '../modeler_feature_form.js';
import {THREE} from '../three_lazy.js';
import {E, refreshAll, refreshAssemblyPosePreview, root} from '../modeler.js';
import {openQuickForm} from './command_manager.js';
import {occurrenceWorldBounds} from './document_outputs.js';
import {pushUndo} from './document_history.js';
import {flash} from './drawing_sheet_touch.js';
import {btn, el} from './editor_dom.js';
import {invalidateInterference} from './library_assembly_state.js';
import {setMode} from './library_io.js';
import {renderPreview, updatePreview} from './library_panel.js';
import {activeParts, componentDef} from './library_store.js';
import {modelLengthText, modelLengthUnit} from './sketch_workflow.js';
import {attachMateJogHandle} from './mate_jog_handle.js';

const travelText = (en, he) => getLang() === 'he' ? he : en;
const travelAxes = ['x', 'y', 'z'];
const travelOverlays = new WeakMap();
const formatTravelAmount = value => Number(value.toFixed(4));
const visualPose = () => { if (!refreshAssemblyPosePreview()) updatePreview(); renderPreview(); };

function measuredOccurrences(assembly, geometryCache) {
  return flattenAssembly(assembly, {visibleOnly: true}).flatMap(occurrence => {
    const placement = occurrence.placement, bounds = occurrenceWorldBounds(occurrence.component, placement);
    return bounds ? [{id: JSON.stringify(occurrence.path), top: occurrence.path[0],
      geometry:travelCollisionGeometry(activeParts(componentDef(occurrence.component)), placement, geometryCache),
      orientation:JSON.stringify([placement.x, placement.y, placement.z]),
      label: [...occurrence.parents, occurrence.component].map(part => part.name || part.id).join(' / '), bounds}] : [];
  });
}

function precisionCaption(precision) {
  if (precision === 'solid-boxes') return travelText('solid boxes', 'גופי תיבה');
  if (precision === 'tessellated') return travelText('tessellated surfaces', 'משטחים מרושתים');
  return travelText('bounds only', 'מעטפות בלבד');
}

export function addTravelVisuals(group) {
  const overlay = travelOverlays.get(E.assembly);
  if (!overlay || !group || !THREE) return;
  [overlay.a, overlay.b, overlay.contact].forEach((bounds, i) => {
    if (!bounds) return;
    const min = new THREE.Vector3(...travelAxes.map(axis => bounds[axis + '0']));
    const max = new THREE.Vector3(...travelAxes.map(axis => bounds[axis + '1']));
    const color = i === 2 ? 0xff524f : 0xffb833;
    const helper = i < 2 ? new THREE.Box3Helper(new THREE.Box3(min, max), color) :
      new THREE.Mesh(new THREE.SphereGeometry(.16, 12, 8), new THREE.MeshBasicMaterial({color}));
    if (i === 2) helper.position.copy(min.add(max).multiplyScalar(.5));
    helper.material.depthTest = false;
    helper.renderOrder = 85;
    helper.userData.cadInterference = 'travel';
    group.add(helper);
  });
}

function showContact(assembly, hits, hit) {
  travelOverlays.delete(assembly);
  visualPose();
  if (!hit) return;
  travelOverlays.set(assembly, {a: hits.find(item => item.id === hit.a)?.bounds,
    b: hits.find(item => item.id === hit.b)?.bounds, contact: hit.bounds});
  addTravelVisuals(E.pv?.grp);
  renderPreview();
}

function poseSession(title, action, hint, fields, apply) {
  const assembly = E.assembly;
  let original;
  let displayed = false;
  const show = (pose, hit) => {
    if (E.assembly !== assembly) return;
    // Auto-save, history and export all serialize E.assembly. Give only this
    // render the trial pose so a pending draft timer cannot save the scrub.
    displayed = true;
    E.assembly = pose;
    try { showContact(pose, measuredOccurrences(pose), hit); }
    finally { E.assembly = assembly; }
  };
  const clear = () => {
    travelOverlays.delete(assembly);
    if (!displayed) return;
    displayed = false;
    if (E.docType === 'assembly' && E.assembly === assembly) visualPose();
  };
  const commit = pose => {
    clear();
    pushUndo(title);
    publishTrialPoses(assembly, pose);
    invalidateInterference();
    refreshAll({assemblyPoseOnly: true, skipAssemblySolve: true});
  };
  const inputs = openQuickForm({action, title, hint, fields, presentationOnly:true, onCancel: clear, onDismiss: clear,
    onApply: () => apply(commit)});
  original = createMateTrial(assembly);
  return {original, show, clear, inputs, host: root.querySelector('#mdQuickSettings')};
}

function selectedTopLevel() {
  const selected = E.componentSel?.length === 1 ? E.componentSel[0] : null;
  const component = E.assembly?.components.find(candidate => candidate === selected || candidate.id === selected?.id);
  if (!component || component.grounded || component.visible === false) flash(travelText('Select one visible movable component.', 'בחרו רכיב גלוי אחד שניתן להזיז.'));
  return component && !component.grounded && component.visible !== false ? component : null;
}

export function openMateJog() {
  const component = selectedTopLevel();
  if (!component) return;
  const guides = mateMotionGuides(E.assembly, component.id);
  if (!guides.length) { flash(travelText('No free hinge or slider axis was found in the active mates.', 'לא נמצא ציר צירייה או החלקה חופשי בקשרי ההרכבה הפעילים.')); return; }
  setMode('3d');
  const title = travelText('Drag by mates', 'גרירה לפי קשרי הרכבה');
  const caption = guide => (guide.kind === 'linear' ? travelText('Translation', 'הזזה') : travelText('Rotation', 'סיבוב')) +
    ' · ' + travelAxes.map(axis => formatTravelAmount(guide.axis[axis])).join(', ');
  let pose;
  const session = poseSession(title, 'matejog', travelText('Drag the control along the selected mate axis. Apply keeps the solved pose and creates one undo step.', 'גררו את המחוון לאורך ציר הקשר. החלה שומרת את המיקום ומוסיפה שלב ביטול.'),
    [{key:'guide', type:'select', label:travelText('Allowed motion', 'תנועה מותרת'), value:'0', choices:guides.map((guide, i) => ({value:String(i), label:caption(guide)}))}],
    commit => { if (!pose) return false; commit(pose); return true; });
  if (!session.inputs) return;
  const label = el('label', 'md-row md-row-wide'), slider = el('input'), status = el('div', 'md-note');
  slider.type = 'range'; slider.dataset.mateJog = '';
  slider.setAttribute('aria-label', title); status.setAttribute('role', 'status');
  label.append(el('span', 't', title), slider); session.host.append(label, status);
  const guideForInput = () => guides[Number(session.inputs.guide.value)];
  const update = () => {
    const guide = guideForInput(), value = Number(slider.value);
    const trial = trialGuidePose(session.original, component.id, guide, value);
    if (!trial) {
      pose = null; session.clear(); status.textContent = travelText('The other mates prevent this pose.', 'קשרי ההרכבה האחרים מונעים את המיקום הזה.'); return;
    }
    pose = Math.abs(value) > 1e-8 ? trial : null;
    session.show(trial);
    const display = v => guide.kind === 'rotary' ? formatTravelAmount(v) + '°' : modelLengthText(v);
    const limits = Number.isFinite(guide.min) ? display(guide.min) + ' … ' + display(guide.max) : travelText('No mate travel limit', 'אין הגבלת מהלך בקשר');
    status.textContent = display(value) + ' · ' + limits;
  };
  const reset = () => {
    const guide = guideForInput();
    const previewRange = guide.kind === 'rotary' ? 180 : 100;
    slider.min = String(Number.isFinite(guide.min) ? Math.min(0, guide.min) : -previewRange);
    slider.max = String(Number.isFinite(guide.max) ? Math.max(0, guide.max) : previewRange);
    slider.step = 'any'; slider.value = '0'; update();
  };
  session.inputs.guide.addEventListener('change', reset);
  slider.addEventListener('input', update);
  reset();
  attachMateJogHandle(E.pv, slider, guideForInput);
}

export function openInsertionCheck() {
  const component = selectedTopLevel();
  if (!component) return;
  setMode('3d');
  const title = travelText('Test insertion path', 'בדיקת מסלול הכנסה');
  const axisChoices = travelAxes.flatMap(axis => [-1,1].map(sign => ({value: String(sign) + axis, label: (sign === 1 ? '+' : '−') + axis.toUpperCase()})));
  let accepted;
  const session = poseSession(title, 'insertioncheck', travelText('Start from the current part position. Choose a straight approach and drag the preview. Continuous collision testing checks between the endpoints.', 'התחילו ממיקום החלק הנוכחי. בחרו כיוון ישר וגררו את התצוגה המקדימה. בדיקת התנגשות רציפה בודקת גם בין נקודות הקצה.'),
    [{key:'axis', type:'select', label:travelText('Insertion direction', 'כיוון הכנסה'), value:'1x', choices:axisChoices},
      {key:'length',type:'number', unit:'length', min:0, value:10, label:travelText('Insertion distance', 'מרחק הכנסה')}],
    commit => { if (!accepted) return false; commit(accepted); return true; });
  if (!session.inputs) return;
  const originals = measuredOccurrences(session.original), moving = originals.filter(item => item.top === component.id), stationary = originals.filter(item => item.top !== component.id);
  const label = el('label', 'md-row md-row-wide'), slider = el('input'), status = el('div', 'md-note');
  slider.type = 'range'; slider.min = '0'; slider.max = '1'; slider.step = '.01'; slider.value = '0';
  slider.dataset.insertionProgress = ''; slider.setAttribute('aria-label', title); status.setAttribute('role', 'status');
  label.append(el('span', 't', travelText('Approach preview', 'תצוגת ההכנסה')), slider); session.host.append(label, status);
  let path;
  const show = () => {
    if (!path) return;
    const fraction = Math.min(Number(slider.value), path.hit?.fraction ?? 1);
    const trial = createMateTrial(session.original);
    const moved = trial.components.find(item => item.id === component.id);
    const transform = moved.transform ||= {};
    for (const key of travelAxes) transform[key] = (transform[key] || 0) + path.delta[key] * fraction;
    const hit = path.hit && Number(slider.value) >= path.hit.fraction ? path.hit : null;
    session.show(trial, hit);
  };
  const check = () => {
    const axis = session.inputs.axis.value;
    const length = featureControlValue({field:{type:'number', unit:'length', inputUnit:modelLengthUnit()}, input:session.inputs.length});
    accepted = null;
    if (!moving.length || !Number.isFinite(length) || length <= 0) {
      path = null; session.clear(); status.textContent = travelText('Choose a measurable part and a positive distance.', 'בחרו חלק מדיד ומרחק חיובי.'); return;
    }
    const delta = Object.fromEntries(travelAxes.map(key => [key, axis.endsWith(key) ? (axis.startsWith('-') ? -1 : 1) * length : 0]));
    let incomplete = false;
    const hit = firstInsertionContact(moving, stationary, delta, {surfaceContact:travelSurfaceContact, onIncomplete:() => {incomplete = true;} });
    path = {delta, hit};
    if (hit) {
      const blocker = stationary.find(item => item.id === hit.b);
      const where = travelAxes.map(key => modelLengthText((hit.bounds[key + '0'] + hit.bounds[key + '1']) / 2));
      const name = hit.precision === 'bounds' ? travelText('Possible obstruction', 'חסימה אפשרית') : travelText('First measured obstruction', 'חסימה ראשונה שנמדדה');
      status.textContent = name + ' · ' + blocker.label + ' · ' + modelLengthText(length * hit.fraction) +
        (hit.approximateLocation || hit.precision === 'bounds' ? ' · ≈ XYZ ' : ' · XYZ ') + where.join(' / ') + ' · ' + precisionCaption(hit.precision);
      if (incomplete) status.textContent += ' · ' + travelText('additional geometry may be unmeasured', 'ייתכן שיש גאומטריה נוספת שלא נמדדה');
    } else {
      const trial = createMateTrial(session.original);
      const moved = trial.components.find(item => item.id === component.id);
      moved.transform ||= {};
      for (const key of travelAxes) moved.transform[key] = (moved.transform[key] || 0) + delta[key];
      const solve = solveAssemblyMates(trial, {fixedComponentIds: trial.components.map(item => item.id)});
      if (solve.ok && solve.settled) accepted = trial;
      status.textContent = travelText('Continuous path is clear in the tested geometry', 'המסלול הרציף פנוי בגאומטריה שנבדקה') +
        (accepted ? '' : ' · ' + travelText('the final pose conflicts with existing mates', 'המיקום הסופי מתנגש עם קשרי ההרכבה'));
    }
    slider.value = '1'; show();
  };
  session.inputs.axis.addEventListener('change', check);
  session.inputs.length.addEventListener('input', check);
  slider.addEventListener('input', show);
  check();
}

async function scanMotionContact(assembly, source, duration, reportProgress) {
  const motor = source.motors?.[0];
  if (!['linear', 'rotary'].includes(motor?.type)) return null;
  const trial = createMateTrial(assembly);
  trial.motionStudies = [copyMotionStudy(source)];
  const rate = motor.type === 'linear' ? Math.abs(motor.stroke) / motor.duration : Math.abs(motor.rpm) * 6;
  const targetStep = motor.type === 'linear' ? .1 : 1;
  const samples = Math.max(1, Math.min(720, Math.ceil(rate * duration / targetStep)));
  const geometryCache = new WeakMap();
  const poseAt = time => evaluateMotionStudy(trial, source.id, time).ok ? measuredOccurrences(trial, geometryCache) : null;
  const unsupported = new Set();
  const scan = travelContactScan(poseAt, duration, samples, {surfaceContact:travelSurfaceContact,
    onIncomplete:(a,b) => unsupported.add(JSON.stringify([a.id,b.id]))});
  let step = scan.next(), batchStarted = performance.now();
  while (!step.done) {
    if (performance.now() - batchStarted > 24) {
      if (reportProgress(step.value) === false) return {cancelled:true};
      await new Promise(resolve => setTimeout(resolve, 0));
      batchStarted = performance.now();
    }
    step = scan.next();
  }
  const result = step.value;
  if (!result || result.failed) return result;
  const pose = result.hit && poseAt(result.time);
  const travelAt = time => {
    if (motor.type === 'rotary') return formatTravelAmount(motor.rpm * 6 * time) + '°';
    const elapsed = time / motor.duration, cycle = elapsed % 2;
    const phase = motor.reciprocate ? Math.min(cycle, 2 - cycle) : Math.min(1, elapsed);
    return modelLengthText(motor.stroke * phase);
  };
  return {...result, pose, unsupported:unsupported.size, travel:travelAt(result.time), resolution: motor.type === 'rotary' ? formatTravelAmount(rate * result.step) + '°' : modelLengthText(rate * result.step)};
}

export function attachMotionContact(actions, assembly, study, playback, commitDuration, status) {
  if (!['linear', 'rotary'].includes(study.motors?.[0]?.type)) return;
  const button = btn(travelText('Find first obstruction', 'איתור חסימה ראשונה'), async () => {
    if (!commitDuration()) return;
    playback.pause();
    button.disabled = true;
    try {
      status.textContent = travelText('Checking motion contacts…', 'בודק התנגשויות בתנועה…');
      const result = await scanMotionContact(assembly, study, playback.state.duration, progress => {
        if (E.assembly !== assembly || !button.isConnected) return false;
        status.textContent = travelText('Checking motion contacts…', 'בודק התנגשויות בתנועה…') + ' ' + Math.round(progress * 100) + '%';
      });
      if (result?.cancelled || E.assembly !== assembly || !button.isConnected) return;
      if (!result || result.failed) { status.textContent = travelText('The saved mates could not solve the sampled poses.', 'לא ניתן היה לפתור את קשרי ההרכבה בתנוחות שנדגמו.'); return; }
      if (result.hit) await playback.seek(result.safeTime);
      if (E.assembly !== assembly || !button.isConnected) return;
      showContact(assembly, result.pose || [], result.hit);
      const location = result.hit && (result.hit.approximateLocation ? ' · ≈ XYZ ' : ' · XYZ ') + travelAxes.map(axis => modelLengthText((result.hit.bounds[axis + '0'] + result.hit.bounds[axis + '1']) / 2)).join(' / ');
      status.textContent = (result.hit ? travelText('First measured obstruction', 'חסימה ראשונה שנמדדה') + ' · ' + result.travel + ' · ' +
        [result.hit.a, result.hit.b].map(id => result.pose.find(item => item.id === id)?.label || id).join(' ↔ ') + ' · ' + precisionCaption(result.hit.precision) + location :
        travelText('No new obstruction at sampled positions', 'לא נמצאה חסימה חדשה בנקודות שנדגמו')) + ' · ' +
        travelText('Sampling interval', 'מרווח דגימה') + ' · ' + result.resolution +
        (result.unsupported ? ' · ' + result.unsupported + ' ' + travelText('pairs had unsupported geometry', 'זוגות עם גאומטריה שאינה נתמכת') : '') +
        (result.baselineOverlaps ? ' · ' + result.baselineOverlaps + ' ' + travelText('initial overlaps', 'חפיפות במצב ההתחלתי') : '');
    } finally {button.disabled = false;}
  });
  button.dataset.motionContact = '';
  actions.appendChild(button);
}

export function clearMotionContact(assembly) {
  travelOverlays.delete(assembly);
}
