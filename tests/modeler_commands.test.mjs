import test from "node:test";
import assert from "node:assert/strict";
import {
  DIRECT_COMMAND_TOOLS,
  FEATURE_COMMAND,
  KEY_TOOL,
  KEY_VIEW,
  bomCsv,
  bomTableRows,
  buildCommandCatalog,
  commandUnavailableReason,
} from "../js/modeler_commands.js";
import { generateBOM } from "../js/cad_interference.js";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import { assemblyDrawingText } from "../js/modeler/assembly_drawing_text.js";
import { documentLengthUnit } from "../js/core/document_length_units.js";

test("the Bill of materials card, copy and CSV share the same cut sizes and materials", () => {
  const [source] = modelerFunctionTexts(["showAssemblyBOM"]);
  const assembly = {name:"Table",context:{units:{length:"mm"}},components:[
    {name:"Top",material:"Oak",def:{parts:[{kind:"box",x0:0,x1:120,y0:0,y1:3,z0:0,z1:70}]}}
  ]};
  const el = (tag,cls,textContent) => ({tag,cls,textContent,children:[],appendChild(node){this.children.push(node);}});
  const body=el("div"),actions=el("div");
  let copied,exported;
  const context = {E:{docType:"assembly",assembly},bomTableRows,generateBOM,bomCsv,assemblyDrawingText,documentLengthUnit,
    componentDef:c=>c.def,activeParts:def=>def.parts,t:key=>key,el,btn:(text,click)=>({click}),
    openEvalCard:(type,group,title)=>{assert.equal(title,"billOfMaterials");return body;},
    evalCardActions:()=>actions,navigator:{clipboard:{writeText:text=>{copied=text;return Promise.resolve();}}},
    flash(){},downloadBytes:text=>{exported=text;}};
  Function(...Object.keys(context),source+";showAssemblyBOM();")(...Object.values(context));
  const cells=body.children[0].children[1].children[0].children;
  assert.deepEqual(cells.map(cell=>cell.textContent),["1","1","Top","1200 × 700 × 30","Oak"]);
  actions.children.forEach(button=>button.click());
  assert.equal(copied,exported);
  assert.match(copied,/L × W × T \(mm\),material\n1,1,Top,1200 × 700 × 30,Oak/);
});

test("letter keys leave R for revolve and S for the shortcut bar", () => {
  assert.equal(KEY_TOOL.r, undefined);
  assert.equal(KEY_TOOL.s, undefined);
  assert.equal(KEY_TOOL.b, "rect");
  assert.equal(KEY_VIEW["4"], "top");
  assert.equal(FEATURE_COMMAND.revolve, "revolvefeature");
  assert.equal(FEATURE_COMMAND.hole, "holefeature");
  assert.equal(DIRECT_COMMAND_TOOLS.directbox, "rect");
});

test("the centre-start-end arc is discoverable as Centerpoint Arc", () => {
  const catalog = buildCommandCatalog({
    t: (key) => key,
    editor: { docType: "part", def: { parts: [] } },
    closedSketchProfile: () => null,
    activeParts: () => [],
  });
  const arc = catalog.find((command) => command.id === "sarc");
  assert.equal(arc.label, "centerpointArc");
  assert.equal(arc.shortcut, "A");
  assert.match(arc.terms, /centerpoint.*start end/);
  assert.equal(!!arc.available(), true);
});

test("the catalog exposes hole and direct tools with availability reasons", () => {
  const editor = { docType: "part", def: { parts: [] }, kernelBusy: false, assembly: null };
  const catalog = buildCommandCatalog({
    t: (key) => key,
    editor,
    closedSketchProfile: () => null,
    activeParts: () => [],
  });
  const hole = catalog.find((command) => command.id === "holefeature");
  const revolve = catalog.find((command) => command.id === "revolvefeature");
  const box = catalog.find((command) => command.id === "directbox");
  assert.ok(hole);
  assert.equal(revolve.shortcut, "R");
  assert.equal(box.group, "grpDirect");
  assert.equal(commandUnavailableReason("holefeature", catalog, "fallback"), "cmdNeedSolid");
  editor.def.parts = [{ id: "solid" }];
  const withSolid = buildCommandCatalog({
    t: (key) => key,
    editor,
    closedSketchProfile: () => null,
    activeParts: () => editor.def.parts,
  });
  assert.equal(commandUnavailableReason("holefeature", withSolid, "fallback"), "");
});

