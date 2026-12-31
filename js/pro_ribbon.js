/* The tools of the three editors, wherever they are shown: how each one runs,
 * the header's pieces and the layout's placing, the catalog as an "All tools" section in the phone Tools sheet, and the
 * model-editor and cabinet-designer tools inside the app-wide ⌘K search.
 *
 * Nothing here implements a tool. Each entry of js/pro_catalog.js names the
 * control, action or command that already does the work, and runProBinding()
 * only reaches it — so the rail, the phone sheet, search and the
 * AI helper can never disagree about what a tool does. */
import { projectTitle } from "./project_title.js";
import { PRO_CATALOG, PRO_EDITORS, parseBinding, proTools, proLabel, matchTools } from "./pro_catalog.js";
import { toolPlace } from "./studio_tasks.js";
import { pushRecent } from "./compact_head.js";
import { openLayers, openCabinetTabDrawer, revealPanel, showLeftIfHidden } from "./pro_drawers.js";
import { getLang, onLangChange } from "./i18n.js";
import { askAgent } from "./agent_launch.js";
import { PRO_ACTIONS } from "./pro_actions.js";
import { toolNeedMessage } from "./pro_needs.js";
import { editingRequired } from "./pro_dialog_strings.js";
import { ACTION_ACCESS } from "./ui/action_metadata.js";
import { addToolSearchEntries } from "./tool_search.js";
import { cabinetLoadFailed, openSelectedCabinet } from "./cabinet_launch.js";
import {
  editorSwitchHTML, wireEditorSwitch, proToast, registerShell, wireShell, syncShell, aiOn, wireVoice, editorCommandReason,
  projectChipHTML, shellActionsHTML, commandBarHTML, aiStatusHTML, fitCommandBar, activeEditor, relabelCommandBar, runProductionTool,
} from "./pro_shell.js";
import { canEditPlan, S, throttle } from "./state.js";
import { markDirty } from "./persist.js";
import { partCodeAnswer, partCodeToast } from "./part_code_labels.js";
import "./editor_agent_ui.js"; // the AI card of the model editor's and cabinet designer's bars
import { relocate, layoutCompact, placeLayersChip } from "./pro_compact.js";
import { placeLeft } from "./pro_left.js";
import { dockSplit3D, inspectorFacts } from "./split_dock.js";
import { showModelerSheet } from "./modeler_mobile.js";
import {
  addAllCommands, fitPlannerBar, labelAllCommands, mountProHeader,
  mountStatusChip, nameViewButtons, placePlanBar,
} from "./pro_ribbon/header.js";
export { M, PLANNER_BAR_OBSTACLES, isMac, openEveryPanel, placeDesk, headerParts };
function he() { return getLang() === "he"; }
function L(text) { return proLabel(text, he() ? "he" : "en"); }
var MSG = {
  na: ["This tool is not available yet.", "הכלי הזה עדיין לא זמין."],
  modelerFail: ["The model editor did not open.", "עורך המודלים לא נפתח."],
  modelerCmd: ["Open the model editor first", "פתחו תחילה את עורך המודלים"],
  needSketch: ["Open a sketch first", "פתחו תחילה סקיצה"],
  needGeom: ["Select sketch geometry first", "בחרו תחילה גאומטריה בסקיצה"],
  mepNa: ["Choose a compatible service first", "בחרו תחילה מערכת מתאימה"],
  needCab: ["Select a cabinet first", "בחרו תחילה ארון"],
  edit: editingRequired,
  hidden: ["Show the tool’s panel first", "פתחו תחילה את הלוח של הכלי"],
  disabled: ["Enable the control first", "הפעילו תחילה את הפקד"],
  plan: ["Open the plan first", "פתחו תחילה את התוכנית"],
  namesOn: ["Tool names shown", "שמות הכלים מוצגים"],
  namesOff: ["Tool names hidden", "שמות הכלים מוסתרים"],
  drawingOn: ["3D drawing on", "שכבת השרטוט בתלת־ממד מופעלת"],
  drawingOff: ["3D drawing off", "שכבת השרטוט בתלת־ממד כבויה"],
  print: ["Opening print dialog", "פותחים את חלון ההדפסה"],
  all: ["All tools", "כל הכלים"],
  planned: ["“{0}” is planned and not built yet.", "„{0}” מתוכנן ועדיין לא נבנה."],
  clearOk: ["No door or window swing hits anything.", "אף כיוון פתיחה של דלת או חלון לא מתנגש."],
  nothing: ["Nothing to show: there are no rebuild errors.", "אין מה להציג: אין שגיאות בנייה."],
  needSel: ["Select something this applies to first.", "בחרו תחילה פריט שהפעולה חלה עליו."],
  askPh: ["Ask AI or name a tool: “add a window on the north wall”", "שאלו את ה־AI או כתבו שם כלי: „הוסף חלון בקיר הצפוני”"],
  ask: ["Ask the AI helper", "שאלו את עוזר ה־AI"],
  mic: ["Speak your request", "אמרו את הבקשה"],
  micOff: ["Voice input is not supported in this browser.", "הקלטה קולית לא נתמכת בדפדפן הזה."],
  listening: ["Listening…", "מקשיב…"],
  noAgent: ["The AI helper is not available.", "עוזר ה־AI אינו זמין."],
  aiOff: ["AI is off — type a tool's name, or choose AI on the bar to turn it on.", "AI כבוי — הקלידו שם של כלי, או בחרו AI בסרגל כדי להפעיל."],
  allCmds: ["All commands", "כל הפקודות"],
  phUndo: ["Undo", "ביטול"],
  phParts: ["Parts & library", "חלקים וספרייה"],
  phMore: ["More", "עוד"],
  phTools: ["All tools", "כל הכלים"],
  everyOf: ["Every tool · {0}", "כל הכלים · {0}"],
  everySub: ["The same list fills the tasks, this window, the phone sheets and what the AI can run", "אותה רשימה ממלאת את המשימות, את החלון הזה, את הגיליונות בטלפון ואת מה שה־AI יכול להפעיל"],
  everyPh: ["Type a tool, or ask the AI", "הקלידו כלי או שאלו את ה־AI"],
  everyAsk: ["No tool by that name. Press Enter to ask the AI.", "אין כלי בשם הזה. Enter שולח את השאלה ל־AI."],
  everyNone: ["No tool called “{0}”.", "אין כלי בשם „{0}”."],
  close: ["Close", "סגירה"],
  recent: ["Recent", "אחרונים"],
  findPh: ["Find a tool in any editor, or ask", "חפשו כלי בכל עורך, או שאלו"],
  found: ["Matching tools · {0}", "כלים תואמים · {0}"],
  findNone: ["No tool called “{0}”. Enter asks the AI helper.", "אין כלי בשם „{0}”. Enter שולח לעוזר ה־AI."],
  phTree: ["Feature tree", "עץ התכונות"],
  phDesign: ["Design", "עיצוב"],
  phProps: ["Properties", "מאפיינים"],
};
function M(key) { return MSG[key][he() ? 1 : 0]; }
function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch (e) { /* private mode: the ribbon simply forgets */ }
  return null;
}

