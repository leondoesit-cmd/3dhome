/* Files the user chose -> parsed parts. The model file leads; a .bin, .mtl or
   texture chosen with it is found by name. */
import { ModelFileError, isGLB, parseGLTF } from "./gltf.js";
import { parseOBJ, parseSTL } from "./obj_stl.js";

export const MAX_FILE_BYTES = 120 * 1024 * 1024;
export const MODEL_ACCEPT = ".glb,.gltf,.obj,.stl,.mtl,.bin,.png,.jpg,.jpeg,.webp";
const LEAD = /\.(glb|gltf|obj|stl)$/i;

/* files: [{ name, bytes }] -> { parts, notes, kind, name } */
export function readModelFiles(files) {
  const lead = files.find((f) => LEAD.test(f.name));
  if (!lead) throw new ModelFileError("type", files[0]?.name || "");
  const base = (n) => String(n).replace(/^.*[\\/]/, "").toLowerCase();
  const side = new Map(files.filter((f) => f !== lead).map((f) => [base(f.name), f.bytes]));
  const find = (n) => side.get(base(n)) || null;
  const ext = LEAD.exec(lead.name)[1].toLowerCase();
  const kind = isGLB(lead.bytes) || ext === "glb" || ext === "gltf" ? "gltf" : ext;
  let out;
  try {
    out = kind === "gltf" ? parseGLTF(lead.bytes, find) : kind === "obj" ? parseOBJ(lead.bytes, find) : parseSTL(lead.bytes);
  } catch (error) {
    // a truncated or malformed file, whatever the reader tripped over
    throw error instanceof ModelFileError ? error : new ModelFileError("broken", error.message);
  }
  for (const p of out.parts) for (const v of p.position) if (!Number.isFinite(v)) throw new ModelFileError("broken");
  return { ...out, kind, name: lead.name.replace(LEAD, "").replace(/[_-]+/g, " ").trim().slice(0, 60) };
}

/* What kind of picture the bytes are, whatever the file says. */
export function imageMime(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  return "";
}
