import { canDrag, isLayerVisible, layerRank } from './layers.js';
import { conSatisfied } from './wall_constraints.js';
import { relationMark, shownRelations, tagAt } from './planner_3d_relations.js';
import { pushHistory } from './history.js';
import { makeArcFromThreePoints, pointAtWall, arcPaintSteps } from './wall_curves.js';
import { offsetGhost, resolveWallDrawDefaults } from './wall_draw.js';
import { ghostLabels, ghostSpecs, ghostRectangle } from './build3d_ghost.js';
import { hideBuildGhost, syncBuildGhost } from './view3d/build_ghost.js';
import { build3dPrefs } from './build3d_prefs.js';
import { placementPose } from './build3d_pose.js';
import { groundSampleOk, isCabinetItem, planBounds, touchCommitsOnRelease, aimCounts, dragPlanPoint, dragSamplePlan, itemDragGrabY, viewScale } from './build3d_input.js';
import { dragProbe3D, samplePlannerRay } from './view3d/drag_probe.js';
import { initBuild3DUI, openDesigner, updateBuild3DUI } from './build3d_ui.js';
import { openingDrawDefaults } from './opening_draw_defaults.js';
import { dragReleaseLost } from './interaction/lost_release.js';
import { schedulePlanCommit } from './plan_sync.js';
import { fitCabDraftView } from './interaction/fit_cabinet_tool.js';
import { ensureMEP, layerNodeY, layerRunY, nodeKindDef, snapMEPPoint } from './mep.js';
import { footprint } from './layout_analysis.js';
import { FURN, knownVSpan } from './furniture.js';
import { canEditPlan, S, SNAP_GRID } from './state.js';
import { THREE } from './three_lazy.js';
import { getMainCamera, has3D, plannerPointer3D, plannerPlanePoint3D, requestRender, toggleWalk, isWalk, toggleWalkView, walkViewMode, setPlannerRenderHook, setLegacyTouchEdit } from './view3d.js';
import { editableSurveyFeature, previewSurveyVertex, surveyVertexPlane, snapSurveyVertex } from './survey_vertex.js';
import { st } from './survey_strings.js';
import { dispatchPlannerInput, pointerOpeningStation, cancelPlannerGesture, setPlannerInputView } from './planner_input.js';
import { itemTransformHeld } from './picture_idle.js';
import { touchClaims3D, isTouchTap } from './planner_touch.js';
import { onAfterRender, render2D } from './plan2d.js';
import { movePlanToolsTo } from './plan_tools_dock.js';
import { wallGeom, detectRooms } from './geometry.js';
import { t, onLangChange } from './i18n.js';
import { wallsButton } from './ui_wall_view.js';
import { initCameraViews } from './camera_views_ui.js';
import { fmtLen } from './display_units.js';
import { clampTagX, placeTag } from './tag_stack.js';

let pane, canvas, hud, modeButton, lookButton, personButton, dragId=null, lastInput=null, look=false, constraintHits=[];
/* Touch in the 3D pane: see planner_touch.js for who owns a finger. A second
   finger always navigates. */
