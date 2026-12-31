import { sceneLists } from "./floor_scene.js";
import { newDocumentKey } from "./redesign.js";
// Shared application state + constants + tiny helpers.
// All mutable cross-module state lives on the single object `S` so any module can read/write it.
import { refreshRuntimePlacement } from "./core/runtime.js";
import { installSpatialProject } from "./core/spatial_project.js";
import { ensureWallTypes, wallLocationOffset } from "./wall_types.js";
import { openingAtLanding, projectToWall, wallCurveGeom, wallSplitEndpoint } from "./wall_curves.js";

export const WALL_H = 270,
  WALL_T = 10,
  MOUNTH = 248; // wall defaults + ceiling-fixture hang height

export const SNAP_GRID = 5; // grid snapping interval in cm

// texture tile size (cm) — how much floor one 256px texture tile covers.
// Keyed by the same names as the PAINT table in primitives.js.
export const TILE = {
  // plank floors: wood/darkwood paint 10 boards per tile (20 cm wide, 2 m
  // long), laminate 8 (22.5 cm), deck 9 (17 cm)
  wood: 200,
  laminate: 180,
  darkwood: 200,
  parquet: 120,
  deck: 150,
  tiles: 120,
  porcelain: 120,
  mosaic: 80,
  checker: 100,
  hexTile: 110,
  marble: 300,
  marbleDark: 300,
  terrazzo: 160,
  granite: 200,
  slate: 180,
  brick: 200,
  pebble: 90,
  carpet: 130,
  carpetGrey: 140,
  vinyl: 280,
  epoxy: 400,
  balcony: 200,
  concrete: 320,
  pavers: 180,
};

export const FILL2D = {
  wood: "#dcc6a0",
  laminate: "#e5d5b8",
  darkwood: "#7a5c3c",
  parquet: "#c79753",
  deck: "#a58459",
  tiles: "#dde3e6",
  porcelain: "#e8eaec",
  mosaic: "#a8c8d2",
  checker: "#bcbab5",
  hexTile: "#e3e6e8",
  marble: "#e8e6e0",
  marbleDark: "#3a3d42",
  terrazzo: "#e2ded4",
  granite: "#5c6165",
  slate: "#565d62",
  brick: "#a3624c",
  pebble: "#a8a294",
  carpet: "#9a9080",
  carpetGrey: "#8c9094",
  vinyl: "#adaca7",
  epoxy: "#ccd4d9",
  balcony: "#9a9c9e",
  concrete: "#d0cec9",
  pavers: "#bdb7ac",
}; // 2D floor tints

// 3D material colors
export const CAB = 0xcebfa4,
  ISL = 0xb89a6e,
  TOP = 0xe8e1d3,
  STEEL = 0xb4bcc1,
  DARK = 0x222a2e,
  GLASS = 0x9fc4d6,
  HANDLE = 0x8a8f92,
  WALLC = 0xefe9dd,
  FLOOR = 0xc9b48f,
  GROUND = 0xd8c8a8,
  FABRIC = 0x9aa6a8,
  WOOD = 0x9c7a4e,
  BEDC = 0xece7dd,
  TVB = 0x15191c,
  GREEN = 0x6f8f5a,
  RUGC = 0xb88f7a,
  PVC_WHITE = 0xf2f5f7,
  BLACK_PLASTIC = 0x222222,
  ALUMINUM = 0xb0b3b5,
  WATER = 0x76b6c4,
  TUFF = 0x6e5245,
  SKIN = 0xe8b48c,
  SHIRT = 0x3d6ea5,
  PANTS = 0x394a5a,
  HAIR = 0x3a2c22;

// Real-world-inspired material behavior. Units are calibrated to the stress
// model in physics.js where a direct crosshair hit produces stress ~50-150 on
// the struck part (falling off with distance and rising for small parts).
// - glass/ceramic are brittle: yield≈ultimate≈shatter, so they crack straight
//   into shards instead of bending or detaching whole.
// - metal is ductile: bends at low stress but practically never shatters.
// - fabric/foam tears off but can never fracture into rigid shards.
export const MAT_PROPS = {
  glass:   { yield: 8,  ultimate: 9,   shatter: 10,  type: "glass" },
  ceramic: { yield: 12, ultimate: 14,  shatter: 16,  type: "ceramic" },
  steel:   { yield: 60, ultimate: 250, shatter: 800, type: "metal" },
  alu:     { yield: 40, ultimate: 150, shatter: 500, type: "metal" },
  wood:    { yield: 35, ultimate: 55,  shatter: 90,  type: "wood" },
  board:   { yield: 22, ultimate: 35,  shatter: 55,  type: "wood" }, // particle board / MDF
  plastic: { yield: 25, ultimate: 45,  shatter: 70,  type: "plastic" },
  fabric:  { yield: 15, ultimate: 30,  shatter: 1e9, type: "fabric" },
  masonry: { yield: 50, ultimate: 60,  shatter: 70,  type: "masonry" }, // walls: a punch thuds, a hammer bites
};

