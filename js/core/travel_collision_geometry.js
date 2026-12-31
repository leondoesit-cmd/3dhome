import {add, cross, dot, norm} from '../cad_mate_model.js';
import {tessellatePart} from './part_tessellate.js';

const coordinates = ['x', 'y', 'z'];
const epsilon = 1e-8; // cm
const zero = {x:0, y:0, z:0};
const subtract = (a, b) => ({x:a.x - b.x, y:a.y - b.y, z:a.z - b.z});
const scale = (v, factor) => ({x:v.x * factor, y:v.y * factor, z:v.z * factor});
const boxIndices = [0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7];

function pointBounds(points) {
  const values = {};
  for (const axis of coordinates) {
    values[axis + '0'] = Math.min(...points.map(point => point[axis]));
    values[axis + '1'] = Math.max(...points.map(point => point[axis]));
  }
  return values;
}

function joinBounds(a, b) {
  const out = {};
  for (const axis of coordinates) {
    out[axis + '0'] = Math.min(a[axis + '0'], b[axis + '0']);
    out[axis + '1'] = Math.max(a[axis + '1'], b[axis + '1']);
  }
  return out;
}

function meshSource(body) {
  if (!body.exactPending && body.meshData?.positions?.length >= 9) {
    return {positions:body.meshData.positions, indices:body.meshData.indices?.length ? body.meshData.indices : null, type:'mesh'};
  }
  if (body.exactPending || body.exactFillet || body.draftAngle || ['cuts3d','merges3d','exactOperations'].some(key => body[key]?.some(operation => !operation.suppressed))) return null;
  if (body.kind !== 'box') {
    const mesh = tessellatePart(body);
    return mesh ? {...mesh, type:'mesh'} : null;
  }
  if (body.holes?.length || body.cuts?.length || body.radius) return null;
  const {x0,x1,y0,y1,z0,z1} = body;
  if (![x0,x1,y0,y1,z0,z1].every(Number.isFinite)) return null;
  return {positions:[x0,y0,z0,x1,y0,z0,x1,y1,z0,x0,y1,z0,x0,y0,z1,x1,y0,z1,x1,y1,z1,x0,y1,z1], indices:boxIndices, type:'box'};
}

function transformMesh(source, placement) {
  const points = [];
  for (let i = 0; i + 2 < source.positions.length; i += 3) {
    const [x,y,z] = [source.positions[i], source.positions[i+1], source.positions[i+2]];
    points.push(add(placement.origin, add(scale(placement.x, x), add(scale(placement.y, y), scale(placement.z, z)))));
  }
  const indices = source.indices;
  const triangles = [];
  for (let i = 0; i + 2 < (indices?.length || points.length); i += 3) {
    const vertices = [points[indices?.[i] ?? i], points[indices?.[i+1] ?? i+1], points[indices?.[i+2] ?? i+2]];
    if (vertices.some(vertex => !vertex || !coordinates.every(axis => Number.isFinite(vertex[axis])))) continue;
    const edges = vertices.map((vertex, index) => subtract(vertices[(index + 1) % 3], vertex));
    const normal = cross(edges[0], edges[1]);
    if (Math.hypot(normal.x, normal.y, normal.z) > 1e-15) triangles.push({vertices, edges, normal:norm(normal), bounds:pointBounds(vertices)});
  }
  return triangles.length ? {type:source.type, vertices:points, tree:collisionTree(triangles)} : null;
}

function collisionTree(triangles) {
  const bounds = triangles.reduce((box, triangle) => joinBounds(box, triangle.bounds), triangles[0].bounds);
  if (triangles.length <= 8) return {bounds, triangles};
  const span = axis => bounds[axis + '1'] - bounds[axis + '0'];
  const axis = coordinates.reduce((longest, candidate) => span(candidate) > span(longest) ? candidate : longest);
  const center = triangle => triangle.bounds[axis + '0'] + triangle.bounds[axis + '1'];
  triangles.sort((a, b) => center(a) - center(b));
  const middle = triangles.length >> 1;
  return {bounds, children:[collisionTree(triangles.slice(0, middle)), collisionTree(triangles.slice(middle))]};
}

