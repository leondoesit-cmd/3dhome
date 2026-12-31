import test from "node:test";
import assert from "node:assert/strict";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import { revealExtrusionView, sketchGeometryBounds } from "../js/core/sketch_view_fit.js";
import { PerspectiveCamera } from "../vendor/three/three.module.js";
import { featureTreeContext } from "../js/core/feature_browse.js";

test("Extrude fits a tiny or clipped result once and respects a framed view", () => {
  const camera = new PerspectiveCamera(45, 1, .01, 1000);
  const frame = {origin:{x:0,y:0,z:0}, normal:{x:0,y:1,z:0}, xAxis:{x:1,y:0,z:0}, yAxis:{x:0,y:0,z:1}};
  const sketch = {points:[{id:1,x:0,y:0},{id:2,x:1,y:1}]};
  let fits = 0;
  function place(distance) {
    camera.position.setScalar(distance);
    camera.lookAt(.5,.5,.5);
    camera.updateMatrixWorld();
  }
  const reveal = manual => revealExtrusionView(camera,frame,sketch,{depth:1},()=>{},()=>{
    fits++;
    place(2);
  },manual);
  place(100);
  reveal(false);
  reveal(false);
  assert.equal(fits,1);
  place(1);
  reveal(false);
  assert.equal(fits,2);
  place(100);
  reveal(true);
  assert.equal(fits,2);
});

test("Feature summaries use the effective hole and cut end conditions and document units", () => {
  const describe = (type, params) => featureTreeContext({type,params},{},n=>n/2.54+' in');
  for (const type of ["hole","extrudeCut"]) {
    if (type === "hole") assert.equal(describe(type,{depth:60}),type+" · through all");
    assert.equal(describe(type,{depth:60,endCondition:"through-all"}),type+" · through all");
    assert.equal(describe(type,{depth:2.54,endCondition:"blind"}),type+" · Depth 1 in");
  }
});
import { lengthFromDocument, lengthToDocument } from "../js/core/document_length_units.js";
import { frameFromPlane, framePoint, frameProjectPoint } from "../js/core/frame.js";
import { holeCutRecords, holePositionPointIds } from "../js/core/hole_geometry.js";
import { featureDefaults } from "../js/core/feature_catalog.js";
import { addSketch } from "../js/sketch_solver.js";
import { createDrawingController } from "../js/modeler_drawing.js";
import { createSheetDoc, sheetPaper, titleBlockBox } from "../js/cad_sheet.js";

function editor(names, bindings, setup = "") {
  const code = modelerFunctionTexts(names).join("\n");
  return Function(...Object.keys(bindings), setup + "\n" + code + "\nreturn {" + names.join(",") + "}")(...Object.values(bindings));
}

test("Extrude rounds the sketch scale and reuses only a similar accepted depth in this document", () => {
  const E = {def:{}};
  let unit = "mm";
  const {seedExtrusion} = editor(
    ["initialExtrusionDepth", "seedExtrusion"],
    {E, sketchGeometryBounds, lengthToDocument, lengthFromDocument, modelLengthUnit:()=>unit},
    "const acceptedExtrusions = new WeakMap();"
  );
  function start(x, y) {
    const state = {params:featureDefaults("extrude")};
    seedExtrusion(state, {points:[{id:1,x:0,y:0},{id:2,x,y}]});
    return state;
  }
  const plate = start(12, 6);
  assert.equal(plate.params.depth, 1.5);
  plate.params.depth = 0.8;
  assert.equal(start(12, 6).params.depth, 1.5);
  plate.rememberDepth(plate.params.depth);
  assert.equal(start(14, 7).params.depth, 0.8);
  assert.equal(start(180, 60).params.depth, 15);
  E.def = {};
  assert.equal(start(12, 6).params.depth, 1.5);
  unit = "in";
  assert.equal(start(20, 5.08).params.depth, 1.27);
  assert.equal(start(20, 0).params.depth, 5.08);
});

