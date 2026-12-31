import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import {pauseStructureSync,readPlanSnapshot} from "../js/plan_sync.js";
import { acceptRemote, sameProject } from "../js/net.js";
import { cleanRemoteComment } from "../js/collaboration.js";

// Browser entry points import the renderer; run their parsed declarations with controlled services.
async function load(file, name, services) {
  const source = await readFile(new URL("../js/" + file, import.meta.url), "utf8");
  return runInNewContext("(" + sourceFunctionText(source, name) + ")", services);
}
const host = { code: "owner", owner: "owner", joined: true, members: { viewer: {}, editor: {} }, admissions: { viewer: "view", editor: "edit" } };
const guest = { code: "viewer", owner: "owner", joined: true, members: { owner: {}, editor: {} }, admissions: {} };
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("Friends visits use the plan handshake and never answer legacy scene requests", async () => {
  const callbacks = {}, sent = [];
  const net = { on: (event, fn) => { callbacks[event] = fn; },
    sendData: (data, to) => sent.push({data,to}), NET:{roster:[{code:"owner"}]}, joinRoom:room=>sent.push(room) };
  const services = {net, VISIT:{friend:null},visitGeneration:0, serialize:()=>"home", friendRoomId:()=>"apt:owner",
    followFriendPlan:code=>sent.push(code), enterWalk(){},flash(){},t:()=>"",window:{dispatchEvent(){}},CustomEvent,
    isVisiting:()=>false, captureHistorySession:()=>null, parkHomeHistory:()=>null, resetSharedDocumentHistory:()=>{},
    isDirty:()=>true, keepHome:async()=>{ sent.push("kept"); return true; }, parkPersonalHome:home=>sent.push("parked " + home)};
  const init = await load("visit.js","initVisit",services);
  const visit = await load("visit.js","startVisit",services);
  init();
  await visit({code:"owner"});
  assert.deepEqual(sent,["kept","parked home","apt:owner","owner"], "unsaved work is kept before the visit starts");
  assert.equal(callbacks.data,undefined);
  assert.equal(acceptRemote("scene_req","viewer",host),false);
  assert.equal(acceptRemote("scene","owner",guest),false);
});

test("collaboration handler ignores unadmitted comments and missing project IDs", async () => {
  const callbacks = {}, state = { workspace: { id: "project", comments: [], role: "viewer" } };
  const init = await load("collaboration.js", "initCollaboration", {
    network: { on: (event, fn) => { callbacks[event] = fn; }, connect() {}, sameProject, acceptRemote, remoteContext: () => host },
    listening: false, S: state, cleanRemoteComment,
  });
  await init();
  const comment = { id: "one", text: "comment", at: 5 };
  callbacks.data({ from: "stranger", data: { k: "project_comment", projectId: "project", comment } });
  callbacks.data({ from: "viewer", data: { k: "project_comment", comment } });
  callbacks.data({ from: "viewer", data: { k: "project_present", projectId: "project", scene: {} } });
  assert.equal(state.workspace.comments.length, 0);
  callbacks.data({ from: "viewer", data: { k: "project_comment", projectId: "project", comment } });
  callbacks.data({ from: "viewer", data: { k: "project_comment", projectId: "project", comment } });
  assert.deepEqual(state.workspace.comments, [{ id: "one", text: "comment", author: "", at: 5, target: { kind: "project", id: null }, resolved: false }]);
  // a peer's comment without a target or text is dropped, not stored to break the review panel
  callbacks.data({ from: "viewer", data: { k: "project_comment", projectId: "project", comment: { id: "two" } } });
  callbacks.data({ from: "viewer", data: { k: "project_comment", projectId: "project", comment: { id: "three", text: "x", target: 7 } } });
  assert.equal(state.workspace.comments.length, 2);
  assert.deepEqual(state.workspace.comments[1].target, { kind: "project", id: null });
});

test("approval cards expose all three actions and isolate friend codes in Hebrew", async () => {
  class Element {
    constructor() { this.children = []; }
    set innerHTML(_) { assert.fail("untrusted names must be plain text"); }
    appendChild(node) { this.children.push(node); }
    replaceChildren() { this.children = []; }
    addEventListener(event, fn) { this[event] = fn; }
  }
  for (const lang of ["en", "he"]) {
    const box = new Element(), decisions = [], code = "ABCD-EFGH", name = "<img onerror=alert(1)>";
    const render = await load("ui_friends.js", "renderKnocks", {
      $: () => box, document: { createElement: () => new Element() }, getLang: () => lang,
      net: { NET: { knocks: { [code]: { code, name } } }, answerKnock: (...args) => decisions.push(args) },
    });
    render(); render();
    assert.equal(box.children.length, 1);
    const [label, actions] = box.children[0].children;
    assert.ok(label.textContent.includes(name));
    if (lang === "he") assert.ok(label.textContent.includes("\u2068" + code + "\u2069"));
    assert.deepEqual(actions.children.map((b) => b.textContent), lang === "en"
      ? ["Allow view", "Allow edit", "Deny"] : ["אפשר צפייה", "אפשר עריכה", "דחה"]);
    actions.children.forEach((button) => button.click());
    assert.deepEqual(decisions, [[code, "view"], [code, "edit"], [code, "deny"]]);
  }
});

test("a snapshot waits for the restored scene and its revision", async () => {
  const resume = pauseStructureSync(), nested = pauseStructureSync();
  let floor = "upper", read = false;
  const result = readPlanSnapshot(() => { read = true; return {floor}; });
  resume();
  await tick();
  assert.equal(read,false);
  floor = "ground";
  nested();
  assert.deepEqual(await result,{scene:{floor:"ground"},rev:0});
});
