/* How one placed piece looks, beyond its catalogue model: its own finish
   colour (`it.finishColor`, "#rrggbb"; js/item_finishes.js lays any chosen part
   finishes over it) and whether it is the
   mirror image of the model (`it.mirrored`). Pure except mirrorBuiltItem(),
   which is handed the three namespace. */

import { TOP } from "./state.js";

const HEX = /^#[0-9a-f]{6}$/i;

/* The two fields of a saved piece, cleaned, for js/item_finishes.js savedItemFinish(). */
export function itemLookOnLoad(it) {
  const out = {
    mirrored: it.mirrored === true ? true : undefined,
    finishColor: HEX.test(it.finishColor) ? it.finishColor.toLowerCase() : undefined,
  };
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out;
}

/* The source colours a model's finishes repaint: what "the colour of this
   piece" means. Null when it has no finishes to change. */
export function finishSources(entry) {
  if (entry?.meshModel) return [];
  const keys = new Set();
  for (const v of entry?.variants || []) for (const key of Object.keys(v.swap || {})) keys.add(Number(key));
  if (keys.size > 1) keys.delete(TOP); // the worktop is not the cabinet's colour
  return keys.size ? [...keys] : null;
}
export const canRecolour = (entry) => finishSources(entry) !== null;

/* A finish (variant) with the piece's own colour over it. */
export function finishSkin(skin, entry, color) {
  if (!HEX.test(color)) return skin;
  const col = parseInt(color.slice(1), 16), swap = { ...(skin && skin.swap) };
  for (const key of finishSources(entry) || []) {
    const old = swap[key];
    swap[key] = old && typeof old === "object" ? { ...old, col } : { col };
  }
  return { ...skin, swap, col: color };
}

/* Turn a built model into its mirror image across its own left/right plane.
   The mirror is baked into the geometry (with the winding turned back) and
   into each node's own transform, never left as a negative scale: draw-call
   merging, instancing and shadow culling all read positive matrices. */
export function mirrorBuiltItem(group, THREE) {
  const flip = new THREE.Matrix4().makeScale(-1, 1, 1), m = new THREE.Matrix4();
  const done = new Map();
  function geometry(source) {
    let g = done.get(source);
    if (g) return g;
    g = source.clone();
    for (const name of ["position", "normal", "tangent"]) {
      const a = g.attributes[name];
      if (!a) continue;
      for (let i = 0; i < a.count; i++) a.setX(i, -a.getX(i));
      if (name === "tangent") for (let i = 0; i < a.count; i++) a.setW(i, -a.getW(i));
    }
    if (g.index) {
      const ix = g.index;
      for (let i = 0; i + 2 < ix.count; i += 3) { const v = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, v); }
    } else for (const a of Object.values(g.attributes)) {
      for (let i = 0; i + 2 < a.count; i += 3) for (let k = 0; k < a.itemSize; k++) {
        const v = a.getComponent(i + 1, k);
        a.setComponent(i + 1, k, a.getComponent(i + 2, k));
        a.setComponent(i + 2, k, v);
      }
    }
    g.boundingBox = g.boundingSphere = null;
    done.set(source, g);
    return g;
  }
  const nodes = [];
  group.traverse((o) => { if (o !== group) nodes.push(o); });
  for (const o of nodes) {
    if (o.matrixAutoUpdate !== false) {
      o.position.x = -o.position.x;
      o.quaternion.set(o.quaternion.x, -o.quaternion.y, -o.quaternion.z, o.quaternion.w);
    } else o.matrix.premultiply(flip).multiply(flip);
    if (!o.geometry?.attributes?.position) continue;
    const old = o.geometry;
    o.geometry = geometry(old);
    if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      o.setMatrixAt(i, m.premultiply(flip).multiply(flip));
    }
  }
  for (const source of done.keys()) source.dispose();
  return group;
}