const touchIds=new Set();
let touchTap=null;
const TAP_SLOP=10, TAP_MS=450;
let roofButton;
let vertexHits=[],vertexDrag=null;
let planLayersWereHidden=null;
const LAYERS_3D_KEY='mf_plan_layers_3d';
function saved3DLayersHidden(){
  try { return localStorage.getItem(LAYERS_3D_KEY)!=='0'; } catch (_) { return true; }
}
function splitVisible(){
  const center=document.getElementById('center-canvas');
  return !!center&&!center.classList.contains('max-view-2d')&&!center.classList.contains('max-view-3d');
}
function set3DChrome(active){
  const body=document.body;
  if(active){
    /* Layers are still available from the always-visible workflow button, but
       3D starts with the model unobscured.  Remember the independent 2D
       preference and do not re-hide the card on every canvas pointerdown. */
    if(!body.classList.contains('planner-3d-active')){
      planLayersWereHidden=body.classList.contains('workflow-hide-layers');
      body.classList.add('planner-3d-active');
      body.classList.toggle('workflow-hide-layers',saved3DLayersHidden());
      window.dispatchEvent(new Event('planner-viewport'));
    }
    return;
  }
  if(!body.classList.contains('planner-3d-active'))return;
  body.classList.remove('planner-3d-active');
  body.classList.toggle('workflow-hide-layers',!!planLayersWereHidden);
  planLayersWereHidden=null;
  window.dispatchEvent(new Event('planner-viewport'));
}
function cancelVertex(){
  if (vertexDrag && S.action === "surveyVertex") S.action = null;
  schedulePlanCommit();
  vertexDrag=null;requestRender();
}
function vertexInput(phase,e){
  if(phase==='down'){
    if(!canEditPlan()||S.placeType||!vertexHits.length||S.tool!=='select'||!S.workspace?.survey?.enabled||!isLayerVisible('structure')||layerRank('structure')!==0)return false;
    const r=pane.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
    const hit=vertexHits.map(h=>({...h,distance:Math.hypot(h.x-x,h.y-y)})).filter(h=>h.distance<=(e.pointerType==='touch'?22:12)).sort((a,b)=>a.distance-b.distance)[0];
    const f=hit&&S.surveyFeatures.find(f=>f.id===hit.id);
    if(!editableSurveyFeature(S,f)||!f.points[hit.index])return false;
    S.action="surveyVertex";
    vertexDrag={id:f.id,index:hit.index,plane:surveyVertexPlane(f,hit.index),original:JSON.stringify(f),floor:S.workspace?.activeFloor,preview:f};
    return true;
  }
  if(!vertexDrag)return false;
  const d=vertexDrag,current=S.surveyFeatures.find(f=>f.id===d.id);
  if(phase==='cancel'||!canEditPlan()||S.tool!=='select'||!S.workspace?.survey?.enabled||layerRank('structure')!==0||
      !editableSurveyFeature(S,current)||d.floor!==S.workspace?.activeFloor||JSON.stringify(current)!==d.original){cancelVertex();return true;}
  const p=plannerPlanePoint3D(e.clientX,e.clientY,d.plane.origin,d.plane.normal);
  const candidate=p&&previewSurveyVertex(S,d.id,d.index,snapSurveyVertex(p,d.plane,S.gsnap?SNAP_GRID:0));
  if(candidate)d.preview=candidate;
  if(phase==='up'){
    if(candidate&&JSON.stringify(candidate)!==d.original){pushHistory(st('edit'));S.surveyFeatures=S.surveyFeatures.map(f=>f.id===d.id?candidate:f);S.dirty3D=true;render2D();}
    cancelVertex();
  }
  requestRender();paintPlanner3D();return true;
}
function gameActive() { return !!document.body?.matches('.zombies-on,.lava-on,.rc-on'); }
function activate() {
  if(gameActive()) return;
  /* Split is an editing plan with a live 3D preview. Keep its shared command
     deck in the plan even when a pointer edits the 3D canvas; otherwise every
     click makes the whole menu jump between panes. Only the input surface
     changes for that gesture. */
  if(splitVisible()){
    set3DChrome(false);
    movePlanToolsTo('view-2d');
  }else{
    set3DChrome(true);
    movePlanToolsTo('view-3d');
  }
  document.documentElement.dataset.plannerViewport='3d';
  S.edit3D=true;
  setPlannerInputView({id:'3d',scale:lastInput?.scale||1,width:pane?.clientWidth||1,height:pane?.clientHeight||1});
}
/* A finger on a tool whose press would commit previews while it is down and
   commits where it is lifted (build3d_input.js touchCommitsOnRelease): the
   moves go out with no buttons held, as a hover. */
let holdCommit=false,touchDown=null,lastTouchTap=null;
const hover=e=>({clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,pointerType:e.pointerType,buttons:0});
/* A double-click / double-tap on a cabinet opens the cabinet designer. */
function cabinetAt(e){
  if((S.tool&&S.tool!=='select')||S.placeType||!canEditPlan())return null;
  const hit=plannerPointer3D(e.clientX,e.clientY)?.hit;
  return hit?.kind==='item'&&isCabinetItem(hit.ref)&&canDrag(hit)?hit.ref:null;
}
/* A piece drag samples the ray against the horizontal plane through the
   grabbed point (dragGrab = its height, set by a press that started a
   one-piece drag) and carries the ray and the aimed wall face as `drag`; the
   fit-cabinet tool gets `drag` with its usual point (build3d_input.js). */