export const PHYSICS_MATS = {
  // mapped by hex color
  [GLASS]: MAT_PROPS.glass,
  [WATER]: MAT_PROPS.glass,
  [STEEL]: MAT_PROPS.steel,
  [ALUMINUM]: MAT_PROPS.alu,
  [HANDLE]: MAT_PROPS.steel,
  [DARK]: MAT_PROPS.steel,
  [WOOD]: MAT_PROPS.wood,
  [TUFF]: MAT_PROPS.wood,
  [CAB]: MAT_PROPS.board,
  [ISL]: MAT_PROPS.board,
  [TOP]: MAT_PROPS.ceramic, // countertop: stone/ceramic slab
  [FABRIC]: MAT_PROPS.fabric,
  [BEDC]: MAT_PROPS.fabric,
  [RUGC]: MAT_PROPS.fabric,
  [SHIRT]: MAT_PROPS.fabric,
  [PANTS]: MAT_PROPS.fabric,
  [GREEN]: MAT_PROPS.fabric, // plants: soft, tear not shatter
  [BLACK_PLASTIC]: MAT_PROPS.plastic,
  [PVC_WHITE]: MAT_PROPS.plastic,
  [TVB]: MAT_PROPS.plastic,
  default: MAT_PROPS.board // most furniture carcass is engineered board
};

/* The five work-set layers, in the order the UI lists them. `underlay` is last
   because it is scenery — an imported blueprint or satellite trace — that you
   dim and hide but never edit. js/layers.js re-exports this list; the policy
   lives there, the data lives here, and neither file imports the other's
   half. */
export const LAYER_IDS = ["structure", "furniture", "mep", "annotations", "underlay"];

/* A fresh layer table at its defaults.

   `vis` is three-state rather than a boolean because "ghost" is the useful
   middle: geometry you can still see yourself working against but that no
   click can reach. `pickOverride`/`snapOverride` are per-layer escape hatches —
   null follows the work set, true/false pin the answer. `autoLock` re-locks a
   layer when it stops being the work set, which is wanted for furniture and
   MEP (dense, easy to shove by accident) and pointedly not for structure. */
export function defaultLayers() {
  var t = {};
  LAYER_IDS.forEach(function (id) {
    t[id] = {
      vis: "show",
      locked: false,
      pickOverride: null,
      snapOverride: null,
      autoLock: id === "furniture" || id === "mep",
    };
  });
  t.furniture.sub = {};
  return t;
}

/* A new plan opens at golden hour: a low, warm sun (the rig in
   js/view3d/gizmo_env.js sets sunrise 6, sunset 18) that models the rooms
   with long soft shadows instead of the flat white of midday. */
export const DEFAULT_HOUR = 17;