var toast = proToast;

function modelerOpen() {
  var m = document.getElementById("modeler");
  // openModeler sets display:flex and closeModeler none; the root is fixed, so no offsetParent.
  return !!(m && m.style.display && m.style.display !== "none");
}

/* Opening the model editor can load its 3D stack lazily, so wait for it. */
function whenModelerOpen(fn) {
  if (modelerOpen()) return fn();
  if (!window.__runAction) return refuse(M("modelerCmd"));
  window.__runAction("openModeler");
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    if (modelerOpen()) { clearInterval(timer); fn(); }
    else if (tries > 40) { clearInterval(timer); toast(M("modelerFail")); }
  }, 150);
  return true;
}

function reveal(el) {
  revealPanel(el, runProBinding);
  var section = el.closest(".panel-section");
  if (section) section.classList.remove("collapsed");
  // A collapsed <details> — the target itself, its first one, or one around it.
  var own = el.tagName === "DETAILS" ? el : el.querySelector("details");
  if (own) own.open = true;
  for (var up = el.parentElement && el.parentElement.closest("details"); up; up = up.parentElement && up.parentElement.closest("details")) up.open = true;
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  el.classList.remove("tool-search-located");
  void el.offsetWidth;
  el.classList.add("tool-search-located");
  setTimeout(function () { el.classList.remove("tool-search-located"); }, 2500);
}

/* The tools you last ran, from any surface (ribbon, rail, sheet, search),
   most recent first: the Every command panel and the phone tool search open
   on them. Select is not a pick worth remembering. */
var LS_RECENT = "mf.proRecent";
export function recentTools() {
  var binds = [];
  try { binds = JSON.parse(store(LS_RECENT) || "[]"); } catch (e) { binds = []; }
  if (!Array.isArray(binds)) return [];
  var all = proTools();
  return binds.map(function (bind) { return all.find(function (t) { return t.bind === bind; }); }).filter(Boolean);
}
function rememberTool(bind) {
  if (!bind || bind === "tool:select") return;
  var binds = recentTools().map(function (t) { return t.bind; });
  store(LS_RECENT, JSON.stringify(pushRecent(binds, bind, 8)));
}

function refuse(message) {
  toast(message);
  return false;
}

function pressTarget(button, reason, proxy = false) {
  if (!button) return refuse(reason || M("hidden"));
  if (button.disabled || button.matches?.(":disabled") || button.getAttribute?.("aria-disabled") === "true")
    return refuse(button.title || reason || M("disabled"));
  if (button.hidden || (!proxy && (button.closest?.("[hidden]") || button.style?.display === "none")))
    return refuse(button.title || reason || M("hidden"));
  button.click();
  return true;
}

export function runProBinding(bind, label) {
  var b = parseBinding(bind);
  if (!b) { toast(M("na")); return false; }
  if (b.kind === "planned") { toast(M("planned").replace("{0}", L(label || b.value))); return false; }
  const action = b.kind === "pro" ? bind : b.value;
  const display = ACTION_ACCESS.get(action) === "display" || ["left", "reveal", "lib"].includes(b.kind)
    || bind === "click:#videoStudioBtn" || /^mep:(floor-routes|fixtures|sys:[a-z]+)$/.test(bind)
    || bind === "tool:select" || bind === "mcmd:fit" || bind === "mcmd:select";
  if (!canEditPlan() && !display) return refuse(M("edit"));
  const missing = toolNeedMessage(bind, S, he() ? "he" : "en", document);
  if (missing) return refuse(missing);
  rememberTool(bind);
  if (b.kind === "pro") {
    var fn = PRO_ACTIONS[b.value];
    if (!fn) return refuse(M("hidden"));
    var out = fn();
    if (b.value === "sheetPrint") toast(M("print"));
    if (b.value === "partCodes") toast(partCodeToast(out));
    if (b.value === "clearances") {
      if (!out) toast(M("clearOk"));
    }
    return true;
  }
  if (b.kind === "lib") {
    if (window.__plannerChrome) window.__plannerChrome.setLeftTab("library");
    showLeftIfHidden();
    var home = document.querySelector('[data-left-pane="library"] [data-crumb="0"]');
    if (home) home.click();
    var tile = document.querySelector('[data-left-pane="library"] .furn-nav[data-nav="' + b.value + '"]');
    if (tile) { tile.click(); return true; }
    toast(M("na"));
    return false;
  }
  if (b.kind === "run") {
    if (!window.__runAction) return refuse(M("hidden"));
    window.__runAction(b.value);
    return true;
  }
  if (b.kind === "mclick" || b.kind === "mtab") {
    return whenModelerOpen(function () {
      var root = document.getElementById("modeler");
      var mb = root.querySelector(b.kind === "mtab" ? '[data-tab="' + b.value + '"]' : b.value);
      if (mb?.hidden) return refuse(M("nothing"));
      if (b.kind === "mtab") {
        if (document.body.classList.contains("compact-nav")) showModelerSheet("tree");
        else if (root.classList.contains("md-left-collapsed")) root.querySelector("#mdToggleLeft").click();
      }
      return pressTarget(mb, M("modelerCmd"));
    });
  }
  if (b.kind === "tool") {
    var tb = document.querySelector('#plan-toolbar [data-tool="' + b.value + '"]') || document.querySelector('[data-tool="' + b.value + '"]');
    if (!pressTarget(tb, M("plan"), true)) return false;
    if (S.tool !== b.value) return refuse(M("plan"));
    // Drawing needs the plan: a tool picked while only 3D shows would land nowhere.
    if (b.value !== "select" && window.__setViewMode && (document.getElementById("center-canvas") || document.body).classList.contains("max-view-3d")) window.__setViewMode("plan");
    return true;
  }
  if (b.kind === "act") {
    var ab = document.querySelector('[data-act="' + b.value + '"]');
    if (["siteLocate", "sitePick", "siteFootprint", "siteImport"].includes(b.value)) {
      if (ab) reveal(ab);
      return pressTarget(ab);
    }
    if (!window.__runAction) return pressTarget(ab);
    window.__runAction(b.value);
    if (b.value === "toggleToolNames") toast(M(document.getElementById("plan-toolbar")?.classList.contains("show-titles") ? "namesOn" : "namesOff"));
    if (b.value === "drawing3d") toast(M(document.getElementById("drawing3dBtn")?.classList.contains("active") ? "drawingOn" : "drawingOff"));
    return true;
  }
  if (b.kind === "click" && b.value !== "#cabDesignBtn") {
    var cb = document.querySelector(b.value);
    return pressTarget(cb);
  }
  if (b.kind === "reveal") {
    if (b.value === "#layer-chips" && openLayers()) return true;
    var rv = document.querySelector(b.value);
    if (!rv) return refuse(M("hidden"));
    reveal(rv);
    // Inspector sections only show for a matching selection.
    if (!rv.offsetParent && getComputedStyle(rv).position !== "fixed") return refuse(M("hidden"));
    return true;
  }
  if (b.kind === "left") {
    if (window.__plannerChrome) window.__plannerChrome.setLeftTab(b.value);
    showLeftIfHidden();
    return true;
  }
  if (b.kind === "mcmd") {
    return whenModelerOpen(function () {
      if (!window.__modelerRunCommand) return refuse(M("modelerCmd"));
      const reason = editorCommandReason("model", b.value);
      if (reason) return refuse(reason);
      return window.__modelerRunCommand(b.value);
    });
  }
  if (b.kind === "meng") {
    return whenModelerOpen(function () {
      var tab = document.querySelector('#modeler [data-tab="look"]');
      if (tab) tab.click();
      var eb = document.querySelector('#modeler [data-engineering-action="' + b.value + '"]');
      return pressTarget(eb, M("needSel"));
    });
  }
  if (b.kind === "mcon" || b.kind === "mrel") {
    return whenModelerOpen(function () {
      var attr = b.kind === "mcon" ? "constraint" : "relation";
      var cb = document.querySelector('#modeler [data-' + attr + '="' + b.value + '"]');
      if (!cb) return refuse(M("needSketch"));
      return pressTarget(cb, M("needGeom"));
    });
  }
  if (b.kind === "nest" || b.kind === "nestgo") {
    runProductionTool(b, reveal).then(found => { if (!found) toast(M("na")); }).catch(cabinetLoadFailed);
    return true;
  }
  if (b.kind === "mep") {
    var panel = document.getElementById("mepPanel");
    if (!panel) return refuse(M("hidden"));
    reveal(panel);
    var mb = panel.querySelector('[data-mep="' + b.value + '"]');
    return pressTarget(mb, M("mepNa"));
  }
  if (b.kind === "cab" || bind === "click:#cabDesignBtn") {
    const run = () => {
      if (b.kind === "click") return true;
      const button = document.querySelector("#cabdes [data-" + b.attr + '="' + b.value + '"]');
      if (!pressTarget(button, M("needCab"), b.attr === "go")) return false;
      if (b.attr === "tab") openCabinetTabDrawer(b.value);
      if (b.attr === "go") {
        openCabinetTabDrawer(button.dataset.pane);
        return button.dataset.started !== "false";
      }
      return true;
    };
    if (b.kind === "cab" && activeEditor() === "cab") return run();
    if (b.kind === "cab" && (S.sel?.kind !== "item" || !S.sel.ref)) return refuse(M("needCab"));
    openSelectedCabinet().then(open => {
      if (open) run(); else refuse(M(b.kind === "click" ? "needSel" : "needCab"));
    }).catch(cabinetLoadFailed);
    return true;
  }
  return false;
}

