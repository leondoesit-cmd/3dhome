import test from "node:test";
import assert from "node:assert/strict";
import { syncBadge, initSyncBadge } from "../js/studio_shell/sync_badge.js";
import {readFileSync} from "node:fs";
import {NET} from "../js/net.js";
import {sourceFunctionText} from "./helpers/source_function.mjs";

function badgeDOM(t,status) {
  class Element {
    children=[];
    dataset={};
    setAttribute(name,value) { this[name]=value; }
    append(...children) { this.children.push(...children); }
    appendChild(child) { this.append(child); }
    replaceChildren(...children) { this.children=children; }
    insertBefore(child,before) { this.children.splice(this.children.indexOf(before),0,child); }
    querySelector(selector) {
      return this.children.find(el=>selector.includes(".st-sync") ? el.className==="st-sync" : el.dataset.ph==="undo");
    }
  }
  const body=new Element(), topbar=new Element(), state=Object.assign(new EventTarget(),{status,pending:0});
  const document={body,createElement:()=>new Element(),
    getElementById:id=>id==="topbar"?topbar:topbar.children.find(el=>el.id===id),
    querySelectorAll:selector=>selector===".st-sync"?topbar.children.flatMap(el=>el.children.filter(c=>c.className==="st-sync")):[]};
  globalThis.window=new EventTarget();
  globalThis.document=document;
  t.after(()=>{delete globalThis.document; delete globalThis.window;});
  initSyncBadge(state);
  return {document,state,spoken:body.children[0],change(status) {
    state.status=status;
    state.pending=status==="pending"?1:0;
    state.dispatchEvent(new Event("change"));
  }};
}

test("17 a compact header created after sharing starts gets its sign immediately",t=>{
  const {document}=badgeDOM(t,"synced");
  const build=()=>document.createElement("button");
  const planHead=sourceFunctionText(readFileSync("js/pro_compact.js","utf8"),"planHead");
  const head=Function("$","buildKnob","buildTitle","buildPlanView","iconButton","return ("+planHead+")()")(
    document.getElementById,build,build,build,build);
  assert.equal(head.children[3].className,"st-sync");
  assert.equal(head.children[3].dataset.state,"synced");
  assert.equal(head.children[4].dataset.ph,"undo");
});

test("17 live status returns to Updating after a slow pending interval",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {spoken,change}=badgeDOM(t,"resyncing");
  const updating=spoken.textContent;
  assert.equal(updating,syncBadge("resyncing",0,"en").text);
  change("pending");
  t.mock.timers.tick(701);
  assert.equal(spoken.textContent,syncBadge("pending",1,"en").text);
  change("resyncing");
  assert.equal(spoken.textContent,updating);
  change("alone");
  assert.equal(spoken.textContent,"");
});

test("17 refusal uses different guest wording in both languages",()=>{
  for (const lang of ["en","he"]) {
    const received=syncBadge("synced",0,lang,false);
    const refused=syncBadge("synced",0,lang,false,true);
    assert.notEqual(refused.text,received.text);
    assert.notEqual(refused.hint,received.hint);
    assert.doesNotMatch(refused.hint,/all your changes|כל השינויים שלך/);
  }
});

test("17 a guest refusal redraws the visible sign and announces the refusal",t=>{
  const {document,state,spoken,change}=badgeDOM(t,"pending");
  const room=NET.room;
  NET.room="apt:other";
  t.after(()=>{NET.room=room;});
  const phone=document.createElement("div");
  phone.id="psPhoneHead";
  document.getElementById("topbar").append(phone);
  state.refused=true;
  change("synced");
  const sign=phone.children[0];
  assert.equal(sign.title,syncBadge("synced",0,"en",false,true).hint);
  assert.equal(spoken.textContent,syncBadge("synced",0,"en",false,true).text);
  assert.doesNotMatch(sign["aria-label"],/all your changes/);
});

test("the sharing sign: hidden for a home of your own, plain words otherwise, in both languages", () => {
  assert.equal(syncBadge("alone", 0, "en"), null);
  for (const status of ["synced", "pending", "resyncing", "offline"]) {
    const en = syncBadge(status, 3, "en"), he = syncBadge(status, 3, "he");
    assert.ok(en.text && en.hint && en.glyph);
    assert.match(he.text, /[א-ת]/);
    assert.match(he.hint, /[א-ת]/);
  }
  assert.match(syncBadge("pending", 3, "en").hint, /3$/);
  assert.match(syncBadge("pending", 3, "he").hint, /3$/);
});

test("the sharing sign promises only what this copy knows", () => {
  for (const lang of ["en", "he"]) {
    const owner = syncBadge("synced", 0, lang, true), guest = syncBadge("synced", 0, lang, false);
    assert.notEqual(owner.text, guest.text);
    assert.doesNotMatch(owner.text + owner.hint + guest.text + guest.hint, /everyone|up to date|אצל כולם/i);
  }
  const glyphs = ["synced", "pending", "resyncing", "offline"].map(s => syncBadge(s, 1, "en").glyph);
  assert.equal(new Set(glyphs).size, 4, "each state is told apart without its words");
});
