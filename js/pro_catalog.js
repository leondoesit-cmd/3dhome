/* The pro tool catalog: every tool of the planner, the model editor and the
 * cabinet designer, grouped the way the pro ribbon shows it
 * (editor → tab → group → tool).
 *
 * This file is data only, so a Node test can check every entry against the
 * app. Each tool names ONE binding to something that already works:
 *
 *   tool:<id>      the planner drawing tool with data-tool="<id>"
 *   act:<id>       the planner action with data-act="<id>" (runAction)
 *   click:<css>    a control that has no action name, clicked as is
 *   reveal:<css>   a panel: open its left tab / section and scroll to it
 *   left:<tab>     a left sidebar tab (library, structure, tree, project, home)
 *   mcmd:<id>      a model-editor command from buildCommandCatalog()
 *   cab:<attr>:<v> a cabinet-designer control, data-<attr>="<v>"
 *   mep:<v>        an MEP panel control, data-mep="<v>"
 *   mrel:<id>      a model-editor sketch relation, data-relation="<id>"
 *   mcon:<id>      a relation from the model-editor palette, data-constraint="<id>"
 *   meng:<key>     a material / engineering action of the selected part (Look pane)
 *   nest:#id       a section of the cut-plan / production dialog (opens it)
 *   nestgo:#id     a button in that dialog, pressed after opening it
 *   run:<act>      a planner action runAction() knows but no button carries
 *   pro:<name>     a command from js/pro_actions.js (existing feature, new entry)
 *   lib:<cat>      the library opened on one category (furniture_meta.js ids)
 *   mclick:#id     a model-editor header control (opens the editor first)
 *   mtab:<id>      a model-editor tab in the left panel
 *   planned:<id>   a tool the designs have and the app does not yet: shown,
 *                  marked "planned", and listed in docs/PRO_TOOL_GAPS.md
 *
 * A planned tool is shown so the layout is final, but it never pretends to
 * work: pressing it says it is planned. */

export const PRO_EDITORS = ["plan", "model", "cab"];

function T(label, icon, bind, key, aliases) {
  return { label: label, icon: icon, bind: bind || null, key: key || "", aliases: aliases || [] };
}