/* ---------------------------------------------------------------- desktop ribbon */

function syncExplodeBinding(button) {
  if(button.dataset.proBind!=="mcmd:explode")return;
  var source=document.querySelector('#modeler [data-command="explode"]');
  if(!source)return;
  var label=source.getAttribute('aria-label'),pressed=source.getAttribute('aria-pressed');
  if(label){
    var text=button.querySelector('span');if(text && text.textContent!==label)text.textContent=label;
    if(button.getAttribute('aria-label')!==label)button.setAttribute('aria-label',label);
  }
  if(pressed!==null && button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);
  var unavailable=source.getAttribute('aria-disabled')==='true';
  button.disabled=unavailable;
  if(button.getAttribute('aria-disabled')!==String(unavailable))button.setAttribute('aria-disabled',String(unavailable));
  if(source.title && button.title!==source.title)button.title=source.title;
}
/* An editor built its page: place its chrome, and tell the task rail, search
   and the sync badge (js/studio_shell/) that they have a header to go into. */
function mountEditor(editor, root) {
  if (!PRO_CATALOG[editor] || !root) return;
  placeEditorChrome(proDesk());
  window.dispatchEvent(new Event("editor-ready"));
  watchEditorCommandState(root);
}
function watchEditorCommandState(root) {
  /* Follow both armed tools and presentation labels on the source commands.
     Pro buttons may be recreated after the editor has already synchronized. */
  if (window.MutationObserver && !root._psRibbonWatch) {
    var queued = false;
    root._psRibbonWatch = new MutationObserver(function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; syncActive(); });
    });
    root._psRibbonWatch.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class","aria-label","aria-pressed","title"] });
  }
}

/* The floating rail stays the source of truth for the active tool. */
function syncActive() {
  var on = document.querySelector("#plan-toolbar [data-tool].active, #plan-toolbar [data-tool].on");
  var active = on ? "tool:" + on.getAttribute("data-tool") : "";
  // The fold rails' docked grids (renderToolTab) show each editor's armed tool:
  // the planner's from its rail, the model editor's and the cabinet designer's
  // from their own command buttons, which mark the active one with .on.
  document.querySelectorAll(".pro-rail-grid [data-pro-bind]").forEach(function (b) {
    b.classList.toggle("on", railBindActive(b.dataset.proBind, active));
  });
  document.querySelectorAll('[data-pro-bind="mcmd:explode"]').forEach(syncExplodeBinding);
}
function railBindActive(bind, plannerActive) {
  if (!bind) return false;
  if (bind.indexOf("tool:") === 0) return !!plannerActive && bind === plannerActive;
  var p = parseBinding(bind);
  if (!p) return false;
  if (p.kind === "mcmd") return !!document.querySelector('#modeler [data-command="' + p.value + '"].on');
  if (p.kind === "cab" && p.attr) return !!document.querySelector("#cabdes [data-" + p.attr + '="' + p.value + '"].on');
  return false;
}

var headerParts = null;

export function initProRibbon() {
  if (headerParts || !document.getElementById("topbar")) return;
  buildHeader();
  onLangChange(buildHeader);
  var rail = document.getElementById("plan-toolbar");
  if (rail && window.MutationObserver) new MutationObserver(syncActive).observe(rail, { subtree: true, attributes: true, attributeFilter: ["class"] });
}

/* The header's own pieces, built off the page: mountProHeader puts the project
   name, the editor switch and the actions into the top bar. */
function buildHeader() {
  headerParts = document.createElement("div");
  headerParts.innerHTML = projectChipHTML() + editorSwitchHTML("plan") + shellActionsHTML();
  wireEditorSwitch(headerParts);
  mountPlannerShell();
  document.body.classList.add("pro-ribbon-on");
}

