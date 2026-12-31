import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { openingCorners } from "../js/slab_openings.js";
import { polygonDifferenceArea } from "../js/polygon_area.js";
import { writeIFC, ifcGuid, stepString } from "../js/quant/ifc.js";
import { ifcModel } from "../js/quant/ifc_model.js";

const room = (w = 400, d = 300) => ({
  nodes: [[0, 0], [w, 0], [w, d], [0, d]].map(([x, z]) => ({ x, z })),
  walls: [0, 1, 2, 3].map((i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 20, height: 270 })),
  openings: [{ id: 9, wall: 1, type: "window", s: 200, width: 120, height: 100, sill: 90 },
    { id: 10, wall: 3, type: "door", s: 100, width: 90, height: 205, sill: 0 }],
  items: [{ id: 20, type: "table", x: 200, z: 150, w: 100, d: 60, h: 75, rot: 90 }],
  roomMeta: { "1,2,3,4": { name: "סלון 'ראשי'" } }, wallTypes: [], slabOpenings: [], floorTex: "wood",
});
const upstairs = { spatial: { ...room(), instances: [], rooms: {} } };
const state = { ...room(), workspace: { name: "Test", documentKey: "k", activeFloor: "a",
  floors: [{ id: "a", name: "Ground", elevation: 0, scene: {} }, { id: "b", name: "Upper", elevation: 300, scene: upstairs }] } };
const label = { floor: (s) => s.name, wall: (w) => "W" + w.id, opening: (o) => "O" + o.id, room: (r) => r.name || "Room",
  item: (i) => i.type, finish: (f) => f, wallFinish: (f) => f };

/* A small STEP reader: id -> { type, args } with nested lists. */
function parse(text) {
  const data = text.split("DATA;\n")[1].split("\nENDSEC;")[0];
  const entities = new Map();
  for (const line of data.split("\n")) {
    const m = /^#(\d+)=([A-Z0-9]+)\((.*)\);$/.exec(line);
    assert.ok(m, "bad line " + line);
    let i = 0;
    const src = m[3];
    const list = () => {
      const out = [];
      while (i < src.length && src[i] !== ")") {
        if (src[i] === ",") i++;
        else if (src[i] === "(") { i++; out.push(list()); i++; }
        else if (src[i] === "'") {
          let j = i + 1;
          while (src[j] !== "'" || src[j + 1] === "'") j += src[j] === "'" ? 2 : 1;
          out.push({ string: src.slice(i + 1, j) }); i = j + 1;
        } else {
          const token = /^[^,()]+/.exec(src.slice(i))[0]; i += token.length;
          if (src[i] === "(") { i++; out.push({ typed: token, args: list() }); i++; }
          else out.push(token);
        }
      }
      return out;
    };
    entities.set("#" + m[1], { type: m[2], args: list() });
  }
  return entities;
}
const refs = (value) => Array.isArray(value) ? value.flatMap(refs) : typeof value === "string" && value[0] === "#" ? [value] : [];
const ARITY = { IFCPROJECT: 9, IFCSITE: 14, IFCBUILDING: 12, IFCBUILDINGSTOREY: 10, IFCWALL: 9, IFCOPENINGELEMENT: 9, IFCDOOR: 13, IFCWINDOW: 13,
  IFCSLAB: 9, IFCSPACE: 11, IFCFURNISHINGELEMENT: 8, IFCRELVOIDSELEMENT: 6, IFCRELFILLSELEMENT: 6, IFCRELAGGREGATES: 6,
  IFCRELCONTAINEDINSPATIALSTRUCTURE: 6, IFCEXTRUDEDAREASOLID: 4, IFCLOCALPLACEMENT: 2, IFCAXIS2PLACEMENT3D: 3 };

const text = writeIFC(ifcModel(state, { label, itemSpan: () => ({ lo: 0, hi: 75 }), timestamp: 0 }));
const ifc = parse(text);

function exportScene(scene) {
  return writeIFC(ifcModel(scene, { label, itemSpan: () => ({ lo: 0, hi: 75 }), timestamp: 0 }));
}