export const S = {
  // model
  nodes: [],
  walls: [],
  /* Reusable architectural wall assemblies.  The catalogue is populated by
     wall_types.js on first use; keeping it in project state makes user-defined
     assemblies portable with the drawing instead of browser-local presets. */
  wallTypes: [],
  wallDefaults: {},
  acceptedAngles: {},
  wallDrawDefaults: {
    typeId: "generic",
    kind: "normal",
    datum: "center",
    loc: "center",
    dimSide: 0,
    from: "center",
    phase: "new",
    offsetDist: 120,
  },
  openings: [],
  items: [],
  // placeholder points on the plan (see js/markers.js): a marked spot that
  // always shows its four clearances and can hold one catalogue piece,
  // -> [{id,x,z,name,itemId}]
  markers: [],
  /* Stairwell / slab cuts on THIS storey (js/slab_openings.js). A void punches
     the floor (and ceiling) of the storey it lives on — typically the floor
     above a flight of stairs stored as ordinary furniture on the storey below. */
  slabOpenings: [],
  annotations: [],
  /* Explicit user-authored dimensions BETWEEN pieces of geometry — distances
     from another corner or reference point, joint angles, parallel offsets.
     See js/wall_constraints.js; anchors are wall-id + end, never node indices. */
  wallCons: [],
  wallEditProposal: null,
  roomMeta: {}, // roomMeta: key(sorted wall ids) -> {name,floor,locked}
  /* Room-level requirements — area, minimum dimension, squared-up (see
     js/room_cons.js). Keyed by the same sorted-wall-id room key as roomMeta.
     Mostly CHECKS rather than drivers: there is no defensible answer to which
     corner should move to make a room two square metres bigger. */
  roomCons: [],
  /* Named parameters the plan's dimensions can be written in terms of, e.g.
     `corridor = 120` driving three constraints at once (js/plan_params.js).
     Expressions go through the sketcher's parser, never eval. */
  planVars: [],
  /* Constraint-engine warnings the user has acknowledged (see
     js/constraint_engine.js). Map of warning key -> 1; a key names a wall END
     ("end:<wallId>:a") or a PAIR of walls meeting at a joint ("ang:<id>-<id>"),
     never a node index — node indices are array slots that welding reuses, so
     an acknowledgement keyed on one would drift onto an unrelated corner. */
  ignoredWarnings: {},
  // selection + dirty flag
  sel: null,
  dirty3D: true,
  snapObj: true,
  /* Automatic facing for a dropped/dragged piece (js/item_orient.js): a sink
     looks out of the counter, a bed puts its head on the wall, a chair faces
     the table. Off = every piece arrives at 0° the way it always did. */
  autoFace: true,
  /* transient, one gesture only: Alt held during an item drag, which suspends
     the automatic facing so the piece keeps the angle it has. endAction()
     clears it — "just this once" must not become a setting. */
  orientHold: false,
  // how far one press of the rotate buttons / the R key turns: 15, 45 or 90
  rotStep: 15,
  /* Drafting aids, CAD-style and individually toggleable from the plan status
     bar (F3 / F8 / F9). They gate snapPoint(), which is the single resolver
     every drawing and corner-drag gesture goes through:
       osnap  - snap onto existing corners / points along a wall
       ortho  - constrain a new segment to 90° increments only
       gsnap  - round to the SNAP_GRID; off = free placement at cursor
     Without an off switch a precise-but-unaligned point was simply not
     drawable, which is the usual reason people abandon a plan editor. */
  osnap: true,
  ortho: false,
  gsnap: true,
  /* How HARD the aids pull, and which of them pull at all.
     `snapStrength` multiplies every tolerance in snapPoint() at once — the
     pick radius for corners and on-wall points, the angular gates, and the
     alignment-inference window. 1 is the tuned default; below it the cursor
     has to be nearly on the target, above it the snap reaches further.
     `snapKinds` splits what used to be the single OSNAP switch into the six
     snaps that actually exist, because they fail differently: the wall-
     direction snap fires off EVERY wall in the plan, so on a busy plan it can
     latch almost everywhere, while endpoint snapping is nearly always wanted.
     Turning one off must not cost you the other five. */
  snapStrength: 1,
  snapKinds: {
    corner: true, // existing corners
    marker: true, // placeholder reference points (they are datums)
    midpoint: true, // midpoint of a wall
    onwall: true, // a point along a wall (splits it)
    item: true, // corners and centre of a furniture footprint
    perpendicular: true, // perpendicular foot from the active corner
    intersection: true, // real/virtual wall-line intersections
    extension: true, // continuation of a wall line beyond its end
    bisector: true, // angle bisectors at a multi-arm joint
    inc: true, // 15° increments
    walldir: true, // parallel/continuation of an existing wall
    align: true, // slide along the ray to line up with a corner
    symmetry: true, // equal angles at both ends of a translated wall
  },
  /* transient, one gesture only: force snapPoint() to consider a SINGLE kind
     (`snapOnly`), or step past the top-ranked candidate to the next one
     (`snapCycle`, bumped by Tab). Both are the answer to a snap that is
     grabbing the wrong thing RIGHT NOW — reaching for the preference chips to
     fix one click is a modal cure for a momentary problem, and the setting
     then stays wrong for everything afterwards. Cleared at endAction(). */
  snapOnly: null,
  snapCycle: 0,
  /* transient: Shift is held, which flips ORTHO for as long as it is down
     (js/cad_hud.js keeps it; snapPoint() reads it). */
  orthoHold: false,
  /* transient: the ranked alternatives under the cursor, so the HUD can say
     how many there are and Tab has something to cycle through. */
  snapAlts: [],
  /* transient, one gesture only: Alt held during a drag, which suspends the
     dimension solver so a corner can be pulled where a constraint forbids.
     endAction() clears it and runs a full solve, so the escape hatch cannot
     leave the drawing disagreeing with its own dimensions. */
  conOverride: false,
  /* transient: the next equal-angle authored from the corner palette is a
     REFERENCE dimension (compare, do not equalise). Set for the duration of
     one action by the "Compare angles" button. */
  nodePairReport: false,
  /* transient: the wall an item drag last snapped flush against. Read once at
     endAction to turn the snap into a standing hold (js/item_align.js). */
  itemSnapWall: null,
  /* transient: what the last snapPoint() actually latched onto, for the HUD
     readout and the on-canvas glyph -> { type, x, z, ang } | null.
     type: corner | wall | angle | align | grid | free */
  /* transient: a dimension being authored from the wall inspector, waiting
     for its far side to be clicked on the plan (see startConPick) ->
     { kind:"dist"|"angle"|"offset", wall:<wallId>, end:"a"|"b" } | null */
  conPick: null,
  snapInfo: null,
  /* transient: typed length/angle entry while the wall tool is rubber-banding
     -> { len:"", ang:"", field:"len" } | null. See js/cad_hud.js. */
  numEntry: null,
  /* Work-set layers. `layers` holds one record per id in LAYER_IDS and
     `workSet` names the layer being edited ("all" focuses every layer at
     once); js/layers.js turns the pair into the rank/drag/snap policy that the
     plan, the hit tests and the 3D raycasts all consult. The table lives here
     rather than in layers.js so that S is well-formed for anything that reads
     it, whether or not layers.js has been imported.

     These are view PREFERENCES, not part of the drawing: they persist through
     localStorage (initLayers/saveLayers) and stay out of history.snap(), which
     whitelists model fields and deliberately excludes display flags. Undo must
     never un-hide a layer.

     `workSetPinned` is the user pinning the work set by hand, which stops
     setTool() from moving it for them. */
  layers: defaultLayers(),
  phaseView: "all",
  layerSolo: null,
  serviceViewActive: false,
  workSet: "furniture",
  workSetPinned: false,
  // 3D edit mode: left-drag in the 3D view moves the piece under the cursor
  edit3D: false,
  // the piece a drag is about to drop ONTO (js/stack.js) — highlighted in the
  // plan while the pointer is down, cleared when the drag ends
  stackHost: null,
  // display / environment settings
  showDims: true,
  /* Wall dimensions are INTERIOR measurements (js/constraint_engine.js): the
     number drawn, labelled and typed is the clear span between the inside
     faces, and a wall that later gains a neighbour at a corner grows outward to
     keep that span. Turning this off restores the old centreline behaviour,
     where attaching a 10 cm wall to each end of a 300 cm wall left 290 cm. */
  interiorDims: true,
  // plan drawing style (js/plan_style.js): "technical" | "presentation"
  planStyle: "technical",
  /* 3D dollhouse cutaway (js/wall_cut.js): walls built to `height` cm with a
     cap along their tops, so a view from above looks into the rooms. */
  cutaway: { on: false, height: 160, cap: "white" },
  showCeiling: false,
  invisibleRoof: false,
  roof: null,
  floorTex: "wood",
  wallColor: 0xefe9dd,
  hour: DEFAULT_HOUR,
  northAngle: 0,
  dayK: 1,
  artK: 0.25,
  // transient: smart-alignment guide coordinates while dragging
  alignX: null,
  alignZ: null,
  // transient: the wall under the cursor + how far along it we are, as the two
  // distances start→cursor and cursor→end (js/interaction.js updateWallProbe)
  wallProbe: null,
  // transient: the piece that just clicked into a snap, blinking for 300 ms.
  // snapFlashKey is what it snapped TO, so holding a snap does not strobe.
  snapFlash: null,
  snapFlashKey: null,
  // true only while a finger is dragging: gates the snap haptic (a mouse drag
  // has the blink and needs no buzz)
  touchDrag: false,
  // transient: direct finger contact and visual precision-aid state. Creation
  // modes may refine separately, but selection never receives an offset point.
  touchContact: null,
  // transient: drafting guides while drawing/dragging a wall corner.
  // [{ x1,z1, x2,z2 }] — a dashed line from the corner being aligned WITH to
  // the point being placed, so "square with that corner over there" is visible.
  snapGuides: [],
  // transient: walk-mode (fpv/tpv) camera pose mirrored for the 2D plan
  // indicator — {x,z,yaw,tp} in world cm / radians, or null when not walking
  walk2D: null,
  // transient: request a 3D repaint WITHOUT a scene rebuild (e.g. a texture
  // finished loading). S.dirty3D triggers a full rebuild3D — far heavier.
  repaint3D: false,
  // transient: per-item 3D updates that skip the full rebuild3D. Map of
  // item id -> "move" (only the piece's x/z/rot changed, so its existing group
  // is just re-transformed) or "build" (its geometry/materials changed, so only
  // that one group is torn down and rebuilt). Drained by the 3D loop, which
  // falls back to a full rebuild for anything it can't do piecewise.
  // S.dirty3D always wins over this.
  items3D: new Map(),
  // transient: only the infrastructure (MEP) changed — the 3D loop swaps the
  // conduits and device markers instead of rebuilding the house
  // (view3d/items_layers.js rebuildMEP3D). S.dirty3D always wins over this.
  mep3D: false,
  // real-world site / mapping overlay (see js/site.js). null image caches are
  // rebuilt at runtime — only the params below are persisted.
  site: {
    enabled: false,
    lat: null,
    lon: null,
    zoom: 19, // web-mercator zoom of the fetched aerial tile
    label: "", // resolved address string, for display
    groundRot: 0, // extra rotation of the aerial under the model (deg)
    offX: 0, // nudge of the aerial center vs. content center (cm)
    offZ: 0,
    opacity: 0.85,
    show2D: true,
    show3D: true,
    streetView: false,
    floor: 0, // apartment floor in the real building (0=ground) — lowers the
    // street-view skybox + aerial ground so window views match the height
    provider: "osm", // footprint provider: osm | govmap
    mapProvider: "esri", // picker-map base imagery: esri | google (google needs a key)
    footprint: null, // { polygonLL:[[lat,lon]...], levels, heightM } once fetched
  },
  // Calibrated floor-plan raster drawn under the 2D model while tracing.
  // Plain JSON + a data URL makes the reference local-first and portable.
  blueprintTrace: null,
  // 2D view transform
  SC: 1,
  OX: 0,
  OY: 0,
  CW: 0,
  CH: 0,
  planRot: 0, // 2D plan view rotation in degrees (CAD-style N/E/S/W-up)
  viewAxis: "top", // 2D projection: top (plan) | front | back | left | right (elevations)
  // interaction state
  tool: "select",
  action: null,
  navigation: null,
  /* Wall placement is a connected run, like Chief Architect's continuous
     wall mode. `drawFrom` is carried to the end of each committed segment;
     right-click, double-click or Escape ends the run. `wallPress` makes the
     first segment work as click-drag as well as click-click without changing
     the topology path both gestures eventually use. */
  freshWall: null, // legacy transient; cleared when tools change
  wallPress: null, // {pointerId,x,y}: possible first-segment click-drag
  rectPress: null, // the same for a rectangle's first corner
  wallDrag: null, // whole-wall translation: {wall, sx, sz, orig:[{i,x,z}]}
  /* transient guide shown while a wall with one neighbour at each end is
     translated near the equal-end-angle position.  interaction.js owns the
     geometry; plan2d.js only renders the two arcs + correction indicator. */
  wallAngleGuide: null,
  hoverItem: null, // item under the cursor (select tool, not dragging) -> distance overlay
  hoverPt: null, // {x,z} world cursor position -> always-on distance overlay
  eraseHover: null, // {kind, ref} object the eraser is about to delete
  // placeholder point under the cursor -> its clearances plus a small info card
  // in the plan, so a point can be read without selecting it
  hoverMarker: null,
  hoverNode: null, // corner under the cursor -> its own read-out card
  hoverWall: null, // wall under the cursor -> its numbers lit in the outside dimension chains
  // which half of the selected wall a typed length/angle edit grows or shrinks:
  // "a" | "b" (that end moves, the other stays put) | "mid" (both, symmetric) |
  // null = auto (move the freer end). Set by hovering/clicking a half in 2D.
  wallEditEnd: null,
  wallHoverHalf: null, // half of the selected wall under the cursor, for the hint
  // constraint warnings: the key under the cursor (plan hover OR list hover)
  // and the one picked in either place. Both drive the SAME highlight on the
  // canvas and in the warning list, which is what makes the two views feel
  // like one thing.
  warnHover: null,
  warnSel: null,
  // id of the explicit dimension/relation currently under the pointer. The
  // canvas and every constraint list share this field, so hovering either one
  // highlights the same geometry in the plan.
  conHover: null,
  // transient: an endpoint drag that resizes ONE wall and lets its neighbours
  // keep their locked dimensions -> { node, wall } (wall id, or null for a
  // plain joint move)
  nodeDrag: null,
  // how many joints the last gesture released, so it can be reported once when
  // the gesture ends instead of on every frame of it
  jointsReleased: 0,
  drawing: false,
  // first node of the current wall polyline — auto-close magnets back to it
  drawStart: null,
  // parallel-offset tool: { hostId, dist, side }
  offsetDraft: null,
  // join-walls tool: first wall waiting for its collinear partner
  joinPick: null,
  /* bite-a-wall tool: the span being swept out of one wall
     -> { wall:<id>, s0, s1 } in cm along it. See commitWallBite(). */
  biteDraft: null,
  // three-click curved-wall placement (start, end, point on arc)
  arcDraft: null,
  // two-click rectangle-room placement: first corner, then opposite corner
  rectDraft: null,
  /* Preset-room stamping (js/room_presets.js, js/room_stamp.js). `roomStamp`
     is the armed preset — { id, rot, w, d } — and survives from one placement
     to the next so a flat can be laid out room after room without going back
     to the palette. `roomGhost` is transient, one pointermove long: the
     centreline rectangle the room would land on and the dock proposal that put
     it there, which is what the plan draws and what the click commits. */
  roomStamp: null,
  roomGhost: null,
  /* transient: the PREPARED room.stamp plan the ghost was drawn from, so the
     click applies exactly what was shown rather than resolving the placement a
     second time. Cleared with the ghost. */
  roomPrepared: null,
  // library item armed for click-to-place on the plan (modern chrome)
  placeType: null,
  drawFrom: null,
  drawLanding: null,
  drawFromSplit: false,
  drawWalls: [], // ids committed in the current wall-placement run
  previewPt: null,
  // Live four-way clearance targets while drawing: nearest obstacle, items
  // only, walls only, or a hand-picked set of walls.
  measureTarget: "nearest",
  measureWalls: [],
  // transient: snapped position of the next placeholder point, while the point
  // tool is armed and the cursor is over the plan
  markerPreview: null,
  dragRoom: null,
  mepDrag: null, // transient: active MEP node/vertex/run drag
  dragOff: { x: 0, z: 0 },
  panStart: null,
  segPreview: null,
  // id counter
  idc: 1,
  // Project-level capabilities. Each floor stores a plain scene snapshot
  // without another workspace object, preventing recursive saves.
  workspace: {
    id: "project-default",
    documentKey: newDocumentKey(), baselines: Object.freeze([]), redesign: {},
    name: "Home project",
    activeFloor: "floor-1",
    referenceFloor: null,
    showReferenceFloor: false,
    floors: [],
    constraints: [],
    comments: [],
    role: "owner",
    quality: "auto",
  },
  // Canonical reusable definitions plus generated planner/runtime views.
  // `items` are the spatial instances and link here through definitionId.
  parametric: {
    schemaVersion: 2,
    definitions: {},
    derived: {},
    runtime: {},
    revision: 1,
  },
};

