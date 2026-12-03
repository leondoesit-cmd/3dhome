import assert from "node:assert/strict";
import test from "node:test";
import { booleanBrep, disposeBrep, extractBrepTopology, makeBrepLoft, makeBrepSweep, shapeMassProperties, shapeToMeshData, shellBrep } from "../js/cad_kernel.js";

const ring = (x, z) => Array.from({ length: 12 }, (_, i) => ({
  x: x + Math.cos(i * Math.PI / 6), y: Math.sin(i * Math.PI / 6), z,
}));

test("a ruled loft preserves all twelve explicitly drawn sides and measures 9.00000 cm³", async () => {
  const sections = [ring(0,0), ring(0,3)];
  const sectionSegments = sections.map(points => points.map((from, i) => ({
    type:"line", from, to:points[(i + 1) % points.length],
  })));
  const body = await makeBrepLoft({ sections, sectionSegments, ruled:true });
  try {
    assert.equal((await shapeMassProperties(body)).volume.toFixed(5), "9.00000");
    extractBrepTopology(body);
    assert.equal(body.topology.filter(t => t.kind === "face" && t.descriptor.surface === "plane").length, 14);
  } finally { disposeBrep(body); }
});

test("offset typed circles keep both caps on their original sketch planes", async () => {
  for (const sampled of [true, false]) {
    const sections = [0, 3].map(z => ({
      points:sampled ? ring(z,z) : [],
      segments:[{ type:"circle", center:{x:z,y:0,z}, radius:1, ...(!sampled && {normal:{x:0,y:0,z:1}}) }],
    }));
    const body = await makeBrepLoft({sections,ruled:true});
    try {
      const { volume, bounds } = await shapeMassProperties(body);
      assert.ok(Math.abs(volume - 3*Math.PI) < 1e-5);
      assert.ok(Math.abs(bounds.min.z) < 1e-5 && Math.abs(bounds.max.z-3) < 1e-5);
    } finally { disposeBrep(body); }
  }
});

test("two-point twisted sweep places stations along the span and rotates its end cap", async () => {
  const profile = [[-2,-.3],[2,-.3],[2,.3],[-2,.3]].map(([x,y])=>({x,y,z:0}));
  const body = await makeBrepSweep({profile, path:[{x:0,y:0,z:0},{x:0,y:0,z:10}], twistAngle:90});
  try {
    extractBrepTopology(body);
    const caps = body.topology.filter(t => t.kind === "face" && t.descriptor.surface === "plane")
      .map(t => t.descriptor).sort((a,b) => a.origin.z-b.origin.z);
    assert.equal(caps.length,2);
    assert.ok(Math.abs(caps[0].origin.z)<1e-6 && Math.abs(caps[1].origin.z-10)<1e-6);
    assert.ok(Math.abs(caps[1].bounds.max.y-2)<1e-5 && Math.abs(caps[1].bounds.max.x-.3)<1e-5);
    assert.ok((await shapeMassProperties(body)).volume > 0);
  } finally { disposeBrep(body); }
});

test("shell releases every copied native handle if remapping a picked face fails", async () => {
  const deleted = [], selected = {IsSame: other => other === selected};
  const handle = id => ({delete: () => deleted.push(id)});
  const oc = {
    TopAbs_ShapeEnum:{TopAbs_COMPOUND:"compound",TopAbs_COMPSOLID:"compsolid"},
    BRepBuilderAPI_Copy_2: class {
      Shape() { return handle("shape"); }
      ModifiedShape() { return handle("modified"); }
      delete() { deleted.push("copier"); }
    },
    TopoDS:{Face_1: () => { throw Error("remap failed"); }},
  };
  const body = { oc, shape:{ShapeType: () => "solid"}, subshapes:new Map([["cap",{kind:"face",shape:selected}]]) };
  await assert.rejects(shellBrep(body,.1,{faces:["cap"]}), /remap failed/);
  assert.deepEqual(deleted.sort(), ["copier","modified","shape"]);
});

test("boolean volume rejection releases the new shape and preserves both operands", async () => {
  const disposed = [];
  const shape = (id, volume) => ({volume,delete: () => disposed.push(id)});
  class List { Append_1() {} delete() {} }
  class Fuse {
    SetArguments() {} SetTools() {} SetNonDestructive() {} Build() {} delete() {}
    Shape() { return shape("rejected",1); }
  }
  const oc = {
    Message_ProgressRange_1:List, TopTools_ListOfShape_1:List, BRepAlgoAPI_Fuse_1:Fuse,
    GProp_GProps_1:class { Mass() { return this.volume; } delete() {} },
    BRepGProp:{VolumeProperties_1: (body, props) => { props.volume = body.volume; }},
  };
  await assert.rejects(booleanBrep("union",{oc,shape:shape("left",10)},{oc,shape:shape("right",3)}),/lost material/);
  assert.deepEqual(disposed,["rejected"]);
});

test("meshing releases a null triangulation before rejecting an empty shape", async () => {
  const disposed = [];
  const handle = id => ({delete: () => disposed.push(id)});
  const oc = {
    TopAbs_ShapeEnum:{},
    TopExp_Explorer_2:class {
      More() { return !this.done; } Next() { this.done = true; }
      Current() { return handle("current"); } delete() { disposed.push("explorer"); }
    },
    BRepMesh_IncrementalMesh_2:class { delete() { disposed.push("mesher"); } },
    TopLoc_Location_1:class { delete() { disposed.push("location"); } },
    TopoDS:{Face_1: () => handle("face")},
    BRep_Tool:{Triangulation: () => ({...handle("triangulation"), IsNull: () => true})},
  };
  await assert.rejects(shapeToMeshData({oc,shape:{}}), /empty mesh/);
  assert.deepEqual(disposed.sort(), ["current","explorer","face","location","mesher","triangulation"]);
});