function sweptBoundsOverlap(a, b, delta, end) {
  return coordinates.every(axis => {
    const travel = delta[axis] * end;
    return a[axis + '0'] + Math.min(0, travel) <= b[axis + '1'] + epsilon &&
      a[axis + '1'] + Math.max(0, travel) >= b[axis + '0'] - epsilon;
  });
}

function contactPoint(a, b, translation) {
  const moved = {...a, vertices:a.vertices.map(point => add(point, translation))};
  const contacts = [];
  const onTriangle = (point, triangle) => triangle.edges.every((edge, i) =>
    dot(triangle.normal, cross(norm(edge), subtract(point, triangle.vertices[i]))) >= -epsilon);
  const intersectEdgesWithFace = (edges, face) => {
    edges.vertices.forEach((start, i) => {
      const end = edges.vertices[(i + 1) % 3];
      const first = dot(face.normal, subtract(start, face.vertices[0]));
      const next = dot(face.normal, subtract(end, face.vertices[0]));
      if (Math.abs(first) <= epsilon && onTriangle(start, face)) contacts.push(start);
      if (first * next < 0 && Math.abs(first - next) > epsilon) {
        const point = add(start, scale(subtract(end, start), first / (first - next)));
        if (onTriangle(point, face)) contacts.push(point);
      }
    });
  };
  intersectEdgesWithFace(moved, b);
  intersectEdgesWithFace(b, moved);
  if (!contacts.length && moved.vertices.every(point => Math.abs(dot(b.normal, subtract(point, b.vertices[0]))) <= epsilon)) {
    const projected = (first, second) => dot(b.normal, cross(first, second));
    moved.edges.forEach((edge, i) => b.edges.forEach((other, j) => {
      const divisor = projected(edge, other);
      if (Math.abs(divisor) < epsilon) return;
      const offset = subtract(b.vertices[j], moved.vertices[i]);
      const t = projected(offset, other) / divisor, u = projected(offset, edge) / divisor;
      if (t >= -epsilon && t <= 1 + epsilon && u >= -epsilon && u <= 1 + epsilon) contacts.push(add(moved.vertices[i], scale(edge, t)));
    }));
  }
  return contacts.length ? scale(contacts.reduce(add, zero), 1 / contacts.length) : null;
}

function sweptTriangleContact(a, b, delta, end) {
  const axes = [a.normal, b.normal];
  for (const edge of a.edges) {
    axes.push(cross(a.normal, edge));
    for (const other of b.edges) axes.push(cross(edge, other));
  }
  for (const edge of b.edges) axes.push(cross(b.normal, edge));
  let lo = 0, hi = end;
  for (const axis of axes) {
    if (Math.hypot(axis.x, axis.y, axis.z) < 1e-12) continue;
    const unit = norm(axis), speed = dot(delta, unit);
    const av = a.vertices.map(vertex => dot(vertex, unit)), bv = b.vertices.map(vertex => dot(vertex, unit));
    const min = Math.min(...bv) - Math.max(...av), max = Math.max(...bv) - Math.min(...av);
    if (Math.abs(speed) < epsilon) {
      if (min > epsilon || max < -epsilon) return null;
    } else {
      lo = Math.max(lo, Math.min(min / speed, max / speed));
      hi = Math.min(hi, Math.max(min / speed, max / speed));
      if (lo - hi > 1e-9) return null;
    }
  }
  const moved = scale(delta, lo);
  const point = contactPoint(a, b, moved);
  if (point) return {fraction:lo, bounds:pointBounds([point])};
  const overlap = {};
  for (const axis of coordinates) {
    const start = Math.max(a.bounds[axis + '0'] + moved[axis], b.bounds[axis + '0']);
    const finish = Math.min(a.bounds[axis + '1'] + moved[axis], b.bounds[axis + '1']);
    overlap[axis + '0'] = Math.min(start, finish);
    overlap[axis + '1'] = Math.max(start, finish);
  }
  return {fraction:lo, bounds:overlap, approximateLocation:true};
}

function rayTriangle(origin, direction, triangle) {
  const first = triangle.edges[0], second = subtract(triangle.vertices[2], triangle.vertices[0]);
  const perp = cross(direction, second), determinant = dot(first, perp);
  if (Math.abs(determinant) < 1e-12) return null;
  const displacement = subtract(origin, triangle.vertices[0]);
  const u = dot(displacement, perp) / determinant;
  const q = cross(displacement, first), v = dot(direction, q) / determinant;
  const distance = dot(second, q) / determinant;
  return u >= -epsilon && v >= -epsilon && u + v <= 1 + epsilon && distance >= -epsilon ? distance : null;
}