installSpatialProject(S);
ensureWallTypes(S);

/* Global structure lock: with it on, the plan still selects walls, corners and
   rooms but refuses to DRAG them. Panning the drawing or nudging a piece of
   furniture over a wall is the common gesture; shoving the wall itself is
   almost never what was meant, and it is only noticed much later.

   It is no longer a field of its own — it is a live alias of the structure
   layer's lock, so the `L` shortcut, the toolbar's lock button and the layer
   chip cannot drift apart. Enumerable, because it was a plain property before
   and anything walking S should still see it.

   The default stays `false`. Under a work set, a default-on structure lock is
   pure friction: while furnishing, structure is already undraggable by rank so
   the lock changes nothing, and the moment the work set switches TO structure
   the lock is guaranteed to be in the way — making "unlock" the mandatory
   first step of every structural edit. A lock is worth having only where it
   was explicitly asked for. */
Object.defineProperty(S, "lockStruct", {
  configurable: true,
  enumerable: true,
  get: function () {
    return !!(S.layers && S.layers.structure && S.layers.structure.locked);
  },
  set: function (v) {
    if (!S.layers) S.layers = defaultLayers();
    S.layers.structure.locked = !!v;
  },
});

// The planner installs its history owner at boot. Headless callers can supply
// their own snapshot callback without importing the renderer.
let plannerHistory;
export let wallSharing;
export function installWallSharing(hooks) {
  wallSharing = hooks;
}
export function installPlannerHistory(push) {
  plannerHistory = push;
}
export function beforeWallEdit(state, history) {
  const push = history || (state === S ? plannerHistory : null);
  if (push) push();
}