test("Extrude moves only a face-on camera to the isometric preset", () => {
  const views = [], fits = [];
  let direction = {x:0,y:-1,z:0};
  const cam = {
    position:{clone:()=>({})},
    getWorldDirection:()=>({dot:n=>n.x*direction.x+n.y*direction.y+n.z*direction.z})
  };
  const E = {mode:"3d",pv:{cam}};
  const {revealExtrusionDepth} = editor(["standardPlaneFrame","revealExtrusionDepth"],
    {E, revealExtrusionView, fin:Number.isFinite, setView:id=>views.push(id), fitPreview:box=>fits.push(box)});
  const plate = {plane:"top", points:[{id:1,x:0,y:0},{id:2,x:12,y:6}]};
  revealExtrusionDepth(plate, {depth:1.5});
  direction = {x:0.6,y:0.8,z:0};
  revealExtrusionDepth(plate, {depth:1.5});
  revealExtrusionDepth({frame:{normal:direction}});
  E.mode = "2d";
  revealExtrusionDepth({frame:{normal:direction}});
  assert.deepEqual(views, ["iso","iso"]);
  assert.deepEqual(fits, [{x0:0,x1:12,y0:0,y1:1.5,z0:0,z1:6}]);
});

test("Enter submits the current numeric field once and leaves lists, multiline and Escape alone", () => {
  const {acceptNumericFeatureInput} = editor(["acceptNumericFeatureInput"], {});
  const submitted = [];
  const field = {tagName:"INPUT",dataset:{parameterType:"number"},value:"17",closest:()=>null};
  const form = {querySelector:()=>({click:()=>submitted.push(field.value)})};
  function send(key, target, options={}) {
    const event = {key,target,preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true},...options};
    acceptNumericFeatureInput(event, form);
    return event;
  }
  const event = send("Enter", field);
  assert.ok(event.prevented && event.stopped);
  send("Enter", field, {repeat:true});
  send("Enter", field, {isComposing:true});
  for (const target of [{tagName:"TEXTAREA"},{tagName:"SELECT"},{...field,list:{}},{...field,dataset:{parameterType:"text"}}])
    assert.equal(send("Enter", target).prevented, undefined);
  assert.equal(send("Escape", field).stopped, undefined);
  assert.deepEqual(submitted, ["17"]);
});

test("Hole face picks create editable local points only on the chosen face and only commit on Apply", () => {
  const E = {def:{sketches:[]}};
  const frame = frameFromPlane({x:5,y:8,z:2},{x:0,y:1,z:0});
  const reference = {kind:"face",persistentId:"top",descriptor:{surface:"plane"}};
  const part = {id:"solid"};
  let serial = 0;
  const {placeHolePoint,commitHolePositions} = editor(
    ["setFaceSketchFrame","newSketchPoint","placeHolePoint","commitHolePositions"],
    {E, frameProjectPoint, addSketch, cloneData:structuredClone, uid:()=>String(++serial),
      faceSketchAttachment:()=>({plane:"top",frame,support:reference,frameAnchor:"bounds-center"}),
      flash:()=>{}, t:k=>k}
  );
  const state = {};
  for (const u of [1,4]) placeHolePoint(state, {part,reference,pickPoint:framePoint(frame,u,2)});
  placeHolePoint(state, {part,reference:{...reference,persistentId:"other"},pickPoint:frame.origin});
  assert.equal(E.def.sketches.length, 0);
  const sketch = commitHolePositions(state.holePlacement.sketch);
  const params = {...featureDefaults("hole"),holePositionPointIds:holePositionPointIds(sketch)};
  const centres = () => holeCutRecords(params,sketch,[],E.def)[0].params.centres;
  assert.deepEqual(centres(), [{u:1,v:2},{u:4,v:2}]);
  sketch.points[0].x = 3;
  assert.equal(centres()[0].u, 3);
  assert.equal(E.def.activeSketch, sketch.id);
  assert.equal(sketch.support.persistentId, "top");
});

test("Drawing opens with the entire paper and title block inside the newly measured canvas", () => {
  const doc = createSheetDoc();
  const E = {cw:1440,ch:900,cv:{getBoundingClientRect:()=>({width:510,height:350})}};
  const sheet = createDrawingController({
    doc:()=>doc,canvas:()=>E.cv,width:()=>E.cw,height:()=>E.ch,viewportInsets:()=>({bottom:32})
  });
  const {fitDrawingOnOpen} = editor(["sizeSketch","fitDrawingOnOpen"],
    {E,window:{devicePixelRatio:2},drawingSheet:()=>sheet});
  fitDrawingOnOpen();
  const {ox,oy,zoom} = sheet.state;
  const paper = sheetPaper(doc), title = titleBlockBox(doc);
  assert.ok(ox >= 0 && oy >= 0);
  assert.ok(ox + paper.w * zoom <= 510 && oy + paper.h * zoom <= 318);
  assert.ok(ox + (title.x + title.w) * zoom <= 510 && oy + (title.y + title.h) * zoom <= 318);
});
