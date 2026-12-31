/* One search field per editor, in the bar under the drawing: tools by name or
   everyday word, library parts, rooms and pieces of this home, and the
   assistant as a row of its own (js/studio_shell/find_rank.js decides the
   order). Empty, it offers the last tools used and the full list. Ctrl+K. */
import { uiDir } from "../text_dir.js";
import { S } from "../state.js";
import { getLang, t } from "../i18n.js";
import { select } from "../ui_props.js";
import { detectRooms, roomName } from "../geometry.js";
import { roomOfItem } from "../finish_actions.js";
import { centerOn } from "../plan_view.js";
import { partCode, partKind } from "../part_codes.js";
import { selectPartByCode } from "../part_code_labels.js";
import { proLabel } from "../pro_catalog.js";
import { activeEditor, aiOn, askShell, canAsk, setAiOn, switchEditor, wireVoice } from "../pro_shell.js";
import { studioTasks } from "../studio_tasks.js";
import { closeAsk, openAsk, openToolsSheet } from "../pro_compact.js";
import { el, icon, keyFor, toolLabel, toolName } from "./panel.js";
import { rankResults, prepareQuery, initialRow, filletPriority, remembered, pickerRows, wireOptions } from "./find_rank.js";
import { FIND_WORDS, FIND_PHRASES } from "./find_words.js";
import { msg } from "./strings.js";

const LS_RECENT = "mf.studioRecent";
const fields = {};
let findHooks = null, recent = null;

const idOf = tool => tool.label + "|" + tool.bind;
function recentOf(editor) {
  if (!recent) {
    try { recent = JSON.parse(localStorage.getItem(LS_RECENT)); } catch { /* unreadable: start again */ }
    if (!recent || typeof recent !== "object") recent = {};
  }
  return Array.isArray(recent[editor]) ? recent[editor] : [];
}
export function rememberTool(editor, tool) {
  if (!tool.bind || tool.bind === "tool:select") return;
  const list = remembered(recentOf(editor), idOf(tool));
  recent[editor] = list;
  try { localStorage.setItem(LS_RECENT, JSON.stringify(recent)); } catch { /* private window */ }
}

function toolRows(editor) {
  const sketching = !!document.querySelector('#mdModes [data-mode="2d"].on, #modeler.md-model-sketching');
  const lang = getLang() === "he" ? "he" : "en";
  return studioTasks(editor).flatMap(task => task.main.concat(...task.more.map(g => g.tools))
    .filter(tool => tool.bind && !tool.bind.startsWith("planned:"))
    .map(tool => ({
      id: idOf(tool), icon: tool.icon, label: toolName(tool), sub: task.name[lang], key: tool.key,
      names: [tool.label, proLabel(tool.label, "he")], aliases: tool.aliases, words: FIND_WORDS[editor][tool.label],
      phrases: FIND_PHRASES[editor][tool.label], priority: filletPriority(tool.bind, sketching),
      run: () => findHooks.run(editor, tool),
    })));
}
/* Tools of the other two editors, for a job that is done there. */
function elsewhereRows(editor, own) {
  const mine = new Set(own.flatMap(row => row.names || []));
  return ["plan", "model", "cab"].filter(id => id !== editor).flatMap(id => toolRows(id)
    .filter(row => !mine.has(row.names[0]))
    .map(row => ({ ...row, key: "", sub: msg("in_" + id), run: async () => {
      if (!await switchEditor(id)) return; // it says why itself
      // the model editor may still be loading when it has been opened
      for (let i = 0; i < 80 && activeEditor() !== id; i++) await new Promise(next => setTimeout(next, 100));
      if (activeEditor() === id) row.run();
    } })));
}
/* The header's own two buttons: no task holds them, but people type them. */
function undoRows(editor) {
  const button = { model: ["mdUndo", "mdRedo"], cab: ["cbUndo", "cbRedo"] }[editor];
  return [["undo", "ph-arrow-u-up-left", "⌘Z"], ["redo", "ph-arrow-u-up-right", "⇧⌘Z"]].map(([id, glyph, key], at) => ({
    icon: glyph, label: msg(id), names: [msg(id, "en"), msg(id, "he")], key, run: () => button ? document.getElementById(button[at])?.click() : findHooks.run("plan", { bind: "act:" + id, label: msg(id, "en") }),
  }));
}
/* What the open compartment can hold: the cabinet inspector's own buttons. */
function cabinetRows(grid) {
  return pickerRows(document.querySelectorAll(`#cabdes .${grid} > .cb-type`));
}