// A first landing between corners has no document index until the segment commits.
export function drawOrigin(index) {
  return index === -1 ? S.drawLanding : S.nodes[index];
}

// Resolve indices only when a tool reads them. A remote install can reorder
// the array or replace the records between two clicks.
function cornerRef(index) {
  if (index === -1) return S.drawLanding;
  const node = S.nodes[index];
  return node?.vid ?? node;
}
function cornerIndex(ref) {
  if (ref && ref === S.drawLanding) return -1;
  const index = typeof ref === "string"
    ? S.nodes.findIndex(node => node?.vid === ref)
    : S.nodes.indexOf(ref);
  return index < 0 ? null : index;
}
function bindCorner(target, field) {
  let ref;
  Object.defineProperty(target, field, {
    enumerable: true, configurable: true,
    get() { return ref == null ? null : cornerIndex(ref); },
    set(index) { ref = index == null ? null : cornerRef(index); },
  });
}
bindCorner(S, "drawFrom");
bindCorner(S, "drawStart");

for (const field of ["arcDraft", "conPick", "sel"]) {
  let current = S[field];
  Object.defineProperty(S, field, {
    enumerable: true, configurable: true,
    get() { return current; },
    set(value) {
      current = value;
      if (!value) return;
      if (field === "arcDraft" && value.startNode != null) {
        const start = value.startNode;
        bindCorner(value, "startNode");
        value.startNode = start;
      }
      if (field === "sel" && value.kind === "node") {
        const index = value.ref;
        bindCorner(value, "ref");
        value.ref = index;
      }
      const key = field === "conPick" ? "nodes" : field === "sel" && value.kind === "nodes" ? "refs" : null;
      if (key && value[key]) {
        const refs = value[key].map(cornerRef);
        Object.defineProperty(value, key, {
          enumerable: true, configurable: true, get: () => refs.map(cornerIndex),
        });
      }
    },
  });
}