/* ---------------------------------------------------------------- phone sheet */

var sheetState = { editor: "plan", tab: 0 };

function appendToolsSheet(body, close) {
  /* The search field heads the sheet: what you type narrows ALL three
     editors' tools at once (js/pro_catalog.js matchTools, the ranking the
     Ctrl+K panel uses), and the rest of the sheet steps aside while you do.
     Enter runs the best match; with no match it is a request for the AI
     helper, as this field always was. Empty, the sheet opens on the tools
     you used last. */
  var search = document.createElement("div");
  search.className = "pro-sheet-search";
  var ask = document.createElement("label");
  ask.className = "pr-ask pro-sheet-ask";
  ask.innerHTML = '<i class="ph ph-magnifying-glass" aria-hidden="true"></i><input type="search" enterkeyhint="go" autocomplete="off" spellcheck="false" dir="auto"><button type="button" class="pr-mic"><i class="ph ph-microphone" aria-hidden="true"></i></button>';
  search.appendChild(ask);
  var recentBox = document.createElement("div");
  recentBox.className = "pro-sheet-recent";
  search.appendChild(recentBox);
  body.insertBefore(search, body.firstChild);
  var input = ask.querySelector("input");
  var results = [];
  // ahead of wireAsk's own Enter: a match runs here and the AI never hears it
  input.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || !input.value.trim()) return;
    if (results.length) {
      e.preventDefault();
      e.stopImmediatePropagation();
      var t = results[0];
      close();
      runProBinding(t.bind, t.label);
      return;
    }
    // no tool by that name: wireAsk sends it on, then the sheet goes
    setTimeout(close, 0);
  });
  wireAsk(ask);
  input.placeholder = M("findPh");
  input.setAttribute("aria-label", M("findPh"));
  input.addEventListener("input", function () { draw(); });
  var wrap = document.createElement("div");
  wrap.className = "pro-sheet";
  body.appendChild(wrap);
  function tile(tool, sub) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "m-grid-btn";
    b.disabled = !tool.bind;
    var name = L(tool.label);
    b.dataset.proTool = tool.label; // the catalog's own name, whatever the language
    b.setAttribute("aria-label", sub ? name + " · " + sub : name);
    b.title = name;
    b.innerHTML = '<i class="ph ' + tool.icon + '" aria-hidden="true"></i><span></span>' + (sub ? "<small></small>" : "");
    b.querySelector("span").textContent = name;
    if (sub) b.querySelector("small").textContent = sub;
    if (tool.bind && tool.bind.indexOf("planned:") === 0) b.classList.add("planned");
    b.addEventListener("click", function () { close(); runProBinding(tool.bind, tool.label); });
    return b;
  }
  function where(t) { return L(EVERY_NAMES[t.editor]) + " · " + L(t.tab); }
  function draw() {
    var q = input.value.trim();
    body.classList.toggle("pro-sheet-searching", !!q);
    wrap.innerHTML = "";
    recentBox.innerHTML = "";
    if (q) {
      results = matchTools(q);
      var h = document.createElement("h5");
      h.className = "m-sheet-sec";
      h.textContent = results.length ? M("found").replace("{0}", String(results.length)) : M("findNone").replace("{0}", q);
      wrap.appendChild(h);
      if (results.length) {
        var grid = document.createElement("div");
        grid.className = "m-grid m-icon-grid pro-sheet-results";
        results.slice(0, 48).forEach(function (t) { grid.appendChild(tile(t, where(t))); });
        wrap.appendChild(grid);
      }
      return;
    }
    results = [];
    var recent = recentTools();
    if (recent.length) {
      var rh = document.createElement("h5");
      rh.className = "m-sheet-sec";
      rh.textContent = M("recent");
      recentBox.appendChild(rh);
      var rg = document.createElement("div");
      rg.className = "m-grid m-icon-grid";
      recent.forEach(function (t) { rg.appendChild(tile(t, t.editor !== "plan" ? L(EVERY_NAMES[t.editor]) : "")); });
      recentBox.appendChild(rg);
    }
    var cat = PRO_CATALOG[sheetState.editor];
    var tab = cat.tabs[Math.min(sheetState.tab, cat.tabs.length - 1)];
    var head = document.createElement("h5");
    head.className = "m-sheet-sec";
    head.textContent = M("all") + " · " + proTools().length;
    wrap.appendChild(head);
    var eds = document.createElement("div");
    eds.className = "pro-sheet-chips";
    [["plan", "Planner"], ["model", "Model editor"], ["cab", "Cabinet designer"]].forEach(function (e) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "pro-chip" + (e[0] === sheetState.editor ? " on" : "");
      b.textContent = L(e[1]);
      b.addEventListener("click", function () { sheetState = { editor: e[0], tab: 0 }; draw(); });
      eds.appendChild(b);
    });
    wrap.appendChild(eds);
    var tabs = document.createElement("div");
    tabs.className = "pro-sheet-chips pro-sheet-tabs";
    cat.tabs.forEach(function (t, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "pro-chip" + (t === tab ? " on" : "");
      b.textContent = L(t[0]);
      b.addEventListener("click", function () { sheetState.tab = i; draw(); });
      tabs.appendChild(b);
    });
    wrap.appendChild(tabs);
    tab[1].forEach(function (group) {
      var gh = document.createElement("h5");
      gh.className = "m-sheet-sec";
      gh.textContent = L(group[0]);
      wrap.appendChild(gh);
      var grid = document.createElement("div");
      grid.className = "m-grid m-icon-grid";
      group[1].forEach(function (tool) { grid.appendChild(tile(tool, "")); });
      wrap.appendChild(grid);
    });
  }
  draw();
  return input;
}

window.__proAppendToolsSheet = appendToolsSheet;

/* ---------------------------------------------------------------- fold rail */

/* The unfolded-foldable rail (js/mobile_shell.js draws it): one entry per
   catalog tab, and the tab's tools as the grid that docks above the inspector
   — the Round-6 Fold7 / wide-fold screens. Same catalog, same bindings. */
var TAB_ICON = {
  "Build": "ph-cursor", "Constrain": "ph-ruler", "Interior": "ph-squares-four", "MEP": "ph-lightning",
  "Site & scan": "ph-map-pin", "Annotate": "ph-pencil-ruler", "Analyze": "ph-chart-bar",
  "View & render": "ph-eye", "Output": "ph-floppy-disk",
};
var TAB_SHORT = { "Site & scan": "Site", "View & render": "View" };
function proToolTabs(editor) {
  return PRO_CATALOG[editor].tabs.map(function (t, i) {
    var count = t[1].reduce(function (n, g) { return n + g[1].length; }, 0);
    return {
      index: i, name: t[0], label: L(TAB_SHORT[t[0]] || t[0]), full: L(t[0]), count: count,
      icon: TAB_ICON[t[0]] || t[1][0][1][0].icon,
    };
  });
}
/* One tab's tools, grouped "WALLS · 9" like the mockup; onRun(tool) after a
   tool runs, so the host can keep or close its panel. */
