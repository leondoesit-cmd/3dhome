/* Change many walls at once: a map of the plan's walls by group, the new type
   or thickness, and what would happen before anything does. The rules are
   js/wall_batch.js; the words js/wall_batch_text.js. */
import { t } from "./i18n.js";
import { fmtLenText } from "./display_units.js";
import { S, planPlace } from "./state.js";
import { ensureWallTypes } from "./wall_types.js";
import { wallTypeName } from "./wall_type_strings.js";
import { thinnerTypes } from "./wall_limits.js";
import { applyWallBatch, groupWalls, planWallBatch, setSpaceClass, setWallDefault, wallBatchCurrent } from "./wall_batch.js";
import { pushHistory } from "./history.js";
import { fillProps, flash, openModal, updateCost } from "./ui.js";
import { refreshTree } from "./ui_tree.js";
import { renderWarnPanel } from "./ui_warn.js";
import { select } from "./ui_props.js";
import { frameBounds, onAfterRender, render2D } from "./plan2d.js";
import { roomCyclesOf } from "./geometry.js";
import { roomShape, wallFrame, wallMapTarget, wallPoints, wallRun } from "./wall_map.js";
import { batchSummary, batchText as T, minimumText, reasonText, round, sharedMinimum, thicknessParts, wallCount } from "./wall_batch_text.js";

const KINDS = ["exterior", "interior", "mamad", "unknown"];
const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const labelled = (text, control) => { const l = make("label", "wt-field"); l.append(make("span", "", text), control); return l; };
const act = (text, run, cls = "") => { const b = make("button", cls, text); b.type = "button"; b.addEventListener("click", run); return b; };
const options = (select, list) => select.replaceChildren(...list.map(([value, text]) => { const o = make("option", "", text); o.value = value; return o; }));

/* What the dialog was drawn from. Another person's edit, Undo or a floor change
   while it is open must not be applied to walls the user never saw. */
const place = () => planPlace(S);
let openBatch = null;
onAfterRender(() => openBatch?.());

/* Every wall as a line of its own thickness, on a wide clear line that is easy
   to hit and a band that shows it is chosen. The dialog colours them. */
function wallMap(toggle) {
  const map = wallFrame(S.walls.filter(w => S.nodes[w.a] && S.nodes[w.b]).flatMap(w => wallPoints(w, S.nodes)), T("map")), lines = new Map();
  map.setAttribute("role", "group");
  for (const w of S.walls) {
    const a = S.nodes[w.a], b = S.nodes[w.b];
    if (!a || !b) continue;
    const line = document.createElementNS(map.namespaceURI, "g"), tip = document.createElementNS(map.namespaceURI, "title"), width = Math.max(14, w.thickness);
    tip.textContent = T("wall", { id: w.id, t: round(w.thickness) });
    line.append(tip, wallRun(w, S.nodes, 60, "wb-hit"), wallRun(w, S.nodes, width + 22, "wb-band"), wallRun(w, S.nodes, width, "wb-line"));
    line.addEventListener("click", () => toggle(w.id));
    lines.set(w.id, line);
    map.append(line);
  }
  return { map, lines };
}

