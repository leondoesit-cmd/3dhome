/* The planner's wall modifier, wall constraint and node constraint actions,
   dispatched by runAction, split out of js/ui/run_action.js. It shares the
   editor's state through live imports from ../ui.js. */
import { deliberateHold } from "../wall_validation.js";
import { isLocked, setLocked } from "../constraint_engine.js";
import { parseLen } from "../display_units.js";
import {
  beginHistory, cancelPending, captureHistorySession, commitPending, hasActiveHistoryOwner,
  pushHistory, restoreHistorySession,
} from "../history.js";
import { t } from "../i18n.js";
import { applyNodePairRelation, chamferSelectedWalls, filletSelectedWalls, restoreSelectedSharpCorner, startConPick, togglePinSelected, updateSelectedCornerTreatment } from "../interaction.js";
import { render2D } from "../plan2d.js";
import { S } from "../state.js";
import { fillProps, select, wallFaceMaterials, wallFlipSymmetric } from "../ui_props.js";
import { refreshTree, updateCost } from "../ui_tree.js";
import { renderWarnPanel } from "../ui_warn.js";
import { openWallBatchDialog } from "../ui_wall_batch.js";
import { openWallTypeEditorDialog } from "../ui_wall_types.js";
import { flash, showJointAngleDialog, squareJoint, squareWall, squaredMsg } from "../ui.js";
import { addEqualLengthSet, addEqualSpacing, addOffset, addWallAngle, addWallRelation, flipConDirection, removeCon, repin } from "../wall_constraints.js";
import { normalizeWallKind, wallHeights } from "../wall_curves.js";
import { flipWall, normalizeWall } from "../wall_types.js";
import { settleRelation } from "./wall_edit_actions.js";
import { withActionCheckpoint } from "./action_rollback.js";

import { guardedWallTool } from "../interaction/wall_edit.js";
import { afterWallEdit } from "../wall_protection.js";

export function withWallActionCheckpoint(act, mutate) {
  return guardedWallTool(()=>withActionCheckpoint(act, mutate, {
    // The drawing defaults are outside the plan's undo snapshot.
    capture: () => ({ session: captureHistorySession(), wallDrawDefaults: S.wallDrawDefaults }),
    restore({ session, wallDrawDefaults }) {
      S.wallDrawDefaults = wallDrawDefaults;
      return restoreHistorySession(session);
    },
    hasActiveHistoryOwner,
    flash,
  }));
}

export const RUN_WALL_MODIFIER_ACTIONS = new Set([
  "wallTypeEditor", "wallBatch", "wmFillet", "wmChamfer", "wmParallel", "wmPerpendicular", "wmCollinear",
  "wmEqualLength", "wmOffset", "wmEqualSpacing", "wmWallAngle", "wmEqualLenSet",
  "reverseWallLayers", "copyWallStyle", "straightenWall", "restoreSharpCorner",
  "updateCornerTreatment", "squareWall", "lockWallDim",
]);

