import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import * as slots from "../js/plan2d/stamp_slots.js";
import * as toast from "../js/ui/toast_place.js";
import * as nav from "../js/navigation_geometry.js";
import * as shell from "../js/pro_shell.js";
import { bulbTopic, autoTopic, pendingTopic } from "../js/coach_topics.js";
import { readField } from "../js/pro_dialog.js";
import { DIALOG_TEXT } from "../js/pro_dialog_strings.js";
import { parseLen, asLengthInput, unitLabel } from "../js/display_units.js";
import { normalizeWallKind } from "../js/wall_curves.js";
import { setLang, getLang, t } from "../js/i18n.js";
import { S as planner } from "../js/state.js";
import { configureFloorIO, pendingRoomPrompts, switchFloorAndWait } from "../js/floors.js";
import en from "../js/i18n/en_ui2.js";
import he from "../js/i18n/he_ui2.js";

test("planner UI dictionaries have matching keys and substitutions", () => {
  const signature = dict => Object.fromEntries(Object.entries(dict).map(([k,v]) => [k, String(v).match(/\{\w+\}/g)?.sort()]));
  assert.deepEqual(signature(en),signature(he));
  for (const side of [0,1]) assert.ok(Object.values(DIALOG_TEXT).every(pair => pair.length === 2 && pair[side].trim()));
  const words = side => signature(Object.fromEntries(Object.entries(DIALOG_TEXT).map(([k, pair]) => [k, pair[side]])));
  assert.deepEqual(words(0),words(1));
});

function load(file, name, bindings) {
  const source = readFileSync(new URL("../js/" + file + ".js", import.meta.url), "utf8");
  return Function(...Object.keys(bindings), sourceFunctionText(source, name) + "\nreturn " + name)(...Object.values(bindings));
}

test("A13 an L room gets an interior anchor, a valid centroid stays exact", () => {
  const poly = [[0,0],[200,0],[200,40],[40,40],[40,200],[0,200]].map(([x,y]) => ({x,y}));
  const p = slots.stampAnchor({x:65,y:65}, poly);
  assert.ok(slots.insidePoly(p.x,p.y,poly));
  assert.ok(Math.min(p.x,p.y,200-p.x,200-p.y) >= 16);
  assert.deepEqual(slots.stampAnchor({x:12.3,y:91}, poly), {x:12.3,y:91});
});

test("B3 switching cancels the queue even if stale handlers fire after returning", async () => {
  const S = planner, pending = pendingRoomPrompts, buttons = [];
  const floors = [{id:"a"},{id:"b"}], metadata = {a:{},b:{}};
  S.workspace = {activeFloor:"a",floors};
  S.roomMeta = metadata.a;
  configureFloorIO({sceneObject:()=>({}), applyData(_, {floorSwitch}){
    floorSwitch.activate();
    S.roomMeta=metadata[S.workspace.activeFloor];
    return true;
  }});
  let topology="original";
  const context={S, promptsOn:true, undecidedRooms:new WeakMap(), roomsTopologyKey:()=>topology,
    floorById:id=>floors.find(f=>f.id===id)};
  const defer=load("ui_tree","deferRooms",context), revisit=load("ui_tree","revisitRooms",context);
  let closed = 0, opened = 0, onClose, enter, focus;
  const noop = () => {};
  const offer = load("ui_tree", "offerNewRooms", {
    S, autoRoomName:()=>"Room", t:k=>k, roomClearArea:noop, roomAreaLabel:noop,
    requestAnimationFrame:fn=>{focus=fn;}, flash:noop, refreshTree:noop, render2D:noop,
    document:{createElement:()=>({focus:noop, select:noop, addEventListener(k,f){if(k==="keydown") enter=f; else buttons.push(f);}})},
    openModal(){opened++;return {body:{appendChild:noop},actions:{appendChild:noop},onClose(f){onClose=f;},close(){closed++;onClose();}};}
  });
  offer([{key:"1"},{key:"2"}],pending,defer);
  await switchFloorAndWait("b");
  assert.equal(closed,1);
  buttons[0](); focus();
  await switchFloorAndWait("a");
  buttons[1](); enter({key:"Enter"}); onClose();
  assert.deepEqual(metadata,{a:{},b:{}});
  assert.equal(opened,1);
  assert.equal(pending.size,0);
  const known=new Map([["1","1"],["2","2"],["3","3"]]);
  revisit(known); assert.equal(known.size,3);
  topology="edited"; revisit(known); assert.deepEqual([...known.keys()],["3"]);
});