const PLAN = [
  ["Build", [
    ["Select", [T("Select", "ph-cursor", "tool:select", "1"), T("Erase", "ph-eraser", "tool:erase", "E"), T("Lock walls", "ph-lock", "act:lockStruct", "L")]],
    ["Walls", [T("Wall", "ph-wall", "tool:wall", "2"), T("Arc wall", "ph-bezier-curve", "tool:arcwall", "7"), T("Rectangle", "ph-rectangle", "tool:rect", "8"), T("Offset", "ph-arrows-out-line-vertical", "tool:walloffset"), T("Join", "ph-link", "tool:walljoin"), T("Break", "ph-scissors", "tool:wallbreak"), T("Bite", "ph-selection-slash", "tool:wallbite"), T("Reverse", "ph-arrows-left-right", "tool:wallreverse"), T("Paint side", "ph-paint-bucket", "tool:wallpaint"), T("Many walls", "ph-selection-background", "act:wallBatch", "", ["thickness", "all walls", "safe room", "exterior", "interior"])]],
    ["Openings", [T("Door", "ph-door", "tool:door", "3"), T("Window", "ph-grid-four", "tool:window", "4"), T("Passage", "ph-door-open", "tool:passage", "5"), T("Open segment", "ph-square-split-horizontal", "act:openseg"), T("Flip swing", "ph-arrows-clockwise", "run:flipSwing")]],
    ["Levels", [T("Add floor", "ph-stack-plus", "act:addFloor"), T("Slab void", "ph-exclude-square", "tool:slabvoid", "9"), T("Slab from stairs", "ph-subtract-square", "act:slabFromStairs"), T("Cutaway", "ph-split-horizontal", "act:dollhouse"), T("Mirror & rotate plan", "ph-perspective", "pro:planTransform", "", ["flip plan", "mirror plan", "rotate plan"]), T("Design options", "ph-git-branch", "pro:designOptions", "", ["alternatives", "variants of the plan", "compare options"]), T("Stairs", "ph-stairs", "pro:stairs"), T("Roof", "ph-triangle", "pro:roof")]],
    ["Rooms", [T("Room stamp", "ph-stamp", "tool:roomstamp"), T("Room presets", "ph-layout", "reveal:#plan-room-palette"), T("Point", "ph-crosshair", "tool:point", "6"), T("Add corridor", "ph-path", "run:addcorr"), T("Auto generate", "ph-magic-wand", "act:autoGenerate", "", ["generate apartment", "apartment generator", "מחולל דירה"]), T("Furnish room", "ph-armchair", "run:furnishRoom")]],
    ["Renovation", [T("Start renovation", "ph-hard-hat", "pro:renovationStart"), T("Demolish wall", "ph-hammer", "pro:wallDemolish"), T("Before and after", "ph-square-half", "pro:renovationView")]],
  ]],
  ["Constrain", [
    ["Dimensions", [T("Distance", "ph-ruler", "act:conDist"), T("Angle", "ph-angle", "act:conAngle"), T("Offset", "ph-arrows-out-line-vertical", "act:conOffset"), T("Lock length", "ph-lock-key", "act:lockWallDim"), T("Reference dim", "ph-brackets-round", "pro:refdim")]],
    ["Relations", [T("Parallel", "ph-parallelogram", "act:conParallel"), T("Perpendicular", "ph-arrow-elbow-down-right", "act:conPerpendicular"), T("Collinear", "ph-dots-three", "act:conCollinear"), T("Equal length", "ph-equals", "act:conEqualLength"), T("Horizontal", "ph-arrows-horizontal", "act:conHorizontal"), T("Vertical", "ph-arrows-vertical", "act:conVertical"), T("Point on wall", "ph-map-pin-line", "act:conPointWall"), T("Symmetric", "ph-flip-horizontal", "act:ndSymmetric")]],
    ["Corners", [T("Square to 90°", "ph-square", "act:squareWall"), T("Fillet", "ph-arrow-arc-right", "act:wmFillet"), T("Chamfer", "ph-diamond", "act:wmChamfer"), T("Equal spacing", "ph-dots-three-outline", "act:wmEqualSpacing"), T("Pin", "ph-push-pin", "act:ndPin")]],
    ["Solve", [T("Warnings & DOF", "ph-warning-circle", "reveal:#warnPanel"), T("Repin", "ph-target", "act:conRepin"), T("Flip", "ph-flip-vertical", "act:conFlip"), T("Parameters", "ph-function", "reveal:#paramSection")]],
  ]],
  ["Interior", [
    ["Place", [T("Library", "ph-books", "left:library"), T("Import 3D model", "ph-cube-transparent" , "pro:modelImport", "", ["glb", "gltf", "obj", "stl", "3d furniture"]), T("Product catalogues", "ph-storefront", "pro:catalogs", "", ["catalog", "manufacturer", "price list", "excel", "shop", "ikea", "products", "קטלוג", "יצרן", "מחירון"]), T("Shopping list", "ph-shopping-cart", "pro:shoppingList", "", ["buy", "order", "purchase", "קניות", "הזמנה"]), T("Real size", "ph-person", "act:prodSize"), T("Duplicate", "ph-copy", "act:dupSel", "⌘D"), T("Delete", "ph-trash", "act:deleteSel"), T("Variants", "ph-shuffle", "reveal:#i_variant_box"), T("Stack", "ph-stack", "pro:stack"), T("Draw cabinet", "ph-arrows-in-line-horizontal", "tool:fitcab", "", ["fit cabinet", "wardrobe", "closet", "niche", "between walls", "draw box", "marquee"]), T("Wall to wall", "ph-brackets-square", "act:fitBetween", "", ["shelf", "wall shelf", "upper cabinet", "corridor", "alcove", "fit between walls", "מדף", "ארון עילי", "מסדרון", "נישה"]), T("Design cabinet", "ph-lockers", "click:#cabDesignBtn", "", ["cabinet designer", "edit cabinet", "wardrobe inside", "drawers", "shelves", "עיצוב ארון", "עריכת ארון", "מגירות", "מדפים"]), T("Kitchen run", "ph-rows", "pro:cabRun")]],
    ["Arrange", [T("Align left", "ph-align-left", "act:alLeft"), T("Align top", "ph-align-top", "act:alTop"), T("Distribute", "ph-distribute", "act:alDistX"), T("Face wall", "ph-arrow-bend-up-right", "act:faceAuto"), T("Group", "ph-selection-plus", "act:groupItems", "⌘G"), T("Ungroup", "ph-selection-inverse", "act:ungroupItems", "⇧⌘G"), T("Rotate 90°", "ph-arrow-clockwise", "act:rotSel90"), T("Change all selected", "ph-sliders-horizontal", "pro:bulkEdit", "", ["bulk edit", "edit several", "multiple pieces", "עריכה קבוצתית"]), T("Auto layout", "ph-sparkle", "run:autoArrange")]],
    ["Finish", [T("Finishes and styles", "ph-swatches", "act:openFinishes", "", ["style", "palette", "scheme", "paint", "wall colour", "upholstery", "decor"]), T("Textures", "ph-paint-brush-broad", "act:openTextureGallery"), T("Floor texture", "ph-grid-nine", "act:uploadFloorTex"), T("Wall texture", "ph-paint-roller", "act:uploadWallTex"), T("Match floor", "ph-eyedropper", "act:matchFloor"), T("Seamless", "ph-infinity", "act:makeSeamless"), T("Room floor", "ph-checkerboard", "click:#r_floor_pick"), T("Skirting", "ph-align-bottom-simple", "pro:skirting", "", ["baseboard", "skirting board", "trim"]), T("Cornice", "ph-align-top-simple", "pro:cornice", "", ["crown moulding", "coving", "trim"]), T("Ceiling design", "ph-chandelier", "pro:ceilingDesign", "", ["tray", "cove", "LED strip", "dropped ceiling", "slats", "beams", "gypsum"]), T("Wall finish zones", "ph-square-half-bottom", "pro:wallZones", "", ["wainscot", "feature wall", "accent wall", "backsplash", "tile band"]), T("Lights", "ph-lightbulb", "lib:lighting")]],
  ]],
  ["MEP", [
    ["Networks", [T("Electrical", "ph-lightning", "mep:sys:power"), T("Water", "ph-drop", "mep:sys:water"), T("Drainage", "ph-drop-half-bottom", "mep:sys:drain"), T("Comms", "ph-wifi-high", "mep:sys:comms"), T("Air con", "ph-wind", "mep:sys:hvac"), T("Gas", "ph-flame", "mep:sys:gas")]],
    ["Route", [T("Auto generate", "ph-magic-wand", "mep:auto"), T("In wall", "ph-arrow-square-in", "mep:layer:wall"), T("At ceiling", "ph-arrow-line-up", "mep:layer:ceiling"), T("Under floor", "ph-arrow-line-down", "mep:layer:floor"), T("Floor routes", "ph-arrows-down-up", "mep:floor-routes"), T("Validate", "ph-seal-check", "reveal:#mepReview"), T("Angle snap", "ph-magnet", "mep:angle-snap")]],
    ["Panels", [T("MEP panel", "ph-circuitry", "reveal:#mepPanel"), T("Smart home", "ph-house-simple", "reveal:#smartHomePanel"), T("Fixtures", "ph-shower", "mep:fixtures")]],
  ]],
  ["Site & scan", [
    ["Site", [T("Locate", "ph-map-pin", "act:siteLocate"), T("Pick on map", "ph-globe-hemisphere-west", "act:sitePick"), T("Footprint", "ph-polygon", "act:siteFootprint"), T("Import site", "ph-download-simple", "act:siteImport"), T("Map provider", "ph-globe", "reveal:#site_provider"), T("Site rotation", "ph-compass", "reveal:#site_rot"), T("GeoJSON", "ph-map-trifold", "act:importjson")]],
    ["Capture", [T("Room scan", "ph-scan", "act:roomScan"), T("Blueprint trace", "ph-image", "act:importBlueprintTrace"), T("Blueprint AI", "ph-brain", "act:importBlueprint"), T("Import DXF", "ph-file-arrow-down", "pro:dxfImport"), T("PDF plan → walls", "ph-file-pdf", "pro:pdfPlanImport"), T("Survey", "ph-clipboard-text", "click:#surveyBtn")]],
  ]],
  ["Annotate", [
    ["Mark", [T("Place marker", "ph-map-pin-plus", "act:mkPlace"), T("Duplicate marker", "ph-map-pin-simple-line", "act:mkDup"), T("Reference point", "ph-crosshair", "tool:point"), T("Dimension", "ph-arrows-out-line-horizontal", "pro:dimension"), T("Note", "ph-note-pencil", "pro:note"), T("Symbols", "ph-shapes", "pro:symbols")]],
    ["Style", [T("Plan style", "ph-paint-brush", "act:togglePlanStyle"), T("Layers", "ph-stack-simple", "reveal:#layer-chips"), T("Tool names", "ph-text-aa", "act:toggleToolNames")]],
    ["Drawings", [T("Drawing 3D", "ph-pencil-ruler", "act:drawing3d"), T("Wall types", "ph-sliders", "act:wallTypeEditor"), T("Wall elevation", "ph-square-split-vertical", "reveal:#w_elev"), T("Section", "ph-knife", "pro:section"), T("Professional drawing", "ph-certificate", "pro:proDrawing", "", ["drawing sheet", "working drawing", "permit drawing", "DIN", "regional standard"]), T("Print sheet", "ph-printer", "pro:sheetPrint"), T("Sheet SVG", "ph-file-text", "pro:sheetSvg")]],
  ]],
  ["Analyze", [
    ["Quantities", [T("Cost export", "ph-currency-circle-dollar", "act:exportCost"), T("Wall take-off", "ph-list-numbers", "act:exportWallTakeoff"), T("Wall schedule", "ph-table", "act:exportWallSchedule"), T("Cut plan", "ph-bounding-box", "act:cutPlan"), T("Cost estimate", "ph-calculator", "reveal:#costList"), T("Area summary", "ph-chart-pie-slice", "pro:areaSummary"), T("Project report", "ph-receipt", "pro:projectReport", "", ["estimate", "quantities", "room schedule", "paint", "skirting", "RT60", "acoustics"]), T("Daylight map", "ph-sun-horizon", "pro:daylightMap", "", ["daylight factor", "window to floor ratio"])]],
    ["Check", [T("Warnings", "ph-warning", "reveal:#warnPanel"), T("Tree", "ph-tree-structure", "left:tree"), T("Clearances", "ph-arrows-out", "pro:clearances"), T("Layout check", "ph-chart-bar", "pro:layoutCheck"), T("Code check", "ph-scales", "pro:codeCheck", "", ["building code", "regulations", "IRC", "safe room", "mamad", "permit"])]],
  ]],
  ["View & render", [
    ["View", [T("Plan", "ph-blueprint", "act:viewPlan"), T("3D", "ph-cube", "act:view3d"), T("Split", "ph-columns", "act:viewSplit"), T("Dollhouse", "ph-house-line", "act:viewDollhouse"), T("Frame", "ph-corners-out", "act:frame", "F"), T("Walk", "ph-person-simple-walk", "act:walk", "W"), T("Part codes", "ph-hash", "pro:partCodes"), T("Saved views", "ph-bookmark-simple", "run:cameraViews", "", ["camera views", "viewpoints", "bookmarks"])]],
    ["Render", [T("Photo mode", "ph-camera", "act:photo", "P", ["batch render", "depth of field", "white balance", "transparent png", "עומק שדה", "איזון לבן"]), T("Video studio", "ph-video-camera", "click:#videoStudioBtn"), T("Edit in 3D", "ph-hand-grabbing", "act:edit3d"), T("Physics", "ph-atom", "act:physics"), T("Sun & sky", "ph-sun", "reveal:#envSection")]],
  ]],
  ["Output", [
    ["File", [T("Save", "ph-floppy-disk", "act:save", "⌘S"), T("Open", "ph-folder-open", "act:load"), T("New plan", "ph-file-plus", "act:newPlan"), T("Import JSON", "ph-upload-simple", "act:importjson", "⌘O"), T("Import DXF", "ph-file-arrow-down", "pro:dxfImport"), T("History", "ph-clock-counter-clockwise", "pro:history"), T("Clear cache", "ph-broom", "act:clearCache")]],
    ["Client", [T("Client presentation", "ph-presentation-chart", "pro:presentation")]],
    ["Export", [T("DXF", "ph-file-dashed", "pro:dxf"), T("IFC", "ph-buildings", "pro:ifc"), T("Plan SVG", "ph-file-svg", "pro:planSvg"), T("Schedules CSV", "ph-file-csv", "pro:schedules"), T("JSON", "ph-file-code", "act:exportjson", "⌘E"), T("glTF / Blender", "ph-package", "act:exportgltf"), T("PNG 2D", "ph-file-image", "act:png2d"), T("PNG 3D", "ph-images-square", "act:png3d")]],
    ["Team", [T("Workspace", "ph-users-three", "act:workspace"), T("Friends", "ph-user-plus", "act:friends"), T("AI helper", "ph-robot", "act:agent"), T("Walls guide", "ph-graduation-cap", "run:plannerTutorial"), T("Planning guide", "ph-list-checks", "reveal:#planningGuide")]],
  ]],
];

