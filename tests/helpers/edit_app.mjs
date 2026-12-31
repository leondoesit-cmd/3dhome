import "./israel_region.mjs";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./source_function.mjs";

// Run the planner's pointer code, history and serializer in Node. Only the
// DOM, drawing surface and view updates are replaced.
export async function editApp({realSelection=false,realTree=false,sourceOf=url=>readFileSync(new URL(url),"utf8")}={}) {
  const noop = ()=>{};
  const context = new Proxy({measureText:s=>({width:String(s).length*6})}, {
    get:(obj,key)=>obj[key] ?? noop
  });
  const canvas = ()=>Object.assign(new EventTarget(),{
    width:800,height:600,offsetParent:{},style:{},getContext:()=>context,
    classList:{add:noop,remove:noop,toggle:noop},setAttribute:noop,
    getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})
  });
  const plan = canvas(), hud = canvas();
  globalThis.document = Object.assign(new EventTarget(),{
    documentElement:{dataset:{},getAttribute:()=>null,setAttribute:noop},
    body:{dataset:{},classList:{add:noop,remove:noop,contains:()=>false}},
    getElementById:id=>id==="plan"?plan:id==="plan-hud"?hud:null,
    querySelector:()=>null, querySelectorAll:()=>[], createElement:canvas
  });
  globalThis.window = Object.assign(new EventTarget(),{
    location:{href:"http://localhost/"},
    matchMedia:()=>({matches:true,addEventListener:noop,removeEventListener:noop})
  });
  globalThis.location = {protocol:"http:",host:"localhost"};
  globalThis.localStorage = {getItem:()=>null,setItem:noop,removeItem:noop};
  globalThis.getComputedStyle = ()=>({getPropertyValue:()=>"#fff"});
  globalThis.requestAnimationFrame = noop;
  globalThis.cancelAnimationFrame = noop;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "three" || specifier.startsWith("three/")) {
        const file = specifier === "three/tsl" ? "three.tsl.js" :
          specifier.startsWith("three/addons/") ? specifier.slice(6) : "three.webgpu.js";
        return {url:new URL("../../vendor/three/"+file,import.meta.url).href,shortCircuit:true};
      }
      return next(specifier,context);
    },
    load(url, context, next) {
      if (realSelection && url.endsWith("/js/ui_props.js")) return next(url,context);
      if (realTree && url.endsWith("/js/ui_tree.js")) return next(url,context);
      if (url.endsWith("/js/ui_props/cons.js") || url.endsWith("/js/ui_props.js") || url.endsWith("/js/ui_tree.js")) {
        let source = sourceOf(url);
        const names = url.endsWith("/js/ui_props.js") ? ["select"] : url.endsWith("/js/ui_tree.js") ? ["refreshTree"] : ["fillProps"];
        for (const name of names) {
          const body = name === "select" ? "S.sel=selection;" : "";
          source = source.replace(sourceFunctionText(source,name),`function ${name}(selection){${body}}`);
        }
        return {format:"module",source,shortCircuit:true};
      }
      if (url.endsWith("/js/ui.js")) {
        let source = sourceOf(url);
        for (const name of ["syncDocumentControls","finishSceneApply","flash"]) {
          const body = name === "flash" ? "S.notices.push(message);" : "";
          source = source.replace(sourceFunctionText(source,name),`function ${name}(message){${body}}`);
        }
        return {format:"module",source,shortCircuit:true};
      }
      if (url.endsWith("/js/ui_survey.js")) {
        const source = sourceOf(url);
        return {format:"module",source:source+"\nexport {exportSurvey,reportSurvey};",shortCircuit:true};
      }
      if (url.endsWith("/interaction/mep_tools.js")) {
        const source = sourceOf(url);
        return {format:"module",source:source+"\nexport {commitOffsetWall};",shortCircuit:true};
      }
      return next(url,context);
    }
  });
  const load = name=>import("../../js/"+name+".js");
  const {S} = await load("state");
  const ui = await load("ui");
  (await load("ui/ui_locals")).uiLocals.AL_ACTS = {};
  const history = await load("history");
  const tools = await load("interaction/mep_tools");
  const rooms = await load("interaction/room_tools");
  const geometry = await load("geometry");
  const wall = await load("interaction/wall_edit");
  const interaction = await load("interaction");
  interaction.initInteraction();
  const floors = await load("floors");
  floors.configureFloorIO(ui);
  S.notices = [];
  function inspectorFields() {
    const lookup = document.getElementById;
    const fields = new Map();
    document.getElementById = id=>{
      if (!/^(w_|o_|i_|r_|nd_|strengthSlider)/.test(id)) return lookup(id);
      if (!fields.has(id)) fields.set(id,Object.assign(canvas(),{value:"",closest:()=>null,querySelectorAll:()=>[]}));
      return fields.get(id);
    };
    return {fields,restore:()=>{ document.getElementById = lookup; }};
  }
  function pointer(type,x,z,extra={}) {
    const event = Object.assign(new Event(type),{
      pointerId:1,pointerType:"mouse",button:0,buttons:1,clientX:x,clientY:z,offsetX:x,offsetY:z,...extra
    });
    if (type === "pointerdown") interaction.interactionLocals.pointerDown(event);
    else if (type === "pointermove") interaction.interactionLocals.planMove(event);
    else plan.dispatchEvent(event);
  }
  function drag(x,z,toX=x,toZ=z,extra={}) {
    pointer("pointerdown",x,z,extra);
    if (x !== toX || z !== toZ) pointer("pointermove",toX,toZ,extra);
    pointer("pointerup",toX,toZ,extra);
  }
  // Break: the press asks for a size, and Apply cuts there. Without a window to
  // answer, take the size it opens with. A wall that offers none is cut, or
  // refused, by the press.
  async function breakWall(x,z) {
    const {planWallBreak,commitWallEdit} = await load("wall_solve_plan"), {hitWall} = await load("interaction/hit_test");
    const target = hitWall(x,z), before = S.walls.length;
    (await load("state")).installPlannerHistory(history.pushHistory); // as js/main.js does
    drag(x,z);
    if (!target || S.walls.length !== before) return null;
    const distance = Math.round(geometry.wallProject(target,x,z).s-geometry.wallCuts(target).a);
    const plan = planWallBreak(S,{wall:target.id,end:"a",distance});
    if (plan.ok && !commitWallEdit(plan)) throw Error("the previewed break was not applied");
    return plan;
  }
  return {S,ui,history,breakWall,tools,rooms,geometry,wall,load,interaction,plan,pointer,drag,inspectorFields,close:()=>hooks.deregister()};
}

