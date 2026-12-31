import { wallClearLength, wallById, wallGeom } from "../geometry.js";
import { S } from "../state.js";
import { planWallEdit, commitWallEdit, wallEditFingerprint } from "../wall_solve_plan.js";
import { offerWallEdit } from "../wall_edit_proposal.js";
import { cancelPending, pushHistory } from "../history.js";
import { render2D } from "../plan2d.js";
import { refreshTree } from "../ui_tree.js";
import { fillProps } from "../ui_props.js";
import { flash, openModal } from "../ui.js";
import { t } from "../i18n.js";
import { fmtAreaM2, fmtLen, fmtLenText } from "../display_units.js";
import { anchorNode, conLabelText } from "../wall_constraints.js";
import { openingGaps } from "../opening_gaps.js";
import { planRotRad } from "../plan_view.js";
import { movedWallsMap } from "../wall_map.js";
import { whatMoves } from "./what_moves.js";
import { withWallDocument } from "../wall_context.js";
import { roomResizeCommand } from "../commands/room_resize.js";
import { proDialog } from "../pro_dialog.js";

export function focusPlanAfterApply() {
  const canvas = document.getElementById("plan");
  if (canvas) {
    canvas.tabIndex = -1;
    canvas.focus({preventScroll:true});
  }
}

export function refreshWallEdit() {
  S.wallEditReadOnly = true;
  try {
    S.dirty3D = true;
    refreshTree();
    fillProps();
    render2D();
  } finally {
    S.wallEditReadOnly = false;
  }
}

// Inspector fields already own a pending history step. Other commands
// record their step only after a valid preview is ready to be applied.
export function applyWallPlan(edit, { mode = "local", recorded = false } = {}) {
  const plan = planWallEdit(S, edit, { mode });
  // Cancelling a field step invalidates proposals. Finish it before opening one.
  const preview = () => {
    if (recorded) cancelPending();
    return previewWithHolds(edit, { mode }, plan, [], t("wall_edit_preview"));
  };
  if (!plan.ok) {
    if (plan.broken?.some(hold => {
      const info = holdInfo(hold);
      return info && !info.protected;
    })) {
      fillProps();
      return preview();
    }
    const holds = plan.broken?.map(hold => {
      const c = S.wallCons.find(q => q.id === hold.id && q.type === hold.kind);
      if (c) return conLabelText(c, t);
      if (hold.wall != null) return "W" + hold.wall + " · " + t("sh_lock_locked");
      return String(hold.room ?? hold.id);
    }) || [];
    const message = t(plan.reason === "roomLocked" ? "guide_resize_ROOM_LOCKED" : plan.reason === "readOnly" ? "fl_viewer_ro" : "wall_edit_blocked");
    flash([message, ...holds].join(" · "), "error");
    fillProps();
    return plan;
  }
  if ((edit.input || edit.dimension || edit.move) && plan.walls.some(w=>w.follows && w.id !== edit.input?.id)) {
    preview();
    return {...plan,ok:false,reason:"preview"};
  }
  if (!recorded) pushHistory();
  if (commitWallEdit(plan)) refreshWallEdit();
  else {
    flash(t("wall_edit_blocked"), "error");
    return { ...plan, ok: false };
  }
  if (plan.unresolved.after.length) flash(t("wc_unresolved", { n: plan.unresolved.after.length }), "error");
  return plan;
}

export function settleRelation(id) {
  const plan = applyWallPlan({ constraintId: id }, { mode: "whole", recorded: true });
  return { unresolved: plan.unresolved.after.length, plan };
}

const isolate = text => "\u2068" + text + "\u2069";

/* A size, an angle or a room's rule, by the name the user knows it by. */
function ruleName(rule) {
  if (rule.kind === "room") {
    const room = isolate(S.roomMeta?.[rule.room]?.name || t("cw_room"));
    const c = S.roomCons.find(c => c.id === rule.id);
    const key = c?.type === "roomRect" ? "rc_rectLbl" : c?.type === "roomMinDim" ? "rc_dimLbl" :
      c?.mode === "max" ? "rc_areaMax" : c?.mode === "exact" ? "rc_areaEq" : "rc_areaLbl";
    return room + " · " + t(key, {v:c?.value});
  }
  const con = S.wallCons.find(c => c.id === rule.id);
  if (con?.type === "angle" && con.w1 != null && con.w2 != null)
    return t("cw_angleRule", { a: isolate("W" + con.w1), b: isolate("W" + con.w2) });
  return con ? isolate(conLabelText(con, t)) : "";
}