const MODEL = [
  ["Sketch", [
    ["Draw", [T("New sketch", "ph-pencil-simple", "mcmd:newsketch"), T("Select", "ph-cursor", "mcmd:select", "V"), T("Line", "ph-line-segment", "mcmd:wall", "L"), T("Rectangle", "ph-rectangle", "mcmd:srect", "Q"), T("Center rectangle", "ph-rectangle-dashed", "mcmd:centerrectangle", "", ["Centre rect", "Centre rectangle", "Dimensioned rectangle"]), T("Circle", "ph-circle", "mcmd:scirc", "G"), T("Dimensioned circle", "ph-radio-button", "mcmd:dimensionedcircle"), T("Arc", "ph-circle-half", "mcmd:sarc", "A"), T("3-point arc", "ph-bezier-curve", "mcmd:arc3point"), T("Tangent arc", "ph-arrow-bend-up-right", "mcmd:tangentarc"), T("Slot", "ph-pill", "mcmd:sslot", "J"), T("Centre slot", "ph-dots-three-circle", "mcmd:centerslot"), T("Spline", "ph-wave-sine", "mcmd:sspline"), T("Polygon", "ph-hexagon", "mcmd:spoly", "N"), T("Dimensioned polygon", "ph-pentagon", "mcmd:dimensionedpolygon"), T("Ellipse", "ph-circle-dashed", "mcmd:sell", "Y"), T("Centreline", "ph-line-segments", "mcmd:constr"), T("Point", "ph-dot-outline", "mcmd:sketchpoint"), T("Text", "ph-text-t", "mcmd:sketchtext")]],
    ["Modify", [T("Trim", "ph-scissors", "mcmd:trim", "T"), T("Extend", "ph-arrow-line-right", "mcmd:extend", "E"), T("Fillet", "ph-arrow-arc-right", "mcmd:sketchfillet"), T("Offset", "ph-arrows-out-line-vertical", "mcmd:offset"), T("Mirror", "ph-flip-horizontal", "mcmd:mirror"), T("Dynamic mirror", "ph-flip-vertical", "mcmd:dynamicmirror"), T("Linear pattern", "ph-dots-three-outline", "mcmd:pattern"), T("Circular pattern", "ph-circles-three", "mcmd:circpattern"), T("Convert Entities", "ph-arrow-square-in", "mcmd:convertentities", "", ["Convert edges", "Use edge", "Convert model edges"]), T("Convert face", "ph-selection-plus", "mcmd:faceboundary"), T("Project", "ph-arrow-down", "mcmd:project"), T("Repair sketch", "ph-first-aid", "mcmd:sketchrepair")]],
    ["Relations", [T("Smart dimension", "ph-arrows-out-line-horizontal", "mcmd:dim", "D"), T("Coincident", "ph-circles-four", "mrel:coincident"), T("Horizontal", "ph-arrows-horizontal", "mrel:horizontal"), T("Vertical", "ph-arrows-vertical", "mrel:vertical"), T("Parallel", "ph-parallelogram", "mrel:parallel"), T("Perpendicular", "ph-arrow-elbow-down-right", "mrel:perpendicular"), T("Tangent", "ph-git-commit", "mrel:tangent"), T("Equal", "ph-equals", "mrel:equal"), T("Concentric", "ph-target", "mcon:concentric"), T("Midpoint", "ph-arrows-in-line-horizontal", "mcon:midpoint"), T("Intersection", "ph-plus", "mcon:intersection"), T("Symmetric", "ph-arrows-left-right", "mcon:symmetric"), T("Fix", "ph-lock", "mcon:fixed"), T("Equations", "ph-function", "mcmd:equations"), T("Finish sketch", "ph-check", "mcmd:finishsketch")]],
  ]],
  ["Features", [
    ["Add", [T("Extrude", "ph-arrow-fat-up", "mcmd:extrude"), T("Revolve", "ph-arrows-clockwise", "mcmd:revolvefeature"), T("Sweep", "ph-path", "mcmd:sweepfeature"), T("Loft", "ph-stack", "mcmd:loftfeature"), T("Rib", "ph-square-split-vertical", "mcmd:ribfeature"), T("Thicken", "ph-rows", "mcmd:thickenfeature"), T("Dome", "ph-circle-half-tilt", "mcmd:domefeature")]],
    ["Remove", [T("Extrude cut", "ph-arrow-fat-down", "mcmd:extrudecut"), T("Revolve cut", "ph-arrow-counter-clockwise", "mcmd:revolvecutfeature"), T("Sweep cut", "ph-scribble-loop", "mcmd:sweepcutfeature"), T("Hole wizard", "ph-circle-notch", "mcmd:holefeature")]],
    ["Edit", [T("Fillet", "ph-arrow-arc-right", "mcmd:filletfeature"), T("Chamfer", "ph-diamond", "mcmd:chamferfeature"), T("Shell", "ph-cube-transparent", "mcmd:shellfeature"), T("Draft", "ph-trapezoid", "mcmd:draftfeature"), T("Thread", "ph-wave-triangle", "mcmd:threadfeature"), T("Knurl", "ph-hash", "mcmd:knurlfeature"), T("Helix", "ph-spiral", "mcmd:helixfeature"), T("Repeat last", "ph-repeat", "mcmd:repeatlast")]],
    ["Bodies", [T("Pattern", "ph-dots-nine", "mcmd:patternfeature"), T("Mirror", "ph-flip-horizontal", "mcmd:mirrorfeature"), T("Split body", "ph-square-split-horizontal", "mcmd:splitbodyfeature"), T("Move body", "ph-arrows-out-cardinal", "mcmd:movebodyfeature"), T("Combine", "ph-intersect", "mcmd:booleanfeature"), T("Insert part", "ph-plus-square", "mcmd:insertfeature"), T("Fastener", "ph-nut", "mcmd:toolboxfastener")]],
    ["Direct", [T("Box", "ph-cube", "mcmd:directbox"), T("Cylinder", "ph-cylinder", "mcmd:directcyl"), T("Sphere", "ph-globe-simple", "mcmd:directsph"), T("Prism", "ph-octagon", "mcmd:directpoly"), T("Revolve", "ph-arrows-clockwise", "mcmd:directrev"), T("Cone", "ph-triangle", "mcmd:directcone")]],
  ]],
  ["Reference", [
    ["Geometry", [T("Plane", "ph-square-half", "mcmd:refplane"), T("Axis", "ph-line-vertical", "mcmd:refaxis"), T("Coordinate sys", "ph-axis-arrow", "mcmd:coordsys"), T("Ref point", "ph-map-pin-simple", "mcmd:refpoint")]],
    ["Setup", [T("Standards", "ph-seal-check", "mcmd:standards"), T("Rebuild", "ph-hammer", "mcmd:regen"), T("Custom properties", "ph-list-bullets", "mcmd:customprops", "", ["Custom props"]), T("Variables", "ph-brackets-curly", "mcmd:equations"), T("Export variables", "ph-file-arrow-down", "mcmd:variablesexport", "", ["CSV", "Excel"]), T("Import variables", "ph-tray-arrow-down", "mcmd:variablesimport", "", ["CSV", "Excel"])]],
  ]],
  ["Assembly", [
    ["Parts", [T("Assembly", "ph-puzzle-piece", "mcmd:assembly"), T("Components", "ph-cubes-three", "mcmd:components"), T("Form subassembly", "ph-folder-plus", "mcmd:formsubassembly"), T("Mates", "ph-link", "mcmd:mates"), T("Screw mate", "ph-arrow-clockwise", "mcmd:screwmate"), T("Part document", "ph-file", "mcmd:partdoc"), T("Smart mates", "ph-magnet", "mcmd:smartmates"), T("Mirror components", "ph-butterfly", "mcmd:mirrorcomponent", "", ["Opposite hand", "Mirrored part"]), T("Update mirrored parts", "ph-arrows-counter-clockwise", "mcmd:updatemirror")]],
    ["Component patterns", [T("Copies…", "ph-copy", "mcmd:componentcopies", "", ["componentcopies"]), T("Pattern from a feature", "ph-grid-four", "mcmd:componentpattern", "", ["componentpattern"]), T("Edit Component Pattern", "ph-grid-nine", "mcmd:editcomponentpattern", "", ["editcomponentpattern"]), T("Remove Component Pattern", "ph-trash", "mcmd:removecomponentpattern", "", ["removecomponentpattern"])]],
    ["Study", [T("Exploded view", "ph-arrows-out", "mcmd:explode"), T("Explode step", "ph-arrows-split", "mcmd:explodestep"), T("Exploded-view video", "ph-film-strip", "mcmd:explodevideo", "", ["Record video", "Animation"]), T("Assembly instructions", "ph-notebook", "mcmd:assemblyinstructions", "", ["Instructions PDF", "Build steps"]), T("Motion study", "ph-play", "mcmd:motion"), T("Drag by mates", "ph-hand-grabbing", "mcmd:matejog"), T("Test insertion path", "ph-sign-in", "mcmd:insertioncheck"), T("Interference", "ph-exclude", "mcmd:interference"), T("Isolate", "ph-eye", "mcmd:isolate")]],
  ]],
  ["Evaluate", [
    // the view rail draws these on a computer; a phone's View list, search and the assistant read them here
    ["Display", [T("Perspective", "ph-perspective", "mclick:#mdPerspectiveView", "", ["orthographic", "projection", "parallel"]), T("Solid shading", "ph-gradient", "mclick:#mdDisplaySolid", "", ["shaded"]), T("See-through", "ph-drop-half-bottom", "mclick:#mdDisplayClear", "", ["transparent", "x-ray"]), T("Model edges", "ph-selection-background", "mclick:#mdShowEdges", "", ["wireframe", "outline"]), T("Hole axes", "ph-align-center-vertical", "mclick:#mdTemporaryAxes", "", ["temporary axes"]), T("Notes on the model", "ph-chat-circle-text", "mclick:#mdToggleNotesView", "", ["annotations"]), T("Named views", "ph-bookmark-simple", "mclick:#mdNamedViews", "", ["saved views", "camera"])]],
    ["Measure", [T("Measure", "ph-ruler", "mcmd:measure"), T("Mass props", "ph-scales", "mcmd:mass"), T("Section view", "ph-knife", "mcmd:section"), T("Fit check", "ph-arrows-in", "mcmd:fitcheck"), T("Tolerance stack", "ph-plus-minus", "mcmd:tolerancestack"), T("Cutter reach", "ph-factory", "mcmd:cutterreach"), T("Fit view", "ph-frame-corners", "mcmd:fit"), T("Previous view", "ph-arrow-left", "mcmd:prevview", "Alt+←"), T("Next view", "ph-arrow-right", "mcmd:nextview", "Alt+→"), T("Split", "ph-columns", "mclick:#mdModeSplit")]],
    ["Analyze", [T("Minimum distance", "ph-diamonds-four", "mcmd:distance", "", ["clearance", "gap", "מרווח"]), T("Section properties", "ph-sigma", "mcmd:sectionprops", "", ["moment of inertia", "second moment of area", "מומנט אינרציה"]), T("Draft analysis", "ph-drop-half", "mcmd:draftcheck", "", ["undercut", "mould", "שקע תחתון"]), T("Wall thickness", "ph-thermometer", "mcmd:thickness"), T("Print overhang", "ph-umbrella-simple", "mcmd:overhang", "", ["print orientation", "orientation", "support", "3d printing", "כיוון הדפסה"])]],
    ["Check", [T("Material check", "ph-shield-check", "meng:check"), T("Rebuild errors", "ph-warning", "mclick:#mdDiagJump"), T("Rebuild times", "ph-timer", "mcmd:rebuildreport", "", ["Slow features", "Performance"])]],
  ]],
  ["Toolbox", [
    ["Standard parts", [T("Std screw", "ph-screwdriver", "mcmd:stdscrew"), T("Std gear", "ph-gear-six", "mcmd:stdgear"), T("Fastener", "ph-nut", "mcmd:toolboxfastener")]],
    ["Engineering", [T("Sheet metal", "ph-folder-simple", "mcmd:sheetmetal"), T("Stock size", "ph-bounding-box", "mcmd:stocksize"), T("To walls", "ph-wall", "mcmd:towalls")]],
  ]],
  ["Detailing", [
    ["Sheet", [T("Drawing", "ph-file-text", "mcmd:drawing"), T("Parts list", "ph-list-numbers", "mcmd:bom", "", ["BOM", "bill of materials"]), T("Note", "ph-note-pencil", "mcmd:note")]],
    ["Dimensions and tables", [T("Ordinate dimensions", "ph-steps", "mcmd:ordinatedims", "", ["ordinate"]), T("Baseline from datum", "ph-align-left-simple", "mcmd:baselinedims", "", ["baseline dimension"]), T("Hole table", "ph-table", "mcmd:holetable", "", ["hole chart"]), T("Revision table", "ph-clock-counter-clockwise", "mcmd:revisiontable", "", ["rev", "revision", "מהדורה"])]],
    ["Drawing symbols", [T("Feature control frame", "ph-crosshair-simple", "mcmd:gdt", "", ["GD&T", "gdt", "geometric tolerance"]), T("Datum feature", "ph-text-aa", "mcmd:datumfeature"), T("Surface finish", "ph-check-fat", "mcmd:surfacefinish", "", ["roughness"]), T("Weld symbol", "ph-fire", "mcmd:weldsymbol")]],
    ["DXF export", [T("Drawing DXF", "ph-file-dashed", "mcmd:drawingdxf", "", ["export dxf"]), T("Flat pattern DXF", "ph-book-open", "mcmd:flatdxf", "", ["unfold", "sheet metal dxf"])]],
  ]],
  ["Appearance", [
    ["Look", [T("Paint", "ph-paint-bucket", "mcmd:paint"), T("Finish preview", "ph-palette", "mcmd:finishpreview")]],
  ]],
  ["Output", [
    ["Document", [T("New part", "ph-file-plus", "pro:modelNewPart", "", ["new model", "start over", "חלק חדש"]), T("New assembly", "ph-stack-plus", "pro:modelNewAssembly", "", ["new model"]), T("Open a file", "ph-upload-simple", "pro:modelOpenFile", "", ["step", "open stl", "open obj", "open 3mf", "bundle", "פתיחה"]), T("Rename", "ph-textbox", "pro:modelRename", "", ["name", "title", "שם"])]],
    ["Use", [T("Configurations", "ph-sliders", "mcmd:config"), T("Save to library", "ph-floppy-disk", "mclick:#mdSave"), T("Model library", "ph-books", "mtab:lib"), T("Branch", "ph-git-branch", "mcmd:branch"), T("Print setup", "ph-printer", "mcmd:printsetup"), T("Layer analysis", "ph-stack-simple", "mcmd:layeranalysis"), T("FFF slice preview", "ph-list", "mcmd:fffslice"), T("Export GLB", "ph-export", "mcmd:exportglb")]],
    ["Exchange", [T("Project bundle", "ph-package", "mcmd:bundle"), T("Open bundle", "ph-folder-open", "mcmd:bundlein"), T("Import STEP", "ph-download-simple", "mcmd:stepin"), T("Import mesh", "ph-cloud-arrow-down", "mcmd:meshin", "", ["stl", "3mf", "obj", "scan", "reference mesh"]), T("Reference meshes", "ph-graph", "mcmd:refmeshes"), T("Export STEP", "ph-file-arrow-up", "mcmd:stepout"), T("Export IGES", "ph-file-code", "mcmd:igesout"), T("Export STL", "ph-triangle-dashed", "mcmd:stlout"), T("Export 3MF", "ph-file-zip", "mcmd:3mfout"), T("Export AMF", "ph-files", "mcmd:amfout")]],
  ]],
  ["Help", [
    ["Help", [T("Messages", "ph-chat-centered-text", "mcmd:messages", "", ["Message log", "Notifications", "Errors"])]],
  ]],
];