test("finish sketch is a catalog command only while a sketch is open", () => {
  const editor = { docType: "part", def: { parts: [] }, kernelBusy: false, assembly: null, authoring: { phase: "model" } };
  const catalog = buildCommandCatalog({
    t: (key) => key,
    editor,
    closedSketchProfile: () => ({ points: [] }),
    activeParts: () => [],
  });
  assert.equal(commandUnavailableReason("finishsketch", catalog, "fallback"), "cmdNeedOpenSketch");
  editor.authoring.phase = "sketch";
  const open = buildCommandCatalog({
    t: (key) => key,
    editor,
    closedSketchProfile: () => ({ points: [] }),
    activeParts: () => [],
  });
  assert.equal(commandUnavailableReason("finishsketch", open, "fallback"), "");
});

/* cad_drawings.js has always known how to balloon an assembly sheet; the
   command gate was what kept assemblies from ever reaching it. */
test("the drawing command is offered on an assembly that has components", () => {
  const editor = { docType: "assembly", def: { parts: [] }, assembly: { components: [] } };
  const catalog = () => buildCommandCatalog({
    t: (key) => key, editor, closedSketchProfile: () => null, activeParts: () => [],
  });
  const empty = catalog().find((command) => command.id === "drawing");
  assert.equal(!!empty.available(), false, "an empty assembly has nothing to draw");
  assert.equal(empty.reason(), "cmdNeedOneComponent");
  editor.assembly.components = [{ id: "c1" }];
  assert.equal(!!catalog().find((command) => command.id === "drawing").available(), true);
  editor.docType = "part";
  assert.equal(!!catalog().find((command) => command.id === "drawing").available(), true, "part drawings still work");
});

/* 40 of the 68 commands shipped with no `available()` at all, so an assembly
   document rendered the whole Sketch tab live over a hidden 2D canvas. */
const SKETCH_COMMANDS = [
  "wall", "srect", "scirc", "sarc", "sslot", "spoly", "sell", "dim", "trim",
  "extend", "sketchfillet", "offset", "constr", "mirror", "pattern", "circpattern", "project", "newsketch",
];
const FINISH_FEATURES = [
  "revolvefeature", "sweepfeature", "loftfeature", "filletfeature", "chamferfeature",
  "shellfeature", "patternfeature", "mirrorfeature", "booleanfeature",
];

function catalogFor(editor, options) {
  const opts = options || {};
  return buildCommandCatalog({
    t: (key) => key,
    editor,
    closedSketchProfile: () => opts.profile || null,
    activeParts: () => (editor.def && editor.def.parts) || [],
    canonicalAuthoring: () => editor.def && editor.def.metadata
      && editor.def.metadata.authoringSystem === "parametric-v1",
  });
}

test('explode search command names the current action and remains searchable by exploded or collapse',()=>{
  const editor={docType:'assembly',assembly:{components:[{id:'base'},{id:'bolt'}]}};
  let command=catalogFor(editor).find(item=>item.id==='explode');
  assert.equal(command.label,'explodeAssembly');assert.match(command.terms,/collapse/);
  editor.assembly.components[1].explodedOffset={x:5,y:0,z:0};
  command=catalogFor(editor).find(item=>item.id==='explode');assert.equal(command.label,'collapseExplodeView');assert.match(command.terms,/exploded/);
});

test("an assembly document greys every sketch command and every finish feature", () => {
  const editor = { docType: "assembly", def: { parts: [], sketches: [] }, assembly: { components: [] } };
  const catalog = catalogFor(editor);
  SKETCH_COMMANDS.forEach((id) => {
    assert.equal(commandUnavailableReason(id, catalog, "fallback"), "cmdNeedPartDoc", id + " needs a part");
  });
  FINISH_FEATURES.forEach((id) => {
    assert.equal(commandUnavailableReason(id, catalog, "fallback"), "cmdNeedPartDoc", id + " needs a part");
  });
  ["directbox", "directcyl", "directsph", "directpoly", "directrev"].forEach((id) => {
    assert.equal(commandUnavailableReason(id, catalog, "fallback"), "cmdNeedPartDoc", id + " needs a part");
  });
});

test("a blank part greys the finish features that need geometry", () => {
  const editor = { docType: "part", def: { parts: [], sketches: [] }, assembly: null };
  const catalog = catalogFor(editor);
  ["filletfeature", "chamferfeature", "shellfeature", "patternfeature", "mirrorfeature"].forEach((id) => {
    assert.equal(commandUnavailableReason(id, catalog, "fallback"), "cmdNeedSolid", id + " needs a solid");
  });
  assert.equal(commandUnavailableReason("booleanfeature", catalog, "fallback"), "cmdNeedTwoBodies");
  assert.equal(commandUnavailableReason("revolvefeature", catalog, "fallback"), "cmdNeedClosedSketch");
  assert.equal(commandUnavailableReason("sweepfeature", catalog, "fallback"), "cmdNeedTwoSketches");
  assert.equal(commandUnavailableReason("loftfeature", catalog, "fallback"), "cmdNeedTwoSketches");
  SKETCH_COMMANDS.forEach((id) => {
    assert.equal(commandUnavailableReason(id, catalog, "fallback"), "", id + " is a part-document tool");
  });
});