function plan(points, edges, thickness = 10) {
  return {
    nodes: points.map(([x,z]) => ({x,z})),
    walls: edges.map(([a,b],i) => ({id:i+1,a,b,thickness,height:250})),
    roomMeta: {}, items: [], openings: [], slabOpenings: [],
  };
}

const ring = [[0,1],[1,2],[2,3],[3,0]];
const nested = () => plan(
  [[0,0],[810,0],[810,610],[0,610],[80,80],[730,80],[730,530],[80,530]],
  [...ring,...ring.map(pair => pair.map(i => i+4))]);

test("M94. IFC files without slab openings match the original writer byte for byte", () => {
  const l = plan([[0,0],[600,0],[600,200],[300,200],[300,400],[0,400]],
    [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0]]);
  const balcony = room();
  balcony.roomMeta["1,2,3,4"].roomType = "balcony";
  const hashes = [text,exportScene(l),exportScene(balcony)].map(file =>
    createHash("sha256").update(file).digest("hex"));
  assert.deepEqual(hashes, [
    "d909d5ae316e6c5e498d063b59a102e51ded7c89538f6e66808cefc36a2031eb",
    "35fceccf4863afab71a2cf57bafc1e0c63bf0a5d538dc909795c3e354126a56e",
    "35a16ec16c48723806dc94d34faaec2cff3800d40cc7233893493663d2000920",
  ]);
});

// Read the actual extrusions, accounting for all inner contours and all
// solids in the representation. Coordinates and heights are in metres.
function solids(file, type, entity) {
  const get = ref => file.get(ref).args;
  const area = ref => {
    const pts = get(ref)[0].map(p => get(p)[0].map(Number));
    assert.deepEqual(pts[0], pts.at(-1));
    return pts.slice(1).reduce((sum,[x,y],i) => sum + pts[i][0]*y - pts[i][1]*x,0)/2;
  };
  return [...file.values()].filter(e => e.type === type && (!entity || e === entity)).map(e => {
    const refs = get(get(e.args[6])[2][0])[3];
    let floor = 0, volume = 0;
    for (const ref of refs) {
      const [profile, , , depth] = get(ref);
      const [, , outer, holes = []] = get(profile);
      assert.ok(area(outer)>0);
      for (const hole of holes) assert.ok(area(hole)<0);
      const net = area(outer) + holes.reduce((s,h) => s + area(h),0);
      floor += net;
      volume += net * Number(depth);
    }
    return [floor,volume].map(n => +n.toFixed(6));
  }).sort((a,b) => a[0]-b[0]);
}

function spaceProperties(file, space = [...file].find(([,e]) => e.type === "IFCSPACE")[0]) {
  const props = {};
  for (const {type,args} of file.values()) {
    if (type !== "IFCRELDEFINESBYPROPERTIES" || !args[4].includes(space)) continue;
    const set = file.get(args[5]);
    for (const ref of set.args.at(-1)) {
      const {args} = file.get(ref);
      props[args[0].string] = set.type === "IFCELEMENTQUANTITY" ? Number(args[3]) : args[2];
    }
  }
  return props;
}

const enclosure = () => plan([[0,0],[400,0],[400,300],[0,300]],ring);
const opening = {id:30,x:200,z:150,w:100,d:100};

test("M106. Every space extrusion matches its own net floor area and volume", () => {
  const screen = enclosure();
  screen.nodes.push({x:100,z:100},{x:100,z:200});
  screen.walls.push({a:4,b:5,id:5,thickness:10,height:250});
  const spur = plan([[0,0],[200,0],[400,0],[400,300],[0,300],[200,160]],
    [[0,1],[1,2],[2,3],[3,4],[4,0],[1,5]]);
  const island = nested();
  island.nodes.push({x:40,z:100},{x:40,z:350});
  island.walls.push({a:8,b:9,id:9,thickness:16,height:250});
  const cases = [
    ["rectangle",enclosure(),1], ["screen",screen,1], ["spur",spur,1],
    ["overlap",{...screen,slabOpenings:[{...opening,x:100,rot:27}]},1],
    ["island",nested(),2], ["island and screen",island,2],
    ["crossing",{...island,slabOpenings:[{...opening,x:80,rot:32}]},2],
  ];
  for (const [name,scene,count] of cases) {
    const file = parse(exportScene(scene));
    const spaces = [...file].filter(([,e])=>e.type==="IFCSPACE");
    assert.equal(spaces.length,count,name);
    for (const [id,entity] of spaces) {
      const {NetFloorArea,Height,NetVolume} = spaceProperties(file,id);
      const [[area,volume]] = solids(file,"IFCSPACE",entity);
      assert.ok(Math.abs(area-NetFloorArea)<1e-5,name+" area "+area+" vs "+NetFloorArea);
      assert.ok(Math.abs(volume-NetVolume)<1e-5 && Math.abs(volume-NetFloorArea*Height)<1e-5,name);
    }
  }
});