function renderToolTab(container, editor, index, onRun) {
  var tab = PRO_CATALOG[editor].tabs[index];
  if (!tab) return;
  container.innerHTML = "";
  tab[1].forEach(function (group) {
    var gh = document.createElement("h5");
    gh.className = "m-sheet-sec";
    gh.textContent = L(group[0]) + " · " + group[1].length;
    container.appendChild(gh);
    var grid = document.createElement("div");
    grid.className = "m-grid m-icon-grid pro-rail-grid";
    group[1].forEach(function (tool) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "m-grid-btn";
      b.disabled = !tool.bind;
      b.dataset.proBind = tool.bind || "";
      var name = L(tool.label);
      b.setAttribute("aria-label", name);
      b.title = name + (tool.key ? " (" + keyLabel(tool.key) + ")" : "");
      b.innerHTML = '<i class="ph ' + tool.icon + '" aria-hidden="true"></i><span></span>';
      b.querySelector("span").textContent = name;
      b.addEventListener("click", function () {
        runProBinding(tool.bind, tool.label);
        syncActive();
        // editor commands can arm a frame later (the model editor may still be opening)
        setTimeout(syncActive, 200);
        if (onRun) onRun(tool);
      });
      grid.appendChild(b);
    });
    container.appendChild(grid);
  });
}
window.__proToolTabs = { tabs: proToolTabs, render: renderToolTab, sync: syncActive };

/* ---------------------------------------------------------------- ⌘K search */

/* Planner actions and tools are already indexed from the DOM by tool search,
   so only what it cannot see is added: panels, and every model-editor and
   cabinet-designer command. */
var EDITOR_NAME = { plan: "Planner", model: "Model editor", cab: "Cabinet designer" };
addToolSearchEntries(proTools().filter(function (t) {
  var b = parseBinding(t.bind);
  // Planner tools and actions with a button are already indexed from the page.
  return b && (t.editor !== "plan" || (b.kind !== "tool" && b.kind !== "act"));
}).map(function (t, i) {
  return {
    id: "pro-" + t.editor + "-" + i,
    label: {
      en: t.label + " · " + (t.editor === "plan" ? t.group : t.tab) + " · " + EDITOR_NAME[t.editor],
      he: proLabel(t.label, "he") + " · " + proLabel(t.editor === "plan" ? t.group : t.tab, "he") + " · " + proLabel(EDITOR_NAME[t.editor], "he"),
    },
    icon: t.icon,
    bind: t.bind, catalogLabel: t.label,
    location: t.editor === "model" ? "modeler" : t.editor === "cab" ? "cabinet" : "ribbon",
    keywords: [t.label, t.group, t.tab, EDITOR_NAME[t.editor]].map(function (x) { return x + " " + proLabel(x, "he"); }).concat(t.aliases || []).join(" "),
    help: t.bind.indexOf("planned:") === 0
      ? { en: MSG.plannedHelp[0], he: MSG.plannedHelp[1] }
      : t.editor === "model"
      ? { en: "Opens the model editor if it is closed, then starts this command. Commands that need a sketch or a solid say so.", he: "פותח את עורך המודלים אם הוא סגור ומפעיל את הפקודה. פקודה שדורשת סקיצה או גוף תודיע על כך." }
      : t.bind === "pro:cabRun"
        ? { en: "Select a straight wall in the plan first, then choose the number and size of cabinets.", he: "בחרו קיר ישר בתוכנית ואז קבעו את מספר הארונות ומידותיהם." }
      : t.bind === "pro:cabWorktop"
        ? { en: "Select a cabinet in a run, then set its shared top, material, edge and optional cutout.", he: "בחרו ארון בשורה ואז קבעו משטח משותף, חומר, קנט ופתח לפי הצורך." }
      : t.bind === "pro:cabSend"
        ? { en: "Open the project shop review package, create a revision snapshot, then share or download it.", he: "פתחו את חבילת הבדיקה לנגרייה, צרו גרסת תכנון ואז שתפו או הורידו אותה." }
      : t.editor === "cab"
        ? { en: "Select a cabinet in the plan first. This opens the cabinet designer on it and goes to this tool.", he: "בחרו תחילה ארון בתוכנית. הפקודה פותחת עליו את מעצב הארונות ועוברת לכלי." }
        : null,
    run: function () { runProBinding(t.bind, t.label); },
    selector: t.bind.indexOf("reveal:") === 0 || t.bind.indexOf("click:") === 0 ? t.bind.slice(t.bind.indexOf(":") + 1) : "",
  };
}));

/* ---------------------------------------------------------------- Ask: type or speak */

function toolNamed(text) {
  var q = String(text || "").trim().toLowerCase();
  if (!q) return null;
  var hit = null;
  proTools().some(function (t) {
    if (!t.bind) return false;
    if (t.label.toLowerCase() === q || proLabel(t.label, "he") === q) { hit = t; return true; }
    return false;
  });
  return hit;
}

export function submitAsk(text) {
  var said = partCodeAnswer(text);
  if (said) { toast(said); return true; }
  var tool = toolNamed(text);
  if (tool) return runProBinding(tool.bind);
  return askAssistant(text);
}

function askAssistant(text) {
  if (!aiOn()) { toast(M("aiOff")); return false; }
  if (!askAgent(text)) { toast(M("noAgent")); return false; }
  return true;
}

function wireAsk(label) {
  if (!label) return;
  var input = label.querySelector("input"), mic = label.querySelector(".pr-mic");
  input.placeholder = M("askPh");
  input.setAttribute("aria-label", M("ask"));
  input.addEventListener("keydown", function (e) {
    e.stopPropagation(); // typing here must not trigger planner shortcuts
    if (e.key === "Enter" && input.value.trim()) {
      e.preventDefault();
      if (submitAsk(input.value)) input.value = "";
    } else if (e.key === "Escape") input.blur();
  });
  wireVoice(input, mic, label, submitAsk, function () { return M("askPh"); });
}

/* ---------------------------------------------------------------- the shell */