function pointInside(point, tree) {
  if (!coordinates.every(axis => point[axis] > tree.bounds[axis + '0'] + epsilon && point[axis] < tree.bounds[axis + '1'] - epsilon)) return false;
  const direction = {x:1, y:.293147, z:.671221}, distances = [];
  const span = tree.bounds.x1 - point.x + 1;
  const ray = scale(direction, span);
  const start = pointBounds([point]);
  const visit = node => {
    if (!sweptBoundsOverlap(start, node.bounds, ray, 1)) return;
    if (node.children) node.children.forEach(visit);
    else for (const triangle of node.triangles) {
      const distance = rayTriangle(point, direction, triangle);
      if (distance !== null) distances.push(distance);
    }
  };
  visit(tree);
  distances.sort((a, b) => a - b);
  if (distances[0] <= epsilon) return false;
  return distances.filter((distance, i) => i === 0 || distance - distances[i - 1] > epsilon).length % 2 === 1;
}

function meshContact(a, b, delta, end) {
  let best = null;
  const search = (left, right) => {
    if (!sweptBoundsOverlap(left.bounds, right.bounds, delta, best?.fraction ?? end)) return;
    if (left.children) left.children.forEach(child => search(child, right));
    else if (right.children) right.children.forEach(child => search(left, child));
    else for (const l of left.triangles) for (const r of right.triangles) {
      const limit = best?.fraction ?? end;
      if (!sweptBoundsOverlap(l.bounds, r.bounds, delta, limit)) continue;
      const hit = sweptTriangleContact(l, r, delta, limit);
      if (hit && (!best || hit.fraction < best.fraction)) best = hit;
    }
  };
  if (!sweptBoundsOverlap(a.tree.bounds, b.tree.bounds, delta, end)) return null;
  if (sweptBoundsOverlap(a.tree.bounds, b.tree.bounds, zero, 0)) {
    const inner = a.tree.triangles?.[0]?.vertices[0] || a.vertices[0];
    const outer = b.tree.triangles?.[0]?.vertices[0] || b.vertices[0];
    const contained = pointInside(inner, b.tree) ? inner : pointInside(outer, a.tree) ? outer : null;
    if (contained) return {fraction:0, bounds:pointBounds([contained]), approximateLocation:true};
  }
  search(a.tree, b.tree);
  return best;
}

// Build lazily after the occurrence bounds have produced a candidate pair.
export function travelCollisionGeometry(bodies, placement, cache = new WeakMap()) {
  let built;
  return () => built ||= (() => {
    const stamp = JSON.stringify([placement.origin, placement.x, placement.y, placement.z]);
    const meshes = bodies.flatMap(body => {
      let record = cache.get(body);
      if (!record) {
        record = {source:meshSource(body), poses:new Map()}; cache.set(body, record);
      }
      if (!record.source) return [];
      if (!record.poses.has(stamp)) {
        record.poses.set(stamp, transformMesh(record.source, placement));
        if (record.poses.size > 2) record.poses.delete(record.poses.keys().next().value);
      }
      const mesh = record.poses.get(stamp);
      return mesh ? [mesh] : [];
    });
    return {meshes, incomplete:meshes.length !== bodies.length,
      precision:meshes.every(mesh => mesh.type === 'box') ? 'solid-boxes' : 'tessellated'};
  })();
}

export function travelSurfaceContact(a, b, delta = zero, end = 1) {
  const left = a.geometry?.(), right = b.geometry?.();
  if (!left || !right) return {hit:null, incomplete:true};
  let hit = null;
  for (const one of left.meshes) for (const two of right.meshes) {
    const contact = meshContact(one, two, delta, hit?.fraction ?? end);
    if (contact && (!hit || contact.fraction < hit.fraction)) hit = {...contact, precision:one.type === 'box' && two.type === 'box' ? 'solid-boxes' : 'tessellated'};
  }
  return {hit, incomplete:left.incomplete || right.incomplete};
}
