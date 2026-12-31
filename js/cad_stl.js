// Binary STL is unitless. ModelForge's kernel works in centimeters, so write
// millimeter coordinates for the manufacturing tools that consume STL.
import { shapeToMeshData, validateBrepForExport } from "./cad_kernel.js";
import { prepareNativePrintPositions } from './core/print_setup.js';

export const STL_FINE_MESH = Object.freeze({ deflection: 0.02, angle: 0.08 });
export function stlMeshOptions(settings) {
  if (!settings || settings.quality === 'fine') return { ...STL_FINE_MESH };
  if (settings.quality === 'normal') return { deflection: 0.05, angle: Math.PI / 18 };
  if (settings.quality === 'coarse') return { deflection: 0.1, angle: Math.PI / 9 };
  if (settings.quality !== 'custom') throw new Error('Choose Draft, Normal, Fine or Custom STL resolution');
  const deviation = Number(settings.deviationMm), angle = Number(settings.angleDegrees);
  if (!Number.isFinite(deviation) || deviation < 0.0001 || deviation > 100) throw new Error('STL deviation must be between 0.0001 and 100 mm');
  if (!Number.isFinite(angle) || angle < 0.1 || angle > 45) throw new Error('STL angle must be between 0.1 and 45 degrees');
  return { deflection: deviation / 10, angle: angle * Math.PI / 180, manufacturing: true };
}
const CM_TO_MM = 10;
const HEADER_LENGTH = 80;
const TRIANGLE_LENGTH = 50;

export function binaryStlFromPositions(positions, name = "ModelForge") {
  if (!positions || positions.length < 9 || positions.length % 9 !== 0) {
    throw new Error("STL needs complete triangles");
  }
  const total = positions.length / 9;
  const chunks = [];
  const recordsPerChunk = 4096;
  let count = 0, view;
  const p = new Array(9);
  for (let t = 0; t < total; t++) {
    const base = t * 9;
    for (let i = 0; i < 9; i++) {
      p[i] = Number(positions[base + i]) * CM_TO_MM;
      if (!Number.isFinite(p[i]) || Math.abs(p[i]) > 3.402823466e38) {
        throw new Error("STL contains a nonfinite or out-of-range coordinate");
      }
    }
    const abx = p[3] - p[0], aby = p[4] - p[1], abz = p[5] - p[2];
    const acx = p[6] - p[0], acy = p[7] - p[1], acz = p[8] - p[2];
    const normal = [aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx];
    const length = Math.hypot(...normal);
    if (!Number.isFinite(length)) throw new Error("STL contains an invalid triangle");
    if (!length) continue; // Zero-area pole and seam facets have no STL normal.
    if (HEADER_LENGTH + 4 + (count + 1) * TRIANGLE_LENGTH > 0x7fffffff) throw new Error("STL mesh is too large to export");
    const slot = count % recordsPerChunk;
    if (slot === 0) {
      const chunk = new Uint8Array(Math.min(recordsPerChunk, total - t) * TRIANGLE_LENGTH);
      chunks.push(chunk);
      view = new DataView(chunk.buffer);
    }
    const offset = slot * TRIANGLE_LENGTH;
    for (let axis = 0; axis < 3; axis++) view.setFloat32(offset + axis * 4, normal[axis] / length, true);
    for (let i = 0; i < 9; i++) view.setFloat32(offset + 12 + i * 4, p[i], true);
    count++;
  }
  if (!count) throw new Error("STL contains no nondegenerate triangles");
  const bytes = new Uint8Array(HEADER_LENGTH + 4 + count * TRIANGLE_LENGTH);
  view = new DataView(bytes.buffer);
  const header = `ModelForge binary STL; coordinates in mm; ${String(name)}`;
  for (let i = 0; i < Math.min(HEADER_LENGTH, header.length); i++) {
    const code = header.charCodeAt(i);
    bytes[i] = code < 32 || code > 126 ? 95 : code;
  }
  view.setUint32(HEADER_LENGTH, count, true);
  let offset = HEADER_LENGTH + 4;
  for (const chunk of chunks) {
    const used = Math.min(chunk.length, bytes.length - offset);
    bytes.set(chunk.subarray(0, used), offset);
    offset += used;
  }
  return bytes;
}

export async function exportBinaryStl(brep, name = "model", settings) {
  const meshOptions = stlMeshOptions(settings);
  await validateBrepForExport(brep);
  const mesh = await shapeToMeshData(brep, { ...meshOptions, manufacturing:true });
  const positions=prepareNativePrintPositions(mesh.positions,settings?.printSetup), zUp=new Float64Array(positions.length);
  // slicers, the 3MF export and the app's own mesh import all take Z as up
  for(let i=0;i<positions.length;i+=3){zUp[i]=positions[i];zUp[i+1]=-positions[i+2];zUp[i+2]=positions[i+1];}
  return binaryStlFromPositions(zUp, name);
}