let dragGrab=null;
function dragInput(e,plan,viewport,bounds){
  const base=plan.plane?null:plannerPointer3D(e.clientX,e.clientY,viewport);
  const roots=S.sel?.kind==='items'?S.sel.refs:S.sel?.ref?[S.sel.ref]:[];
  const probe=dragProbe3D(e.clientX,e.clientY,plan.plane?roots:[],viewport);
  if(!probe)return base;
  const {ray,wall}=probe,flat=plannerPlanePoint3D(e.clientX,e.clientY,{x:0,y:plan.grabY,z:0},{x:0,y:1,z:0},viewport);
  const aim=wall&&aimCounts(flat,ray.o,wall)?{wallId:wall.id,nx:wall.nx,nz:wall.nz,x:wall.point.x,y:wall.point.y,z:wall.point.z}:null;
  const drag={ray,aim,grabY:plan.grabY};
  if(!plan.plane)return base?{...base,drag}:null;
  const point=dragPlanPoint(flat,aim,bounds);
  if(!point)return null;
  const r=viewport.rect,y=aim?aim.y:plan.grabY;
  const scale=viewScale(r.height,getMainCamera()?.fov,Math.hypot(point.x-ray.o.x,y-ray.o.y,point.z-ray.o.z));
  return {point,hit:null,scale,width:r.width,height:r.height,drag};
}
function sample(e) {
  const viewport=samplePlannerRay(e.clientX,e.clientY);
  if(!viewport)return null;
  const plan=dragSamplePlan(S,dragGrab);
  const bounds=plan?.plane?planBounds(S):null;
  const input=plan?dragInput(e,plan,viewport,bounds):plannerPointer3D(e.clientX,e.clientY,viewport);
  // a ray near the horizon meets the ground far past the plan: keep the last good sample
  if(!input||(!input.hit&&!groundSampleOk(input.point,plan?.plane?bounds:planBounds(S))))return null;
  if(!constraintHits.length)return {...input,event:e,constraint:null};
  const r=pane.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
  const constraint=tagAt(constraintHits,x,y)?.con||null;
  return {...input,event:e,constraint};
}
function send(phase,e) {
  if (phase === 'down' && queuedOverlay) {
    cancelAnimationFrame(queuedOverlay); queuedOverlay = 0;
    paintPlanner3D();
  }
  if(vertexInput(phase,e))return true;
  const input=sample(e) || ((phase==='up'||phase==='cancel') && lastInput ? {...lastInput,event:e} : null);
  if(!input){if(phase!=='move')dragGrab=null;return false;}
  lastInput=input;
  const itemDrop = phase === 'up' && S.action === 'item';
  const sent=dispatchPlannerInput(phase,input);
  if (phase === 'up' || phase === 'cancel') schedulePlanCommit();
  dragGrab=phase==='down'?itemDragGrabY(S,input.hit):phase==='move'?dragGrab:null;
  const selectMove = phase === 'move' && S.tool === 'select' && (!S.action || S.action === 'item');
  const itemPress = phase === 'down' && S.tool === 'select' && S.action === 'item';
  if (!selectMove || S.items3D.size || S.dirty3D || S.repaint3D) requestRender();
  // After picking up or dropping an item, paint its clearances with the
  // first scene frame. The pre-pick flush above still keeps hit boxes current.
  if(selectMove || itemPress || itemDrop) queueOverlayPaint(); else paintPlanner3D();
  return sent;
}
/* Each button is a toggle with a fixed name and an on-state. The names used to
   flip to the other mode ("Walk" became "Orbit", "Look" became "Build / edit"),
   so a pressed button named the mode you were NOT in. The tooltip says what a
   click does next instead. */