export function seed(S, length = 600) {
  Object.assign(S, {
    nodes:[{x:0,z:0},{x:length,z:0}], walls:[{id:1,a:0,b:1,thickness:10,height:270}],
    openings:[], items:[], roomMeta:{}, idc:20, drawing:false, drawWalls:[],
    drawFrom:null, arcDraft:null, offsetDraft:null, sel:null, osnap:true, notices:[]
  });
}

// Use the real sharing protocol and a local transport. The guest sends a
// diff against the last committed plan, even while the host is editing.
export async function sharePlan(t,app) {
  const {S,load,ui,history} = app;
  t.mock.method(globalThis,"setInterval",()=>0);
  (await load("floors")).ensureFloors();
  await ui.applyData(ui.serialize());
  S.nodes.forEach((n,i)=>n.vid="v"+i);
  Object.assign(S.workspace,{id:"held",documentKey:"held",role:"editor"});
  history.resetSharedDocumentHistory();
  const net = await load("net"), sync = await load("plan_sync");
  const {planVersion} = await load("plan_sync/visit");
  const {readPlan,diffPlans} = await load("plan_sync/changes");
  const sent = [];
  const original = globalThis.WebSocket;
  t.after(()=>{
    sync.closeSharedHome();
    net.disconnect();
    globalThis.WebSocket = original;
  });
  globalThis.WebSocket = class {
    readyState = 1;
    send(text){sent.push(JSON.parse(text).data);}
    close(){this.readyState = 3; this.onclose();}
  };
  net.NET.code = "host";
  net.connect();
  const ws = net.NET.ws;
  ws.onopen();
  sync.initPlanSync();
  const deliver = data=>ws.onmessage({data:JSON.stringify(data)});
  deliver({t:"admitted",room:"apt:host"});
  deliver({t:"joined",room:"apt:host",code:"guest"});
  net.NET.admissions.guest = "edit";
  const turn = ()=>new Promise(resolve=>setImmediate(resolve));
  await turn();
  const hello = {projectId:"held",documentKey:"held",session:1,page:"guest",planVersion};
  const receive = data=>deliver({t:"msg",from:"guest",data:{...hello,...data}});
  receive({k:"plan_hello"});
  await turn();
  const snapshot = sent.find(packet=>packet?.k==="plan_sync");
  if (!snapshot) throw Error("Missing host snapshot");
  let sequence = 0;
  function guestEdit(row, field, value) {
    const before = readPlan(S);
    const original = row[field];
    row[field] = value;
    const changes = diffPlans(before,readPlan(S,before));
    row[field] = original;
    if (!changes.some(c=>c.field===field)) throw Error("Missing guest edit");
    return ()=>receive({k:"plan_op_req",start:snapshot.start,rightVersion:snapshot.rightVersion,
      sequence:++sequence,option:null,changes});
  }
  const slide = (id,s)=>guestEdit(S.openings.find(o=>o.id===id),"s",s);
  return {sync,slide,guestEdit,turn};
}