// The dispatcher supplies the checkpoint. The standalone relation harness
// also runs this handler with its own history stubs.
async function runWallModifierAction(act, ev, checkpoint = (_act, mutate) => mutate()) {
  if (act === "wallTypeEditor") openWallTypeEditorDialog();
  else if (act === "wallBatch") openWallBatchDialog();
  else if (act === "wmFillet") {
    checkpoint(act, () => {
      var radiusInput = document.getElementById("wm_fillet_radius");
      var filletResult = filletSelectedWalls(radiusInput ? Number(radiusInput.value) : 30);
      if (filletResult.ok) flash(t("wm_fillet_done"), "success");
      else {
        var filletError = {
          selection: "wm_fillet_selection",
          radius: "wm_fillet_large",
          "not-shared": "wm_fillet_not_shared",
          "curved-input": "wm_fillet_curved",
          "too-large": "wm_fillet_large",
          hosted: "wm_fillet_hosted",
        }[filletResult.reason] || "wm_fillet_large";
        flash(t(filletError), "error");
      }
    });
  } else if (act === "wmChamfer") {
    checkpoint(act, () => {
      var chamferInput = document.getElementById("wm_chamfer_distance");
      var chamferResult = chamferSelectedWalls(chamferInput ? Number(chamferInput.value) : 30);
      if (chamferResult.ok) flash(t("wm_chamfer_done"), "success");
      else {
        var chamferError = {
          selection: "wm_fillet_selection",
          distance: "wm_fillet_large",
          "not-shared": "wm_fillet_not_shared",
          "curved-input": "wm_fillet_curved",
          "too-large": "wm_fillet_large",
          collinear: "wm_chamfer_collinear",
          hosted: "wm_fillet_hosted",
        }[chamferResult.reason] || "wm_fillet_large";
        flash(t(chamferError), "error");
      }
    });
  } else if (["wmParallel", "wmPerpendicular", "wmCollinear", "wmEqualLength", "wmOffset", "wmEqualSpacing", "wmWallAngle", "wmEqualLenSet"].indexOf(act) !== -1) {
    if (S.sel && S.sel.kind === "walls") {
      checkpoint(act, () => {
        var selectedWalls = S.sel.refs;
        var relation = null;
        beginHistory();
        if (act === "wmEqualSpacing") relation = addEqualSpacing(selectedWalls.map(function (w) { return w.id; }));
        else if (act === "wmEqualLenSet") relation = addEqualLengthSet(selectedWalls.map(function (w) { return w.id; }));
        else if (act === "wmWallAngle" && selectedWalls.length === 2)
          // the SECOND selected wall is the reference, matching the
          // driven-first convention the rest of this palette uses
          relation = addWallAngle(selectedWalls[0].id, selectedWalls[1].id, null);
        else if (selectedWalls.length === 2) {
          var driven = selectedWalls[0].id, reference = selectedWalls[1].id;
          relation = act === "wmOffset" ? addOffset(driven, reference, null) : addWallRelation({
            wmParallel: "parallel", wmPerpendicular: "perpendicular",
            wmCollinear: "collinear", wmEqualLength: "equalLength",
          }[act], driven, reference);
        }
        if (relation) {
          commitPending();
          settleRelation(relation.id);
          flash(t("fl_wrel_added"), "success");
        } else {
          cancelPending();
          flash(t("fl_wrel_nofit"), "error");
        }
      });
    }
  } else if (act === "reverseWallLayers" && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      /* A symmetric stack has nothing to mirror. The button is disabled in that
         case, but the keyboard and the tree can still reach the action — so
         refuse here too rather than push an undo entry that changes nothing. */
      normalizeWall(S.sel.ref, S);
      if (wallFlipSymmetric(S.sel.ref)) {
        flash(t("wallReverseNA"), "error");
        return;
      }
      pushHistory();
      flipWall(S.sel.ref);
      S.dirty3D = true;
      fillProps(); render2D(); updateCost();
      // near-white finishes make the swap almost invisible in 3D; name it
      var flipped = wallFaceMaterials(S.sel.ref);
      afterWallEdit(S,()=>flash(t("wallReverseWhat", { out: flipped.out, in: flipped.in }), "success"));
    });
  } else if (act === "copyWallStyle" && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      var styleWall = normalizeWall(S.sel.ref, S);
      S.wallDrawDefaults = {
        typeId: styleWall.wallTypeId,
        kind: normalizeWallKind(styleWall),
        datum: styleWall.datum,
        ...(styleWall.coreFace === true ? { coreFace: true } : {}),
        loc: styleWall.loc === "face" ? "face" : "center",
        dimSide: styleWall.dimSide === 1 || styleWall.dimSide === -1 ? styleWall.dimSide : 0,
        from: styleWall.loc === "face"
          ? (["interior", "main-interior", "main-exterior"].includes(styleWall.datum) ? styleWall.datum : "exterior")
          : "center",
        phase: styleWall.phase,
        layersReversed: !!styleWall.layersReversed,
        ...wallHeights(styleWall),
        thickness: styleWall.thickness, thicknessOf: S.wallDrawDefaults?.thicknessOf, fromPicked: true,
      };
      flash(document.documentElement.lang === "en" ? "Wall style copied to drawing defaults" : "סגנון הקיר הועתק לברירת המחדל", "success");
      window.dispatchEvent(new CustomEvent("planner-draw-defaults"));
    });
  } else if (act === "straightenWall" && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      pushHistory();
      var straightWall = S.sel.ref;
      delete straightWall.geometry;
      delete straightWall.curve;
      delete straightWall.bulge;
      delete straightWall.radius;
      delete straightWall.r;
      delete straightWall.center;
      delete straightWall.cx;
      delete straightWall.cz;
      S.dirty3D = true;
      fillProps(); render2D();
    });
  } else if (act === "restoreSharpCorner" && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      var restoreResult = restoreSelectedSharpCorner();
      if (restoreResult.ok) flash(t("wallRestoreCornerDone"), "success");
      else flash(t(restoreResult.reason === "connector-hosted" ? "wallRestoreCornerHosted" : "wallRestoreCornerChanged"), "error");
    });
  } else if (act === "updateCornerTreatment" && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      var oldCornerType = S.sel.ref.cornerTreatment && S.sel.ref.cornerTreatment.type;
      var newCornerType = document.getElementById("w_corner_type").value;
      var newCornerValue = parseLen(document.getElementById("w_corner_value").value);
      var cornerUpdateResult = updateSelectedCornerTreatment(newCornerType, newCornerValue);
      if (cornerUpdateResult.ok)
        flash(t(oldCornerType === newCornerType ? "wallCornerUpdated" : "wallCornerConverted"), "success");
      else {
        var cornerUpdateError = cornerUpdateResult.reason === "hosted" || cornerUpdateResult.reason === "connector-hosted"
          ? "wallRestoreCornerHosted"
          : cornerUpdateResult.reason === "not-shared" || cornerUpdateResult.reason === "changed"
            ? "wallRestoreCornerChanged" : "wm_fillet_large";
        flash(t(cornerUpdateError), "error");
      }
    });
  } else if (act === "squareWall" && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      var sqw = squareWall(S.sel.ref, S.wallEditEnd);
      if (sqw) afterWallEdit(S,()=>flash(squaredMsg(sqw, "f_wallSquared")));
      else flash(t("f_squareBlocked"), "error");
    });
  } else if (act === "lockWallDim" && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      /* Unlocking a wall opts it out of the constraint engine: it will be
         stretched and swung by edits at its corners like any ordinary sketch
         line. Locking it again holds whatever it measures right now. */
      pushHistory();
      setLocked(S.sel.ref, !deliberateHold(S.sel.ref));
      afterWallEdit(S,()=>flash(t(isLocked(S.sel.ref) ? "f_wallLocked" : "f_wallUnlocked")));
      fillProps();
      render2D();
    });
  }
}