function navButton(icon) {
  const b=document.createElement('button');b.type='button';
  const i=document.createElement('i');i.className='ph '+icon;i.setAttribute('aria-hidden','true');
  b.append(i,document.createElement('span'));return b;
}
function setNav(b,label,title,on) {
  const s=b.querySelector('span');if(s.textContent!==label)s.textContent=label;
  b.title=title;b.setAttribute('aria-pressed',String(on));
}
function labels() {
  if(roofButton)setNav(roofButton,t('invisible_roof'),t('invisible_roof_hint'),!!S.invisibleRoof);
  const walking=isWalk();
  setNav(modeButton,t('planner_walk'),t(walking?'planner_orbit':'planner_walk'),walking);
  // first / third person only means something while walking
  if(personButton){setNav(personButton,t('planner_third_person'),t('planner_person'),walking&&walkViewMode()==='tpv');personButton.hidden=!walking;}
  setNav(lookButton,t('planner_look'),t(look?'planner_build':'planner_look'),look);
}
export function syncPlannerViewport(mode) {
  if(!pane)return;
  cancelVertex();cancelPlannerGesture(); dragId=null; dragGrab=null;
  if(mode==='3d') activate();
  else { set3DChrome(false); movePlanToolsTo('view-2d'); setPlannerInputView(null); document.documentElement.dataset.plannerViewport='plan'; }
  labels(); requestRender();
}
export function initPlanner3D() {
  pane=document.getElementById('view-3d'); canvas=document.getElementById('v3d');
  if(!pane||!canvas)return;
  S.edit3D=true;
  const cancelCapture = e => {
    if (dragId == null || (e.pointerId != null && e.pointerId !== dragId)) return;
    const id = dragId;
    dragId = dragGrab = touchTap = touchDown = null;
    holdCommit = false;
    touchIds.clear();
    cancelVertex();
    cancelPlannerGesture();
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  };
  canvas.addEventListener("lostpointercapture", cancelCapture);
  window.addEventListener("blur", cancelCapture);
  window.addEventListener("planner-cancel-gesture", cancelCapture);
  window.addEventListener('keydown',e=>{
    if(e.key!=='Escape')return;
    cancelVertex();
    if(dragId != null) cancelCapture({});
    else if(itemTransformHeld()) cancelPlannerGesture();
  },true);
  window.addEventListener('blueprint:render',()=>{S.dirty3D=true;requestRender();});
  window.addEventListener('layers:changed',()=>{S.dirty3D=true;requestRender();});
  window.addEventListener('planner-door-toggle',e=>{const o=e.detail.opening;if(o&&canEditPlan()){pushHistory();o.open=e.detail.open;S.dirty3D=true;requestRender();}});
  const old=document.getElementById('edit3dBtn');if(old)old.hidden=true;
  hud=document.createElement('canvas');hud.id='planner-3d-hud';hud.setAttribute('aria-hidden','true');pane.append(hud);
  const bar=document.createElement('div');bar.className='planner-navigation';bar.setAttribute('role','toolbar');
  modeButton=navButton('ph-person-simple-walk');modeButton.className='pn-walk';
  modeButton.onclick=()=>{cancelVertex();cancelPlannerGesture();activate();toggleWalk();labels();requestRender();};
  lookButton=navButton('ph-hand-grabbing');lookButton.className='pn-look';lookButton.onclick=()=>{cancelVertex();cancelPlannerGesture();activate();look=!look;labels();};
  const person=navButton('ph-user-focus');personButton=person;person.className='pn-person';person.onclick=()=>{cancelVertex();cancelPlannerGesture();activate();if(!isWalk())toggleWalk(true);toggleWalkView();labels();};
  roofButton=navButton('ph-umbrella-simple');roofButton.className='pn-roof';roofButton.id='planner-invisible-roof';
  roofButton.onclick=()=>{S.invisibleRoof=!S.invisibleRoof;S.dirty3D=true;const cb=document.getElementById('cb_invisible_roof');if(cb)cb.checked=S.invisibleRoof;window.dispatchEvent(new Event('planner-navigation-restored'));labels();requestRender();};
  // Walls: Up / Cutaway / Down and how a cut wall looks (js/ui_wall_view.js)
  bar.append(modeButton,lookButton,person,roofButton,wallsButton());pane.append(bar);
  // Preview (Transparent / Solid / Outline), the chain strip and the hint chip
  initBuild3DUI(pane,bar);
  initCameraViews(pane,bar); // saved viewpoints and the lens
  window.addEventListener('build3d:prefs',()=>{requestRender();paintPlanner3D();});
  // a pane too narrow for the names keeps the icons; the names stay on the tooltips
  const fit=()=>{bar.classList.remove('pn-icons');if(bar.scrollWidth>bar.clientWidth+1)bar.classList.add('pn-icons');};
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(fit).observe(pane);
  window.addEventListener('walls3d:changed',fit);onLangChange(fit);labels();onLangChange(labels);window.addEventListener('planner-navigation-restored',labels);
  document.getElementById('plan')?.addEventListener('pointerdown',()=>{
    cancelVertex();
    set3DChrome(false);
    movePlanToolsTo('view-2d');setPlannerInputView(null);document.documentElement.dataset.plannerViewport='plan';
  },true);
  canvas.addEventListener('pointerdown',e=>{
    /* The edit handler may stop propagation before the pane's first-use
       listener sees it. Dismiss the onboarding bubble on the real action. */
    document.body.classList.add('used-3d');
    if(!has3D()||gameActive()||e.button!==0||look)return;
    activate();
    if(e.pointerType==='touch'){
      touchIds.add(e.pointerId);
      if(touchIds.size>1){
        // second finger: abandon any edit so the pinch/pan below gets both
        // (a held preview committed nothing yet, so there is nothing to cancel)
        if(dragId!=null){if(!holdCommit){cancelVertex();cancelPlannerGesture();}if(canvas.hasPointerCapture(dragId))canvas.releasePointerCapture(dragId);dragId=null;}
        holdCommit=false;touchTap=null;touchDown=null;dragGrab=null;return;
      }
      touchDown={id:e.pointerId,x:e.clientX,y:e.clientY,t:performance.now()};
      const twice=lastTouchTap&&isTouchTap(lastTouchTap,{x:e.clientX,y:e.clientY},touchDown.t,24,350);
      const cab=twice&&cabinetAt(e);
      if(cab){lastTouchTap=null;touchDown=null;openDesigner(cab);e.preventDefault();e.stopImmediatePropagation();return;}
      const input=sample(e);
      if(!touchClaims3D(S.tool,input&&input.hit,S.sel,S.placeType)){touchTap={id:e.pointerId,x:e.clientX,y:e.clientY,t:performance.now()};return;}
      if(touchCommitsOnRelease(S)){
        holdCommit=true;dragId=e.pointerId;canvas.setPointerCapture(e.pointerId);send('move',hover(e));
        e.preventDefault();e.stopImmediatePropagation();return;
      }
    }
    if (!canEditPlan()) {
      if (send("down", e)) send("up", e);
      return;
    }
    if(send('down',e)){dragId=e.pointerId;canvas.setPointerCapture(e.pointerId);e.preventDefault();e.stopImmediatePropagation();}
  },true);
  canvas.addEventListener('pointermove',e=>{
    if(!has3D()||gameActive()||look)return;
    if(dragReleaseLost(dragId,e)){
      dragId=null;
      send('up',e);
      if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
      return;
    }
    if(touchTap&&touchTap.id===e.pointerId&&Math.hypot(e.clientX-touchTap.x,e.clientY-touchTap.y)>TAP_SLOP)touchTap=null;
    if(dragId===e.pointerId&&holdCommit)send('move',hover(e));
    else if(dragId===e.pointerId||(!e.buttons&&e.pointerType!=='touch'&&document.documentElement.dataset.plannerViewport==='3d'))send('move',e);
  });
  for(const type of ['pointerup','pointercancel'])canvas.addEventListener(type,e=>{
    if(e.pointerType==='touch'){
      touchIds.delete(e.pointerId);
      const now=performance.now(),down=touchDown;touchDown=null;
      // remembered for a double-tap (a cabinet opens in the designer)
      lastTouchTap=type==='pointerup'&&down&&down.id===e.pointerId&&isTouchTap(down,{x:e.clientX,y:e.clientY},now,TAP_SLOP,TAP_MS)?{x:e.clientX,y:e.clientY,t:now}:null;
      // a still, short touch that did not orbit is a tap: select what is under it
      const tap=touchTap;touchTap=null;
      if(type==='pointerup'&&tap&&tap.id===e.pointerId&&dragId==null&&!touchIds.size&&
        isTouchTap(tap,{x:e.clientX,y:e.clientY},now,TAP_SLOP,TAP_MS)){
        if(send('down',e))send('up',e);
        return;
      }
    }
    if(dragId!==e.pointerId)return;
    if(holdCommit){
      // the held preview commits where the finger lifts; a cancelled touch commits nothing
      holdCommit=false;dragId=null;
      if(type==='pointerup'&&send('down',e))send('up',e);
      if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
      e.preventDefault();e.stopImmediatePropagation();return;
    }
    send(type==='pointerup'?'up':'cancel',e);dragId=null;
    if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
    e.preventDefault();e.stopImmediatePropagation();
  },true);
  // Suppress legacy mouse edit listeners; navigation continues to its own
  // handlers when Look or the right button is used. Touch is suppressed only
  // while this pane owns the gesture (an edit captured above) — otherwise the
  // view's one-finger orbit and two-finger pinch/pan run as usual.
  setLegacyTouchEdit(false);
  for(const type of ['mousedown','touchstart','touchmove','touchend'])canvas.addEventListener(type,e=>{
    if(gameActive()||look||!canEditPlan())return;
    if(type.startsWith('touch')?dragId!=null:e.button===0){e.preventDefault();e.stopImmediatePropagation();}
  },{capture:true,passive:false});
  canvas.addEventListener('dblclick',e=>{if(!look&&!gameActive()){
    // a cabinet opens in the designer (the plan's double-click turns a piece instead)
    const cab=cabinetAt(e);
    if(cab)openDesigner(cab);else send('double',e);
    e.preventDefault();e.stopImmediatePropagation();
  }},true);
  /* A 2D paint only has to redraw this pane's overlay canvas. Asking for a 3D
     frame on each one kept the post-processed view from ever going idle: the
     warning glow alone paints the HUD every 45 ms. Model edits reach the 3D
     view through S.dirty3D / S.repaint3D on their own; what a 2D paint can
     change unannounced is the selection (its outline and the cut it keeps), so
     a new selection is the one thing that asks for a frame here. */
  onAfterRender(()=>{queueOverlayPaint();if(selectionChanged())requestRender();});
  setPlannerRenderHook(()=>paintOverlayFrame(document.timeline?.currentTime));
}
let queuedOverlay = 0, overlayFallback = 0, lastOverlayTime = null;
function paintOverlayFrame(time) {
  if (queuedOverlay) cancelAnimationFrame(queuedOverlay);
  if (overlayFallback) clearTimeout(overlayFallback);
  queuedOverlay = overlayFallback = 0;
  if (time != null && time === lastOverlayTime) return;
  lastOverlayTime = time;
  paintPlanner3D();
}
function queueOverlayPaint() {
  if (queuedOverlay || overlayFallback) return;
  queuedOverlay = requestAnimationFrame(time => {
    queuedOverlay = 0;
    // The scene may still render later in this same frame. Its hook paints the
    // final camera pose immediately; an idle scene paints after its RAF callbacks.
    overlayFallback = setTimeout(() => paintOverlayFrame(time), 0);
  });
}
// Clip homogeneous coordinates before division, so a point behind the eye
// cannot remove a visible neighboring edge or mirror it across the canvas.
function clipOverlayEdge(a,b,webgpu){
  let enter=0,leave=1;
  const test=(da,db)=>{
    if(da<0&&db<0)return false;
    if(da<0)enter=Math.max(enter,da/(da-db));
    if(db<0)leave=Math.min(leave,da/(da-db));
    return enter<=leave;
  };
  if(!test(a.w+a.x,b.w+b.x)||!test(a.w-a.x,b.w-b.x)||
     !test(a.w+a.y,b.w+b.y)||!test(a.w-a.y,b.w-b.y)||
     !test(webgpu?a.z:a.w+a.z,webgpu?b.z:b.w+b.z)||!test(a.w-a.z,b.w-b.z))return null;
  return [enter===0?a:a.clone().lerp(b,enter),leave===1?b:a.clone().lerp(b,leave)];
}
let seenSel=null,seenKind,seenRef,seenRefs,seenCount=0;
function selectionChanged(){
  const s=S.sel||null,refs=s?s.refs:undefined,count=refs?refs.length:0;
  if(s===seenSel&&(!s||(s.kind===seenKind&&s.ref===seenRef&&refs===seenRefs&&count===seenCount)))return false;
  seenSel=s;seenKind=s?s.kind:undefined;seenRef=s?s.ref:undefined;seenRefs=refs;seenCount=count;
  return true;
}
/* What each 3D-pane ghost needs from modules Node tests cannot load cheaply
   (js/build3d_ghost.js takes them as deps). The pointer's plan point only
   counts while the 3D pane is the input surface; in Split, a draft drawn on
   the plan is previewed from its own state. */
