// Project each box corner onto the camera axes. Its depth is the orbit
// radius minus its displacement toward the camera.
export function frameDistance({ w, d, height, targetY, theta, phi, fov, aspect, minimum }) {
  const tan = Math.tan(fov * Math.PI / 360);
  const ct = Math.cos(theta), st = Math.sin(theta), cp = Math.cos(phi), sp = Math.sin(phi);
  let distance = minimum;
  for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) {
    const radial = x * ct + z * st, right = x * st - z * ct;
    for (const y of [-targetY, height - targetY]) {
      const up = y * sp - radial * cp, toward = radial * sp + y * cp;
      distance = Math.max(distance, toward + 1.04 * Math.max(Math.abs(right) / aspect, Math.abs(up)) / tan);
    }
  }
  return distance;
}
