/* The planner's selection actions (edit, duplicate, rotate, group, lock,
   align...), dispatched by runAction, split out of js/ui/run_action.js. It
   shares the editor's state through live imports from ../ui.js and
   ./ui_locals.js. */
import { executeCommand, itemMoveCommand } from "../commands/index.js";
import { distSeg, hiddenSets, itemsInRoom, roomByKey, roomFloor, wallGeom } from "../geometry.js";
import { layoutSetId, layoutSetMembers, setLayoutSetId } from "../group_frame.js";
import { currentHistoryId, pushHistory } from "../history.js";
import { getLang, onLangChange, t } from "../i18n.js";
import { addSpace, autoArrangeAll, deleteSel, dupSel, rotateRoom } from "../interaction.js";
import { alignItems, distributeItems, matchRotation } from "../item_align.js";
import { refaceItem, rotStep } from "../item_orient.js";
import { onWallToggleOutcome, toggleOnWall } from "../interaction/wall_plane_drag.js";
import { broadcastPlanOp, itemMovePlanOps } from "../plan_sync.js";
import { wallPlaneText } from "../wall_plane_strings.js";
import { saveLayers } from "../layers.js";
import { fitView, render2D } from "../plan2d.js";
import { cutStairVoidAbove } from "../stair_floors.js";
import { stairText } from "../stair_strings.js";
import { findSupport, releaseLockedRiders, rotateWith } from "../stack.js";
import { S, touchItem3D, uid } from "../state.js";
import { renderPanel as refreshMEPPanel } from "../ui_mep.js";
import { addParam, runRoomConAction } from "../ui_params.js";
import { fillProps } from "../ui_props.js";
import { openLayerChooser } from "../ui_props/item_layer.js";
import { refreshTree, updateCost, withoutRoomPrompts } from "../ui_tree.js";
import { renderWarnPanel } from "../ui_warn.js";
import { UI_COMMAND_HISTORY, applyRoomFloor, flash, openModal, select, setLockStruct, turnItem } from "../ui.js";
import { itemUserUnpickable, refLocked } from "../user_layers.js";
import { uiLocals } from "./ui_locals.js";

export const RUN_SELECTION_ACTIONS = new Set([
  "addFloor", "lockStruct", "deleteSel", "slabFromStairs", "dupSel", "roomFloor", "prodSize",
  "pvAdd", "rcArea", "rcMinDim", "rcRect", "alLeft", "alRight", "alCenterX", "alTop", "alBottom",
  "alCenterZ", "alDistX", "alDistZ", "alSameRot", "groupItems", "ungroupItems", "selectLayoutSet", "autoGenerate",
  "autoArrange", "addroom", "addcorr", "makeSeamless", "matchFloor", "rotL", "rotR", "rotSel90",
  "faceAuto", "roomRotL", "roomRotR", "lockItem", "lockRoom", "lockRoomItems", "itemOnWall", "assignToLayer",
]);

function selectableLayoutMembers() {
  if (S.sel?.kind !== "item" || layoutSetId(S.sel.ref) == null) return [];
  const hidden = hiddenSets().items;
  return layoutSetMembers(S.items, S.sel.ref).filter(it => !hidden[it.id] && !itemUserUnpickable(it));
}

function selectLayoutSet() {
  const refs = selectableLayoutMembers();
  if (refs.length > 1) {
    select({ kind: "items", refs });
    render2D();
  }
}

