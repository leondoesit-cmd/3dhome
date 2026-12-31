// Planner action descriptions for the capability registry. The routing sets
// supply domains. Each action supplies its own prerequisites and effects.

// A display action can run while joining or viewing. Edit actions include
// entry points that can replace the project or open an editing workflow.
export const ACTION_ACCESS = byAction([
  ["display",
    "workspace frame togglePlanStyle dollhouse drawing3d walk walkview freemove photo png2d png3d" +
    " exportjson exportgltf exportCost tree shortcuts plannerTutorial viewPlan view3d viewSplit" +
    " viewDollhouse viewDrawing cameraViews proDrawing friends toggleToolNames lang" +
    " uikitCustomize coachTips hintLibrary selectLayoutSet mkGoItem exportWallSchedule exportWallTakeoff" +
    " cutPlan rotStep15 rotStep45 rotStep90 edit3d pro:presentation pro:renovationView pro:shoppingList" +
    " pro:areaSummary pro:layoutCheck pro:projectReport pro:daylightMap pro:codeCheck pro:proDrawing" +
    " pro:sheetSvg pro:sheetPrint pro:planSvg pro:dxf pro:ifc pro:schedules pro:clearances pro:partCodes" +
    " pro:history" +
    // Opening a project replaces the document on screen; it ends a visit and
    // leaves the shared plan as it is.
    " load importjson"],
  ["edit",
    "undo redo newPlan reset save importBlueprint importBlueprintTrace roomScan" +
    " uploadFloorTex uploadWallTex clearWallTex clearCache keepAutoOpen customAutoOpen closeAutoOpen" +
    " flipSwing openwall addWallDoor addWallWindow addWallPassage openseg opCentre opFromA opFromB" +
    " opAlignX opAlignZ opSpacing addFloor lockStruct deleteSel slabFromStairs dupSel roomFloor prodSize" +
    " similarProducts pvAdd rcArea rcMinDim rcRect alLeft alRight alCenterX alTop alBottom alCenterZ" +
    " alDistX alDistZ alSameRot groupItems ungroupItems autoGenerate furnishRoom autoArrange addroom" +
    " addcorr makeSeamless matchFloor rotL rotR rotSel90 faceAuto roomRotL roomRotR lockItem lockRoom" +
    " lockRoomItems itemOnWall assignToLayer openModeler agent rc zombies lava openTextureGallery" +
    " openFinishes frameReset physics hitmode clearDebris hintRect hintDoor mkPlace mkRelease mkDup" +
    " wallTypeEditor wmFillet wmChamfer wmParallel wmPerpendicular wmCollinear wmEqualLength wmOffset" +
    " wmEqualSpacing wmWallAngle wmEqualLenSet reverseWallLayers copyWallStyle straightenWall" +
    " restoreSharpCorner updateCornerTreatment squareWall lockWallDim wallBatch fitBetween ndSquare ndSetAngle ndPin" +
    " ndCoincident ndSymmetric ndSymmetricPerp ndCompareAngle ndJoin ndDistance ndAlignX ndAlignZ" +
    " ndDistanceX ndDistanceZ ndEqualAngle conFlip conDelete conRepin conHorizontal conVertical conDist" +
    " conRefDim conAngle conOffset conParallel conPerpendicular conCollinear conEqualLength conPointWall" +
    " pro:dimension pro:note pro:symbols pro:section pro:stack pro:renovationStart pro:wallDemolish" +
    " pro:roof pro:stairs pro:dxfImport pro:pdfPlanImport pro:planTransform pro:designOptions" +
    " pro:modelNewPart pro:modelNewAssembly pro:modelOpenFile pro:modelRename pro:modelImport pro:catalogs" +
    " pro:bulkEdit pro:cabRun pro:cabWorktop pro:cabSend pro:refdim pro:skirting pro:cornice" +
    " pro:ceilingDesign pro:wallZones"],
]);
export const READ_ONLY_ACTIONS = Object.freeze([...ACTION_ACCESS.keys()].filter(act => ACTION_ACCESS.get(act) === "display"));

/* The order matches the dispatcher. */
export const ACTION_DOMAINS = Object.freeze({
  RUN_SELECTION_ACTIONS: "selection",
  RUN_HISTORY_ACTIONS: "history",
  RUN_WALL_MODIFIER_ACTIONS: "wall",
  RUN_FILE_ACTIONS: "file",
  RUN_PANEL_ACTIONS: "panel",
  RUN_VIEW_ACTIONS: "view",
  RUN_HINT_ACTIONS: "hint",
  RUN_MARKER_ACTIONS: "marker",
  RUN_NODE_CONSTRAINT_ACTIONS: "corner",
  RUN_OPENING_ACTIONS: "opening",
  RUN_WALL_CONSTRAINT_ACTIONS: "wall-constraint",
});

function byAction(groups) {
  return new Map(groups.flatMap(([value, actions]) => actions.split(" ").map((act) => [act, value])));
}