const CAB = [
  ["Design", [
    ["Start", [T("Families", "ph-squares-four", "cab:tab:fams"), T("Presets", "ph-cards-three", "cab:tab:presets"), T("Blank carcass", "ph-selection-plus", "cab:act:blank")]],
    ["Interior", [T("Horizontal partition", "ph-minus", "cab:tool:hwall"), T("Vertical partition", "ph-line-vertical", "cab:tool:vwall"), T("Remove partition", "ph-eraser", "cab:tool:erase", "", ["Erase partition", "erase"])]],
    ["Edit", [T("Inspector", "ph-cursor-click", "cab:tab:insp"), T("Fronts & look", "ph-paint-brush", "cab:tab:look"), T("Hardware", "ph-nut", "cab:tab:hw"), T("History", "ph-clock-counter-clockwise", "cab:tab:hist"), T("Several compartments", "ph-list-checks", "cab:go:multi", "", ["multi select", "select several", "בחירה מרובה"])]],
    ["Run", [T("Kitchen run", "ph-rows", "pro:cabRun"), T("Worktop", "ph-table", "pro:cabWorktop")]],
    ["My presets", [T("Save preset", "ph-floppy-disk", "cab:act:save"), T("Load preset", "ph-folder-open", "cab:tab:mine")]],
  ]],
  ["Fit out", [
    ["Site", [T("Align the run", "ph-align-bottom", "cab:go:rules", "", ["run rules", "alignment", "יישור"]), T("Walls out of plumb", "ph-ruler", "cab:go:walls", "", ["scribe", "filler", "crooked wall", "פנל מילוי", "קיר עקום"]), T("Sloped ceiling", "ph-triangle", "cab:go:slope", "", ["attic", "slope", "עליית גג", "שיפוע"])]],
    ["Appliances", [T("Appliance opening", "ph-oven", "cab:go:appliance", "", ["oven", "dishwasher", "fridge", "microwave", "ventilation", "תנור", "מדיח", "מקרר", "אוורור"]), T("Hob cut-out", "ph-flame", "cab:go:hob", "", ["cooktop", "כיריים"])]],
    ["Finish", [T("Handle position", "ph-crosshair-simple", "cab:go:handles", "", ["handles", "knob", "ידיות"]), T("Cornice & end panels", "ph-frame-corners", "cab:go:trim", "", ["cornice", "light rail", "pelmet", "end panel", "קרניז", "סינר"]), T("Match grain", "ph-waves", "cab:go:grain", "", ["grain", "veneer", "סיב"]), T("My boards", "ph-swatches", "cab:go:boards", "", ["custom board", "supplier board", "לוח"])]],
  ]],
  ["View", [
    // the header carries 2D | 3D | Split: kept for search and the command bar, not drawn twice
    ["Mode", [T("2D", "ph-square", "cab:mode:2d"), T("3D", "ph-cube", "cab:mode:3d"), T("Split", "ph-columns", "cab:mode:split")]],
    ["Level", [T("Compose", "ph-layout", "cab:level:composition"), T("Technical", "ph-sliders-horizontal", "cab:level:technical"), T("Model editor", "ph-pencil-ruler", "cab:level:advanced")]],
  ]],
  ["Review", [
    ["Check", [T("Checks", "ph-seal-check", "cab:tab:checks"), T("Summary", "ph-list-numbers", "cab:tab:bom")]],
    ["Documents", [T("Client page", "ph-presentation-chart", "cab:act:client", "", ["presentation", "client", "מצגת", "לקוח"]), T("Installation drawing", "ph-blueprint", "cab:act:install", "", ["fitter", "install", "התקנה", "מתקין"])]],
  ]],
  ["Production", [
    ["Make", [T("Cut plan & production", "ph-scissors", "cab:act:nest", "", ["quote", "nesting", "תמחור", "הצעת מחיר"]), T("Workshop tools", "ph-toolbox", "cab:act:shop", "", ["saw cuts", "shelf sag", "assembly sheet", "QR labels", "Excel order", "order workbook", "price list", "hardware prices", "drawer boxes", "wall hanging", "delivery check", "כלי נגרייה", "סדר חיתוך", "שקיעת מדף", "שקיעה", "דף הרכבה", "מדבקות", "תוויות חלקים", "חוברת הזמנה", "מחירי פרזול", "ארגזי מגירות", "תלייה", "הובלה"]), T("Production pack", "ph-package", "nest:#nzProductionHost"), T("Shop setup", "ph-gear-six", "nest:#nzShopSetup"), T("Materials", "ph-stack", "nest:#nzMat"), T("Saw", "ph-knife", "nest:#nzSaw"), T("Stock rack", "ph-stack-simple", "nest:#nzRack")]],
    ["Quote", [T("Quote", "ph-currency-circle-dollar", "nest:#nzQuote"), T("Suppliers", "ph-truck", "nest:#nzSup"), T("Quote document", "ph-file-text", "nestgo:#nzQuoteDoc"), T("Purchase order", "ph-shopping-cart", "nestgo:#nzPo")]],
    ["Export", [T("Cut list CSV", "ph-file-csv", "nestgo:#nzCsv"), T("DXF", "ph-file-dashed", "nestgo:#nzDxf"), T("Drill map", "ph-circles-three", "nestgo:#nzDrill"), T("Sheets PNG", "ph-file-image", "nestgo:#nzPng"), T("Manufacturing JSON", "ph-file-code", "nestgo:#nzManufacturingJson"), T("Cabinet PNG", "ph-image-square", "cab:act:png"), T("Part labels", "ph-tag", "nest:#nzProductionExportLabels"), T("Send to shop", "ph-paper-plane-tilt", "pro:cabSend")]],
  ]],
];