test("M99. Estimates carry a property on the IFC space and no exact net area or volume", () => {
  for (const kind of ["railing","half","roomDivider"]) {
    const scene = enclosure();
    scene.walls[0].kind = kind;
    scene.slabOpenings = [opening];
    const props = spaceProperties(parse(exportScene(scene)));
    assert.equal(props.NetFloorArea,undefined,kind);
    assert.equal(props.NetVolume,undefined,kind);
    assert.equal(props.Height,2.5);
    assert.deepEqual(props.FloorAreaAndVolumeEstimated,{typed:"IFCBOOLEAN",args:[".T."]});
  }
});

test("M100. Enclosed openings cut the space and keep their separate slab relationships", () => {
  const stair = room();
  stair.slabOpenings = [{id:31,x:150,z:140,w:80,d:60,rot:30}];
  const single = {...enclosure(),slabOpenings:[opening]};
  const pair = {...enclosure(),slabOpenings:[opening,{id:32,x:70,z:60,w:60,d:40}]};
  // A notch in the space can still be strictly inside the structural slab.
  const notch = {...enclosure(),slabOpenings:[{...opening,x:55}]};
  for (const scene of [single,stair,pair,notch]) {
    const file = parse(exportScene(scene));
    const {NetFloorArea,NetVolume,Height,FloorAreaAndVolumeEstimated} = spaceProperties(file);
    assert.equal(FloorAreaAndVolumeEstimated,undefined);
    if (scene === single) assert.deepEqual([NetFloorArea,NetVolume],[10.31,25.775]);
    const [[area,volume]] = solids(file,"IFCSPACE");
    assert.ok(Math.abs(area-NetFloorArea)<0.00001,`${area} vs ${NetFloorArea}`);
    assert.ok(Math.abs(volume-NetVolume)<0.00001 && Math.abs(volume-NetFloorArea*Height)<0.00001);
    const cuts = [...file.values()].filter(e => e.type === "IFCRELVOIDSELEMENT" && file.get(e.args[4]).type === "IFCSLAB");
    assert.equal(cuts.length,scene.slabOpenings.length);
    for (const cut of cuts) assert.equal(file.get(cut.args[5]).type,"IFCOPENINGELEMENT");
  }
});

test("M100. The space subtracts wall bodies and slab cuts as a union", () => {
  const scene = enclosure();
  scene.nodes.push({x:80,z:50},{x:80,z:150});
  scene.walls.push({a:4,b:5,id:15,thickness:10,height:250});
  for (const [x,expected] of [[200,10.21],[80,10.26]]) {
    scene.slabOpenings = [{...opening,x}];
    const file = parse(exportScene(scene));
    const {NetFloorArea,NetVolume,Height} = spaceProperties(file);
    assert.equal(NetFloorArea,expected);
    assert.equal(NetVolume,+(expected*Height).toFixed(6));
    assert.deepEqual(solids(file,"IFCSPACE"),[[NetFloorArea,NetVolume]]);
  }
});