const ACTION_NEEDS = byAction([
  ["a selected plan object", "deleteSel dupSel assignToLayer rotSel90"],
  ["selected items", "alLeft alRight alCenterX alTop alBottom alCenterZ alDistX alDistZ alSameRot groupItems ungroupItems"],
  ["a selected item", "selectLayoutSet rotL rotR faceAuto lockItem itemOnWall"],
  ["selected stairs and a floor above", "slabFromStairs"],
  ["a selected room", "roomFloor rcArea rcMinDim rcRect roomRotL roomRotR lockRoom lockRoomItems furnishRoom"],
  ["a selected room with automatic openings", "keepAutoOpen customAutoOpen closeAutoOpen"],
  ["a selected opening", "makeSeamless matchFloor opCentre opFromA opFromB opAlignX opAlignZ"],
  ["a selected hinged door", "flipSwing"],
  ["a selected opening on a wall with at least three openings", "opSpacing"],
  ["a selected wall segment preview", "openseg"],
  ["a selected wall", "reverseWallLayers copyWallStyle straightenWall restoreSharpCorner updateCornerTreatment squareWall lockWallDim clearWallTex exportWallTakeoff openwall addWallDoor addWallWindow addWallPassage conHorizontal conVertical conAngle conOffset conParallel conPerpendicular conCollinear conEqualLength"],
  ["a selected wall with an end picked", "conDist conRefDim conPointWall"],
  ["a selected dimension", "conFlip conDelete conRepin"],
  ["two selected walls meeting at a corner", "wmFillet wmChamfer"],
  ["two selected walls", "wmParallel wmPerpendicular wmCollinear wmEqualLength wmOffset wmWallAngle"],
  ["three or more selected walls", "wmEqualSpacing"],
  ["two or more selected walls", "wmEqualLenSet"],
  ["a selected wall corner", "ndSquare ndSetAngle ndPin"],
  ["a selected wall corner or corner pair", "ndCoincident ndSymmetric ndSymmetricPerp ndCompareAngle ndJoin ndDistance ndAlignX ndAlignZ ndDistanceX ndDistanceZ ndEqualAngle"],
  ["a selected marker", "mkPlace mkDup"],
  ["a selected marker holding an item", "mkRelease mkGoItem"],
  ["an undo history entry", "undo"],
  ["a redo history entry", "redo"],
]);

const ACTION_EFFECTS = byAction([
  [{ effects: ["changes the plan"], reversible: true },
    "deleteSel slabFromStairs dupSel pvAdd rcArea rcMinDim rcRect alLeft alRight alCenterX alTop alBottom alCenterZ alDistX alDistZ alSameRot groupItems ungroupItems autoArrange addroom addcorr makeSeamless matchFloor rotL rotR rotSel90 faceAuto roomRotL roomRotR lockItem lockRoom lockRoomItems itemOnWall wmFillet wmChamfer wmParallel wmPerpendicular wmCollinear wmEqualLength wmOffset wmEqualSpacing wmWallAngle wmEqualLenSet reverseWallLayers straightenWall restoreSharpCorner updateCornerTreatment squareWall lockWallDim reset load clearWallTex mkRelease mkDup ndSquare ndPin keepAutoOpen customAutoOpen closeAutoOpen flipSwing openwall addWallDoor addWallWindow addWallPassage openseg opCentre opFromA opFromB opSpacing conFlip conDelete conRepin conHorizontal conVertical"],
  [{ effects: ["adds a floor and switches to it"], reversible: true }, "addFloor"],
  [{ effects: ["deletes the application caches and reloads the page"], reversible: false }, "clearCache"],
  [{ effects: ["saves the current plan locally"], reversible: false }, "save"],
  [{ effects: ["restores a plan history entry"], reversible: true }, "undo redo"],
  [{ effects: ["changes the structure editing lock"], reversible: false }, "lockStruct"],
  [{ effects: ["opens a picker or editor for a later plan change"], reversible: null },
    "roomFloor assignToLayer prodSize similarProducts autoGenerate wallTypeEditor wallBatch fitBetween copyWallStyle importjson importBlueprint importBlueprintTrace roomScan uploadFloorTex uploadWallTex mkPlace ndSetAngle"],
  [{ effects: ["starts a dimension or relation pick"], reversible: null },
    "opAlignX opAlignZ conDist conRefDim conAngle conOffset conParallel conPerpendicular conCollinear conEqualLength conPointWall"],
  [{ effects: ["adds a corner relation or starts a second corner pick"], reversible: null },
    "ndCoincident ndSymmetric ndSymmetricPerp ndCompareAngle ndJoin ndDistance ndAlignX ndAlignZ ndDistanceX ndDistanceZ ndEqualAngle"],
  [{ effects: ["opens the project start screen"], reversible: null }, "newPlan"],
  [{ effects: ["changes the selection"], reversible: null }, "selectLayoutSet mkGoItem"],
]);

/* Describe every action in `sets`
   ({RUN_X_ACTIONS: Set|Array}). An action in two Sets keeps the first, which
   is the one runAction routes it to (it tests them in this order). */
export function describePlannerActions(sets, order) {
  const seen = new Set(), out = [];
  (order || Object.keys(ACTION_DOMAINS)).forEach(function (name) {
    const info = ACTION_DOMAINS[name], members = sets[name];
    if (!info || !members) return;
    Array.from(members).forEach(function (act) {
      if (seen.has(act)) return;
      seen.add(act);
      out.push({
        act, set: name, domain: info, needs: ACTION_NEEDS.get(act) || "",
        viewerAllowed: READ_ONLY_ACTIONS.includes(act),
      });
    });
  });
  return out;
}

/* A capability definition for one action; `button` is what the page shows
   for it ({label, location}), or null for an action with no button. */
export function plannerActionCapability(meta, button) {
  const action = ACTION_EFFECTS.get(meta.act);
  return {
    id: "plan." + meta.act,
    capability: "ui-action",
    source: "planner-action",
    target: { kind: "action", id: meta.act },
    label: { en: (button && button.label) || meta.act },
    location: "Planner" + (button && button.location ? " › " + button.location : ""),
    domain: meta.domain,
    prerequisites: meta.needs ? [meta.needs] : [],
    effects: action?.effects || [],
    reversible: action?.reversible ?? null,
    availableWhen: meta.needs ? "with " + meta.needs : "always",
  };
}