export function wallEditKey() {
  const key = document.createElement("p");
  key.className = "wb-key";
  for (const [cls, text] of [["now", t("cw_squareNow")], ["next", t("cw_squareNext")]]) {
    const name = document.createElement("span"), swatch = document.createElement("i");
    swatch.className = cls;
    name.append(swatch, text);
    key.append(name);
  }
  return key;
}

/* What it costs: the corner, wall lengths and room areas, now and after. */
export function wallEditTable(plan) {
  const table = document.createElement("table"), head = table.createTHead().insertRow(), body = table.createTBody();
  table.className = "wb-changes";
  for (const text of ["", t("cw_squareNow"), t("cw_squareNext")]) head.append(Object.assign(document.createElement("th"), { textContent: text, scope: "col" }));
  const row = (...cells) => { const r = body.insertRow(); for (const text of cells) r.insertCell().textContent = isolate(text); };
  const degrees = v => Math.round(v * 10) / 10 + "°";
  if (plan.angleFrom != null) row(t("cw_angleIs"), degrees(plan.angleFrom), degrees(plan.angleTo));
  // the free length, as it is typed and labelled, where the plan worked it out
  const lengths = plan.walls.map(w => [w.id, w.clearFrom, w.clearTo]);
  for (const [id, from, to] of lengths) if (from != null && Math.abs(to - from) > 1e-7) row("W" + id, fmtLenText(from), fmtLenText(to));
  for (const opening of plan.openings) {
    if (!opening.gapsFrom || !opening.gapsTo) continue;
    const name = (opening.to.type === "window" ? "WN" : "D") + opening.id;
    const wall = wallById(opening.from.wall);
    if (!wall) continue;
    const {a,b,L} = wallGeom(wall);
    const axis = {ax:a.x,az:a.z,bx:b.x,bz:b.z,cutA:0,clear:L};
    for (const {end,side} of openingGaps(axis, opening.from, planRotRad())) {
      const i = end === "a" ? 0 : 1;
      row(name + " · " + t("op_" + side) + " · " + t("cw_axisGap"),
        fmtLenText(opening.gapsFrom[i]), fmtLenText(opening.gapsTo[i]));
    }
  }
  for (const r of plan.rooms) {
    if (r.areaFrom == null && r.areaTo == null) continue;
    if (r.areaFrom != null && r.areaTo != null && Math.abs(r.areaTo-r.areaFrom) <= 50) continue;
    const area = value => value == null ? t("usable_missing") : fmtAreaM2(value / 10000);
    row(/^[\d,]*$/.test(r.name ?? "") ? t("cw_room") : r.name, area(r.areaFrom), area(r.areaTo));
  }
  return table;
}

function resizeChanges(result) {
  if (!result.ok) return result;
  const {nodes,wallIds} = result.plan.params;
  const next = S.nodes.slice();
  for (const n of nodes) next[n.index] = n;
  const walls = S.walls.filter(w=>wallIds.includes(w.id));
  const before = walls.map(w=>wallClearLength(w));
  const after = withWallDocument({...S,nodes:next},()=>walls.map(w=>wallClearLength(w)));
  return {ok:true, openings:[], rooms:[], walls:walls.map((w,i)=>({
    id:w.id, clearFrom:before[i], clearTo:after[i], follows:w.lock == null && !w.dimUser && Math.abs(after[i]-before[i])>1e-7
  }))};
}

export function previewRoomResize(params, prepared, services, apply, cancel) {
  let plan = resizeChanges(prepared);
  const fingerprint = result => JSON.stringify([wallEditFingerprint(S), result.plan, result.broken]);
  let shown = fingerprint(prepared), geometry = wallEditFingerprint(S);
  if (!plan.broken?.length && (!plan.walls?.some(w=>w.follows) || params.confirmed === shown)) return false;
  const ui = proDialog({id:"roomResizePreview", title:t("wall_edit_preview")});
  const view = document.createElement("div");
  ui.body.append(view);
  const prepare = () => roomResizeCommand.prepare({...params,releases:holds.releases()},{state:S,services});
  const holds = wallHoldControls(ui.body, refresh);
  function refresh() {
    if (geometry !== wallEditFingerprint(S)) {
      holds.reset();
      ui.status.textContent = t("resize_changed");
    }
    const result = prepare();
    geometry = wallEditFingerprint(S);
    shown = fingerprint(result);
    plan = resizeChanges(result);
    show();
  }
  ui.action(t("cancel"),ui.close);
  const button = ui.action(t("wall_edit_apply"), () => {
    const result = prepare();
    if (shown !== fingerprint(result)) {
      holds.reset();
      ui.status.textContent = t("resize_changed");
      refresh();
      return;
    }
    ui.close();
    apply({...params,confirmed:shown,releases:holds.releases()});
  });
  function show() {
    view.replaceChildren(...(plan.ok ? [wallEditTable(plan)] : []));
    if (!plan.ok && !plan.broken?.length) ui.status.textContent = t("wall_edit_blocked");
    holds.show(plan);
    button.disabled = !plan.ok;
  }
  ui.dialog.addEventListener("close",cancel,{once:true});
  show();
  ui.open();
  return true;
}