function draftHostGeometry(wall, state = S) {
  const g = wallCurveGeom(wall, state.nodes);
  if (!g) return null;
  const offset = g.kind === "arc" ? 0 : wallLocationOffset(wall, state);
  return [g.a.x, g.a.z, g.b.x, g.b.z, g.bulge, offset, wall.thickness];
}

export function rememberDraftHost(wall, {s,anchor,end}) {
  return {id:wall.id, s, end, geometry:draftHostGeometry(wall), anchor:{x:anchor.x,z:anchor.z}};
}

// The draft remembers the station of the shared point on each reference line.
function refreshDraftLanding(landing, S) {
  if (!landing) return null;
  const refs = landing.walls || (landing.host ? [landing.host] : []);
  for (const ref of refs) {
    const wall = S.walls.find(w => w.id === ref.id);
    const geometry = wall && draftHostGeometry(wall, S);
    if (!geometry) return "draft_removed";
    if (geometry.some((value, i) => value !== ref.geometry[i])) {
      const hit = projectToWall(wall, ref.anchor.x, ref.anchor.z, S.nodes);
      if (!hit || hit.distance > 1e-6 || geometry[5] !== ref.geometry[5]) return "draft_removed";
      if (wallSplitEndpoint(wall, hit.s, wallCurveGeom(wall, S.nodes).L) != null) return "draft_removed";
      ref.s = hit.s;
      ref.end = null;
      ref.geometry = geometry;
      if (!landing.walls) landing.s = hit.s;
    }
    if (openingAtLanding(S.openings, wall, ref.s)) return "wall_end_in_opening";
  }
  return null;
}