function wallPresets() {
  return [...document.querySelectorAll("#plan-wall-palette [data-wall-preset]")].map(b => ({
    icon: "ph-wall", label: t(b.dataset.i18nTitle),
    run: () => { b.click(); findHooks.run("plan", { label: "Wall", bind: "tool:wall" }); },
  }));
}
function homeRows() {
  const rows = [], rooms = detectRooms(), byWall = new Map();
  for (const room of rooms) {
    const name = roomName(room.key);
    if (name) for (const wall of room.key.split(",")) {
      const names = byWall.get(wall) || [];
      names.push(name);
      byWall.set(wall, names);
    }
    if (name) rows.push({ icon: "ph-square-dashed", label: name, sub: msg("room"), subject: true, run: () => { select({ kind: "room", ref: room.key }); centerOn(room.cx, room.cz); } });
  }
  const add = (kind, ref, label, glyph) => {
    const code = partCode(kind, ref.id, ref), room = kind === "item" && roomOfItem(ref, rooms);
    const wallId = kind === "wall" ? ref.id : ref.wall;
    const context = kind === "item" ? room && roomName(room.key) : byWall.get(String(wallId))?.join(" · ");
    const type = partKind(kind, ref);
    const name = type[0].toUpperCase() + type.slice(1);
    const names = kind === "item" ? [findHooks.parts.labels(ref.type), ref.type] : [name, proLabel(name, "he"), kind];
    // four chairs differ by where they stand; the code is on the plan too
    rows.push({
      icon: glyph, label: label || code, sub: [context, label && code].filter(Boolean).join(" · "),
      names, context, aliases: [code], run: () => selectPartByCode(code),
    });
  };
  for (const item of S.items) add("item", item, findHooks.parts.label(item.type), "ph-armchair");
  for (const wall of S.walls) add("wall", wall, "", "ph-wall");
  for (const opening of S.openings) add("opening", opening, "", "ph-door");
  return rows;
}
function partRows(query) {
  const types = findHooks.parts.search(query);
  const rows = types.map(type => ({ icon: "ph-armchair", label: findHooks.parts.label(type), names: [type, ...findHooks.parts.names(type)], rank: 6, run: () => findHooks.parts.add(type) }));
  return { rows, more: types.length > 4 ? { icon: "ph-list-magnifying-glass", label: msg("allParts").replace("{n}", types.length), run: () => findHooks.showParts(query) } : null };
}

function resultsFor(field) {
  const { editor, input, bar } = field;
  const prepared = prepareQuery(input.value), { original, preview, name } = prepared;
  const all = { icon: "ph-squares-four", label: msg("allTools"), run: () => document.body.classList.contains("st-phone") ? openToolsSheet(editor) : bar.querySelector(".ps-allcmds")?.click() };
  const tools = toolRows(editor);
  if (!original) {
    const last = recentOf(editor).map(id => tools.find(row => row.id === id)).filter(Boolean);
    return [...(last.length ? [{ id: "recent", rows: last }] : []), { id: "", rows: [all] }];
  }
  const sources = [{ id: "tools", rows: tools, limit: 6 }];
  let parts = null;
  if (editor === "plan") {
    parts = partRows(name);
    tools.push(...wallPresets());
    sources.push({ id: "parts", rows: parts.rows, limit: 4 }, { id: "home", rows: homeRows(), limit: 4 });
  }
  sources.push({ id: "header", rows: undoRows(editor) });
  if (editor === "cab") sources.unshift(
    { id: "compartment", rows: cabinetRows("cb-compartment-types"), limit: 4 },
    { id: "fronts", rows: cabinetRows("cb-front-styles"), limit: 4 },
  );
  sources.push({ id: "elsewhere", rows: elsewhereRows(editor, tools), limit: 3, fallback: true });
  const ask = canAsk(editor) && {
    icon: "ph-sparkle", label: `${msg("askFor")}: “${preview}”`, manual: !aiOn(), sub: aiOn() ? "" : "· " + msg("askOff"),
    run: () => { if (!aiOn()) setAiOn(true); return askShell(editor, original, bar); },
  };
  const groups = rankResults(prepared, sources, ask || null);
  const shown = groups.find(g => g.id === "parts");
  if (shown && parts.more) shown.rows = [...shown.rows, parts.more];
  if (!groups.length) groups.push({ id: "", rows: [all] });
  return groups;
}

