import {registerHooks} from "node:module";
import {readFileSync} from "node:fs";
import {sourceFunctionText} from "./source_function.mjs";

// Each tab has its own ES module state. Only browser rendering, the DOM and
// the socket boundary are substituted. The real scene codec runs in each tab.
const ui = readFileSync("js/ui.js","utf8");
const scene = ["readSettledPlan","sceneObject","serialize","applyData","sceneRequestGuard","prepareProjectImport","applyDataRequest","loadPlanCatalogue", "savedRelations","loadPlanNodes","finishSceneApply","syncDocumentControls"]
  .map(name=>sourceFunctionText(ui,name)).join("\n");
const browserUI = `
import {floorList} from "./floor_scene.js";
import {pointerEdit,settleBeforeRead} from "./wall_protection.js";
import {S,uid,fin,hexStr} from "./state.js";
import {planDocumentChanged,isApplyingRemote} from "./plan_sync.js";
import {FURN} from "./furniture.js";
import {CLEAR_RULE,loadClears} from "./constraint_engine.js";
import {rememberWallSolve} from "./wall_constraints.js";
import {projectIdStart, repairDuplicateIds, normalizeProjectScenes} from "./core/project_store.js";
import {wallCurveGeom,wallHeights} from "./wall_curves.js";
import {ensureWallTypes} from "./wall_types.js";
import {keptOnLoad} from "./item_keep_plan.js";
import {savedItemFinish,savedWallFinish} from "./item_finishes.js";
import {savedProduct} from "./catalog/placing.js";
import {exportSpatialProject,sceneDefaults} from "./core/spatial_project.js";
import {exportParametricProject,importParametricProject,rebuildProject} from "./core/project.js";
import {normalizeMarkers} from "./markers.js";
import {normalizeSlabOpenings} from "./slab_openings.js";
import {normalizeStacks} from "./stack.js";
import {normalizeSurvey,normalizeSurveyFeatures} from "./survey.js";
import {normalizeNavigationProfile} from "./navigation_profile.js";
import {normalizePlanningGuide} from "./planning_guide.js";
import {mergeBaselineArchives,newDocumentKey,normalizeBaselines,normalizeRedesign} from "./redesign.js";
import {normalizeDrawings} from "./saved_drawings.js";
import {normalizePlanStyle} from "./plan_style.js";
import {normalizeCutaway} from "./wall_cut.js";
import {packSheet,unpackSheet} from "./blueprint_trace.js";
import {loadMEP} from "./mep.js";
import {ensureSmartHome,loadSmart,snapshotSmart} from "./smarthome.js";
import {usedCustomModels,attachMeshModels,registerProjectMeshModels} from "./model_catalog.js";
import {loadProjectBoards,projectBoards} from "./cabinet/custom_boards.js";
import {projectNeedsBuilder,loadModeler as fetchModeler,modelerNow as residentModeler} from "./modeler_launch.js";
let builder, resident;
export function delayBuilder(promise) { builder=promise; }
const loadModeler=()=>builder ? builder.then(model=>resident=model) : fetchModeler();
const modelerNow=()=>resident || residentModeler();
const BLANK_SITE = {...S.site};
let applyRequestGeneration = 0;
const noop = ()=>{}, has3D = ()=>false, plan = null, withoutRoomPrompts = fn=>fn();
const refreshCatalogSelect=noop,syncPlanStyleUI=noop,syncCutawayUI=noop,syncBlueprintTraceControls=noop,
  setQualityPreset=noop,updatePlanGizmo=noop,refreshMEPPanel=noop,syncEnvUI=noop,fitView=noop,
  render2D=noop,frameView=noop,applyEnv=noop,select=sel=>{S.sel=sel};
export const fillProps=noop,refreshTree=noop,flash=message=>S.notices.push(message);
${scene}
export {readSettledPlan,sceneObject,serialize,applyData,sceneRequestGuard,prepareProjectImport,syncDocumentControls};
`;
const views = {
  "ui.js":browserUI,
  "plan2d.js":"export const render2D=()=>{},requestRenderHUD=()=>{}",
  "view3d.js":"export const isWalk=()=>false",
  "ui_tree.js":"export const withoutRoomPrompts=fn=>fn()",
  "ui_mep.js":"export const renderPanel=()=>{}",
  "ui_props.js":"export const select=()=>{}"
};