export function previewSquare(node, walls) {
  const edit = { square: { node, walls } };
  return previewWithHolds(edit, {}, planWallEdit(S, edit), walls, t("cw_squareJoint"));
}

export function previewLockedMove(edit, options) {
  const plan = planWallEdit(S, edit, options);
  if (!plan.broken?.length) return;
  // Two ways out when only fixed dimensions object: keep them and let the walls
  // they tie move along, or release them and move this wall alone.
  if (options.mode !== "whole" && plan.broken.every(hold => hold.kind === "wall" || hold.kind === "room")) {
    const kept = { mode: "whole", unmet: plan.unresolvedRequirements.before }, whole = planWallEdit(S, edit, kept);
    if (whole.ok && whole.walls.some(w => w.moved > 1e-9))
      return previewWithHolds(edit, options, whole, [], t("wall_edit_preview"), { options: kept, holds: plan.broken });
  }
  previewWithHolds(edit, options, plan, [], t("wall_edit_preview"));
}

/** Walls that stand square now and would not after the edit. */
export function tiltedWalls(plan, state = S) {
  const at = new Map(plan.nodes.map(n => [n.index, n.to]));
  const square = (a, b) => Math.min(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) < 0.01;
  return state.walls.filter(w => {
    const a = state.nodes[w.a], b = state.nodes[w.b];
    return a && b && (at.has(w.a) || at.has(w.b)) && square(a, b) && !square(at.get(w.a) || a, at.get(w.b) || b);
  }).map(w => "W" + w.id);
}

/* `kept`: the edit with every fixed dimension kept, shown while none is released. */
function previewWithHolds(edit, options, plan, walls, title, kept) {
  let proposal;
  if (!plan.ok && !plan.broken?.length) { flash(t("f_squareBlocked"), "error"); return plan; }
  const dlg = openModal(title);
  const line = (text, cls) => {
    const p = document.createElement("p");
    if (cls) p.className = cls;
    p.textContent = text;
    view.append(p);
  };
  dlg.modal.classList.add("wb-square");
  const view = document.createElement("div");
  dlg.body.append(view);
  const holds = wallHoldControls(dlg.body, () => {
    const releases = holds.releases();
    plan = planWallEdit(S, edit, { ...(kept && !releases.length ? kept.options : options), releases });
    show();
  });
  function show() {
    proposal?.cancel();
    proposal = plan.ok ? offerWallEdit(S, plan, { beforeCommit: pushHistory, refresh: refreshWallEdit }) : null;
    apply.disabled = !proposal;
    view.replaceChildren(movedWallsMap(S, plan, walls || [], t("cw_squareMap")), wallEditKey());
    line(whatMoves(plan));
    const tilted = tiltedWalls(plan);
    if (tilted.length) line(t("cw_tilts", { walls: isolate(tilted.join(", ")) }));
    view.append(wallEditTable(plan));
    const doors = plan.openings.filter(o => o.turned || o.moved > 1e-9).length;
    if (doors || plan.items.length) line(t("cw_carried", { o: doors, i: plan.items.length }));
    if (!plan.ok) line(plan.broken?.length ? t("cw_broken", { n: plan.broken.length }) : t("f_squareBlocked"), "wb-stop");
    if (kept && !holds.releases().length) {
      const only = kept.holds?.length === 1 && holdInfo(kept.holds[0]);
      line(only?.value ? t("cw_keptOne", { name: isolate(only.name), size: isolate(only.value) }) : t("cw_kept"));
    }
    holds.show(plan, kept?.holds);
  }
  const stale = document.createElement("p");
  stale.className = "wb-stop";
  stale.setAttribute("role", "alert");
  dlg.body.append(stale);
  const cancel = document.createElement("button"), apply = document.createElement("button");
  cancel.textContent = t("cancel");
  apply.textContent = t("wall_edit_apply");
  cancel.onclick = dlg.close;
  apply.onclick = () => {
    if (!proposal) return;
    if (proposal.accept() !== false) { dlg.close(); focusPlanAfterApply(); return; }
    stale.textContent = t("cw_stale");
    apply.disabled = true;
  };
  dlg.onClose(() => proposal?.cancel());
  show();
  apply.className = "btn-accent";
  dlg.actions.append(cancel, apply);
  apply.focus();
  return plan;
}