test("one solid ungreys fillet but a Boolean still wants two bodies", () => {
  const editor = { docType: "part", def: { parts: [{ id: "a" }], sketches: [] }, assembly: null };
  const one = catalogFor(editor);
  assert.equal(commandUnavailableReason("filletfeature", one, "fallback"), "");
  assert.equal(commandUnavailableReason("shellfeature", one, "fallback"), "");
  assert.equal(commandUnavailableReason("booleanfeature", one, "fallback"), "cmdNeedTwoBodies");
  editor.def.parts.push({ id: "b" });
  assert.equal(commandUnavailableReason("booleanfeature", catalogFor(editor), "fallback"), "");
});

/* Fillet and chamfer pick their own edges in the PropertyManager, so a solid
   — not a live edge selection — is the whole precondition. */
test("fillet needs no pre-existing edge selection", () => {
  const editor = { docType: "part", def: { parts: [{ id: "a" }], sketches: [] }, assembly: null, sel: [] };
  const catalog = catalogFor(editor);
  assert.equal(catalog.find((command) => command.id === "filletfeature").available(), true);
  assert.equal(catalog.find((command) => command.id === "chamferfeature").available(), true);
});

test("circular sweep opens with one sketch and loft still requires two", () => {
  const editor = { docType: "part", def: { parts: [], sketches: [{ id: "s1" }] }, assembly: null };
  assert.equal(commandUnavailableReason("sweepfeature", catalogFor(editor), "fallback"), "");
  assert.equal(commandUnavailableReason("loftfeature", catalogFor(editor), "fallback"), "cmdNeedTwoSketches");
  editor.def.sketches.push({ id: "s2" });
  const two = catalogFor(editor);
  assert.equal(commandUnavailableReason("sweepfeature", two, "fallback"), "");
  assert.equal(commandUnavailableReason("loftfeature", two, "fallback"), "");
});

test("revolve waits for a closed profile", () => {
  const editor = { docType: "part", def: { parts: [], sketches: [] }, assembly: null };
  const closed = catalogFor(editor, { profile: { points: [] } });
  assert.equal(commandUnavailableReason("revolvefeature", closed, "fallback"), "");
});

/* setTool rewrites rect/circle and hard-refuses sphere/polygon/revolve in a
   parametric-v1 document, so all five Direct primitives are traps there. */
test("a parametric-v1 part greys the Direct primitives a legacy part still offers", () => {
  const legacy = { docType: "part", def: { parts: [], sketches: [] }, assembly: null };
  const legacyCatalog = catalogFor(legacy);
  const canonical = {
    docType: "part",
    def: { parts: [], sketches: [], metadata: { authoringSystem: "parametric-v1" } },
    assembly: null,
  };
  const canonicalCatalog = catalogFor(canonical);
  ["directbox", "directcyl", "directpoly", "directrev"].forEach((id) => {
    assert.equal(commandUnavailableReason(id, legacyCatalog, "fallback"), "", id + " works on a legacy part");
    assert.equal(commandUnavailableReason(id, canonicalCatalog, "fallback"), "needSketchThenFeature", id + " is a trap in parametric-v1");
  });
  assert.equal(commandUnavailableReason("directsph",canonicalCatalog,"fallback"),"","Sphere has a declarative form in parametric-v1");
  assert.equal(commandUnavailableReason("directsph",legacyCatalog,"fallback"),"","legacy Sphere retains direct drawing");
});

/* The helper is optional so a caller that omits it still builds a sane catalog. */
test("a catalog built without canonicalAuthoring keeps the Direct primitives live", () => {
  const catalog = buildCommandCatalog({
    t: (key) => key,
    editor: { docType: "part", def: { parts: [], sketches: [] }, assembly: null },
    closedSketchProfile: () => null,
    activeParts: () => [],
  });
  assert.equal(commandUnavailableReason("directbox", catalog, "fallback"), "");
});

test("section cuts a part with solids or an assembly with components", () => {
  const blank = { docType: "part", def: { parts: [], sketches: [] }, assembly: null };
  assert.equal(commandUnavailableReason("section", catalogFor(blank), "fallback"), "cmdNeedSolid");
  blank.def.parts.push({ id: "a" });
  assert.equal(commandUnavailableReason("section", catalogFor(blank), "fallback"), "");
  const asm = { docType: "assembly", def: { parts: [], sketches: [] }, assembly: { components: [] } };
  assert.equal(commandUnavailableReason("section", catalogFor(asm), "fallback"), "cmdNeedOneComponent");
  asm.assembly.components.push({ id: "c1" });
  assert.equal(commandUnavailableReason("section", catalogFor(asm), "fallback"), "");
});

