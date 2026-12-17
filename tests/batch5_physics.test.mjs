import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as THREE from "../vendor/three/three.module.js";
import { ctx } from "../js/physics/registry.js";
import { initNative, markDebrisBody } from "../js/physics/native.js";

const threeURL = new URL("../vendor/three/three.module.js", import.meta.url).href;
const hooks = registerHooks({ resolve(name, context, next) {
  return name === "three" ? { url: threeURL, shortCircuit: true } : next(name, context);
} });
const physics = await import("../js/physics.js");
const world = await import("../js/physics/world.js");
const effects = await import("../js/physics/vfx.js");
hooks.deregister();
await initNative();

function start(t) {
  world.initPhysics();
  world.togglePhysics(true);
  t.after(() => world.togglePhysics(false));
}

test("a frame without a Rapier substep advances the interpolated body", t => {
  start(t);
  const body = world.addPhysicsBody(new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5)), true);
  body.velocity.x = 1;
  const step = 1 / 120;
  ctx.world.step(step, 1.5 * step, 8);
  const x = body.interpolatedPosition.x;
  assert.ok(x > 0);
  ctx.world.step(step, 0.2 * step, 8);
  assert.ok(body.interpolatedPosition.x > x);
  assert.ok(body.interpolatedPosition.x < body.position.x);
});

test("cloth ticks alone and sleeping debris retires without other activity", t => {
  start(t);
  const parent = new THREE.Group();
  const cloth = physics.spawnHangingCloth(parent, { x: 0, y: 200, z: 0, width: 100, height: 100, cols: 4, rows: 5, nx: 0, nz: 1 });
  const hem = cloth.state.points.at(-1);
  const before = hem.y;
  physics.syncPhysicsToThree(16);
  assert.ok(hem.y < before);
  world.clearPhysics();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4));
  mesh.position.y = 100;
  const body = world.addPhysicsBody(mesh, true);
  markDebrisBody(body);
  body.sleep();
  assert.equal(world.isPhysicsBusy(), true);
  for (let i = 0; i < 200; i++) physics.syncPhysicsToThree(16);
  assert.equal(body.raw, null);
  assert.equal(world.isPhysicsBusy(), false);
});

test("particle material lives until the final particle expires or is cleared", () => {
  const parent = new THREE.Group();
  effects.spawnParticles(new THREE.Vector3(), 0xabc123, 2, parent);
  let disposed = 0;
  ctx.particles[0].mesh.material.addEventListener("dispose", () => disposed++);
  ctx.particles[0].life = 10;
  ctx.particles[1].life = 100;
  effects.stepParticles(0.02);
  assert.equal(disposed, 0);
  effects.clearParticles();
  assert.equal(disposed, 1);
  effects.spawnParticles(new THREE.Vector3(), 0xabcdef, 1, parent);
  ctx.particles[0].mesh.material.addEventListener("dispose", () => disposed++);
  effects.stepParticles(3);
  assert.equal(disposed, 2);
  assert.equal(parent.children.length, 0);
});

for (const clear of ["clearDebris", "clearPhysics"]) {
  test(clear + " removes far static shards and disposes only fracture geometry", t => {
    start(t);
    const scene = new THREE.Scene(), group = new THREE.Group();
    scene.add(group);
    const original = new THREE.Mesh(new THREE.BoxGeometry(100, 100, 100), new THREE.MeshBasicMaterial());
    group.add(original);
    world.addPhysicsBody(original, false);
    assert.equal(physics.hitAlongRay({ x: 0, y: 0, z: 200 }, { x: 0, y: 0, z: -1 }, scene,
      { radius: 0, stressBase: 1000, shards: 5 }), true);
    const shards = [...group.children].filter(mesh => mesh !== original && mesh.geometry !== ctx.particles[0]?.mesh.geometry);
    assert.ok(shards.length > 1);
    const disposals = [];
    original.material.addEventListener("dispose", () => assert.fail("shared material disposed"));
    for (const shard of shards) shard.geometry.addEventListener("dispose", () => disposals.push(shard));
    world[clear]();
    assert.deepEqual(new Set(disposals), new Set(shards));
    assert.ok(shards.every(s => !s.parent));
  });
}