test("M100. A stored opening narrower than the drawing minimum keeps its exact dimensions", () => {
  const scene = {...enclosure(),slabOpenings:[{...opening,w:30,d:50}]};
  const file = parse(exportScene(scene));
  assert.equal(spaceProperties(file).NetFloorArea,11.16);
  assert.deepEqual(solids(file,"IFCSPACE"),[[11.16,27.9]]);
  assert.deepEqual(solids(file,"IFCOPENINGELEMENT"),[[0.15,0.0255]]);
  assert.equal(scene.slabOpenings[0].w,30);
});

test("M94. The island removes its outside faces from the space and its axes from the slab", () => {
  const file = parse(exportScene(nested()));
  assert.deepEqual(solids(file,"IFCSPACE"), [[17.64,44.1],[28.16,70.4]]);
  assert.deepEqual(solids(file,"IFCSLAB"), [[20.16,3.024],[29.25,4.3875]]);
  assert.equal([...file.values()].filter(e => e.type === "IFCARBITRARYPROFILEDEFWITHVOIDS").length,2);
});

test("M94. A crossing opening removes only the part on each side of a partition", () => {
  const scene = plan([[0,0],[300,0],[600,0],[600,400],[300,400],[0,400]],
    [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[1,4]],20);
  scene.slabOpenings = [{id:20,x:280,z:200,w:200,d:100}];
  const file = parse(exportScene(scene));
  assert.deepEqual(solids(file,"IFCSPACE"), [[9.54,23.85],[9.94,24.85]]);
  assert.deepEqual(solids(file,"IFCSLAB"), [[10.8,1.62],[11.2,1.68]]);
});

test("M94. Rotated and overlapping cuts across an island agree with the space quantities", () => {
  const scene = nested();
  scene.slabOpenings = [{id:21,x:75,z:300,w:150,d:110,rot:31}, {id:22,x:110,z:300,w:90,d:90}];
  const file = parse(exportScene(scene));
  const quantities = type => [...file.values()].filter(e => e.type === type).map(e => Number(e.args[3]));
  const areas = quantities("IFCQUANTITYAREA"), volumes = quantities("IFCQUANTITYVOLUME");
  assert.deepEqual(solids(file,"IFCSPACE"), areas.map((a,i) => [a,volumes[i]]));
  const slabs = solids(file,"IFCSLAB");
  assert.ok(slabs[0][0]<20.16 && slabs[1][0]<29.25);
  const outline = scene.nodes.slice(0,4);
  const expected = polygonDifferenceArea([outline],scene.slabOpenings.map(openingCorners))/10000;
  assert.ok(Math.abs(slabs[0][0]+slabs[1][0]-expected) < 1e-6);
});

test("M94. Openings touching a boundary form notches, not invalid touching profiles", () => {
  const scene = nested();
  scene.slabOpenings = [{id:23,x:130,z:300,w:100,d:100}];
  const file = parse(exportScene(scene));
  assert.deepEqual(solids(file,"IFCSLAB"), [[20.16,3.024],[28.25,4.2375]]);
  assert.ok([...file.values()].filter(e => e.type === "IFCSLAB").some(e => {
    const shape = file.get(e.args[6]).args[2][0];
    return file.get(shape).args[3].length > 1;
  }));
});
const of = (type) => [...ifc].filter(([, e]) => e.type === type);
const name = (e) => e.args[2].string;
/* Bounding box in metres of an element's extrusion, storey-local. */
function box(element) {
  const shape = ifc.get(element.args[6]);
  const solid = ifc.get(ifc.get(shape.args[2][0]).args[3][0]);
  const curve = ifc.get(ifc.get(solid.args[0]).args[2]);
  const pts = curve.args[0].map((r) => ifc.get(r).args[0].map(Number));
  const z = Number(ifc.get(ifc.get(solid.args[1]).args[0]).args[0][2]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), z, z + Number(solid.args[3])].map((v) => Math.round(v * 1000) / 1000);
}