// the catalog writes Mac keys; elsewhere ⌘ is Ctrl and ⇧ is Shift
export function keyLabel(key) {
  return isMac() ? key : String(key).replace("⇧", "Shift+").replace("⌘", "Ctrl+");
}
function isMac() {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

/* The top bar's tool search already covers all three editors' tools. */
/* "Every command" (screen v6-*-all): the whole catalog of one editor at once —
   every tab a card, every group under its name, every tool with its key — and
   a field that narrows it as you type, ranked by js/pro_catalog.js matchTools.
   The best match is highlighted, ↑/↓ move the highlight and Enter runs it;
   with no match and the AI on, the planner sends the text to the AI helper,
   as its bar would. Empty, it opens on the tools you used last. The Planner /
   Model / Cabinet pills show another editor's catalog (its tools open that
   editor, as the command bar's do). Desktop only; phones and folds have the
   tools sheet's search, which ranks the same way. */
var everyPanel = null;
var EVERY_NAMES = { plan: "Planner", model: "Model", cab: "Cabinet" };
function closeEveryPanel() {
  if (everyPanel) everyPanel.remove();
  everyPanel = null;
  document.removeEventListener("keydown", everyEscape, true);
}
// Escape closes the panel wherever the focus is (a click on the backdrop or a
// card leaves it outside the panel's own field)
function everyEscape(e) {
  if (e.key !== "Escape" || !everyPanel) return;
  e.preventDefault();
  e.stopPropagation();
  closeEveryPanel();
}
function openEveryPanel(editor) {
  closeEveryPanel();
  editor = PRO_CATALOG[editor] ? editor : "plan";
  var el = document.createElement("div");
  el.className = "pr-every-panel";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.innerHTML =
    '<div class="pe-sheet"><div class="pe-head"><span class="pe-mark"><i class="ph ph-command" aria-hidden="true"></i></span>' +
    '<div class="pe-title"><b></b><span></span></div>' +
    '<label class="pe-search"><i class="ph ph-magnifying-glass" aria-hidden="true"></i><input type="text" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></label>' +
    '<div class="pe-editors" role="tablist"></div>' +
    '<button type="button" class="pe-x"><i class="ph ph-x" aria-hidden="true"></i></button></div>' +
    '<div class="pe-body"></div></div>';
  document.body.appendChild(el);
  everyPanel = el;
  document.addEventListener("keydown", everyEscape, true);
  var input = el.querySelector("input"), body = el.querySelector(".pe-body"), current = editor;
  el.querySelector(".pe-x").setAttribute("aria-label", M("close"));
  el.querySelector(".pe-x").addEventListener("click", closeEveryPanel);
  el.addEventListener("keydown", function (e) {
    e.stopPropagation(); // typing here must not reach the editors' shortcuts
    if (e.key === "Escape") { e.preventDefault(); closeEveryPanel(); }
  });
  el.addEventListener("pointerdown", function (e) { if (e.target === el) closeEveryPanel(); });
  var eds = el.querySelector(".pe-editors");
  PRO_EDITORS.forEach(function (ed) {
    var b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.dataset.editor = ed;
    b.textContent = L(EVERY_NAMES[ed]);
    b.addEventListener("click", function () { current = ed; render(); input.focus(); });
    eds.appendChild(b);
  });
  function run(tool) {
    closeEveryPanel();
    runProBinding(tool.bind, tool.label);
    syncActive();
  }
  var buttons = [], active = -1;
  function setActive(i, scroll) {
    if (!buttons.length) { active = -1; return; }
    active = (i + buttons.length) % buttons.length;
    buttons.forEach(function (b, j) { b.classList.toggle("pe-active", j === active); });
    if (scroll) buttons[active].scrollIntoView({ block: "nearest" });
  }
  function toolButtonFor(t, note) {
    var b = document.createElement("button");
    b.type = "button";
    b.innerHTML = '<i class="ph ' + t.icon + '" aria-hidden="true"></i><span></span>' + (note ? '<small></small>' : "") + (t.key ? "<kbd></kbd>" : "");
    b.querySelector("span").textContent = L(t.label);
    if (note) b.querySelector("small").textContent = note;
    if (t.key) b.querySelector("kbd").textContent = keyLabel(t.key);
    b.addEventListener("click", function () { run(t); });
    b.addEventListener("pointermove", function () { var j = buttons.indexOf(b); if (j !== active) setActive(j, false); });
    buttons.push(b);
    return b;
  }
  function render() {
    var q = input.value.trim(), count = 0;
    eds.querySelectorAll("button").forEach(function (b) {
      var on = b.dataset.editor === current;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    var all = proTools(current).filter(function (t) { return t.bind; });
    el.querySelector(".pe-title b").textContent = M("everyOf").replace("{0}", L(PRO_CATALOG[current].name)) + " · " + all.length;
    el.querySelector(".pe-title span").textContent = M("everySub");
    input.placeholder = M("everyPh");
    body.textContent = "";
    buttons = [];
    // ranked matches (js/pro_catalog.js matchTools), shown in their tabs; the
    // best one is highlighted, so Enter runs what the ranking put first
    var ranked = q ? matchTools(q, [current]) : null;
    var rankOf = function (t) {
      if (!ranked) return 0;
      for (var r = 0; r < ranked.length; r++) if (ranked[r].bind === t.bind && ranked[r].label === t.label) return r;
      return -1;
    };
    var best = null, bestRank = Infinity;
    if (!q) {
      var recent = recentTools();
      if (recent.length) {
        var rc = document.createElement("section");
        rc.className = "pe-card pe-recent";
        var rh = document.createElement("h4");
        rh.innerHTML = "<b></b>";
        rh.querySelector("b").textContent = M("recent");
        rc.appendChild(rh);
        var rl = document.createElement("div");
        rl.className = "pe-tools";
        recent.forEach(function (t) { rl.appendChild(toolButtonFor(t, t.editor !== current ? L(EVERY_NAMES[t.editor]) : "")); });
        rc.appendChild(rl);
        body.appendChild(rc);
      }
    }
    PRO_CATALOG[current].tabs.forEach(function (tab) {
      var card = document.createElement("section");
      card.className = "pe-card";
      var tabCount = 0;
      var head = document.createElement("h4");
      card.appendChild(head);
      tab[1].forEach(function (group) {
        var tools = group[1].filter(function (t) { return t.bind && rankOf(t) >= 0; });
        if (!tools.length) return;
        var g = document.createElement("div");
        g.className = "pe-group";
        var gh = document.createElement("h5");
        gh.textContent = L(group[0]);
        g.appendChild(gh);
        var list = document.createElement("div");
        list.className = "pe-tools";
        tools.forEach(function (t) {
          var b = toolButtonFor(t, "");
          list.appendChild(b);
          var r = rankOf(t);
          if (r < bestRank) { bestRank = r; best = b; }
          tabCount++;
        });
        g.appendChild(list);
        card.appendChild(g);
      });
      if (!tabCount) return;
      head.innerHTML = "<b></b><span></span>";
      head.querySelector("b").textContent = L(tab[0]);
      head.querySelector("span").textContent = String(tabCount);
      body.appendChild(card);
      count += tabCount;
    });
    if (!count) {
      var none = document.createElement("p");
      none.className = "pe-none";
      none.textContent = aiOn() && current === "plan" ? M("everyAsk") : M("everyNone").replace("{0}", input.value.trim());
      body.appendChild(none);
    }
    // nothing typed: no highlight until an arrow key asks for one
    if (q && best) setActive(buttons.indexOf(best), true);
    else active = -1;
  }
  input.addEventListener("input", render);
  input.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (buttons.length) setActive(active < 0 ? (e.key === "ArrowDown" ? 0 : buttons.length - 1) : active + (e.key === "ArrowDown" ? 1 : -1), true);
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (active >= 0 && buttons[active]) buttons[active].click();
    else if (input.value.trim() && aiOn() && current === "plan") {
      var text = input.value.trim();
      closeEveryPanel();
      submitAsk(text);
    }
  });
  render();
  input.focus();
}
// Cmd K / Ctrl K opens it in the Round-6 layout, ahead of the older search's own shortcut
window.addEventListener("keydown", function (e) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || String(e.key).toLowerCase() !== "k") return;
  const phone = document.body.classList.contains("st-phone");
  if (!phone && document.body.classList.contains("pro-compact") && activeEditor() === "plan" && typeof window.__mobileFindTool === "function") {
    e.preventDefault();
    e.stopImmediatePropagation();
    window.__mobileFindTool();
    return;
  }
  if (!phone && !document.body.classList.contains("pro-skin")) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (phone || (document.body.classList.contains("studio") && !everyPanel)) window.dispatchEvent(new Event("studio-find"));
  else if (everyPanel) closeEveryPanel(); else openEveryPanel(activeEditor());
}, true);

