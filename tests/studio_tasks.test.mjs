import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import { parseBinding } from "../js/pro_catalog.js";
import { ACTION_ACCESS } from "../js/ui/action_metadata.js";
import { toolNeedMessage } from "../js/pro_needs.js";
import { PRO_EDITORS, proTools, proLabel } from "../js/pro_catalog.js";
import { MAX_MAIN, STUDIO_LOOKS, STUDIO_TASKS, studioLook, studioTasks, taskForBinding } from "../js/studio_tasks.js";

const toolsOf = task => task.main.concat(...task.more.map(group => group.tools));

for (const editor of PRO_EDITORS) {
  test(`${editor}: every catalog tool is in exactly one task`, () => {
    const placed = studioTasks(editor).flatMap(toolsOf);
    assert.equal(placed.length, proTools(editor).length);
    assert.equal(new Set(placed).size, placed.length, "no tool twice");
  });
  test(`${editor}: a task shows at most ${MAX_MAIN} main tools, and each one exists`, () => {
    for (const task of studioTasks(editor)) {
      const wanted = STUDIO_TASKS[editor].find(def => def.id === task.id).main;
      assert.equal(task.main.length, wanted.length, `${task.id}: a main tool is misspelt or belongs to another task`);
      assert.ok(task.main.length > 0 && task.main.length <= MAX_MAIN, task.id);
    }
  });
  test(`${editor}: every exception and every claim names something real`, () => {
    const rows = proTools(editor);
    const real = new Set(rows.flatMap(t => [t.tab, `${t.tab}/${t.group}`, `${t.tab}/${t.group}/${t.label}`]));
    for (const def of STUDIO_TASKS[editor]) for (const path of [...def.takes, ...def.also]) assert.ok(real.has(path), path);
  });
  test(`${editor}: tasks, tools and groups have Hebrew names`, () => {
    for (const task of studioTasks(editor)) {
      assert.match(task.name.he, /[\u0590-\u05ff]/, task.id);
      for (const tool of task.main) if (/^[a-z]/i.test(tool.label) && !/^(DXF|IFC|STEP|PNG)/.test(tool.label))
        assert.ok(proLabel(tool.label, "he"), tool.label);
    }
  });
}

test("the rail has five to seven tasks; view and project open from the header", () => {
  for (const editor of PRO_EDITORS) {
    const tasks = studioTasks(editor), rail = tasks.filter(t => !t.header);
    assert.ok(rail.length >= 5 && rail.length <= 7, editor);
    assert.deepEqual(tasks.filter(t => t.header).map(t => t.id), ["view", "project"]);
  }
});

test("Project opens the library pane in a collapsed tree and on compact screens", () => {
  const tool = studioTasks("model").find(t=>t.id==="project").main.find(t=>t.label==="Model library");
  const ribbon = readFileSync(new URL("../js/pro_ribbon.js",import.meta.url),"utf8");
  const [setTab] = modelerFunctionTexts(["setTab"]);
  const run = Function("document","root","whenModelerOpen","showModelerSheet","parseBinding","rememberTool","scheduleLibThumbs","histPanel","canEditPlan",
    "ACTION_ACCESS","toolNeedMessage","S","he","M",
    [setTab, ...["pressTarget", "runProBinding"].map(name => sourceFunctionText(ribbon,name))].join("\n")+"\nreturn {runProBinding,setTab}");
  for (const compact of [false,true]) {
    let shown = false;
    const element = id=>({id, on:false, setAttribute(){}, getAttribute:()=>id,
      classList:{toggle(name,on){this.owner.on=on;}}});
    const tabs = ["parts","lib"].map(element), panes = ["parts","lib"].map(element);
    for (const item of [...tabs,...panes]) item.classList.owner = item;
    const panel = {querySelectorAll:selector=>selector==="[data-tab]"?tabs:panes};
    const root = {
      classList:{contains:key=>key==="md-left-collapsed"},
      querySelector(selector) {
        if (selector==="#mdToggleLeft") return {click(){shown=true;}};
        return tabs.find(tab=>selector==='[data-tab="'+tab.id+'"]');
      },
    };
    const document = {body:{classList:{contains:()=>compact}},getElementById:()=>root};
    const actions = run(document,root,fn=>fn(),key=>{shown=key==="tree";},parseBinding,()=>{},()=>{},null,()=>true,
      ACTION_ACCESS, toolNeedMessage, {}, () => false, key => key);
    for (const tab of tabs) {
      tab.closest = selector=>selector === "[hidden]" ? null : panel;
      tab.click = ()=>actions.setTab(tab.id);
    }
    actions.setTab("parts");
    assert.equal(actions.runProBinding(tool.bind),true);
    assert.equal(shown,true);
    assert.deepEqual(panes.map(p=>p.on),[false,true]);
  }
});

test("More keeps header tasks on both layouts and marks their open sheet", () => {
  const phone = readFileSync(new URL("../js/studio_shell/phone.js",import.meta.url),"utf8");
  const functions = ["visibleTab","syncTabs","showSheet"].map(name=>sourceFunctionText(phone,name)).join("\n");
  let wide = false, side = false;
  const more = {dataset:{task:"more"},parentNode:{dataset:{editor:"model"}},setAttribute(key,value){this[key]=value;}};
  const document = {querySelector:()=>null,querySelectorAll:()=>[more]};
  const rows = [];
  const TABS = {model:{tabs:["sketch","features","assembly","reference"],extra:{},root:()=>({append(){}})}};
  const deps = {document,TABS,wide:()=>wide,onSide:()=>side,studioTasks,layout:()=>({overlay:false}),closeSheet(){},
    msg:k=>k,rtl:()=>"ltr",taskName:t=>t.id,el:()=>({append(){},focus(){},setAttribute(){}}),
    mirrorSwitch:()=>null,rowButton:label=>(rows.push(label),{dataset:{}}),iconButton(){},taskBody(){},markActive(){},S:{}};
  const show = Function(...Object.keys(deps),"let sheet,sheetAt,sheetOpener;\n"+functions+"\nreturn showSheet")(...Object.values(deps));
  for ([wide,side] of [[false,false],[true,false],[false,true]]) {
    rows.length = 0;
    show("model","more");
    const missing = studioTasks("model").filter(t=>t.header || (!wide && !side && !TABS.model.tabs.includes(t.id)));
    assert.deepEqual(rows.slice(0,missing.length),missing.map(t=>t.id));
    assert.equal(rows[missing.length],"tools");
    show("model","project",true);
    assert.equal(more["aria-expanded"],"true");
  }
});

test("a tool picked elsewhere marks its own task", () => {
  assert.equal(taskForBinding("plan", "tool:wall"), "draw");
  assert.equal(taskForBinding("plan", "nothing:here"), null);
});

test("three looks; an unknown stored one falls back to the friendly home app, the default", () => {
  assert.deepEqual(STUDIO_LOOKS.map(l => l.id), ["friendly", "studio", "precision"]);
  assert.equal(studioLook("classic").id, "friendly");
});