export function validateDraftTargets(notify, state = S) {
  const pick = state.conPick;
  const problem = (state.drawing && refreshDraftLanding(state.drawLanding, state)) || refreshDraftLanding(state.arcDraft?.startPoint, state);
  const missingWall = id => id != null && !state.walls.some(w => w.id === id);
  const missing = problem || (state.drawing && (state.drawFrom == null || state.drawStart == null || state.drawWalls.some(missingWall))) ||
    (state.arcDraft && state.arcDraft.startNode == null && !state.arcDraft.startPoint) ||
    missingWall(state.joinPick?.id) || missingWall(state.offsetDraft?.hostId) || missingWall(pick?.wall) ||
    pick?.nodes?.includes(null) || (pick?.opening != null && !state.openings.some(o => o.id === pick.opening)) ||
    state.mep?.route?.pts?.some(p => missingWall(p.wall));
  if ((state.sel?.kind === "node" && state.sel.ref == null) || (state.sel?.kind === "nodes" && state.sel.refs.includes(null)))
    state.sel = null;
  if (!missing) return true;
  if (state !== S) return false;
  cancelDraftGestures();
  notify?.(problem || "draft_removed");
  return false;
}

// A guest consumes a private interval across all floors. The saved counter
// stays a high-water mark, including ids received from other editors.
const idBlock = 2 ** 24;
let guestIds, reservedThrough = 0;
const consumed = new Map();
export function advancePlanIds(state, next) {
  if (!Number.isSafeInteger(next)) return;
  state.idc = Math.max(state.idc || 1, next);
  if (state === S && !guestIds) reservedThrough = Math.max(reservedThrough, next);
}
export function reservePlanIds(state) {
  let first = Math.max(reservedThrough, state.idc || 1);
  const scenes = [state, ...(state.workspace?.floors || []).map(floor => floor.scene)];
  for (const scene of scenes) {
    if (!scene) continue;
    first = Math.max(first, scene.idc || 1);
    const spatial = sceneLists(scene);
    for (const list of [spatial.items, spatial.walls, spatial.openings,
      spatial.slabOpenings, spatial.roomCons, spatial.wallCons, spatial.mep.nodes, spatial.mep.runs])
      for (const row of list || [])
        if (Number.isSafeInteger(row.id)) first = Math.max(first,row.id+1);
    for (const node of spatial.nodes || []) {
      const id = Number(node?.vid?.slice(1));
      if (Number.isSafeInteger(id)) first = Math.max(first,id+1);
    }
    for (const variable of spatial.planVars || []) {
      const id = Number(/^pv(\d+)$/.exec(variable.id)?.[1]);
      if (Number.isSafeInteger(id)) first = Math.max(first, id + 1);
    }
  }
  if (!Number.isSafeInteger(first + idBlock)) return null;
  reservedThrough = state.idc = first + idBlock;
  return first;
}

export function usePlanIds(first, owner = "") {
  const key = owner + "/" + first;
  guestIds = Number.isSafeInteger(first) && first > 0 && Number.isSafeInteger(first + idBlock)
    ? {key, next:consumed.get(key) ?? first, end:first + idBlock} : null;
}

// A preview borrows the next range without consuming it. A competing edit
// invalidates that range before the preview can commit.
const previewIds = new WeakMap();
export function previewPlanIds(draft, owner) {
  if (owner !== S) return;
  const first = guestIds?.next ?? Math.max(S.idc || 1, reservedThrough);
  previewIds.set(draft, {first, next:first, end:guestIds?.end, guest:guestIds});
}
export function claimPlanIds(draft) {
  const range = previewIds.get(draft);
  if (!range || range.first === range.next) return true;
  if (range.guest !== guestIds || range.first !== (guestIds?.next ?? Math.max(S.idc || 1, reservedThrough))) return false;
  advancePlanIds(S, range.next);
  if (guestIds) {
    guestIds.next = range.next;
    consumed.set(guestIds.key, range.next);
  }
  return true;
}

// A synchronous wall edit may be refused after allocating split ids.
export function checkpointPlanIds(state) {
  if (state !== S || !guestIds) return ()=>{};
  const range = guestIds, next = range.next;
  return ()=>{
    if (guestIds !== range) return;
    range.next = next;
    consumed.set(range.key,next);
  };
}

export function allocatePlanId(state, owner = state) {
  const preview = previewIds.get(state);
  if (preview) {
    if (preview.next >= preview.end) throw new RangeError("Shared plan ID range exhausted");
    const id = preview.next++;
    state.idc = Math.max(state.idc || 1, id + 1);
    return id;
  }
  if (owner !== S) {
    state.idc ||= 1;
    return state.idc++;
  }
  if (guestIds) {
    if (guestIds.next >= guestIds.end) throw new RangeError("Shared plan ID range exhausted");
    const id = guestIds.next++;
    consumed.set(guestIds.key, guestIds.next);
    state.idc = Math.max(state.idc || 1,id + 1);
    return id;
  }
  state.idc = Math.max(state.idc || 1, reservedThrough);
  const id = state.idc++;
  if (reservedThrough) reservedThrough = Math.max(reservedThrough, state.idc);
  return id;
}