export const RUN_NODE_CONSTRAINT_ACTIONS = new Set([
  "ndSquare", "ndSetAngle", "ndPin", "ndCoincident", "ndSymmetric", "ndSymmetricPerp",
  "ndCompareAngle", "ndJoin", "ndDistance", "ndAlignX", "ndAlignZ", "ndDistanceX", "ndDistanceZ",
  "ndEqualAngle",
]);

// split out of runAction()
async function runNodeConstraintAction(act, ev, checkpoint) {
  if (act === "ndSquare") {
    /* Swing the arm about this corner to the nearest right angle from
       the arm that stays. Its LENGTH is preserved — the complaint being
       fixed is the angle, and shortening a wall to square it would trade one
       wrong number for another. */
    if (S.sel && S.sel.kind === "node") {
      checkpoint(act, () => {
        squareJoint(S.sel.ref);
      });
    }
  } else if (act === "ndSetAngle") {
    if (S.sel && S.sel.kind === "node") showJointAngleDialog(S.sel.ref);
  } else if (act === "ndPin") checkpoint(act, () => togglePinSelected());
  else if (act === "ndCoincident") checkpoint(act, () => applyNodePairRelation("coincident"));
  else if (act === "ndSymmetric") checkpoint(act,()=>applyNodePairRelation("symmetric"));
  else if (act === "ndSymmetricPerp") checkpoint(act,()=>applyNodePairRelation("symmetricPerp"));
  else if (act === "ndCompareAngle") {
    checkpoint(act, () => {
      /* Same relation as "Equal angles", authored as a REFERENCE dimension:
         it reads both corners and their difference instead of forcing them
         together. The comparison and the correction are one keystroke apart
         on purpose — you usually want to look before you straighten. */
      S.nodePairReport = true;
      try {
        applyNodePairRelation("equalAngle");
      } finally {
        S.nodePairReport = false;
      }
    });
  } else if (act === "ndJoin") checkpoint(act, () => applyNodePairRelation("join"));
  else if (act === "ndDistance") checkpoint(act, () => applyNodePairRelation("distance"));
  else if (act === "ndAlignX") checkpoint(act, () => applyNodePairRelation("alignX"));
  else if (act === "ndAlignZ") checkpoint(act, () => applyNodePairRelation("alignZ"));
  else if (act === "ndDistanceX") checkpoint(act, () => applyNodePairRelation("axisDistX"));
  else if (act === "ndDistanceZ") checkpoint(act, () => applyNodePairRelation("axisDistZ"));
  else if (act === "ndEqualAngle") checkpoint(act, () => applyNodePairRelation("equalAngle"));
}