export const PRO_CATALOG = {
  plan: { name: "Planner", tabs: PLAN },
  model: { name: "Model editor", tabs: MODEL },
  cab: { name: "Cabinet designer", tabs: CAB },
};

/* Flat list, one row per tool, for search and tests. */
export function proTools(editor) {
  var eds = editor ? [editor] : PRO_EDITORS;
  var out = [];
  eds.forEach(function (ed) {
    PRO_CATALOG[ed].tabs.forEach(function (tab) {
      tab[1].forEach(function (group) {
        group[1].forEach(function (tool) {
          out.push({ editor: ed, tab: tab[0], group: group[0], label: tool.label, icon: tool.icon, bind: tool.bind, key: tool.key, aliases: tool.aliases });
        });
      });
    });
  });
  return out;
}

export function parseBinding(bind) {
  if (!bind) return null;
  var i = bind.indexOf(":");
  var kind = bind.slice(0, i), rest = bind.slice(i + 1);
  if (kind === "cab") {
    var j = rest.indexOf(":");
    return { kind: "cab", attr: rest.slice(0, j), value: rest.slice(j + 1) };
  }
  return { kind: kind, value: rest };
}

/* Hebrew for every editor, tab, group and tool name above, keyed by the English
   label. Terms follow the app's own Hebrew strings (tool_*, cost_*, mep_* …). */
