/* Catalogue luminaire photometry in centimetres. Flux divided by pi * area
   gives radiance in the renderer's material-emission units. */
import { pointFlux, spotFlux } from "./room_bounce.js";
import { bulbCount, trackBeamAngle } from "./item_adjustments.js";
import { lampWhite } from "./color_temperature.js";

// Single-pass design values. Intercepted light is redistributed through the
// openings in proportion to solid angle.
const OPTICS = {
  linen: { transmit: 0.28, reflect: 0.42 },
  metal: { transmit: 0, reflect: 0.78 },
  darkMetal: { transmit: 0, reflect: 0.20 },
  opal: { transmit: 0.78 }, opalCap: { transmit: 0.78 },
};

// A cabinet or hood with an integral task light keeps its furniture plan
// symbol and placement rules. Both descriptors drive the same luminaire.
export function fixtureLamp(entry) {
  return entry?.lamp || entry?.taskLamp;
}

export function apertureProfile(radius, depth, sourceRadius) {
  const d = Math.max(0.1, depth);
  const inner = Math.atan2(Math.max(0, radius - sourceRadius), d);
  const outer = Math.atan2(radius + sourceRadius, d);
  return { angle: outer, penumbra: 1 - inner / outer,
    fraction: (1 - Math.cos(Math.atan2(radius, d))) / 2,
    // Move the effective apex just far enough toward the opening for the
    // marginal ray to clear the rim. Its shadow cannot cut off the penumbra.
    shift: d - radius / Math.tan(outer) };
}

// Measure the built meshes, including scaled bulb ellipsoids and rotated
// domes. The triangle integral excludes the fictitious caps on open linen.
function lampGeometry(mesh, THREE) {
  const g = mesh.geometry, p = g.attributes.position, index = g.index;
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = a.clone(), c = a.clone();
  mesh.updateMatrix();
  const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion);
  let faceArea = 0, area = 0, lo = Infinity, hi = -Infinity, rb = 0, rt = 0;
  function vertex(i, dst) { return dst.fromBufferAttribute(p, i).applyMatrix4(mesh.matrix); }
  for (let i = 0; i < p.count; i++) {
    vertex(i, v);
    const radius = Math.hypot(v.x - mesh.position.x, v.z - mesh.position.z);
    if (v.y < lo - 0.001) { lo = v.y; rb = 0; }
    if (v.y > hi + 0.001) { hi = v.y; rt = 0; }
    if (v.y <= lo + 0.001) rb = Math.max(rb, radius);
    if (v.y >= hi - 0.001) rt = Math.max(rt, radius);
  }
  for (let i = 0, n = index ? index.count : p.count; i + 2 < n; i += 3) {
    vertex(index ? index.getX(i) : i, a);
    vertex(index ? index.getX(i + 1) : i + 1, b);
    vertex(index ? index.getX(i + 2) : i + 2, c);
    const normal = b.sub(a).cross(c.sub(a));
    area += normal.length() / 2;
    // A backed LED lens radiates from its front face. Project the closed
    // lens along its mounting axis; the opposite face covers the same area.
    faceArea += Math.abs(normal.dot(axis)) / 4;
  }
  return { area: Math.max(0.1, area), faceArea: Math.max(0.1, faceArea), lo, hi, rb, rt };
}

function lampComponent(position, fraction, radius, sign, angle, penumbra, pitch = 0) {
  return { position: position.clone(), fraction, radius, sign, angle, penumbra, pitch };
}

function shadeComponents(shade, panel, bulb, THREE, emit) {
  const kind = shade.material.userData.lampShade, optics = OPTICS[kind];
  const g = lampGeometry(shade, THREE), p = bulb.position, parts = [];
  if (kind.startsWith("opal")) {
    const cap = kind === "opalCap", centre = p.clone();
    centre.y = cap ? g.lo - 0.3 : (g.hi + g.lo) / 2;
    // Closed globe radiates in all directions. A backed dome emits into
    // the lower hemisphere; a full-width smooth cone approximates its cosine.
    parts.push(lampComponent(centre, optics.transmit, Math.sqrt(g.area / (4 * Math.PI)),
      cap ? -1 : 0, Math.PI / 2, 1));
    emit(shade, optics.transmit, g.area);
    return parts;
  }
  const radius = Math.sqrt(lampGeometry(bulb, THREE).area / (4 * Math.PI));
  const openings = [{ sign: -1, r: g.rb, d: p.y - g.lo }];
  if (kind === "linen") openings.push({ sign: 1, r: g.rt, d: g.hi - p.y });
  let open = 0;
  for (const edge of openings) {
    const a = apertureProfile(edge.r, edge.d, radius);
    const part = lampComponent(p, a.fraction, radius, edge.sign, a.angle, a.penumbra);
    part.position.y += edge.sign * a.shift;
    open += a.fraction;
    parts.push(part);
  }
  const struck = 1 - open;
  for (const part of parts) part.fraction *= 1 + struck * optics.reflect / open;
  if (panel) {
    // A drum pendant has an additional opal disk across its lower mouth.
    // The outward face scatters the lower opening flux over a hemisphere.
    const lower = parts[0], disk = lampGeometry(panel, THREE);
    lower.fraction *= OPTICS.opal.transmit;
    lower.position.y = disk.lo - 0.1;
    lower.angle = Math.PI / 2;
    lower.penumbra = 1;
    lower.radius = disk.rb;
    emit(panel, lower.fraction, Math.PI * disk.rb ** 2);
  }
  if (optics.transmit) {
    const centre = p.clone(); centre.y = (g.lo + g.hi) / 2;
    const halo = lampComponent(centre, struck * optics.transmit, (g.rb + g.rt) / 2, 0);
    halo.diffuseShade = true;
    parts.push(halo);
    emit(shade, halo.fraction, g.area);
  }
  return parts;
}