export function openWallBatchDialog() {
  if (!S.walls.length) return;
  ensureWallTypes(S);
  const dialog = openModal(T("title")), body = make("div", "wb");
  dialog.modal.classList.add("wt-modal", "wb-modal");
  const chosen = new Set(), answered = new Set();
  const releases = new Set(), offers = new Map();
  const releaseBox = make("div","wb-holds");
  const safe = new Set(); // spaces answered "yes"; saved only with Apply
  const where = place();
  let kind = null, groups, hint, basis, shown = "", map, lines;
  const toggle = id => { chosen.has(id) ? chosen.delete(id) : chosen.add(id); kind = null; draw(); };
  const holder = make("div", "wb-holder"), count = make("p", "wb-count"), stale = make("p", "wb-stop", T("stale"));
  stale.hidden = true;
  count.setAttribute("role", "status");
  const ask = make("div", "wb-ask"), kinds = make("div", "wb-kinds"), limits = make("p", "wb-limit"), outcome = make("div", "wb-outcome");
  const type = make("select"), anchor = make("select"), thickness = make("input"), skip = make("input"), remember = make("input");
  outcome.setAttribute("role", "status");
  thickness.type = "number"; thickness.min = "0"; thickness.step = ".5"; thickness.placeholder = T("keepThickness");
  skip.type = remember.type = "checkbox";
  options(type, [["", T("keepType")], ...S.wallTypes.map(x => [x.id, `${wallTypeName(x)} · ${round(x.thickness)}`])]);
  options(anchor, [["center", T("center")], ["interior", T("inner")], ["face", T("face")]]);
  const skipRow = make("label", "wb-check"), rememberRow = make("label", "wb-check"), rememberText = make("span");
  skipRow.append(skip, make("span", "", T("skip")));
  rememberRow.append(remember, rememberText);
  const apply = act("", commit, "btn-accent");

  function change() {
    const value = thickness.value === "" ? null : Number(thickness.value);
    return { releases:[...releases], ...(type.value && { typeId: type.value }), ...(value != null && { thickness: value }), anchor: anchor.value };
  }
  function choose(next) {
    kind = next;
    chosen.clear();
    for (const g of groups[next]) for (const id of g.ids) chosen.add(id);
    draw();
  }
  function answer(mark) {
    answered.add(hint.space.key);
    if (mark) {
      safe.add(hint.space.key);
      regroup();
      choose("mamad");
    } else { regroup(); draw(); }
  }
  function regroup() {
    basis = groupWalls(S);
    // an answer counts only while that space is still there to be asked about
    for (const key of safe) if (!basis.hints.some(h => h.space.key === key)) { safe.delete(key); answered.delete(key); }
    const roomMeta = { ...S.roomMeta };
    for (const key of safe) roomMeta[key] = { ...roomMeta[key], spaceClass: "mamad" };
    const found = groupWalls({ ...S, roomMeta });
    groups = found.groups;
    hint = found.hints.find(h => !answered.has(h.space.key));
  }
  function drawAsk() {
    ask.hidden = !hint;
    map.querySelector(".wb-room")?.remove();
    const room = hint && roomCyclesOf(S.walls, S.nodes, S).find(r => r.key === hint.space.key);
    if (room) map.prepend(roomShape(room.pts, "wb-room"));
    if (hint) ask.replaceChildren(make("p", "", T("ask")), act(T("yes"), () => answer(true)), act(T("no"), () => answer(false)));
  }
  function locate(id) {
    if (!refresh()) return;
    const target = wallMapTarget(S, id);
    if (!target) return;
    dialog.close();
    select(target.selection);
    frameBounds(target.bounds, 84);
    render2D();
  }
  function drawKinds(stopped) {
    kinds.replaceChildren(...KINDS.filter(k => groups[k].length).map(k => {
      const b = act("", () => choose(k), "wb-kind wb-" + k);
      b.setAttribute("aria-pressed", String(kind === k));
      const parts = make("small");
      parts.append(...thicknessParts(groups[k]).map(text => make("span", "", text)));
      b.append(make("strong", "", T(k)), make("span", "", wallCount(groups[k].reduce((n, g) => n + g.count, 0))), parts);
      return b;
    }));
    for (const group of groups.unknown) for (const id of group.ids) {
      const button = act(T("locate", {id}), () => locate(id));
      button.dataset.wallId = id;
      kinds.append(button);
    }
    const kindOf = new Map(KINDS.flatMap(k => groups[k].flatMap(g => g.ids.map(id => [id, k]))));
    for (const [id, line] of lines) line.setAttribute("class", `wb-${kindOf.get(id)}${chosen.has(id) ? " on" : ""}${stopped.has(id) ? " stop" : ""}`);
    count.textContent = chosen.size ? T(chosen.size === 1 ? "chosen1" : "chosen", { n: chosen.size }) : T("intro");
  }
  function drawOutcome(rows, wants) {
    const sum = batchSummary(rows), lineOf = text => make("p", "", text);
    outcome.replaceChildren();
    if (!chosen.size || !wants) outcome.append(lineOf(T(safe.size ? "safeOnly" : "none")));
    else if (!sum.changes && !sum.blocked.length) outcome.append(lineOf(T("same")));
    else {
      if (sum.changes) outcome.append(lineOf(T(sum.changes === 1 ? "ready1" : "ready", { n: sum.changes })));
      // The box above already says the walls are too thin, with the way out.
      if (sum.blocked.length && !(sum.changes === 0 && sum.reasons.length === 1 && limits.classList.contains("short"))) {
        const why = sum.reasons.map(reason => {
          if (reason !== "roomLocked") return reasonText(reason);
          const names = new Set(rows.filter(row=>row.reason===reason).map(row=>row.roomName));
          return [...names].map(name=>t("batch_room_locked",{name})).join(", ");
        }).join("; ");
        const note = lineOf(T(sum.blocked.length === 1 ? "blockedOne" : "blocked", { n: sum.blocked.length, why }));
        note.className = "wb-stop";
        outcome.append(note);
      }
    }
    skipRow.hidden = !sum.blocked.length || !sum.changes;
    const count = wants && (!sum.blocked.length || skip.checked) ? sum.changes : 0;
    apply.disabled = !count && (!safe.size || (wants && sum.blocked.length > 0));
    apply.textContent = T(count === 1 ? "applyOne" : count ? "apply" : safe.size && !apply.disabled ? "saveSafe" : "change", { n: count });
  }
  function drawLimit(rows, thicker) {
    const shared = chosen.size ? sharedMinimum(rows) : null, short = !!shared && thicker != null && thicker < shared.min;
    limits.hidden = !shared;
    limits.classList.toggle("short", short);
    if (!shared) return;
    limits.replaceChildren(short ? make("strong", "", T(chosen.size === 1 ? "need1" : "need", { n: chosen.size, v: round(shared.min) })) : minimumText(shared));
    if (!short) return;
    limits.append(act(T("useMin", { v: round(shared.min) }), () => { thickness.value = round(shared.min); draw(); }, "btn-accent"));
    // Another construction is another decision, so it is offered second and by name.
    const other = thinnerTypes(S, thicker).find(t => t.category === "interior");
    if (other) limits.append(act(T("thinner", { name: wallTypeName(other) }), () => { type.value = other.id; draw(); }, "warn-link"));
  }
  function drawReleases(rows) {
    for (const row of rows) for (const hold of row.holds || []) offers.set(hold.id,hold);
    releaseBox.replaceChildren();
    const following = new Set(rows.filter(row=>!row.blocked).flatMap(row=>row.follows || []));
    if (following.size) releaseBox.append(make("p","",t("cw_follows",{walls:[...following].map(id=>"W"+id).join(", ")})));
    for (const {id,from,to} of offers.values()) {
      const check = make("input");
      check.type = "checkbox";
      check.checked = releases.has(id);
      check.addEventListener("change", () => {
        if (check.checked) releases.add(id);
        else releases.delete(id);
        draw(true);
      });
      releaseBox.append(labelled(t("batch_release",{wall:id,from:fmtLenText(from),to:fmtLenText(to)}),check));
    }
  }
  function draw(keepReleases = false) {
    if (keepReleases !== true) {
      releases.clear();
      offers.clear();
    }
    const edit = change(), wants = "typeId" in edit || "thickness" in edit, rows = planWallBatch(S, [...chosen], edit);
    const stopped = new Set(wants ? rows.filter(r => r.blocked).map(r => r.id) : []);
    drawAsk();
    shown = JSON.stringify([groups, hint?.space.key, [...safe], rows, S.nodes]);
    drawKinds(stopped);
    drawLimit(rows, edit.thickness);
    drawOutcome(rows, wants);
    drawReleases(rows);
    rememberRow.hidden = !["exterior", "interior", "mamad"].includes(kind) || !wants;
    if (kind) rememberText.textContent = T("remember", { kind: T(kind).toLowerCase() });
  }
  // On a phone short walls are too close together to tap in the small map.
  const zoom = make("button", "wb-zoom", T("bigMap"));
  zoom.type = "button";
  zoom.addEventListener("click", () => {
    const big = holder.classList.toggle("wb-big");
    zoom.textContent = T(big ? "smallMap" : "bigMap");
  });
  function redrawMap() {
    ({ map, lines } = wallMap(toggle));
    holder.replaceChildren(map, zoom);
  }
  /* Runs after every repaint of the plan. */
  function refresh() {
    if (place() !== where || !S.walls.length) { dialog.close(); return false; }
    if (wallBatchCurrent(S, basis)) return true;
    const before = shown;
    for (const id of chosen) if (!S.walls.some(w => w.id === id)) chosen.delete(id);
    redrawMap(); regroup(); draw();
    // a chair that moved elsewhere changes nothing here
    if (shown === before) return true;
    stale.hidden = false;
    return false;
  }
  function commit() {
    if (!refresh()) return;
    openBatch = null;
    const edit = change();
    let recorded = false;
    const history = () => { if (!recorded) pushHistory(); recorded = true; };
    const wants = "typeId" in edit || "thickness" in edit;
    const result = wants && chosen.size ? applyWallBatch(S, [...chosen], { ...edit, skipBlocked: skip.checked, history }) : { ok: true, applied: [], rooms: [] };
    if (!result.ok) { openBatch = refresh; draw(); return; }
    const saved = [...safe].filter(key => setSpaceClass(S, key, "mamad", { history })).length;
    if (remember.checked && !rememberRow.hidden) {
      const sample = S.walls.find(w => result.applied.includes(w.id));
      if (sample) setWallDefault(S, kind, { typeId: sample.wallTypeId || "generic", thickness: sample.thickness }, { history });
    }
    dialog.close();
    fillProps(); refreshTree(); renderWarnPanel(true); updateCost(); render2D();
    if (!result.applied.length) { flash(T(saved ? "safeDone" : "safeNot"), saved ? undefined : "error"); return; }
    flash(T("done", { n: result.applied.length }) + (result.rooms.length ? " " + T("rooms", { n: result.rooms.length }) + "." : ""));
  }

  for (const input of [type, anchor, thickness, skip]) input.addEventListener("input", draw);
  const fields = make("div", "wb-fields");
  fields.append(labelled(T("type"), type), labelled(T("thickness"), thickness), labelled(T("anchor"), anchor));
  redrawMap();
  body.append(stale, ask, count, holder, kinds, fields, limits, outcome, releaseBox, skipRow, rememberRow);
  dialog.body.append(body);
  dialog.actions.append(act(T("cancel"), dialog.close), apply);
  regroup();
  if (S.sel?.kind === "wall") chosen.add(S.sel.ref.id);
  draw();
  openBatch = refresh;
  dialog.onClose(() => { openBatch = null; });
}