export const PRO_HE = {
  "Design cabinet": "עיצוב הארון",
  "Planner": "מתכנן", "Model editor": "עורך המודלים", "Cabinet designer": "מעצב הארונות",
  "Model": "מודל", "Cabinet": "ארון",
  "Build": "בנייה", "Select": "בחירה", "Erase": "מחק", "Lock walls": "נעילת קירות", "Walls": "קירות", "Wall": "קיר", "Arc wall": "קיר מעוגל", "Rectangle": "מלבן", "Offset": "היסט", "Join": "חבר", "Break": "שבור", "Bite": "הסרת קטע", "Reverse": "הפוך צדדים", "Paint side": "טיפוס קיר",
  "Openings": "פתחים", "Door": "דלת", "Window": "חלון", "Passage": "מעבר", "Open segment": "פתח מקטע",
  "Levels": "קומות", "Add floor": "הוסף קומה", "Slab void": "פתח רצפה", "Slab from stairs": "פתח ממדרגות", "Cutaway": "חיתוך קירות",
  "Client": "לקוח", "Client presentation": "מצגת ללקוח",
  "Renovation": "שיפוץ", "Start renovation": "התחלת שיפוץ", "Demolish wall": "הריסת קיר", "Before and after": "לפני ואחרי",
  "Rooms": "חדרים", "Room stamp": "חדר מוכן", "Room presets": "תבניות חדרים", "Furnish room": "ריהוט חדר", "Point": "נקודה", "Auto generate": "יצירה אוטומטית",
  "Constrain": "אילוצים", "Dimensions": "מידות", "Distance": "מרחק", "Angle": "זווית", "Lock length": "נעל אורך",
  "Relations": "יחסים", "Parallel": "מקביל", "Perpendicular": "ניצב", "Collinear": "על קו אחד", "Equal length": "אורך שווה", "Horizontal": "אופקי", "Vertical": "אנכי", "Point on wall": "נקודה על קיר", "Symmetric": "סימטרי",
  "Corners": "פינות", "Square to 90°": "ישר ל־90°", "Fillet": "עיגול פינה", "Chamfer": "שיפוע", "Equal spacing": "מרווח שווה", "Pin": "קבע",
  "Solve": "פתרון", "Warnings & DOF": "אזהרות ודרגות חופש", "Repin": "קבע מחדש", "Flip": "הפוך", "Parameters": "פרמטרים",
  "Interior": "פנים", "Place": "הצבה", "Library": "ספרייה", "Real size": "מידה אמיתית", "Duplicate": "שכפל", "Delete": "מחיקת בחירה",
  "Arrange": "סידור", "Align left": "יישור לשמאל", "Align top": "יישור למעלה", "Distribute": "פיזור", "Face wall": "פנים לקיר", "Group": "קבץ", "Ungroup": "בטל קיבוץ", "Rotate 90°": "סובב 90°",
  "Finish": "גימור", "Skirting": "פנלים", "Cornice": "קרניז", "Ceiling design": "עיצוב תקרה", "Wall finish zones": "אזורי גימור בקיר", "Finishes and styles": "גימורים וסגנונות", "Textures": "טקסטורות", "Floor texture": "טקסטורת רצפה", "Wall texture": "טקסטורת קיר", "Match floor": "התאם רצפה", "Seamless": "ללא תפר",
  "MEP": "תשתיות", "Networks": "רשתות", "Electrical": "חשמל", "Water": "מים", "Drainage": "ניקוז", "Comms": "תקשורת", "Air con": "מיזוג", "Gas": "גז",
  "Route": "תוואי", "In wall": "בתוך קיר", "At ceiling": "בתקרה", "Under floor": "מתחת לרצפה", "Floor routes": "תוואי רצפה", "Panels": "חלוניות", "MEP panel": "חלונית תשתיות", "Smart home": "בית חכם",
  "Site & scan": "אתר וסריקה", "Site": "אתר", "Locate": "אתר מיקום", "Pick on map": "בחר במפה", "Footprint": "טביעת מבנה", "Import site": "ייבוא אתר",
  "Capture": "קליטה", "Room scan": "סריקת חדר", "Blueprint trace": "עקיבת תוכנית", "Blueprint AI": "תוכנית ב־AI",
  "Annotate": "סימון", "Mark": "סמן", "Place marker": "הצב סמן", "Duplicate marker": "שכפל סמן", "Reference point": "נקודת ייחוס",
  "Style": "סגנון", "Plan style": "סגנון תוכנית", "Layers": "שכבות", "Tool names": "שמות כלים", "Drawings": "שרטוטים", "Many walls": "קירות רבים", "Wall to wall": "מקיר לקיר", "Drawing 3D": "שרטוט תלת־ממד", "Wall types": "טיפוסי קירות",
  "Analyze": "ניתוח", "Quantities": "כמויות", "Cost export": "ייצוא עלות", "Wall take-off": "כתב כמויות לקיר", "Wall schedule": "טבלת קירות", "Cut plan": "תוכנית ניסור", "Check": "בדיקה", "Warnings": "אזהרות", "Tree": "עץ",
  "View & render": "תצוגה ורינדור", "View": "תצוגה", "Plan": "תוכנית", "3D": "תלת־ממד", "Split": "מפוצל", "Dollhouse": "בית בובות", "Frame": "מסגר", "Walk": "סיור", "Compose": "הרכבה", "Technical": "טכני", "Level": "רמה", "Part codes": "קודי חלקים",
  "Render": "רינדור", "Photo mode": "מצב צילום", "Video studio": "סטודיו וידאו", "Edit in 3D": "עריכה בתלת־ממד", "Physics": "פיזיקה",
  "Output": "פלט", "File": "קובץ", "Save": "שמור", "Open": "פתח", "New plan": "תוכנית חדשה", "Import JSON": "ייבוא JSON", "Export": "ייצוא", "JSON": "JSON", "glTF": "glTF", "PNG 2D": "PNG דו־ממד", "PNG 3D": "PNG תלת־ממד",
  "Team": "צוות", "Workspace": "סביבת עבודה", "Friends": "חברים", "AI helper": "עוזר AI",
  "Sketch": "סקיצה", "Draw": "ציור", "New sketch": "סקיצה חדשה", "Line": "קו", "Centre rect": "מלבן ממרכז", "Center rectangle": "מלבן מרכזי", "Circle": "עיגול", "Dimensioned circle": "מעגל עם מידות", "Dimensioned polygon": "מצולע עם מידות", "Arc": "קשת", "3-point arc": "קשת 3 נקודות", "Tangent arc": "קשת משיקה", "Slot": "חריץ", "Centre slot": "חריץ ממרכז", "Spline": "ספליין", "Polygon": "מצולע", "Ellipse": "אליפסה",
  "Modify": "שינוי", "Trim": "קיצוץ", "Extend": "הארכה", "Mirror": "שיקוף", "Dynamic mirror": "שיקוף דינמי", "Linear pattern": "מערך קווי", "Circular pattern": "מערך מעגלי", "Convert face": "המר פאה", "Convert Entities": "המרת ישויות", "Project": "הטלה", "Repair sketch": "תיקון סקיצה",
  "Smart dimension": "מידה חכמה", "Coincident": "חופף", "Tangent": "משיק", "Equal": "שווה", "All relations": "כל היחסים", "Finish sketch": "סיים סקיצה",
  "Features": "תכונות", "Add": "הוספה", "Extrude": "שליפה", "Revolve": "סיבוב", "Sweep": "סחיפה", "Loft": "לופט", "Rib": "צלע", "Thicken": "עיבוי", "Dome": "כיפה",
  "Remove": "הסרה", "Extrude cut": "חיתוך בשליפה", "Revolve cut": "חיתוך סיבוב", "Sweep cut": "חיתוך סחיפה", "Hole wizard": "אשף קדחים",
  "Edit": "עריכה", "Shell": "מעטפת", "Draft": "זווית שליפה", "Thread": "הברגה", "Knurl": "חירוץ", "Helix": "סליל", "Repeat last": "חזור על האחרון",
  "Bodies": "גופים", "Pattern": "מערך", "Split body": "פצל גוף", "Move body": "הזז גוף", "Combine": "שילוב", "Insert part": "הכנס חלק", "Fastener": "מחבר",
  "Direct": "ישיר", "Box": "תיבה", "Cylinder": "גליל", "Sphere": "כדור", "Prism": "מנסרה",
  "Reference": "ייחוס", "Geometry": "גאומטריה", "Plane": "מישור", "Axis": "ציר", "Coordinate sys": "מערכת צירים", "Setup": "הגדרות", "Configurations": "תצורות", "Standards": "תקנים", "Rebuild": "בנה מחדש",
  "FFF slice preview": "תצוגה מקדימה של פריסת FFF",
  "Component patterns": "מערכי רכיבים", "Copies…": "עותקים…", "Pattern from a feature": "מערך לפי תכונה", "Edit Component Pattern": "עריכת מערך רכיבים", "Remove Component Pattern": "הסרת מערך רכיבים",
  "Assembly": "הרכבה", "Parts": "חלקים", "Components": "רכיבים", "Mirror components": "שיקוף רכיבים", "Opposite hand": "חלק ראי", "Mirrored part": "חלק משוקף", "Update mirrored parts": "עדכון חלקים משוקפים", "Rebuild times": "זמני בנייה", "Slow features": "פעולות איטיות", "Assembly instructions": "הוראות הרכבה", "Build steps": "שלבי הרכבה", "Exploded-view video": "סרטון מבט מפוצץ", "Record video": "הקלטת סרטון", "Export variables": "ייצוא משתנים", "Import variables": "ייבוא משתנים", "Previous view": "התצוגה הקודמת", "Next view": "התצוגה הבאה", "Form subassembly":"יצירת תת-מכלול מהבחירה", "Mates": "קשרים", "Screw mate": "קשר בורג", "Part document": "מסמך חלק",
  "Study": "ניתוח תנועה", "Exploded view": "מבט מפורק", "Explode step": "שלב פירוק", "Motion study": "סימולציית תנועה", "Interference": "התנגשויות", "Isolate": "בודד",
  "Drag by mates": "גרירה לפי קשרים", "Test insertion path": "בדיקת מסלול הכנסה", "Tolerance stack": "שרשרת סבילויות", "Cutter reach": "בדיקת הגעת כרסום",
  "Evaluate": "הערכה", "Measure": "מדידה", "Mass props": "תכונות מסה", "Section view": "מבט חתך", "Fit check": "בדיקת התאמה", "Fit view": "התאם תצוגה", "Perspective": "פרספקטיבה", "Display": "תצוגת המודל", "Solid shading": "גוף מלא", "See-through": "שקוף", "Model edges": "קווי מתאר", "Hole axes": "צירי קדחים", "Notes on the model": "הערות על המודל", "Named views": "מבטים בשם",
  "Toolbox": "ארגז כלים", "Standard parts": "חלקים תקניים", "Std screw": "בורג תקני", "Std gear": "גלגל שיניים תקני",
  "Drawing": "שרטוט", "Detailing": "שרטוט", "Sheet": "גיליון", "Parts list": "רשימת חלקים", "Note": "הערה", "Appearance": "מראה", "Look": "מראה", "Paint": "צביעה",
  "Print setup": "הגדרות הדפסה", "Layer analysis": "ניתוח שכבות", "Export 3MF": "ייצוא \u200E3MF", "Export AMF": "ייצוא AMF",
  "Document": "מסמך", "New part": "חלק חדש", "New assembly": "הרכבה חדשה", "Open a file": "פתיחת קובץ", "Rename": "שינוי שם",
  "Exchange": "החלפת קבצים", "Project bundle": "חבילת פרויקט", "Open bundle": "פתח חבילה", "Import STEP": "ייבוא STEP", "Export STEP": "ייצוא STEP", "Export IGES": "ייצוא IGES", "Export STL": "ייצוא STL",
  "Design": "עיצוב", "Start": "התחלה", "Families": "משפחות", "Presets": "תבניות", "Blank carcass": "גוף ריק",
  "Horizontal partition": "מחיצה אופקית", "Vertical partition": "מחיצה אנכית", "Remove partition": "מחיקת מחיצה",
  "Inspector": "מאפיינים", "Fronts & look": "חזיתות ומראה", "Hardware": "פרזול", "History": "היסטוריה", "Clear cache": "ניקוי מטמון",
  "My presets": "התבניות שלי", "Save preset": "שמור תבנית", "Load preset": "טען תבנית", "Mode": "מצב", "2D": "דו־ממד",
  "Review": "בקרה", "Checks": "בדיקות", "Summary": "סיכום", "Production": "ייצור", "Make": "ייצור", "Cut plan & production": "תוכנית ניסור וייצור", "Workshop tools": "כלי נגרייה", "PNG export": "ייצוא PNG",
  "Production pack": "חבילת ייצור", "Shop setup": "הגדרות סדנה", "Materials": "חומרים", "Saw": "מסור", "Stock rack": "מלאי לוחות", "Quote": "הצעת מחיר", "Suppliers": "ספקים", "Quote document": "מסמך הצעת מחיר", "Purchase order": "הזמנת רכש", "Cut list CSV": "רשימת חיתוך CSV", "DXF": "DXF", "Drill map": "מפת קידוחים", "Sheets PNG": "גיליונות PNG", "Manufacturing JSON": "דוח ייצור JSON", "Cabinet PNG": "ארון PNG",
};