test("B4 stair refusals survive axis sliding, repeat only on a new encounter", () => {
  const state={items:[{type:"stairs",id:4,x:0,z:0,w:100,d:200,h:200,steps:10}]};
  const move=profile=>nav.moveSurveyWalker(state,{x:0,z:101,y:0},0,-3,profile);
  const block=move({}).stairBlock;
  assert.deepEqual([block.reason,block.actual,block.limit],["step",20,0]);
  assert.equal(move({stepHeight:20,slopeLimit:30}).stairBlock.reason,"slope");
  assert.ok(!move({stepHeight:20,slopeLimit:45}).stairBlock);
  const encounter=nav.stairEncounter();
  assert.ok(encounter(block)); assert.ok(!encounter(block));
  encounter(null); assert.ok(encounter(block));
});

test("B4 the notice displays both lengths and opens the relevant walking control", () => {
  let action, message, opened=false, focused=false;
  const details={open:false};
  const notice=load("ui_survey","stairNotice",{
    t:(key,{actual,limit}={})=>actual ? [key,actual,limit] : key,
    fmtLen:cm=>cm*10+" mm",flash:(msg,_,a)=>{message=msg;action=a;},
    openSurvey:()=>{opened=true;},
    body:{querySelector(selector){
      assert.equal(selector,'[name="stepHeight"]');
      return {closest:()=>details,focus:()=>{focused=true;},scrollIntoView(){}};
    }}
  });
  notice({detail:{reason:"step",actual:17,limit:0}});
  assert.deepEqual(message,["walk_stair_step","170 mm","0 mm"]);
  action.run();
  assert.ok(opened && details.open && focused);
});

test("B5 roof measures only physical wall tops and keeps the 270 minimum", () => {
  const base=load("pro_actions","roofBase",{normalizeWallKind});
  assert.equal(base([{height:230,h:900}]),270);
  assert.equal(base([{height:310,elev:35},{kind:"railing",height:600},
    {kind:"roomDivider",height:700},{physical:false,height:800}]),345);
});

test("B5 roof dialog reads a unit suffix and rejects an invalid overhang before history", () => {
  const S={walls:[{height:300}],nodes:[]};
  let steps=0, form=null, roofs=0;
  const openRoof=load("pro_actions","openRoof",{S,t,unitLabel,proForm:(spec,apply)=>{form={spec,apply};},
    roofBase:load("pro_actions","roofBase",{normalizeWallKind}),roofFromWalls:(_,__,options)=>roofs++?options:null,
    pushHistory:()=>steps++,render2D(){}});
  openRoof();
  const overhang=form.spec.fields.find(f=>f.key==="overhang");
  assert.ok(readField(overhang,"bad").error); assert.ok(readField(overhang,"4 m").error);
  assert.equal(readField(overhang,"0.4 m").value,40);
  const values={type:"hip",pitch:30,overhang:40};
  assert.ok(form.apply(values)); assert.equal(steps,0); // walls that enclose nothing: say so, change nothing
  assert.equal(form.apply(values),undefined); assert.equal(steps,1); assert.equal(S.roof.overhang,40); assert.equal(S.roof.base,300);
});

test("B6 elevation edits accept signed lengths, reject invalid and read-only changes before history", () => {
  let enabled=true, steps=0;
  const field=load("workspace","elevationField",{editable:()=>enabled, input:()=>({setAttribute(){}}),
    t:k=>k, parseLen, asLengthInput, unitLabel, pushHistory:()=>steps++});
  const floor={elevation:40}, el=field(floor);
  el.value="oops"; el.onchange(); assert.equal(floor.elevation,40);
  el.value="-1.5 m"; el.onchange(); assert.equal(floor.elevation,-150);
  enabled=false; el.value="2 m"; el.onchange();
  assert.equal(floor.elevation,-150); assert.equal(steps,1); assert.ok(field(floor).disabled);
});

test("B7 refresh duplicates and evict routine messages before actions or errors", () => {
  const a={msg:"undo",action:"Undo"}, e={msg:"bad",kind:"error"}, r={msg:"saved"};
  assert.deepEqual(toast.toastDecision([a,e,r],r),{restart:2});
  assert.deepEqual(toast.toastDecision([a,e,r],{msg:"new"}),{remove:2});
  assert.deepEqual(toast.toastDecision([a,r,e],{msg:"another",kind:"error"}),{remove:1});
  assert.deepEqual(toast.toastDecision([a,e],{msg:"new"}),{remove:-1});
  assert.deepEqual(toast.toastDecision([a,e,r],{...a}),{restart:0});
});

