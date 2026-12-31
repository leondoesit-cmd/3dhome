import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { finishTarget, initialFinishAmount } from "../js/modeler_finish_preview.js";
import { keepImportLengthUnit } from "../js/core/document_length_units.js";
import { sizeInMillimetres } from "../js/core/model_dimensions.js";
import { createImportedDefinition } from "../js/core/import_normalization.js";
import { createFeatureDefinition, ensureParametricDocument } from "../js/core/parametric_document.js";
import { compileKernelFeatureTree } from "../js/core/kernel_feature_adapter.js";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { edgesBoundingFace } from "../js/core/topology.js";
import { encodeBinaryPayload } from "../js/core/binary_payload.js";
import { exportBinaryStl } from "../js/cad_stl.js";
import { exactBrepForPart, partSupportsExactMesh, movePart, mirrorProjectionPart } from "../js/modeler_part_geometry.js";
import { importStep, extractBrepTopology, shapeToMeshData, transformBrep, serializeBrep, disposeBrep } from "../js/cad_kernel.js";

test("a single solid or an unambiguous topology pick determines the target", () => {
  const a={featureId:"a"}, b={featureId:"b"};
  const choices=[{part:a,head:"a2"},{part:b,head:"b"}];
  assert.equal(finishTarget(choices,[],null),null);
  assert.equal(finishTarget(choices.slice(0,1),[],null),a);
  assert.equal(finishTarget(choices,[{kind:"face",ownerFeatureId:"a2"}],b),a);
  assert.equal(finishTarget(choices,[{kind:"edge",ownerFeatureId:"b"}],null),b);
  assert.equal(finishTarget(choices,[{ownerFeatureId:"a"},{ownerFeatureId:"b"}],a),null);
});

test("finish values use the local wall, document units and a fitting previous value", () => {
  const bounds={x0:0,x1:4,y0:0,y1:2,z0:0,z1:1};
  const edge={kind:"edge",persistentId:"e",descriptor:{curve:"line",measure:4,endpoints:[{x:0,y:0,z:0},{x:4,y:0,z:0}]}};
  const face={kind:"face",descriptor:{surface:"plane",origin:{x:0,y:0,z:0},normal:{x:0,y:0,z:1},
    bounds:{min:{x:0,y:0,z:0},max:{x:4,y:.23,z:0}}}};
  const amount=(unit,previous)=>initialFinishAmount(bounds,[face,edge],[edge],unit,previous,1);
  assert.equal(amount("mm"),.05);
  assert.ok(Math.abs(amount("in")-.0508)<1e-12);
  assert.equal(amount("mm",.11),.11);
  assert.equal(amount("mm",.115),.05);
  assert.equal(amount("mm",1),.05);
});

test("the working unit is independent of STEP source units and stored dimensions", () => {
  const imported={w:3.81,d:.2286,h:1.27,context:{units:{length:"cm",angle:"deg"}}};
  keepImportLengthUnit(imported,{context:{units:{length:"mm"}}});
  assert.deepEqual(imported.context.units,{length:"mm",angle:"deg"});
  assert.equal(sizeInMillimetres(imported.w,imported.h,imported.d),"38.1 × 12.7 × 2.3");
  keepImportLengthUnit(imported,{context:{units:{length:"in"}}});
  assert.equal(imported.context.units.length,"in");
  assert.equal(imported.w,3.81);
});

test("a saved STEP import rebuilds its seven-edge fillet and exports a printable solid", async t => {
  const sourceName="3HOLES-9.1-browser-2026-09-28.step";
  const bytes=await readFile(new URL("../artifacts/planchard/"+sourceName,import.meta.url));
  const shape=await importStep(bytes,sourceName);
  t.after(()=>disposeBrep(shape));
  extractBrepTopology(shape,{ownerFeatureId:"source"});
  const meshData=await shapeToMeshData(shape,{deflection:.22,angle:.16});
  meshData.topology=shape.topology;
  const def=createImportedDefinition({name:"plate",sourceName,format:"step",meshData,topology:shape.topology});
  const canonical=await transformBrep(shape,def.metadata.import.sourceTransform);
  t.after(()=>disposeBrep(canonical));
  const base=def.features[0];
  base.params.sourcePayload=encodeBinaryPayload(await serializeBrep(canonical,"plate.brep"),{format:"brep"});
  const doc=ensureParametricDocument(def);
  assert.equal(doc.metadata.authoringSystem,"parametric-v1");
  assert.ok(partSupportsExactMesh(doc.parts[0]));
  assert.equal(partSupportsExactMesh({kind:"direct",meshData}),false);
  assert.equal(base.name,sourceName);
  const build=async source=>{
    const compiled=compileKernelFeatureTree(source);
    assert.ok(compiled.ok,JSON.stringify(compiled.issues));
    const run=await regenerateFeatures({...compiled.document,features:compiled.features});
    t.after(()=>releaseRegeneration(run));
    assert.ok(run.ok,JSON.stringify(run.issues));
    return run.finalShape;
  };
  const body=await build(doc);
  const front=body.topology.filter(ref=>ref.kind==="face" && ref.descriptor.surface==="plane")
    .sort((a,b)=>b.descriptor.measure-a.descriptor.measure)[0];
  const edges=edgesBoundingFace(front,body.topology);
  assert.equal(edges.length,7);
  const radius=initialFinishAmount(doc.parts[0].bounds,body.topology,edges,"mm",null,1);
  createFeatureDefinition(doc,"fillet",{inputs:[base.id],references:{features:[base.id],topology:edges},params:{radius}});
  const rounded=await build(JSON.parse(JSON.stringify(doc)));
  const copy=structuredClone(doc.parts[0]);
  copy.exactOperations=[{type:"fillet",amount:radius,targets:edges}];
  movePart(copy,5,0,0);
  const mirrored=mirrorProjectionPart(copy,"plane:right");
  const rebuilt=await exactBrepForPart(mirrored);
  t.after(()=>disposeBrep(rebuilt));
  const mirroredMesh=await shapeToMeshData(rebuilt,{deflection:.05,angle:.1});
  assert.ok(mirroredMesh.positions[0]<-3);
  const stl=await exportBinaryStl(rounded,"plate",{quality:"fine"});
  assert.ok(stl.byteLength>84);
});