Object.assign(PRO_HE, {
  "Analyze": "ניתוח", "Minimum distance": "מרחק מזערי", "Section properties": "תכונות חתך", "Draft analysis": "בדיקת שיפועי חליצה", "Wall thickness": "עובי דופן", "Print overhang": "בליטות בהדפסה", "Import mesh": "ייבוא רשת", "Reference meshes": "רשתות ייחוס",
  "Flip swing": "הפוך כיוון פתיחה", "Stairs": "מדרגות", "Roof": "גג", "Add corridor": "הוסף מסדרון", "Reference dim": "מידת ייחוס",
  "Variants": "וריאנטים", "Stack": "ערימה", "Auto layout": "סידור אוטומטי", "Room floor": "רצפת חדר", "Lights": "תאורה",
  "Validate": "אימות", "Angle snap": "הצמדת זווית", "Fixtures": "אביזרים", "Map provider": "ספק מפה", "Site rotation": "סיבוב אתר", "GeoJSON": "GeoJSON",
  "Survey": "מדידת מצב קיים", "Note": "הערה", "Symbols": "סמלים", "Wall elevation": "חזית קיר", "Section": "חתך", "Sheet / PDF": "גיליון / PDF",
  "Cost estimate": "אומדן עלות", "Project report": "דוח פרויקט", "Daylight map": "מפת אור יום", "Area summary": "סיכום שטחים", "Code check": "בדיקת תקנות", "Clearances": "מרווחים", "Layout check": "בדיקת פריסה", "Sun & sky": "שמש ושמיים",
  "glTF / Blender": "glTF / Blender", "Walls guide": "מדריך קירות", "Planning guide": "מדריך תכנון",
  "Centreline": "קו עזר", "Midpoint": "נקודת אמצע", "Dimension": "מידה", "Print sheet": "הדפס גיליון", "Professional drawing": "שרטוט מקצועי", "Sheet SVG": "גיליון SVG", "IFC": "IFC", "Plan SVG": "תוכנית SVG", "Schedules CSV": "טבלאות CSV", "Text": "טקסט", "Intersection": "חיתוך", "Concentric": "משותף מרכז", "Fix": "קבע", "Equations": "משוואות", "Cone": "חרוט",
  "Ref point": "נקודת ייחוס", "Custom props": "מאפיינים מותאמים", "Custom properties": "מאפיינים מותאמים", "Variables": "משתנים", "Smart mates": "קשרים חכמים", "Material check": "בדיקת חומר",
  "Rebuild errors": "שגיאות בנייה", "Engineering": "הנדסה", "Sheet metal": "פח", "Stock size": "מידת גלם", "To walls": "המר לקירות",
  "Finish preview": "תצוגת גימור", "Use": "שימוש", "Save to library": "שמור לספרייה", "Model library": "ספריית מודלים", "Branch": "ענף", "Export GLB": "ייצוא GLB",
  "Run": "שורת ארונות", "Kitchen run": "שורת מטבח", "Draw cabinet": "צייר ארון", "Worktop": "משטח עבודה", "Part labels": "תוויות חלקים", "Send to shop": "שלח לנגרייה",
  "Import DXF": "ייבוא DXF",
  "Mirror & rotate plan": "שיקוף וסיבוב תוכנית", "Design options": "חלופות תכנון", "Change all selected": "שינוי כל הנבחרים", "Saved views": "מבטים שמורים", "Import 3D model": "ייבוא מודל תלת־ממד", "Product catalogues": "קטלוגים של יצרנים", "Shopping list": "רשימת קניות",
  "PDF plan → walls": "תוכנית PDF ← קירות",
  "Help": "עזרה", "Messages": "הודעות",
  "Several compartments": "כמה תאים יחד", "Fit out": "התאמה וגמר", "Align the run": "יישור הרצף", "Walls out of plumb": "קירות לא ישרים", "Sloped ceiling": "תקרה משופעת",
  "Appliances": "מכשירים", "Appliance opening": "פתח למכשיר", "Hob cut-out": "חיתוך לכיריים", "Handle position": "מיקום ידיות", "Cornice & end panels": "קרניז ודופנות גמר",
  "Match grain": "התאמת סיב", "My boards": "הלוחות שלי", "Documents": "מסמכים", "Client page": "דף ללקוח", "Installation drawing": "שרטוט התקנה",
});