test("B7 duplicate restarts the timer and keeps a working idempotent dismiss handle", () => {
  const timers=new Map(), noop=()=>{};
  const toastRoot={children:[],appendChild(el){this.children.push(el);}};
  const flash=load("ui","flash",{
    toastRoot,quiet:0,prepareToast:toast.prepareToast,placeToasts:noop,requestAnimationFrame:fn=>fn(),
    setTimeout(fn,ms){const id={};timers.set(id,{fn,ms});return id;},
    clearTimeout:id=>timers.delete(id),
    document:{createElement:()=>({setAttribute(key,value){this[key]=value;},querySelector:()=>({}),classList:{add:noop,remove:noop},
      addEventListener:noop,appendChild:noop,remove(){toastRoot.children=toastRoot.children.filter(el=>el!==this);}})}
  });
  const dismiss=flash("saved"), first=[...timers.keys()][0];
  assert.equal(toastRoot.children[0].role,"status");
  assert.match(toastRoot.children[0].innerHTML,/>i</);
  flash("saved");
  assert.equal(toastRoot.children.length,1); assert.ok(!timers.has(first));
  assert.deepEqual([...timers.values()].map(t=>t.ms),[2400]);
  dismiss(); dismiss();
  assert.deepEqual([...timers.values()].map(t=>t.ms),[300]);
  flash("undo",null,{label:"Undo",run:noop});
  assert.deepEqual([...timers.values()].map(t=>t.ms),[300,4500]);
  flash("changed","success");
  flash("blocked","error");
  assert.deepEqual(toastRoot.children.map(el=>el.role),["status","status","alert"]);
  assert.match(toastRoot.children[1].innerHTML,/>✓</);
  assert.match(toastRoot.children[2].innerHTML,/>!</);
});

test("B8 drag retains a free offset, drops the area then hides a covered name", () => {
  const boxes=[{x:50,y:38,w:30,h:20},{x:50,y:62,w:80,h:20}];
  const chip={x:105,y:62,w:12,h:12};
  assert.equal(slots.dragStamp(boxes,[chip],0,0,true),2);
  assert.equal(slots.dragStamp(boxes,[chip],20,0,true),1);
  assert.equal(slots.dragStamp(boxes,[chip],20,0,false),0);
  assert.equal(slots.dragStamp(boxes,[{...chip,x:70,y:50}],20,0,true),0);
});

test("B9 relabelling preserves command mode and typed text", async () => {
  const el=()=>({setAttribute(k,v){this[k]=v;},lastChild:{}});
  const parts=Object.fromEntries([".ps-modes",".ps-suggest",".ps-mic",".ps-cmd-input"].map(k=>[k,el()]));
  const modes=["ai","cmd"].map(psMode=>({...el(),dataset:{psMode}}));
  const bar={dataset:{mode:"cmd",psBar:"plan"},classList:{contains:()=>false},querySelector:k=>parts[k],querySelectorAll:()=>modes};
  const input=parts[".ps-cmd-input"]; input.value="wall";
  const lang=getLang(), doc=globalThis.document;
  globalThis.document={documentElement:{},querySelectorAll:()=>[]};
  try {
    const labels=[];
    for(const language of ["he","en"]) {
      await setLang(language);
      shell.relabelCommandBar(bar);
      assert.equal(input.value,"wall"); assert.equal(bar.dataset.mode,"cmd");
      labels.push([...Object.values(parts).map(p=>p["aria-label"]),input.placeholder,modes[1].lastChild.textContent]);
    }
    labels[0].forEach((s,i)=>{assert.ok(s);assert.notEqual(s,labels[1][i]);});
  } finally { await setLang(lang); globalThis.document=doc; }
});

test("B10 what next is only a manual fallback on a plan with rooms", () => {
  const ctx={roomCount:1,empty:false};
  assert.equal(bulbTopic(ctx).id,"what_next");
  assert.equal(autoTopic(ctx),null); assert.equal(pendingTopic(ctx),null);
  assert.equal(bulbTopic({empty:true}).id,"first_plan");
  assert.equal(bulbTopic({...ctx,selType:"stairs"}).id,"stairs_selected");
});

test("C1 low zoom symbols shrink smoothly except selections", () => {
  for(const [normal,small] of [[11,5],[7.98,2.5]]) {
    assert.equal(slots.symbolRadius(.1,normal,small,false),small);
    assert.equal(slots.symbolRadius(.2,normal,small,true),normal);
    assert.equal(slots.symbolRadius(.5,normal,small,false),normal);
    assert.ok(Math.abs(slots.symbolRadius(.35,normal,small,false)-(normal+small)/2)<1e-8);
  }
});