function paint(field) {
  const { list, input } = field;
  field.rows = [];
  list.replaceChildren(...resultsFor(field).map((group, g) => {
    if (group.id === "noMatch") return el("div", "st-find-head", msg("noMatch"));
    const box = el("div", "st-find-group" + (group.id === "ask" ? " ask" : ""));
    box.setAttribute("role", "group");
    if (group.id) {
      const head = el("div", "st-find-head", msg(group.id));
      head.id = `${list.id}-g${g}`;
      box.setAttribute("aria-labelledby", head.id);
      box.append(head);
    }
    for (const row of group.rows) {
      const option = el("div", "st-find-row"), at = field.rows.length;
      option.id = `${list.id}-${at}`;
      option.setAttribute("role", "option");
      option.append(icon(row.icon), group.id === "ask" ? el("span", "", row.label) : toolLabel(row.label));
      if (row.sub) option.append(el("small", "", row.sub));
      if (row.key) { const k = el("kbd", "", keyFor(row.key)); k.dir = "ltr"; option.append(k); }
      option.addEventListener("pointermove", event => {
        if (!row.manual && event.pointerType === "mouse" && field.at !== at) mark(field, at);
      });
      field.rows.push({ row, option });
      box.append(option);
    }
    return box;
  }));
  list.scrollTop = 0;
  mark(field, initialRow(field.rows.map(({ row }) => row), input.value.trim()));
}
function mark(field, at) {
  field.at = at;
  field.rows.forEach(({ option }, i) => option.setAttribute("aria-selected", String(i === at)));
  const on = field.rows[at];
  if (on) { field.input.setAttribute("aria-activedescendant", on.option.id); on.option.scrollIntoView({ block: "nearest" }); }
  else field.input.removeAttribute("aria-activedescendant");
}
/* The list is drawn over the whole editor, so no panel can lie on it. In the
   phone's search sheet it stands above the sheet, clear of its title, also while
   the sheet is still sliding in. */
function placeList(field) {
  const sheet = field.root.closest(".ps-ask");
  const top = sheet ? sheet.getBoundingClientRect().top - new DOMMatrix(getComputedStyle(sheet).transform).m42 : field.root.getBoundingClientRect().top;
  const at = field.root.getBoundingClientRect(), width = Math.min(Math.max(at.width + 8, 380), window.innerWidth - 24);
  const left = field.root.dir === "rtl" ? at.right + 4 - width : at.left - 4;
  Object.assign(field.list.style, {
    width: width + "px", left: Math.max(8, Math.min(left, window.innerWidth - width - 8)) + "px",
    bottom: window.innerHeight - top + 10 + "px", maxHeight: Math.min(top - 70, 460) + "px",
  });
}
function open(field) {
  const host = field.bar.closest("#modeler, #cabdes") || document.body;
  if (field.list.parentNode !== host) host.append(field.list);
  field.list.dir = field.root.dir;
  placeList(field);
  field.list.hidden = false;
  field.input.setAttribute("aria-expanded", "true");
  paint(field);
}
function close(field) {
  field.list.hidden = true;
  field.list.replaceChildren();
  field.rows = [];
  field.at = -1;
  field.input.setAttribute("aria-expanded", "false");
  field.input.removeAttribute("aria-activedescendant");
}
function runRow(field, row) {
  // a refused question stays in the field, to be changed or asked again
  const text = field.input.value;
  field.input.value = "";
  field.input.blur();
  close(field);
  if (row.run() === false) field.input.value = text;
}