/* The label in the UI language; English when a string has no Hebrew yet. */
export function proLabel(text, lang) {
  return lang === "he" ? PRO_HE[text] || text : text;
}

/* Every tool that answers a typed query, best first — one matcher for the
   Every command panel (Ctrl+K), the phone and fold tool search, and the
   bars' suggestions, so "dim" finds Smart dimension the same way everywhere.
   A tool's names are its label, its Hebrew label and its aliases. Rank:
     0 a name IS the query          ("wall")
     1 a name starts with it        ("wa" → Wall, Wall types)
     2 a word of a name starts with it ("dim" → Smart dimension)
     3 a name contains it
     4 every word of the query is in a name, its group, its tab or its
       editor ("door plan" → the planner's Door)
   Ties keep catalog order. Tools with no binding never match. */
var EDITOR_WORDS = { plan: "Planner Plan", model: "Model editor Model", cab: "Cabinet designer Cabinet" };
/* Hebrew labels carry direction marks where a digit starts a Latin word
   ("3MF" would otherwise split); nobody types them. */
function searchable(n) { return String(n).replace(/[\u200E\u200F\u2066-\u2069]/g, "").toLowerCase(); }
export function matchTools(query, editors) {
  var q = String(query || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return [];
  var words = q.split(" ");
  var hits = [];
  proTools().forEach(function (t, order) {
    if (!t.bind) return;
    if (editors && editors.indexOf(t.editor) < 0) return;
    var names = [t.label, proLabel(t.label, "he")].concat(t.aliases || []).map(searchable);
    var rank = 9;
    names.forEach(function (n) {
      if (n === q) rank = Math.min(rank, 0);
      else if (n.indexOf(q) === 0) rank = Math.min(rank, 1);
      else if (n.split(/[\s\-–·/]+/).some(function (w) { return w.indexOf(q) === 0; })) rank = Math.min(rank, 2);
      else if (n.indexOf(q) >= 0) rank = Math.min(rank, 3);
    });
    if (rank > 4) {
      var hay = names.concat([t.group, proLabel(t.group, "he"), t.tab, proLabel(t.tab, "he"), EDITOR_WORDS[t.editor] || ""]).map(searchable).join(" ");
      if (words.every(function (w) { return hay.indexOf(w) >= 0; })) rank = 4;
    }
    if (rank <= 4) hits.push({ tool: t, rank: rank, order: order });
  });
  hits.sort(function (a, b) { return a.rank - b.rank || a.order - b.order; });
  return hits.map(function (h) { return h.tool; });
}
Object.assign(PRO_HE, {
  "Dimensions and tables": "מידות וטבלאות", "Ordinate dimensions": "מידות קואורדינטה", "Baseline from datum": "מידות בסיס מנקודת ייחוס",
  "Hole table": "טבלת קדחים", "Revision table": "טבלת מהדורות", "Drawing symbols": "סימוני שרטוט", "Feature control frame": "מסגרת סבילות גאומטרית",
  "Datum feature": "סימון משטח ייחוס", "Surface finish": "טיב פני שטח", "Weld symbol": "סימון ריתוך",
  "DXF export": "ייצוא DXF", "Drawing DXF": "שרטוט DXF", "Flat pattern DXF": "פריסה שטוחה DXF",
});