// A preview belongs to one document, design option and storey.
export function planPlace(state) {
  const ws = state.workspace;
  return JSON.stringify([ws?.documentKey ?? ws?.id, ws?.designOption?.active, ws?.activeFloor ?? state.floorId]);
}

export function canEditPlan(state = S) {
  return state?.workspace?.role !== "viewer" && !state?.sharedViewOnly && !state?.joiningPlan;
}

let refreshReferenceControls;
export function installReferenceControls(refresh) {
  refreshReferenceControls = refresh;
}

export function syncProjectRole() {
  refreshReferenceControls?.();
  if (!canEditPlan() && S.action && typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("planner-cancel-gesture"));
  if (typeof document !== "undefined" && document.body?.dataset) {
    document.body.dataset.projectRole = canEditPlan() ? S.workspace?.role || "owner" : "viewer";
    const add = document.querySelector?.("#floor-tabs .floor-add");
    if (add) add.disabled = !canEditPlan();
  }
}

// A standalone replacement can reproduce the original seeded layout.
// A shared document must never recycle ids from an earlier layout.
export function startReplacementIds() {
  if (!guestIds && !reservedThrough) S.idc = 1;
}

export function uid() {
  return allocatePlanId(S);
}
/* Queue a piece for the cheap per-item 3D path instead of a whole-scene
   rebuild. Dragging a sofa used to set S.dirty3D on every pointermove, and
   rebuild3D re-generates EVERY wall, floor and piece of furniture from scratch
   (~180 ms on a 37-piece flat, most of it furniture) — so a drag ran at a few
   frames a second. mode "move" only re-transforms the existing group; "build"
   regenerates that one piece. "build" wins if both are queued for the same id. */
export function touchItem3D(it, mode) {
  if (!it) return;
  refreshRuntimePlacement(S, it);
  if (mode === "build" || S.items3D.get(it.id) === "build")
    S.items3D.set(it.id, "build");
  else S.items3D.set(it.id, "move");
}
export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}
export function fin(v) {
  return typeof v === "number" && isFinite(v);
}
export function hexStr(n) {
  return "#" + ("000000" + ((n >>> 0) & 0xffffff).toString(16)).slice(-6);
}
export function throttle(fn) {
  let frame = null, latest;
  function run() {
    const args = latest;
    frame = null;
    latest = undefined;
    fn(...args);
  }
  function schedule(...args) {
    latest = args;
    if (frame === null) frame = requestAnimationFrame(run);
  }
  schedule.flush = () => {
    if (frame === null) return;
    cancelAnimationFrame(frame);
    run();
  };
  schedule.cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    latest = undefined;
  };
  return schedule;
}

/* Cancel every in-progress plan gesture and drop every transient reference INTO
   the model — the corner a rubber band is drawn from, the wall under the
   cursor, the piece mid-snap-flash, the drop target.

   Two callers replace the model wholesale: undo/redo restoring a snapshot, and
   switching to another storey. Both kept their own copy of this list, and the
   copies drifted — which is the bug twice over. A draft holds NODE INDICES into
   the model it was started in, so one that outlives the swap either completes a
   rectangle begun on another floor (editing the wrong storey) or makes the next
   render dereference a corner that no longer exists.

   The TOOL is deliberately left armed: the user picked it and nothing about a
   state swap says otherwise. Only the gesture restarts. setTool() does NOT use
   this — its clearing is per-tool ("leaving the arc tool drops the arc draft"),
   a different rule that happens to touch some of the same fields. */
export function cancelDraftGestures() {
  S.wallEditProposal = null;
  // the wall / rectangle / arc / offset / join drafts, and their preview
  S.drawing = false;
  S.drawLanding = null;
  S.drawFrom = null;
  S.drawStart = null;
  S.drawFromSplit = false;
  S.drawWalls = [];
  S.wallPress = null;
  S.rectPress = null;
  S.rectDraft = null;
  S.roomGhost = null;
  S.roomPrepared = null;
  S.arcDraft = null;
  S.conPick = null;
  S.annotationDraft = null;
  if (S.mep) S.mep.route = null;
  S.offsetDraft = null;
  S.joinPick = null;
  S.biteDraft = null;
  S.previewPt = null;
  S.segPreview = null;
  S.markerPreview = null;
  S.freshWall = null;
  // snap feedback, which names geometry that may not exist any more
  S.snapGuides = [];
  S.snapInfo = null;
  S.snapFlash = null;
  S.snapFlashKey = null;
  // live pointer state and what it had hold of
  S.action = null;
  S.navigation = null;
  S.nodeDrag = null;
  S.dragRoom = null;
  S.mepDrag = null;
  S.panStart = null;
  S.wallProbe = null;
  S.hoverItem = null;
  S.hoverWall = null;
  S.stackHost = null;
  S.eraseHover = null;
}