function buildField(bar) {
  const editor = bar.dataset.psBar, root = el("div", "st-find"), input = el("input"), list = el("div", "st-find-list"), mic = el("button", "st-icon"), key = el("kbd");
  fields[editor]?.root.dispatchEvent(new Event("close-find"));
  const field = fields[editor] = { editor, bar, root, input, list, key, rows: [], at: -1 };
  root.setAttribute("role", "search");
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.dir = "auto";
  input.enterKeyHint = "go";
  list.id = "st-find-" + editor;
  list.hidden = true;
  list.setAttribute("role", "listbox");
  wireOptions(list, target => field.rows.find(({ option }) => option === target)?.row, row => runRow(field, row));
  root.addEventListener("close-find", () => {
    root.dispatchEvent(new Event("cancel-voice"));
    close(field);
  });
  for (const [name, value] of [["role", "combobox"], ["aria-autocomplete", "list"], ["aria-expanded", "false"], ["aria-controls", list.id]]) input.setAttribute(name, value);
  mic.type = "button";
  mic.addEventListener("pointerdown", event => event.preventDefault());
  mic.append(icon("ph-microphone"));
  root.append(icon("ph-magnifying-glass"), input, key, mic);
  input.addEventListener("focus", () => open(field));
  input.addEventListener("input", () => { if (field.list.hidden) open(field); else paint(field); });
  input.addEventListener("blur", () => {
    root.dispatchEvent(new Event("cancel-voice"));
    close(field);
    // the phone's panel leaves with the field, unless the mic or an answer needs it
    setTimeout(() => { const panel = bar.closest(".ps-ask"); if (panel && !panel.contains(document.activeElement) && !panel.querySelector(".ea-card") && !root.classList.contains("listening")) closeAsk(); }, 120);
  });
  input.addEventListener("keydown", event => {
    event.stopPropagation(); // typing here is no drawing shortcut
    const n = field.rows.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (field.list.hidden) open(field);
      else if (n) mark(field, event.key === "ArrowDown" ? (field.at + 1) % n : (field.at <= 0 ? n : field.at) - 1);
    } else if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      if (field.rows[field.at]) runRow(field, field.rows[field.at].row);
    } else if (event.key === "Escape") {
      event.preventDefault();
      root.dispatchEvent(new Event("cancel-voice"));
      if (input.value) { input.value = ""; paint(field); } else input.blur();
    }
  });
  // spoken words land in the field with their results: the person picks
  wireVoice(input, mic, root, text => {
    if (fields[editor] !== field || activeEditor() !== editor || !root.offsetWidth ||
        !document.body.matches(".st-phone, .studio")) return false;
    input.value = text;
    input.focus();
    if (field.list.hidden) open(field);
    else paint(field);
    return false;
  }, () => msg(editor === "plan" ? "find" : "findHere"));
  document.getElementById(list.id)?.remove(); // of a page the editor has rebuilt
  bar.prepend(root);
  labelField(field);
}
function labelField(field) {
  const text = msg(field.editor === "plan" ? "find" : "findHere");
  field.root.dir = uiDir(getLang());
  field.input.placeholder = text;
  field.input.setAttribute("aria-label", text);
  field.list.setAttribute("aria-label", msg("results"));
  field.key.textContent = keyFor("⌘K");
  field.key.dir = "ltr";
}

/* `given`: run(editor, tool), parts {search, label, add}, showParts(query). */
export function initFind(given) {
  findHooks = given;
  const sync = () => {
    for (const field of Object.values(fields)) {
      if (field.list.hidden && !field.root.classList.contains("listening")) continue;
      if (activeEditor() !== field.editor || !field.root.offsetWidth || !document.body.matches(".studio, .st-phone")) {
        field.root.dispatchEvent(new Event("close-find"));
      } else if (!field.list.hidden) placeList(field);
    }
  };
  window.addEventListener("resize", sync);
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("studio-find", () => {
    if (document.body.classList.contains("st-phone")) return openFindOn(activeEditor());
    const field = fields[activeEditor()];
    if (!field?.bar.isConnected) return;
    field.input.focus();
    field.input.select();
  });
}
/* A phone keeps no bar on the page: the field comes up in the ask panel. */
export function openFindOn(editor) {
  placeFind();
  openAsk(editor, false);
  fields[editor]?.input.focus();
}
/* The editors build their bars when they open, so this runs again then. */
export function placeFind() {
  for (const bar of document.querySelectorAll(".ps-cmdbar[data-ps-bar]")) {
    if (bar.querySelector(".st-find")) labelField(fields[bar.dataset.psBar]);
    else if (FIND_WORDS[bar.dataset.psBar]) buildField(bar);
  }
}