export function fixtureOptics(group, it, THREE, lamp) {
  const bulbs = group.children.filter(o => o.material?.userData.glow);
  const shade = group.children.find(o => o.material?.userData.lampShade);
  const panel = group.children.find(o => o.material?.userData.lampShade === "opalPanel");
  const surfaces = [];
  function emit(mesh, fraction, area, bulbIndex = 0) { surfaces.push({ material: mesh.material, fraction, area, bulbIndex }); }
  const parts = [];
  const track = it.type === "trackLight", individual = bulbCount(it.type) > 1;
  for (const [index, bulb] of bulbs.entries()) {
    const bulbIndex = individual ? index : 0;
    const g = lampGeometry(bulb, THREE);
    if (track) {
      const direction = new THREE.Vector3(0, -1, 0).applyQuaternion(bulb.quaternion);
      const p = bulb.position.clone().addScaledVector(direction, 0.2);
      const part = lampComponent(p, 1 / bulbs.length, Math.sqrt(g.faceArea / Math.PI),
        -1, trackBeamAngle(it, index) * Math.PI / 360, 0.5);
      parts.push({ ...part, direction, bulbIndex });
      emit(bulb, 1 / bulbs.length, g.faceArea, bulbIndex);
      continue;
    }
    if (shade) {
      if (shade !== bulb) emit(bulb, 1 / bulbs.length, g.area);
      continue;
    }
    const angle = Math.max(0.01, Math.min(Math.PI / 2, (it.cone ?? 45) * Math.PI / 180));
    const strip = it.type === "lightStrip" || it.type === "upper";
    const downward = ["aquarium", "hood", "upper", "led_grow_light"].includes(it.type);
    const lens = strip || downward;
    emit(bulb, 1 / bulbs.length, lens ? g.faceArea : g.area, bulbIndex);
    const sign = it.spot || downward ? -1 : strip ? 1 : 0;
    const count = strip ? Math.max(1, Math.min(12, Math.ceil(it.w / 30))) : 1;
    for (let i = 0; i < count; i++) {
      const p = bulb.position.clone();
      if (strip) p.x += it.w * ((i + 0.5) / count - 0.5);
      if (downward || strip) p.y = sign > 0 ? g.hi + 0.1 : g.lo - 0.1;
      const part = lampComponent(p, 1 / (count * bulbs.length), Math.sqrt((lens ? g.faceArea : g.area / 4) / (Math.PI * count)),
        sign, it.spot ? angle : Math.PI / 2, it.spot ? 0.5 : 1, it.spot ? (it.pitch || 0) * Math.PI / 180 : 0);
      parts.push({ ...part, bulbIndex });
    }
  }
  if (shade && bulbs.length) parts.push(...shadeComponents(shade, panel, bulbs[0], THREE, emit));
  // A user-fitted spotlight optic aims the lower beam. Keep its flux as
  // the cone narrows; the fabric and the upper aperture still emit theirs.
  if (shade && it.spot) {
    const aimed = parts.find(part => part.sign === -1) || parts[0];
    if (aimed) {
      aimed.sign = -1;
      aimed.angle = Math.max(0.01, Math.min(aimed.angle || Math.PI / 2, (it.cone ?? 45) * Math.PI / 180));
      aimed.penumbra = Math.min(aimed.penumbra ?? 0.5, 0.5);
      aimed.pitch = (it.pitch || 0) * Math.PI / 180;
    }
  }
  if (!parts.length && lamp) {
    // User catalogue descriptors can supply a mounting height without
    // supplying a procedural bulb mesh.
    const y = typeof lamp.y === "function" ? lamp.y(it) : lamp.y;
    if (Number.isFinite(y)) parts.push(lampComponent(new THREE.Vector3(0, y, 0), 1, 1,
      it.spot ? -1 : 0, (it.cone ?? 45) * Math.PI / 180, 0.5, (it.pitch || 0) * Math.PI / 180));
  }
  return { parts, surfaces };
}

// The separate photo worker samples spherical sources and multiplies their
// power by 70000 / pi before diffuse reflection. Match integrated flux even for
// a directional fixture and pre-expose before its firefly clamp.
export function photoLampPower(light, exposure) {
  const flux = light.userData.hemisphereSign ? Math.PI * light.intensity : light.isSpotLight
    ? spotFlux(light.intensity, light.angle, light.penumbra) : pointFlux(light.intensity);
  return flux * exposure / (4 * Math.PI * 70000);
}

// Eyes and cameras adapt part of the way to warm room light, so 2700 K reads as
// warm white, not orange. Daylight is already neutral and needs no change.
const LAMP_ADAPTATION = 0.5;

// Unit-luminance lamp colour after that adaptation. A saturated (RGB bulb)
// colour is no white point to adapt to: it keeps its hue.
// A bulb rated in kelvin is a white point whatever its colour.
export function lampChromaticity(color, hex, kelvin = null) {
  if (kelvin != null) return color.setRGB(...lampWhite(kelvin));
  color.set(hex);
  const max = Math.max(color.r, color.g, color.b);
  if (max > 0) {
    const white = Math.min(1, Math.min(color.r, color.g, color.b) / max / 0.1);
    const keep = 1 - LAMP_ADAPTATION * white;
    color.setRGB((color.r / max) ** keep, (color.g / max) ** keep, (color.b / max) ** keep);
  }
  const y = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
  if (y > 0) color.multiplyScalar(1 / y);
  return color;
}