let worldId = 0;
export async function tabs(t, names) {
  if (!globalThis.localStorage) {
    const storage = new Map();
    globalThis.localStorage = {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    };
    t.after(() => delete globalThis.localStorage);
  }
  const world = ++worldId;
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(),{documentElement:{dataset:{}},body:{dataset:{}},getElementById:()=>null,querySelectorAll:()=>[]});
  globalThis.location = {protocol:"http:",host:"localhost"};
  const hooks = registerHooks({
    resolve(specifier,context,next) {
      const resolved = next(specifier,context);
      const tab = context.parentURL && new URL(context.parentURL).searchParams.get("tab");
      if (tab && resolved.url.includes("/js/") && !resolved.url.includes("?tab="))
        resolved.url += "?tab="+tab;
      return resolved;
    },
    load(url,context,next) {
      const path = new URL(url);
      const file = path.pathname.split("/js/").at(-1);
      if (path.searchParams.has("tab") && file === "plan_sync.js") {
        // Observe the production queues without changing their scheduling.
        const source = readFileSync(path,"utf8") + `
          export const pendingWork = () => [incoming, switching, ...Array.from(channels.values(), c=>c.tail)];
          export const journalForTest = () => host.snapshot();
        `;
        return {format:"module",source,shortCircuit:true};
      }
      if (path.searchParams.has("tab") && Object.hasOwn(views,file))
        return {format:"module",source:views[file],shortCircuit:true};
      return next(url,context);
    }
  });
  t.after(()=>hooks.deregister());
  const apps = {};
  let queue = [];
  const turn = ()=>new Promise(resolve=>setImmediate(resolve));
  async function open(code,tab=code) {
    const load = (name, suffix="")=>import("../../js/"+name+".js?tab="+world+"-"+tab+suffix);
    const {S,canEditPlan} = await load("state");
    const net = await load("net"), sync = await load("plan_sync"), history = await load("history");
    const visit = await load("visit"), ui = await load("ui"), floors = await load("floors");
    floors.configureFloorIO(ui);
    S.notices = [];
    net.NET.code = code;
    const Socket = class {
      readyState=1;
      send(text) {
        const msg = JSON.parse(text);
        if (msg.t==="msg") queue.push({...msg,from:code});
      }
      close(){this.readyState=3;this.onclose();}
    };
    function reconnect() {
      globalThis.WebSocket = Socket;
      net.connect();
      const socket = net.NET.ws;
      socket.onopen();
      return socket;
    }
    const socket = reconnect();
    const deliver = m=>net.NET.ws.onmessage({data:JSON.stringify(m)});
    sync.initPlanSync();
    visit.initVisit();
    apps[code]={S,canEditPlan,net,sync,history,visit,ui,floors,deliver,socket,load,reconnect};
  }
  for (const code of names) await open(code);
  await turn();
  async function replaceHost(scene) {
    await open("host","reloaded");
    const host=apps.host;
    await turn();
    await host.ui.applyData(structuredClone(scene));
    host.history.resetSharedDocumentHistory();
    host.deliver({t:"admitted",room:"apt:host"});
    return host;
  }
  function deliver(msg) {
    if (msg.to) apps[msg.to].deliver(msg);
    else for (const [code,app] of Object.entries(apps)) if (code!==msg.from) app.deliver(msg);
  }
  async function pump(expect) {
    const deadline = performance.now()+30000;
    while (performance.now()<deadline) {
      await turn();
      if (!queue.length) {
        const work = () => Object.values(apps).flatMap(app=>app.sync.pendingWork());
        const pending = work();
        const results = await Promise.all(pending);
        // Encoding dispatches a transfer whose completion depends on the
        // acknowledgements this loop delivers. Keep pumping while it runs.
        const transfers = Promise.all(results.map(result=>result?.ok));
        const settled = await Promise.race([transfers.then(()=>true), turn().then(()=>false)]);
        await turn();
        const current = work();
        if (queue.length || current.length !== pending.length || current.some((p,i)=>p!==pending[i])) continue;
        if (settled && (!expect || expect())) return;
        await new Promise(resolve=>setTimeout(resolve,3));
        continue;
      }
      const next = queue;
      queue = [];
      for (const msg of next) deliver(msg);
    }
    throw Error("Transport did not settle");
  }
  function admit(code,right="edit") {
    const host = apps.host, guest = apps[code], room = "apt:host";
    host.net.NET.admissions[code] = right;
    host.deliver({t:"joined",code,room});
    guest.deliver({t:"admitted",room});
    guest.deliver({t:"joined",code:"host",room});
  }
  return {apps,admit,open,turn,pump,deliver,replaceHost,take(){const messages=queue;queue=[];return messages;}};
}
