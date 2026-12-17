import * as THREE from "three";
import { ctx } from "./registry.js";

const sharedGeom = new THREE.BoxGeometry(2, 2, 2);

export function spawnParticles(position, color, count, container) {
  if (!(count > 0)) return;
  const mat = new THREE.MeshBasicMaterial({ color: color });
  const burst = { remaining: 0, material: mat };
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(sharedGeom, mat);
    mesh.position.copy(position);
    mesh.position.x += (Math.random() - 0.5) * 10;
    mesh.position.y += (Math.random() - 0.5) * 10;
    mesh.position.z += (Math.random() - 0.5) * 10;
    if (container) {
      mesh.updateMatrixWorld(true);
      container.attach(mesh);
      mesh.updateMatrixWorld(true);
    }
    burst.remaining++;
    ctx.particles.push({
      mesh: mesh,
      burst,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 500,
        Math.random() * 500,
        (Math.random() - 0.5) * 500,
      ),
      life: 1000 + Math.random() * 1000,
    });
  }
}

function releaseParticle(p) {
  if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
  if (--p.burst.remaining === 0) p.burst.material.dispose();
}

export function stepParticles(dt) {
  for (let i = ctx.particles.length - 1; i >= 0; i--) {
    const p = ctx.particles[i];
    p.life -= dt * 1000;
    if (p.life <= 0) {
      releaseParticle(p);
      ctx.particles.splice(i, 1);
    } else {
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.velocity.y -= 981 * dt;
      p.mesh.scale.multiplyScalar(Math.exp(-1.212 * dt));
    }
  }
}

export function clearParticles() {
  ctx.particles.forEach(releaseParticle);
  ctx.particles = [];
}