function showLayoutSetAction() {
  const panel = document.getElementById("itemProps");
  if (!panel) return;
  let button = panel.querySelector("[data-layout-set]");
  const visible = selectableLayoutMembers().length > 1;
  if (!button && visible) {
    button = document.createElement("button");
    button.type = "button";
    button.dataset.layoutSet = "";
    button.onclick = () => runSelectionAction("selectLayoutSet");
    panel.querySelector("#selname2").after(button);
  }
  if (button) {
    button.style.display = visible ? "" : "none";
    button.textContent = getLang() === "he" ? "בחירת הקבוצה" : "Select group";
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("planner-selection", showLayoutSetAction);
  onLangChange(showLayoutSetAction);
}

/* "On wall" for the selected piece (js/interaction/wall_plane_drag.js
   toggleOnWall): hang it flush on the nearest wall at its height, so it is
   dragged across that wall from now on; again, back to the floor. */
function itemOnWallAction() {
  var it = S.sel && S.sel.kind === "item" ? S.sel.ref : null;
  if (!it || it.locked) return;
  // nothing would change (a hung type, no wall in reach): no history step
  var done = onWallToggleOutcome(it);
  if (done === "on" || done === "off") {
    pushHistory();
    done = toggleOnWall(it);
  }
  if (done === "always" || done === "nowall") {
    flash(wallPlaneText(done === "always" ? "alwaysOnWall" : "noWall"));
    return;
  }
  itemMovePlanOps([it], S.items).forEach(broadcastPlanOp);
  S.dirty3D = true;
  fillProps();
  render2D();
  flash(wallPlaneText(done === "on" ? "putOnWall" : "putOnFloor"), "success");
}

function rotateSelectedItem(item, act) {
  const step = rotStep();
  const angle = act === "rotL" ? item.rot - step : item.rot + step;
  const rot = ((angle % 360) + 360) % 360;
  const result = executeCommand(itemMoveCommand, { itemId: item.id, rot }, {
    domain: "planner",
    state: S,
    history: UI_COMMAND_HISTORY,
    version: { current: currentHistoryId },
    services: {
      canPlaceItem: target => !refLocked(target),
      commitItemPlacement(target, placement) {
        turnItem(target, placement.rotation);
        return { ok: true };
      },
    },
  });
  if (!result.ok) return;
  S.dirty3D = true;
  fillProps();
  render2D();
}

// split out of runAction()
async function runSelectionAction(act, ev) {
  if (act === "addFloor") {
    window.__plannerChrome && window.__plannerChrome.addFloorFromUI();
  } else if (act === "lockStruct") setLockStruct(!S.lockStruct);
  else if (act === "deleteSel") {
    deleteSel();
    updateCost();
  } else if (act === "slabFromStairs") {
    if (!S.sel || S.sel.kind !== "item" || S.sel.ref.type !== "stairs") return;
    pushHistory();
    /* The void cuts the slab the stairs LAND on, so it belongs to the storey
       above — putting it on the stairs' own storey punched a hole at the
       bottom of the flight. With no storey above there is nothing to cut, so
       say so rather than silently making a hole in this floor. */
    // a second press re-seats the void the flight already has (js/stair_floors.js)
    var cut = cutStairVoidAbove(S.sel.ref);
    if (cut) {
      S.dirty3D = true;
      render2D();
      refreshTree();
      flash(cut.reseated ? stairText("voidReseated", { floor: cut.floor.name }) : t("sv_on_floor", { floor: cut.floor.name }), "success");
    } else {
      flash(t("sv_need_floor_above"), "error");
    }
  } else if (act === "dupSel") {
    dupSel();
    updateCost();
  } else if (act === "roomFloor") {
    if (!S.sel || S.sel.kind !== "room") return;
    var rfKey = S.sel.ref;
    (await import("../ui_floorpick.js")).openFloorPicker(roomFloor(rfKey), function (type) {
      /* The room can be deselected while the picker is open (it is a modal
         over a live plan, not a modal over a frozen one), so the pick is
         applied to the key it was opened FOR rather than to whatever is
         selected when it closes. */
      applyRoomFloor(rfKey, type);
    });
  } else if (act === "prodSize") {
    (await import("../ui_prodsize.js")).openProdSizeDialog();
  } else if (act === "pvAdd") {
    addParam();
  } else if (act === "rcArea" || act === "rcMinDim" || act === "rcRect") {
    if (!S.sel || S.sel.kind !== "room") return;
    if (runRoomConAction(act, S.sel.ref)) { refreshTree(); renderWarnPanel(true); }
  } else if (uiLocals.AL_ACTS[act]) {
    /* Align / distribute / match rotation on a multi-item selection. All of
       them are edits to positions, so all of them are undoable and all of
       them re-touch the 3D transforms of what they moved. */
    if (!S.sel || S.sel.kind !== "items") return;
    var picks = S.sel.refs, verb = uiLocals.AL_ACTS[act], n = 0;
    pushHistory();
    if (verb.kind === "align") n = alignItems(picks, verb.how);
    else if (verb.kind === "dist") n = distributeItems(picks, verb.how);
    else n = matchRotation(picks);
    if (!n) return void flash(t("al_none"));
    picks.forEach(function (it) { touchItem3D(it, verb.kind === "rot" ? "rot" : "move"); });
    S.dirty3D = true;
    fillProps(); render2D(); refreshTree(); updateCost();
    flash(t("al_done", { n: n }));
  } else if (act === "selectLayoutSet") selectLayoutSet();
  else if (act === "groupItems") {
    if (S.sel && S.sel.kind === "items") {
      pushHistory();
      var gid = uid();
      S.sel.refs.forEach(function(it) { setLayoutSetId(it, null); it.groupId = gid; });
      flash("Items grouped");
    }
  } else if (act === "ungroupItems") {
    if (S.sel && S.sel.kind === "items") {
      pushHistory();
      S.sel.refs.forEach(function(it) { setLayoutSetId(it, null); delete it.groupId; });
      flash("Items ungrouped");
    }
  } else if (act === "autoGenerate") {
    var dlg = openModal(t("auto_gen"));
    function selRow(lblKey, opts) {
      var row = document.createElement("div");
      row.className = "bp-row";
      var lbl = document.createElement("label");
      var sp = document.createElement("span");
      sp.textContent = t(lblKey);
      var sel = document.createElement("select");
      opts.forEach(function (o) {
        var op = document.createElement("option");
        op.value = o[0];
        op.textContent = t(o[1]);
        sel.appendChild(op);
      });
      lbl.appendChild(sp);
      lbl.appendChild(sel);
      row.appendChild(lbl);
      dlg.body.appendChild(row);
      return sel;
    }
    var sizeSel = selRow("ag_size", [
      ["large", "ag_large"],
      ["small", "ag_small"],
      ["random", "ag_random"],
    ]);
    var repSel = selRow("ag_action", [
      ["replace", "ag_replace"],
      ["append", "ag_append"],
    ]);
    var btnCancel = document.createElement("button");
    btnCancel.textContent = t("cancel");
    btnCancel.onclick = dlg.close;
    var btnGen = document.createElement("button");
    btnGen.className = "btn-accent";
    btnGen.innerHTML = '<i class="ph ph-magic-wand"></i> ';
    btnGen.appendChild(document.createTextNode(t("ag_create")));
    btnGen.onclick = async function () {
      var sz = sizeSel.value;
      var rep = repSel.value === "replace";
      dlg.close();
      var loaded = await Promise.all([import("../generator.js"), import("../apartment_rules.js")]);
      var generated = executeCommand(loaded[0].apartmentGenerateCommand, {
        size: sz,
        replace: rep,
        replaceInfrastructure: rep,
        infrastructure: true,
        seed: sz === "random" ? Math.floor(Math.random() * 0xffffffff) : 1,
      }, {
        domain: "planner",
        state: S,
        history: UI_COMMAND_HISTORY,
        version: { current: currentHistoryId },
      }, { label: t("ag_generated") });
      if (!generated.ok) {
        flash(t(generated.reason === "PROTECTED_STRUCTURE" ? "redesign_protected" : "f_placeFail"), "error");
        return;
      }
      refreshMEPPanel();
      // A generated infrastructure drawing should be immediately legible:
      // make MEP the work set and ghost the architectural context.
      S.workSet = "mep";
      S.workSetPinned = true;
      ["structure", "furniture", "annotations", "underlay"].forEach(function(id) {
        if (S.layers[id]) S.layers[id].vis = "ghost";
      });
      if (S.layers.mep) { S.layers.mep.vis = "show"; S.layers.mep.locked = false; }
      if (S.mep) {
        S.mep.show = true;
        S.mep.show3D = true;
        S.mep.vis = { power: true, water: true, drain: true, comms: true, hvac: true, gas: true };
        S.mep.layerVis = { wall: true, ceiling: true, floor: true };
        if (S.mep.runs.some(function (r) { return r.layer === "floor"; })) S.mep.xray.floor = true;
      }
      saveLayers();
      window.dispatchEvent(new CustomEvent("layers:changed"));
      // The drawing is a plan first. A persisted 3D/elevation layout could
      // otherwise leave the freshly generated under-floor routes offscreen.
      S.viewAxis = "top";
      if (typeof window.__setViewMode === "function") window.__setViewMode("plan");
      if (window.__plannerChrome) window.__plannerChrome.setLeftTab("structure");
      var mepSection = document.querySelector(".mep-section");
      if (mepSection) mepSection.classList.remove("collapsed");
      S.dirty3D = true;
      render2D();
      // the generator names its own rooms — don't prompt for each one
      withoutRoomPrompts(refreshTree);
      fitView();
      // Report the rulebook verdict, not just "done": the generator is held to
      // zero rule errors, and any design notes are worth knowing about.
      var audit = loaded[1].auditApartment(S);
      flash(audit.errors
        ? t("ag_rules_issues").replace("{n}", audit.errors)
        : t("ag_rules_ok").replace("{w}", audit.warnings), audit.errors ? "error" : "success");
    };
    dlg.actions.appendChild(btnCancel);
    dlg.actions.appendChild(btnGen);
  } else if (act === "autoArrange") {
    autoArrangeAll();
  } else if (act === "addroom") addSpace(340, 280, t("room"));
  else if (act === "addcorr") addSpace(110, 320, t("corridor"), true);
  else if (act === "makeSeamless") {
    if (S.sel && S.sel.kind === "opening") {
      pushHistory();
      var o = S.sel.ref;
      var targets = o.paired ? o.paired.map(function(id) { return S.openings.find(function(op) { return op.id === id; }); }) : [o];
      targets.forEach(function(op) {
        if (op && op.overlapL != null) {
          op.width = op.overlapL;
          op.s = op.overlapCenter;
          op.sill = 0;
          var wWall = S.walls.find(function(w) { return w.id === op.wall; });
          if (wWall) op.height = wWall.height;
        }
      });
      S.dirty3D = true;
      render2D();
      fillProps();
    }
  } else if (act === "matchFloor") {
    if (S.sel && S.sel.kind === "opening") {
      var o = S.sel.ref;
      var oWall = S.walls.find(function(w) { return w.id === o.wall; });
      if (oWall) {
        var og = wallGeom(oWall);
        var px = og.a.x + og.ux * o.s, pz = og.a.z + og.uz * o.s;
        var nearbyKeys = [];
        Object.keys(S.roomMeta).forEach(function(k) {
          var wids = k.split(",");
          var hasNear = S.walls.some(function(w) {
            if (wids.indexOf(String(w.id)) === -1) return false;
            var wg = wallGeom(w);
            return distSeg(px, pz, wg.a.x, wg.a.z, wg.b.x, wg.b.z) < w.thickness/2 + 20;
          });
          if (hasNear) nearbyKeys.push(k);
        });
        if (nearbyKeys.length > 1) {
          var rooms = S.roomMeta;
          function matchFrom(key) {
            if (rooms !== S.roomMeta || !rooms[key]) return;
            var floor = roomFloor(key);
            var targets = nearbyKeys.filter(k => rooms[k] && rooms[k].floor !== floor);
            if (targets.length) {
              pushHistory();
              targets.forEach(k => { rooms[k].floor = floor; });
              S.dirty3D = true;
              render2D();
            }
            flash(t("f_floorMatched"), "success");
          }
          if (nearbyKeys.length === 2) {
            matchFrom(rooms[nearbyKeys[0]].isCorridor ? nearbyKeys[1] : nearbyKeys[0]);
          } else {
            var dlgMf = openModal(t("match_floor"));
            var list = document.createElement("div");
            list.className = "modal-list";
            nearbyKeys.forEach(function (k) {
              var b = document.createElement("button");
              var rName = (S.roomMeta[k] && S.roomMeta[k].name) || t("room");
              b.innerHTML = '<i class="ph ph-squares-four"></i> ';
              b.appendChild(
                document.createTextNode(
                  rName + " (" + t("floor_" + roomFloor(k)) + ")"
                )
              );
              b.onclick = function () {
                matchFrom(k);
                dlgMf.close();
              };
              list.appendChild(b);
            });
            dlgMf.body.appendChild(list);
            var closeBtn = document.createElement("button");
            closeBtn.textContent = t("cancel");
            closeBtn.onclick = dlgMf.close;
            dlgMf.actions.appendChild(closeBtn);
          }
        } else {
          flash(t("f_noAdjRoom"), "error");
        }
      }
    }
  } else if ((act === "rotL" || act === "rotR") && S.sel?.kind === "item" && !refLocked(S.sel.ref)) {
    rotateSelectedItem(S.sel.ref, act);
  } else if (act === "rotSel90") {
    /* The quarter turn, independent of the 15/45/90 step control. The step
       lives in the item inspector, which on a phone is behind a sheet — a
       one-tap rotate that silently obeyed a setting the user cannot see
       while pressing it would turn the piece by an amount they never chose.
       Multi-selection turns each piece about its own centre, which is what
       "rotate these chairs" means; rotating the group about a common pivot
       would move them, and moving is what the drag is for. */
    var rotPicks = !S.sel ? [] : S.sel.kind === "item" ? [S.sel.ref]
      : S.sel.kind === "items" ? S.sel.refs.slice() : [];
    rotPicks = rotPicks.filter(function (it) { return it && !refLocked(it); });
    if (!rotPicks.length) return;
    pushHistory();
    rotPicks.forEach(function (it) {
      turnItem(it, (((it.rot || 0) + 90) % 360 + 360) % 360);
    });
    S.dirty3D = true;
    fillProps();
    render2D();
  } else if (act === "faceAuto" && S.sel && S.sel.kind === "item" && !refLocked(S.sel.ref)) {
    var fit = S.sel.ref;
    pushHistory();
    var turned = refaceItem(fit, { host: findSupport(fit, fit.x, fit.z) });
    if (turned) {
      releaseLockedRiders(fit);
      rotateWith(fit, turned, new Set([fit])).forEach(function (c) {
        touchItem3D(c, "move");
      });
    }
    touchItem3D(fit, "move");
    fillProps();
    render2D();
    flash(turned ? t("f_faced") : t("f_faceSame"));
  } else if (act === "roomRotL") rotateRoom(-rotStep());
  else if (act === "roomRotR") rotateRoom(rotStep());
  else if (act === "itemOnWall") itemOnWallAction();
  else if (act === "assignToLayer") openLayerChooser();
  else if (act === "lockItem" && S.sel && S.sel.kind === "item") {
    pushHistory();
    S.sel.ref.locked = !S.sel.ref.locked;
    fillProps();
    render2D();
  } else if (act === "lockRoom" && S.sel && S.sel.kind === "room") {
    pushHistory();
    var m = (S.roomMeta[S.sel.ref] = S.roomMeta[S.sel.ref] || {});
    m.locked = !m.locked;
    fillProps();
    render2D();
  } else if (act === "lockRoomItems" && S.sel && S.sel.kind === "room") {
    var r = roomByKey(S.sel.ref);
    if (r) {
      pushHistory();
      var any = itemsInRoom(r).some(function (i) {
        return !i.locked;
      });
      itemsInRoom(r).forEach(function (i) {
        i.locked = any;
      });
      flash(any ? t("f_roomItemsLocked") : t("f_roomItemsUnlocked"));
      render2D();
      refreshTree();
    }
  }
}

export { runSelectionAction };