/* A tool of one editor by its exact name (English or Hebrew). */
function editorToolNames(tool) {
  return [tool.label,proLabel(tool.label,"he")].concat(tool.aliases || []).map(function(name){return name.toLowerCase();});
}
function editorToolNamed(editor, text) {
  var q = String(text || "").trim().toLowerCase();
  if (!q) return null;
  var hit = null;
  proTools(editor).some(function (t) {
    if (t.bind && editorToolNames(t).includes(q)) { hit = t; return true; }
    return false;
  });
  return hit;
}

/* Tools of one editor whose name contains the text; names that start with it first. */
export function suggestTools(editor, text) {
  var q = String(text || "").trim().toLowerCase();
  if (!q) return [];
  var starts = [], contains = [];
  proTools(editor).forEach(function (t) {
    if (!t.bind) return;
    var at = Math.min.apply(null,editorToolNames(t).map(function(name){return name.indexOf(q)<0 ? 99 : name.indexOf(q);}));
    if (at === 99) return;
    (at === 0 ? starts : contains).push(t);
  });
  return starts.concat(contains).map(function (t) {
    return {
      label: L(t.label),
      sub: toolPlace(editor, t, he() ? "he" : "en", L),
      run: function () { runProBinding(t.bind, t.label); syncActive(); },
    };
  });
}

registerShell({
  projectName: function () { return projectTitle(S.workspace); },
  canRename: function () { return canEditPlan(); },
  renameProject: function (name) {
    if (!S.workspace) return;
    S.workspace.name = String(name).trim().slice(0, 80) || "Home project";
    markDirty();
  },
  // The project dialog's Collaborate tab: live session, review links, presenting.
  share: function () {
    import("./workspace.js").then(function (m) { m.openWorkspace("collaborate"); });
  },
  ask: submitAsk, askAssistant,
  runTool: function (editor, text) {
    // a part code (W12, D7, F13) selects that part before any tool name
    var said = editor === "plan" && partCodeAnswer(text);
    if (said) { toast(said); return true; }
    var tool = editorToolNamed(editor, text);
    if (!tool) return false;
    runProBinding(tool.bind, tool.label);
    syncActive();
    return true;
  },
  suggest: suggestTools,
  mountEditor: mountEditor,
});

/* Mount the planner's project, AI, Share and status controls. */
var shellMounted = false;
function mountPlannerShell() {
  var canvas = document.getElementById("center-canvas");
  if (canvas && !canvas.querySelector(".ps-cmdbar")) canvas.insertAdjacentHTML("beforeend", commandBarHTML("plan"));
  wireShell(headerParts, "plan");
  if (canvas) wireShell(canvas, "plan");
  mountProHeader();
  mountStatusChip(0);
  fitPlannerBar();
  if (!shellMounted) {
    shellMounted = true;
    /* Refit when anything that shares the row can have moved: the window, the
       view mode (the centre canvas's classes), and the plan's own tool panels. */
    var refit = throttle(fitPlannerBar), placeSoon = throttle(placeDesk);
    window.addEventListener("resize", refit);

    if (window.MutationObserver) {
      if (canvas) new MutationObserver(function () { refit(); placeSoon(); }).observe(canvas, { attributes: true, attributeFilter: ["class"] });
      var tools = document.getElementById("plan-tools");
      if (tools) new MutationObserver(refit).observe(tools, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "style"] });
    }
    onLangChange(function () {
      document.querySelectorAll(".ps-cmdbar").forEach(relabelCommandBar);
      document.querySelectorAll(".ps-allcmds").forEach(labelAllCommands);
      document.querySelector("#cad-status .ps-ai-status")?.remove();
      mountPlannerShell();
    });
    // Opening, loading or joining a project changes the name without an event
    // of its own; syncShell only writes what changed, so a slow poll is cheap.
    // (The workflow row is built after the ribbon, so placing is re-checked too.)
    setInterval(function () { syncShell(); placeSoon(); refit(); }, 1500);
    if (DESK && DESK.addEventListener) DESK.addEventListener("change", placeDesk);
    if (window.MutationObserver) new MutationObserver(placeSoon).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    // the inspector turns into a drawer at 1024px: Split's 3D follows it across
    window.addEventListener("resize", function () { placeSplit3D(proDesk()); });
  }
}
/* ---- the Round-6 header (desktop) ----
   The mockup has ONE header row — logo, project, Planner · Model · Cabinet,
   2D · 3D · Split in the middle, then AI, undo/redo, people and Share — over
   a tabs row that ends in "Every command", over the tools. The planner's own
   top bar is that header: css/pro_skin.css flattens its three clusters and
   orders what stays; the shell's pieces move up into it from the ribbon's
   first row, which keeps the tabs and takes the search field.
   Everything moved keeps its node (ids, listeners). What moves back and forth
   with the layout — the search field, the workflow row that becomes the
   canvas-edge strip — returns to where it came from on a phone or a narrow
   window, so the compact layouts see the page they were built for. */
/* Every window that is not a compact one (js/chrome_posture.js: a mouse
   window over 500px) wears this layout: from 501 to 1023px it used to fall
   back to the classic chrome, so narrowing a desktop window changed design. */