export function holdInfo(hold) {
  const {kind, id} = hold;
  const room = kind === "room" || kind === "roomLocked";
  const rule = room ? S.roomCons.find(c => kind === "room" && c.id === id) :
    S.wallCons.find(c => c.id === id && (kind === "wall" || c.type === kind));
  if (rule) {
    // a distance from end to end of one wall is that wall's length, by its name
    const spans = rule.type === "dist" && [anchorNode(rule.a), anchorNode(rule.b)];
    const wall = spans && S.walls.find(w => spans.includes(w.a) && spans.includes(w.b));
    const name = wall ? "W" + wall.id : room || kind === "wall" ? ruleName(hold) : conLabelText(rule, t);
    const value = room || rule.value == null ? "" :
      /angle/i.test(rule.type) ? rule.value + "°" : fmtLenText(rule.value);
    return {name, value, selection: room ? {kind:"room", ref:rule.room} : {kind:"con", ref:rule}};
  }
  if (kind === "roomLocked") return {name: S.roomMeta[id]?.name || t("cw_room"), value:t("cw_roomLocked"), selection:{kind:"room",ref:id}};
  if (kind === "itemLocked") {
    const item = S.items.find(i => i.id === id);
    if (!item) return null;
    return {name:item.name || String(id), selection:{kind:"item",ref:item}, protected:!item.locked};
  }
  if (kind === "lockedOpening") {
    const opening = S.openings.find(o => o.id === id);
    if (!opening) return null;
    return {name:(opening.type === "window" ? "WN" : "D") + id, value:fmtLenText(opening.width),
      selection:{kind:"opening",ref:opening}, protected:!opening.locked};
  }
  const wall = S.walls.find(w => w.id === hold.wall);
  if (!wall) return null;
  const value = wall.lockClearL ?? wall.lockL ?? wallClearLength(wall);
  return {name:"W" + wall.id, value:fmtLenText(value), selection:{kind:"wall",ref:wall},
    protected: kind !== "length" && !(kind === "wallLocked" && wall.locked)};
}

// Keep checked rows visible even after the solver no longer sees the rule.
export function wallHoldControls(parent, update) {
  const box = document.createElement("div");
  box.className = "wb-holds";
  parent.append(box);
  const chosen = new Map();
  const key = h => h.kind + ":" + h.id;
  return {
    releases: () => [...chosen.values()],
    reset: () => chosen.clear(),
    // `offered`: rules that hold nothing up here, but may be released all the same
    show(plan, offered = []) {
      box.replaceChildren();
      for (const wall of (plan.walls || []).filter(wall => wall.follows)) {
        const line = document.createElement("p"), by = wall.clearTo - wall.clearFrom;
        line.textContent = wall.clearFrom == null || wall.clearTo == null || Math.abs(by) <= 1e-7 ? t("cw_follows", { walls: "W" + wall.id })
          : t(by < 0 ? "cw_alsoShorter" : "cw_alsoLonger", { wall: isolate("W" + wall.id), size: isolate(fmtLenText(wall.clearTo)) });
        box.append(line);
      }
      const holds = new Map(chosen);
      for (const hold of [...offered, ...plan.broken || []]) holds.set(key(hold), hold);
      const free = [], rows = [];
      for (const [id, hold] of holds) {
        const info = holdInfo(hold);
        if (!info) continue;
        const row = document.createElement("div"), select = document.createElement("button");
        select.type = "button";
        select.textContent = [info.name, info.value].filter(Boolean).join(" · ");
        select.onclick = () => {
          S.sel = info.selection;
          refreshWallEdit();
        };
        row.append(select);
        if (!info.protected) {
          free.push([id, hold]);
          const label = document.createElement("label"), check = document.createElement("input");
          check.type = "checkbox";
          check.checked = chosen.has(id);
          check.onchange = () => {
            if (check.checked) chosen.set(id, hold);
            else chosen.delete(id);
            update();
          };
          label.append(check, info.value ? t("cw_releaseSize", { size: isolate(info.value) }) : t("cw_releaseHold"));
          row.append(label);
        }
        rows.push(row);
      }
      // Several holds are one decision: offer it once, above the single rows.
      if (free.length > 1 && free.some(([id]) => !chosen.has(id))) {
        const all = document.createElement("button");
        all.type = "button";
        all.className = "wb-holds-all";
        all.textContent = t("cw_releaseAll", { n: free.length });
        all.onclick = () => {
          for (const [id, hold] of free) chosen.set(id, hold);
          update();
          box.children[0]?.children[0].focus();
        };
        rows.unshift(all);
      }
      box.append(...rows);
    }
  };
}