test("IFC is well-formed STEP: every reference resolves, arities and GUIDs are valid", () => {
  assert.match(text, /^ISO-10303-21;\nHEADER;[\s\S]*FILE_SCHEMA\(\('IFC4'\)\);[\s\S]*END-ISO-10303-21;\n$/);
  for (const [id, e] of ifc) {
    for (const r of refs(e.args)) assert.ok(ifc.has(r), `${id} points at missing ${r}`);
    if (ARITY[e.type]) assert.equal(e.args.length, ARITY[e.type], e.type);
  }
  const guids = [...ifc.values()].filter((e) => e.args[0]?.string?.length === 22).map((e) => e.args[0].string);
  assert.equal(new Set(guids).size, guids.length);
  for (const g of guids) assert.match(g, /^[0-3][0-9A-Za-z_$]{21}$/);
  assert.equal(ifcGuid("x"), ifcGuid("x"));
  assert.equal(stepString("a'ב"), "'a''\\X2\\05D1\\X0\\'");
});

test("IFC geometry is in metres at the plan's coordinates, on both storeys", () => {
  assert.equal(of("IFCBUILDINGSTOREY").length, 2);
  assert.deepEqual(of("IFCBUILDINGSTOREY").map(([, e]) => Number(e.args[9])), [0, 3]);
  assert.equal(of("IFCWALL").length, 8);
  // the top wall runs along plan z=0, 20 cm thick, mitred out to the corners
  assert.deepEqual(box(of("IFCWALL").find(([, e]) => name(e) === "W1")[1]), [-0.1, 4.1, -0.1, 0.1, 0, 2.7]);
  const window = of("IFCWINDOW")[0][1];
  assert.deepEqual(box(window), [1.4, 2.6, -0.02, 0.02, 0.9, 1.9]);
  assert.deepEqual([Number(window.args[8]), Number(window.args[9])], [1, 1.2]);
  assert.equal(of("IFCDOOR").length, 2);
  assert.equal(of("IFCRELVOIDSELEMENT").length, 4);
  assert.equal(of("IFCRELFILLSELEMENT").length, 4);
  // the table is turned a quarter: 0.6 across x, 1.0 across y, at y = -1.5
  assert.deepEqual(box(of("IFCFURNISHINGELEMENT")[0][1]), [1.7, 2.3, -2, -1, 0, 0.75]);
  const space = of("IFCSPACE")[0][1];
  assert.deepEqual(box(space), [0.1, 3.9, -2.9, -0.1, 0, 2.7]);
  const areas = of("IFCQUANTITYAREA").map(([, e]) => Number(e.args[3]));
  assert.deepEqual(areas, [10.64, 10.64]);
  assert.equal(of("IFCSLAB").length, 2);
});

test("a sloped wall keeps its slope: the elevation extruded across the thickness", () => {
  const sloped = { ...room(), openings: [], items: [] };
  sloped.walls = sloped.walls.map((wall) => wall.id === 2 ? { ...wall, profile: { top: [{ s: 0, height: 270 }, { s: 300, height: 120 }] } } : wall);
  const file = parse(writeIFC(ifcModel({ ...sloped, workspace: { documentKey: "k" } }, { label, itemSpan: () => ({ lo: 0, hi: 0 }), timestamp: 0 })));
  const nums = (ref) => file.get(ref).args[0].map(Number);
  const wall = [...file.values()].find((e) => e.type === "IFCWALL" && name(e) === "W2");
  const solid = file.get(file.get(file.get(wall.args[6]).args[2][0]).args[3][0]);
  const [location, normal, along] = file.get(solid.args[1]).args.map(nums);
  const polyline = file.get(file.get(solid.args[0]).args[2]).args[0];
  const world = polyline.map(nums).map(([s, y]) => ({ x: location[0] + along[0] * s, y: location[1] + along[1] * s, z: location[2] + y }));
  // wall 2 runs from (400, 0) to (400, 300) on the plan: IFC y goes 0 -> -3 m
  const heightAt = (end) => Math.max(...world.filter((p) => Math.abs(p.y - end) < 1e-6).map((p) => p.z));
  assert.equal(heightAt(0), 2.7);
  assert.equal(heightAt(-3), 1.2);
  assert.equal(Number(solid.args[3]), 0.2);
  // across the thickness: 3.9 m to 4.1 m
  assert.deepEqual([location[0], location[0] + normal[0] * 0.2].map((v) => +v.toFixed(3)).sort(), [3.9, 4.1]);
});
