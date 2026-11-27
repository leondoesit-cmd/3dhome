import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../vendor/three/three.module.js";
import * as Col2D from "../js/col2d.js";
import * as rules from "../js/zombies_rules.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function bind(module, names, deps) {
  const src = moduleSource(module);
  const code = names.map(name => sourceFunctionText(src, name)).join("\n");
  return Function(...Object.keys(deps), code + "\nreturn {" + names.join(",") + "}")(...Object.values(deps));
}
const world = "js/zombies_world.js";
const noop = () => {};

test("lethal acid enters the normal death state and emits finite particle data", () => {
  const Z = { active: true, p: { x: 0, y: 0, z: 0, hp: 1 }, stats: { best: 1 }, wave: { n: 2 } };
  const clouds = [{ x: 0, y: 0, z: 0, life: 2, maxLife: 2, maxR: 60 }];
  const args = [];
  let deaths = 0;
  const hooks = bind("js/zombies_game.js", ["playerDeath"], { Z, hudDirty: noop, unlockPointer: noop, sndStinger: () => deaths++ });
  const { stepAcidClouds } = bind(world, ["stepAcidClouds"], {
    Z, hooks, ACID_CLOUDS: clouds, rnd: () => 0, rr: (a, b) => (a + b) / 2, spawnFirePart: (...p) => args.push(p),
  });
  stepAcidClouds(0.2);
  stepAcidClouds(0.2);
  assert.equal(deaths, 1);
  assert.equal(Z.p.dead, true);
  assert.equal(Z.p.hp, 0);
  assert.equal(Z.stats.best, 2);
  assert.equal(args[0].length, 9);
  assert.ok(args[0].every(Number.isFinite));
  assert.ok(args[0][7] > 0);
});

test("an unmatched door stays open and a previously matched door retains its pivot", () => {
  const scene = new THREE.Scene(), Z = {};
  const pivot = new THREE.Mesh(new THREE.BoxGeometry(50, 100, 5));
  pivot.position.x = 100;
  scene.add(pivot);
  scene.doors = [pivot];
  const openings = [100, 300].map(s => ({ type: "door", wall: 1, width: 80, s }));
  const { buildCol } = bind(world, ["buildCol"], {
    THREE, Z, Col2D, S: { walls: [{ id: 1, thickness: 10 }], openings },
    getMainScene: () => scene, hiddenSets: () => ({ walls: {} }),
    floorOpenings: () => openings, wallGeom: () => ({ a: { x: 0, z: 0 }, ux: 1, uz: 0, L: 400 }),
    clamp: (v, l, h) => Math.min(Math.max(v, l), h), runtimeCollisionRects: () => [], getDynGroup: () => null,
    _colBox3: new THREE.Box3(), _colVec3: new THREE.Vector3(),
  });
  buildCol();
  assert.deepEqual(Z.col.doorSegs.map(e => e.pivot), [pivot]);
  assert.ok(Z.col.segs.every(e => e.ax > 300 || e.bx < 300));
});

test("fabric damage is local to the struck garment and its material is released on removal", () => {
  const base = new THREE.MeshStandardMaterial({ color: 0x667788 });
  const mesh = () => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(), base);
    m.userData.clothLayer = "shirt";
    return m;
  };
  const zed = () => {
    const root = new THREE.Group(), shirt = { mat: base };
    const meshes = [mesh(), mesh()];
    root.add(...meshes);
    return { root, y: 0, rig: { clothes: { layers: { shirt }, meshes } } };
  };
  const a = zed(), b = zed(), Z = { grp: new THREE.Group(), zeds: [a, b] };
  const { damageSurface, removeZed } = bind(world, ["damageSurface", "removeZed"], { Z, hitAnchor: () => null, ownsGeo: () => false });
  damageSurface(a, 20, { y: 64 }, null, "body", false);
  const damaged = a.rig.clothes.layers.shirt.mat;
  assert.notEqual(damaged, base);
  assert.notEqual(damaged.color.getHex(), base.color.getHex());
  assert.ok(a.rig.clothes.meshes.every(m => m.material === damaged));
  assert.ok(b.rig.clothes.meshes.every(m => m.material === base));
  let released = 0;
  damaged.addEventListener("dispose", () => released++);
  base.addEventListener("dispose", () => assert.fail("shared garment released"));
  damageSurface(a, 20, { y: 64 }, null, "body", false);
  removeZed(a);
  assert.equal(released, 1);
});