export const RUN_WALL_CONSTRAINT_ACTIONS = new Set([
  "conFlip", "conDelete", "conRepin", "conHorizontal", "conVertical", "conDist", "conRefDim",
  "conAngle", "conOffset", "conParallel", "conPerpendicular", "conCollinear", "conEqualLength",
  "conPointWall",
]);

// split out of runAction()
async function runWallConstraintAction(act, ev, checkpoint) {
  if (act === "conFlip" || act === "conDelete" || act === "conRepin") {
    /* The three verbs on a dimension picked from the plan. All of them are
       edits to the design, so all of them push history and re-solve — a
       swapped hold or a deleted dimension changes where the corners are. */
    if (!S.sel || S.sel.kind !== "con") return;
    checkpoint(act, () => {
      var pc0 = S.sel.ref;
      pushHistory();
      if (act === "conDelete") {
        removeCon(pc0.id);
        select(null);
      } else if (act === "conRepin") {
        repin(pc0.id);
      } else if (!flipConDirection(pc0.id)) {
        flash(t("wc_flipFail"), "error");
      }
      if (act === "conFlip") settleRelation(pc0.id);
      S.dirty3D = true;
      fillProps(); render2D(); refreshTree(); renderWarnPanel(true);
    });
  } else if ((act === "conHorizontal" || act === "conVertical") && S.sel && S.sel.kind === "wall") {
    checkpoint(act, () => {
      pushHistory();
      const made = addWallRelation(act === "conHorizontal" ? "horizontal" : "vertical", S.sel.ref.id);
      if (made) settleRelation(made.id);
      fillProps(); render2D(); refreshTree(); renderWarnPanel(true);
    });
  } else if (
    (["conDist", "conRefDim", "conAngle", "conOffset", "conParallel", "conPerpendicular",
      "conCollinear", "conEqualLength", "conPointWall"].indexOf(act) !== -1) &&
    S.sel &&
    S.sel.kind === "wall"
  ) {
    /* Arm the pick and hand the plan back to the user — the second half of
       a dimension is a piece of geometry, and there is no honest way to name
       one in a dropdown. The end it measures FROM is whichever half of the
       wall is currently picked (the same A/B segmented control above), so
       "from this corner, 240 to that one" is two clicks and a number. */
    var conKinds = {
      conDist: "dist", conRefDim: "dist", conAngle: "angle", conOffset: "offset",
      conParallel: "parallel", conPerpendicular: "perpendicular",
      conCollinear: "collinear", conEqualLength: "equalLength",
      conPointWall: "pointWall",
    };
    var kind = conKinds[act];
    if ((kind === "dist" || kind === "pointWall") &&
        S.wallEditEnd !== "a" && S.wallEditEnd !== "b") {
      flash(t("wc_pick_source"), "error");
      return;
    }
    startConPick(kind, S.sel.ref, S.wallEditEnd === "b" ? "b" : "a", act === "conRefDim");
    fillProps();
    flash(t("wc_pick_" + kind));
  }
}

export {
  runNodeConstraintAction, runWallConstraintAction, runWallModifierAction,
};