function ghostDeps(){
  const in3D=document.documentElement.dataset.plannerViewport==='3d'&&lastInput?.point;
  let wallDefaults;
  return {state:S,get wallDefaults(){return wallDefaults??=resolveWallDrawDefaults();},openingDefaults:openingDrawDefaults,openingStation:pointerOpeningStation,catalog:FURN,placePose:placementPose,
    fitCabDraft:fitCabDraftView,cursor:in3D?{x:lastInput.point.x,z:lastInput.point.z}:null,itemSpan:it=>knownVSpan(it),
    mepRunY:r=>layerRunY(r.sys,r.layer),
    mepNodeAt:(x,z)=>{const m=ensureMEP(),p=m.place&&snapMEPPoint(x,z),k=p&&nodeKindDef(m.place.sys,m.place.kind);return p?{x:p.x,z:p.z,y:layerNodeY({layer:m.layer,elev:k?k.elev:30})}:null;}};
}
export function paintPlanner3D() {
  const active=hud&&has3D()&&!gameActive(),w=active?pane.clientWidth:0,h=active?pane.clientHeight:0;
  if(!w||!h){hideBuildGhost();updateBuild3DUI(true);return;}
  const dpr=Math.min(devicePixelRatio||1,2);
  if(hud.width!==Math.round(w*dpr)||hud.height!==Math.round(h*dpr)){hud.width=Math.round(w*dpr);hud.height=Math.round(h*dpr);}
  const c=hud.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
  constraintHits=[];
  const camera=getMainCamera();if(!camera)return;
  const matrix=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const webgpu=camera.coordinateSystem===THREE.WebGPUCoordinateSystem;
  const toClip=p=>new THREE.Vector4(p.x,p.y??2,p.z,1).applyMatrix4(matrix);
  const toScreen=v=>({x:(v.x/v.w+1)*w/2,y:(1-v.y/v.w)*h/2});
  const project=p=>{const v=toClip(p);return v.w>0&&v.z>=(webgpu?0:-v.w)&&v.z<=v.w?toScreen(v):null;};
  function path(points,color='#26b99a',closed=false){
    if(points.length<2)return;
    const ps=points.map(toClip);let last=null;
    c.strokeStyle=color;c.lineWidth=2;c.beginPath();
    if(ps.every(v=>v.w>0&&Math.abs(v.x)<=v.w&&Math.abs(v.y)<=v.w&&v.z>=(webgpu?0:-v.w)&&v.z<=v.w)){
      ps.forEach((v,i)=>{const p=toScreen(v);if(i)c.lineTo(p.x,p.y);else c.moveTo(p.x,p.y);});
      if(closed)c.closePath();
      c.stroke();return;
    }
    for(let i=1;i<ps.length+(closed?1:0);i++){
      const edge=clipOverlayEdge(ps[i-1],ps[i%ps.length],webgpu);
      if(!edge){last=null;continue;}
      if(last!==edge[0]){const a=toScreen(edge[0]);c.moveTo(a.x,a.y);}
      const b=toScreen(edge[1]);c.lineTo(b.x,b.y);last=edge[1];
    }
    c.stroke();
  }
  /* Where a tag anchored at `q` is drawn: held inside the pane and, with
     `stack`, clear of the tags before it (js/tag_stack.js). Click boxes take
     the returned point, never `q`. */
  const tags=[],frame={w,h};
  function place(q,tw,stack=true){
    const box={x:q.x,y:q.y-5,w:tw+10,h:22},at=stack?placeTag(tags,box,frame):{x:clampTagX(box,frame),y:box.y};
    tags.push({...box,x:at.x,y:at.y});
    return {x:at.x,y:at.y+5};
  }
  function label(p,text,stack=false){const q=project(p);if(!q)return null;c.font='12px system-ui';const tw=c.measureText(text).width,at=place(q,tw,stack);c.fillStyle='#10212ded';c.fillRect(at.x-tw/2-5,at.y-16,tw+10,22);c.fillStyle='#fff';c.textAlign='center';c.fillText(text,at.x,at.y);return at;}
  /* The volumes (js/view3d/build_ghost.js) show what each tool will build;
     in Outline mode, and while walking, the thin lines below do it alone. */
  const prefs=build3dPrefs(),deps=ghostDeps(),wire=prefs.mode==='outline'||isWalk();
  syncBuildGhost(wire?[]:ghostSpecs(S,deps),prefs);
  updateBuild3DUI(isWalk());
  const end=S.previewPt;
  // the pointer's ring belongs to an armed tool; left behind, it marked nothing
  if(end&&(S.placeType||(S.tool&&S.tool!=='select'))){const p=project(end);if(p){c.strokeStyle='#26b99a';c.beginPath();c.arc(p.x,p.y,5,0,Math.PI*2);c.stroke();}}
  const start=(S.drawLanding || S.nodes[S.drawFrom]);
  if(start&&end&&S.drawing){if(wire){const wallH=deps.wallDefaults.height;path([start,end]);path([{...start,y:wallH},{...end,y:wallH}]);path([end,{...end,y:wallH}]);}label({x:(start.x+end.x)/2,z:(start.z+end.z)/2},fmtLen(Math.hypot(end.x-start.x,end.z-start.z)));}
  if((wire||end?.roomPending)&&S.rectDraft&&end){
    const r=ghostRectangle(S,deps);
    path([{x:r.x0,z:r.z0},{x:r.x1,z:r.z0},{x:r.x1,z:r.z1},{x:r.x0,z:r.z1}],r.blocked?"#ed705a":r.pending?"#faac38":undefined,true);
  }
  if(wire&&S.roomGhost){const r=S.roomGhost.rect;path([{x:r.x0,z:r.z0},{x:r.x1,z:r.z0},{x:r.x1,z:r.z1},{x:r.x0,z:r.z1}],S.roomGhost.blocked?'#ed705a':'#26b99a',true);}
  if(wire&&S.arcDraft&&end){const a=S.nodes[S.arcDraft.startNode]||S.arcDraft.startPoint,arc=a&&S.arcDraft.through?makeArcFromThreePoints(a,S.arcDraft.through,end):null;if(arc){const n=arcPaintSteps(arc.L);path(Array.from({length:n+1},(_,i)=>pointAtWall(arc,arc.L*i/n)));}else if(a)path([a,end]);}
  if(S.offsetDraft){const w=S.walls.find(w=>w.id===S.offsetDraft.hostId),g=w&&offsetGhost(w,S.offsetDraft.dist,S.offsetDraft.side||1);if(g){if(wire)path([g.a,g.b],'#faac38');label(g.b,fmtLen(g.dist));}}
  // the outline stands where the click would put the piece, turned the way it would face
  if(wire&&S.placeType&&end&&FURN[S.placeType]){const at=deps.cursor||end,pose=placementPose(S.placeType,at.x,at.z);if(pose)path(footprint({...FURN[S.placeType],...pose}),'#26b99a',true);}
  if(S.markerPreview)label(S.markerPreview,'+');
  if(wire&&S.mep?.route){const r=S.mep.route;path([...r.pts,...(r.preview?[r.preview]:[])],'#faac38');}
  // sizes the plan prints on the same drafts: a rectangle / room's width × depth, an opening's width and its distance to the nearer wall end
  for(const l of ghostLabels(S,deps))label(l,l.lens.map(v=>fmtLen(v)).join(' × ')+(l.gap!=null?'  ↔ '+fmtLen(l.gap):''));
  if(S.sel?.kind==='wall'&&!isWalk()){const g=wallGeom(S.sel.ref);if(g){path([g.a,g.b],'#f8be49');label({x:(g.a.x+g.b.x)/2,z:(g.a.z+g.b.z)/2,y:30},fmtLen(g.L));}}
  if(S.sel?.kind==='room'&&!isWalk()){const r=detectRooms().find(r=>r.key===S.sel.ref);if(r)path(r.pts,'#f8be49',true);}
  const cons=!isWalk()&&Number.isFinite(layerRank('annotations'))?shownRelations():[];
  if(cons.length){
    const byId=list=>{const map=new Map();for(const o of list)if(!map.has(String(o.id)))map.set(String(o.id),o);return id=>map.get(String(id));};
    const find={wall:byId(S.walls),opening:byId(S.openings)};
    for(const con of cons){
      const mark=relationMark(con,find,v=>fmtLen(v,{domain:'plan'}));if(!mark)continue;
      const color=conSatisfied(con)?'#3c78dc':'#e14646';
      for(const line of mark.lines)path(line,color);
      for(const tag of mark.tags){
        const q=label(tag.at,tag.text,true);if(!q)continue;
        const box={con,x:q.x,y:q.y-5,w:c.measureText(tag.text).width+10},end=project(tag.at);
        constraintHits.push(box);
        // a tag moved aside to stay readable keeps a thin line to its mark
        const edge=box.y+Math.sign(end.y-box.y)*11;
        if(Math.abs(end.y-box.y)>14||Math.abs(end.x-box.x)>box.w/2){c.strokeStyle=color;c.lineWidth=1;c.beginPath();c.moveTo(Math.max(box.x-box.w/2,Math.min(box.x+box.w/2,end.x)),edge);c.lineTo(end.x,end.y);c.stroke();}
      }
    }
  }
  vertexHits=[];
  const surveyVisible = S.workspace?.survey?.enabled && isLayerVisible('structure');
  const surveyEditable = surveyVisible && S.tool==='select' && layerRank('structure')===0;
  for(const original of surveyVisible ? S.surveyFeatures||[] : []){
    const f=vertexDrag?.id===original.id?vertexDrag.preview:original;
    path(f.points,'#93a9fb',f.kind==='face');
    if(surveyEditable&&editableSurveyFeature(S,f))for(let index=0;index<f.points.length;index++){
      const q=project(f.points[index]);if(!q)continue;
      c.fillStyle='#f8be49';c.fillRect(q.x-5,q.y-5,10,10);vertexHits.push({...q,id:f.id,index});
    }
    if(vertexDrag?.id===f.id){const p=f.points[vertexDrag.index];label(p,`${fmtLen(p.x, { suffix: false })}, ${fmtLen(p.y, { suffix: false })}, ${fmtLen(p.z)}`);}
  }
  window.dispatchEvent(new CustomEvent('planner-overlay-3d',{detail:{context:c,project,path,label,place,width:w,height:h,wire}}));
}