var DESK = typeof matchMedia === "function" ? matchMedia("(min-width: 501px)") : null;
function proDesk() {
  return !!(DESK && DESK.matches) && !document.body.classList.contains("compact-nav");
}
function placeDesk() {
  var on = proDesk();
  if (document.body.classList.contains("pro-skin") !== on) document.body.classList.toggle("pro-skin", on);
  // the old search field stays home: the ribbon's "Every command" pill opens the
  // whole-catalog panel instead (openEveryPanel)
  relocate(document.getElementById("toolSearch"), null);
  relocate(document.getElementById("planner-workflow"), on ? document.getElementById("center-canvas") : null);
  placeSplit3D(on);
  placeEditorChrome(on);
  placeLeft(on);
  placePlanBar(on);
  if (on) placeLayersChip();
  placeCompact();
}
/* ---- the Round-6 phone and fold chrome (screens *-ptools, *-pinsp, *-cover,
   *-fold7, *-wide) ----
   Top: the project, undo, parts & library, More. Bottom: the tools grid, the
   Ask / Cmd field and the mic — the planner's own command bar, which the
   compact layouts used to hide. The five-slot navigation it replaces stays in
   the page (its buttons are what the grid, parts and More press) but is not
   shown; 2D · 3D · Split is on the strip, the inspector opens from the
   selection card. */
function compactOn() { return document.body.classList.contains("compact-nav"); }
/* One pass of the phone and fold chrome: js/pro_compact.js builds the one-row
   headers (editor knob, title, view switch, undo, redo, More), the slim
   bottom toolbar and the ask panel. */
function placeCompact() {
  var on = compactOn();
  if (document.body.classList.contains("pro-compact") !== on) document.body.classList.toggle("pro-compact", on);
  // an editor over the planner owns the bottom toolbar
  var over = activeEditor() !== "plan";
  if (document.body.classList.contains("ps-editor-open") !== over) document.body.classList.toggle("ps-editor-open", over);
  layoutCompact();
}
/* The editors' view switches go into their headers, the mockup's centre
   pill; the model editor's workflow strip (the next step) rides on the
   canvas instead of taking a row. Back where they were anywhere else. */
function placeEditorChrome(on) {
  var md = document.getElementById("modeler");
  // on a phone or a fold the view pill belongs to the one-row header (js/pro_compact.js)
  var phone = compactOn();
  if (md) addAllCommands(md.querySelector(".md-mid > .ps-cmdbar"), "model");
  if (md && on) nameViewButtons(md.querySelector("#mdViews"));
  if (md) {
    if (!phone) relocate(md.querySelector("#mdModes"), on ? md.querySelector(".md-head") : null);
    relocate(md.querySelector(".md-status-row"), on ? md.querySelector(".md-mid") : null);
  }
  var cb = document.getElementById("cabdes");
  if (cb) addAllCommands(cb.querySelector('.ps-cmdbar[data-ps-bar="cab"]'), "cab");
  if (cb && !phone) relocate(cb.querySelector(".cb-vmodes"), on ? cb.querySelector(".cb-head-main") : null);
  if (cb) placeCabChrome(cb, on && !phone);
}
/* The cabinet designer's rows, desktop layout:
   - the second row is one line: the drawing tools (Select, partitions,
     erase), the size fields, then the door-opening preview and Show doors
     (it wraps only when the window is too narrow for one line);
   - the AI / Cmd bar sits in a bottom bar with the status line, as in the
     planner and the model editor.
   Everything goes home on a phone, a fold or the classic layout. */
function placeCabChrome(cb, on) {
  var ctx = cb.querySelector(".cb-context-bar");
  var tools = cb.querySelector("#cbTools"), status = cb.querySelector("#cbStatus");
  var bar = cb.querySelector('.ps-cmdbar[data-ps-bar="cab"]');
  var foot = cb.querySelector(".cb-bottombar");
  if (!on) {
    if (tools && ctx && tools.parentElement === ctx) relocate(tools, null);
    // only what the bar holds: on a phone the ask panel borrows the same bar
    if (foot && bar && bar.parentElement === foot) relocate(bar, null);
    if (foot && status && status.parentElement === foot) relocate(status, null);
    if (foot && !foot.hidden) foot.hidden = true;
    return;
  }
  if (tools && ctx) relocate(tools, ctx);
  if (status) {
    if (!foot) {
      foot = document.createElement("div");
      foot.className = "cb-bottombar";
      status.parentNode.insertBefore(foot, status);
    }
    if (foot.hidden) foot.hidden = false;
    relocate(bar, foot);
    relocate(status, foot);
  }
}
/* Split, as the mockup draws it: the plan keeps the whole canvas and the 3D
   view sits at the top of the right column, over the inspector — the same
   single renderer, moved (its maximise button still opens it full size).
   2D or 3D alone, or any compact layout, and it is back in the canvas. */
function placeSplit3D(desk) {
  var canvas = document.getElementById("center-canvas"), v3 = document.getElementById("view-3d"), insp = document.getElementById("right-inspector");
  if (!canvas || !v3 || !insp) return;
  // docked only while the right column is on screen as a column (js/split_dock.js)
  var f = inspectorFacts(insp, window.getComputedStyle);
  var split = dockSplit3D({ desk: desk, max2d: canvas.classList.contains("max-view-2d"), max3d: canvas.classList.contains("max-view-3d"), inspectorShown: f.inspectorShown, inspectorOverlay: f.inspectorOverlay });
  if (document.body.classList.contains("ps-split3d") !== split) document.body.classList.toggle("ps-split3d", split);
  var moved = false;
  if (split && v3.parentNode !== insp) {
    relocate(v3, null); // make sure its way home is recorded first
    insp.insertBefore(v3, insp.firstChild);
    moved = true;
  } else if (!split && v3.parentNode === insp) {
    relocate(v3, null);
    moved = true;
  }
  // the floor chip names the plan, so in this split it stays on the plan
  var floors = document.getElementById("floor-tabs"), v2 = document.getElementById("view-2d");
  if (split && floors && v2 && floors.parentNode !== v2) v2.appendChild(floors);
  // the renderer sizes itself from its box: tell it the box changed
  if (moved) requestAnimationFrame(function () {
    window.dispatchEvent(new Event("resize"));
    // and draw: a canvas that changed parents shows nothing until the next frame is asked for
    S.dirty3D = true;
    import("./view3d.js").then(function (m) { if (m.requestRender) m.requestRender(); });
  });
}
/* What floats in the bar's row over the plan and the 3D view. */
var PLANNER_BAR_OBSTACLES = ".pt-panel, .view-gizmo, .planner-navigation, .plan-gizmo, .view-max-btn, .plan-style-btn";