/* Fit and the bundle I/O work in any document; the document-switch commands
   are supposed to reach across from either side. */
test("navigation and bundle commands stay ungated", () => {
  const editor = { docType: "assembly", def: { parts: [], sketches: [] }, assembly: { components: [] } };
  const catalog = catalogFor(editor);
  ["fit", "bundle", "bundlein", "assembly", "components", "mates", "partdoc"].forEach((id) => {
    assert.equal(catalog.find((command) => command.id === id).available, undefined, id + " must not be gated");
  });
});

/* E.tool === "select" is load-bearing for assembly component picking and the
   grab cursor in the 3D viewport, so select stays live in both documents. */
test("select stays available in an assembly", () => {
  const editor = { docType: "assembly", def: { parts: [], sketches: [] }, assembly: { components: [] } };
  assert.equal(catalogFor(editor).find((command) => command.id === "select").available, undefined);
});

test("the parts list and CSV size four rotated legs from their own stock in the assembly unit", () => {
  const box = (x,y,z) => ({kind:"box", x0:0, x1:x, y0:0, y1:y, z0:0, z1:z});
  const leg = {rollback:null,parts:[box(4,72,4), {...box(120,120,120), suppressed:true}],material:"Oak"};
  const assembly = {context:{units:{length:"mm"}},components:[
    {modelKey:"top",name:"Top",def:{parts:[box(120,3,70)]},material:"Birch"},
    ...[0,1,2,3].map(id=>({id,modelKey:"leg",name:"Leg",def:leg,transform:{ry:id*45},
      bounds:{x0:0,x1:8,y0:0,y1:72,z0:0,z1:8}})),
  ]};
  const rows = bomTableRows(generateBOM(assembly),assembly.components);
  assert.equal(bomCsv(rows,["Item","Qty","Name","L × W × T (mm)","Material"],true),
    "Item,Qty,Name,L × W × T (mm),Material\n1,1,Top,1200 × 700 × 30,Birch\n2,4,Leg,720 × 40 × 40,Oak");
  assembly.context.units.length="in";
  assembly.components[0].def.parts=[box(25.4,2.54,12.7)];
  assert.equal(generateBOM(assembly)[0].size,"10 × 5 × 1");
});

test("the BOM table numbers its rows and picks up a material from either the instance or its model", () => {
  const assembly = {
    components: [
      { id: "1", modelKey: "leg", name: "Leg", material: "Oak" },
      { id: "2", modelKey: "leg", name: "Leg", material: "Oak" },
      { id: "3", modelKey: "top", name: "Top", def: { material: "Steel" } },
      { id: "4", name: "Shim" },
    ],
  };
  const rows = bomTableRows(generateBOM(assembly), assembly.components);
  assert.deepEqual(rows.map((row) => [row.item, row.quantity, row.name, row.material]), [
    [1, 2, "Leg", "Oak"],
    [2, 1, "Top", "Steel"],
    [3, 1, "Shim", ""],
  ]);
});

test("the BOM CSV drops the material column when nothing carries one, and quotes what it must", () => {
  const rows = [
    { item: 1, quantity: 2, name: 'Bracket, "left"', material: "Steel" },
    { item: 2, quantity: 1, name: "Pin", material: "" },
  ];
  const headers = ["Item", "Qty", "Name", "Material"];
  assert.equal(bomCsv(rows, headers, true),
    'Item,Qty,Name,Material\n1,2,"Bracket, ""left""",Steel\n2,1,Pin,');
  assert.equal(bomCsv(rows, headers, false),
    'Item,Qty,Name\n1,2,"Bracket, ""left"""\n2,1,Pin');
});

test("Measure is gated like Section: a solid in a part, a component in an assembly", () => {
  const editor = { docType: "part", def: { parts: [] }, kernelBusy: false, assembly: null };
  const build = (activeParts) => buildCommandCatalog({
    t: (key) => key, editor, closedSketchProfile: () => null, activeParts,
  }).find((command) => command.id === "measure");
  const empty = build(() => []);
  assert.equal(empty.group, "cmdEvaluate");
  assert.equal(empty.available(), false);
  assert.equal(empty.reason(), "cmdNeedSolid");
  assert.equal(build(() => [{ id: "solid" }]).available(), true);

  editor.docType = "assembly";
  editor.assembly = { components: [] };
  assert.equal(build(() => []).available(), false);
  assert.equal(build(() => []).reason(), "cmdNeedOneComponent");
  editor.assembly.components = [{ id: "c" }];
  assert.equal(build(() => []).available(), true);
});