test("navigation keeps the active field through a sliced rebuild and skips stationary updates", () => {
  const nav = {}, col = () => ({ segs: [], rects: [], doorSegs: [] });
  const Z = { col: col(), p: { x: 100, z: 100 } };
  let clock = 0, flows = 0;
  const { stepNav, navReady, resetNav } = bind(world, ["stepNav", "navReady", "resetNav"], {
    Z, nav, Col2D, NAV_SPACING: 40, NAV_MARGIN: 0, NAV_MAX_CELLS: 40000, navGrid: rules.navGrid,
    navFillRows: rules.navFillRows, navBlocked: () => false, linkPortals: noop,
    navFlow: (...args) => { flows++; return rules.navFlow(...args); },
    interiorBounds: () => ({ minx: 0, minz: 0, maxx: 600, maxz: 600 }),
    performance: { now: () => clock += 3 },
  });
  for (let i = 0; i < 20; i++) stepNav(1);
  assert.ok(navReady());
  assert.equal(flows, 1);
  const first = nav.grid;
  Z.col = col();
  stepNav(1);
  assert.equal(nav.grid, first);
  assert.ok(navReady());
  for (let i = 0; i < 20; i++) stepNav(1);
  assert.notEqual(nav.grid, first);
  assert.equal(flows, 2);
  Z.col = col();
  stepNav(1);
  resetNav();
  assert.equal(nav.next, null);
});

test("evicted Drive tiles dispose late imagery and keep the current tile intact", () => {
  const groundTiles = new Map(), callbacks = [];
  let tx = 0;
  const D = { scene: new THREE.Scene(), running: true };
  const { syncTiles } = bind("js/drive_world.js", ["syncTiles"], {
    THREE, D, groundTiles, Z: 12, tileColors: new Map(), texLoader: { load: (_, cb) => callbacks.push(cb) },
    focusPos: () => ({ x: tx, z: 0 }), mToLL: (x, z) => ({ lat: x, lon: z }), llToTile: lat => ({ tx: lat, ty: 0 }),
    tileNW: (x, z) => ({ lat: x, lon: z }), llToM: (lat, lon) => ({ x: lat, z: lon }), elevIsReady: () => false,
  });
  syncTiles();
  const old = groundTiles.get("-4_-4"), completeOld = callbacks[0];
  tx = 20;
  syncTiles();
  tx = 0;
  syncTiles();
  const tex = new THREE.Texture();
  let disposed = 0;
  tex.addEventListener("dispose", () => disposed++);
  completeOld(tex);
  assert.equal(disposed, 1);
  assert.equal(old.material.map, null);
  assert.equal(groundTiles.get("-4_-4").material.map, null);
});

test("Drive disposes private scenery, figure and lamp resources while preserving cached assets", () => {
  const D = { scene: new THREE.Scene(), ses: { ghosts: {}, peers: {} }, bldGroup: new THREE.Group(), roadGroup: new THREE.Group(), bldRegistry: [] };
  const bldMats = [];
  const { clearDriveScenery } = bind("js/drive_world.js", ["clearDriveScenery"], { D, bldMats });
  const { dropGhost, buildFigure } = bind("js/drive_mp.js", ["dropGhost", "buildFigure", "disposeDriveProp"], { D, THREE });
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const sharedRoad = mesh(), privateRoad = mesh(), building = mesh(), photo = mesh();
  photo.material.map = new THREE.Texture();
  D.bldGroup.add(building, photo);
  D.bldRegistry.push({ mesh: photo, sv: true });
  bldMats.push(building.material, photo.material);
  privateRoad.userData.ownedRoadGeometry = true;
  D.roadGroup.add(privateRoad, sharedRoad);
  const g = { root: new THREE.Group(), mesh: mesh(), foot: buildFigure(0), tag: new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.Texture() })) };
  g.mesh.userData.ownMats = [new THREE.MeshBasicMaterial()];
  D.ses.ghosts.a = g;
  let disposed = 0;
  const owned = [building.geometry, photo.geometry, photo.material, photo.material.map, privateRoad.geometry,
    g.tag.material, g.tag.material.map, ...g.mesh.userData.ownMats, ...g.foot.children.flatMap(m => [m.geometry, m.material])];
  for (const r of owned) r.addEventListener("dispose", () => disposed++);
  for (const r of [sharedRoad.geometry, building.material, privateRoad.material, g.mesh.geometry, g.mesh.material]) {
    r.addEventListener("dispose", () => assert.fail("shared asset disposed"));
  }
  clearDriveScenery();
  dropGhost("a");
  assert.equal(disposed, owned.length);
  assert.deepEqual(bldMats, [building.material]);
  assert.equal(D.ses.ghosts.a, undefined);
});

test("Drive point queries find footprints across cell boundaries and in oversized footprints", () => {
  const D = { bldPolys: new Map(), largeBuildings: [] };
  const { indexBuilding, insideBuilding } = bind("js/drive_world.js", ["indexBuilding", "insideFootprints", "insideBuilding"], { D, BUILDING_CELL: 100 });
  for (const [minx, minz, maxx, maxz] of [[-110, -110, 110, 110], [500, 500, 5000, 5000]]) {
    const poly = [{ x: minx, z: minz }, { x: minx, z: maxz }, { x: maxx, z: minz }];
    indexBuilding({ minx, minz, maxx, maxz, poly });
  }
  assert.ok(insideBuilding(-108, 2));
  assert.ok(insideBuilding(800, 600));
  assert.equal(insideBuilding(90, 90), false);
  assert.equal(insideBuilding(300, 300), false);
});
