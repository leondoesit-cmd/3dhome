/* The two faces of one wall. A wall's texture (w.tex) and paint sheen (w.sheen)
   dress both faces; a wall between two rooms can differ:
     w.texSide                    1 | -1: the texture is on that face alone
     w.faceSheen, w.faceSheenSide the one face whose sheen is not w.sheen
   Sides are those of the finish zones (js/wall_finish_zones.js). Plain data;
   js/room_finishes.js paintCoats turns it into what the 3D view lays on. */
import { coincidentZones, isDockPaper, isJoinTexture, joinedZones } from "./zone_spans.js";
import { PAINT_SHEENS } from "./material_finishes.js";
import { normalizeWallKind } from "./wall_curves.js";
import { wallLayers } from "./wall_types.js";
import { S } from "./wall_context.js";

const sideOf = v => v === 1 || v === -1 ? v : undefined;

/* The texture the whole wall is built in; one face's texture is a coat. */
export const wholeWallTexture = w => sideOf(w.texSide) ? undefined : w.tex;

const storedSheen = (w, side) => sideOf(w.faceSheenSide) === side ? w.faceSheen : w.sheen;
export const faceSheen = (w, side) => storedSheen(w,side) || "matt";

/* What a texture on this face shows: undefined is the material's own surface.
   A coat on one face takes the paint's sheen once the wall has any (paintCoats). */
const shownSheen = (w, side) => (w.tex && !sideOf(w.texSide)) || !(w.sheen || w.faceSheenSide) ? storedSheen(w,side) : faceSheen(w,side);

export const facesDiffer = w => !!(w.tex && sideOf(w.texSide)) || !!sideOf(w.faceSheenSide);

function setSheen(w, side, sheen) {
  // An absent sheen lets a library texture supply its own roughness.
  const other = side ? storedSheen(w,-side) : sheen;
  delete w.faceSheen; delete w.faceSheenSide;
  if (other) w.sheen = other; else delete w.sheen;
  if (other !== sheen) {
    w.faceSheen = sheen || "matt";
    w.faceSheenSide = side;
  }
}

// Both Dock and Join can store the wall's base texture in zones.
function dropBaseTextures(w, side) {
  const covered = z => (!side || z.side === side) && (isDockPaper(z) || isJoinTexture(z));
  if (!w.finishZones?.some(covered)) return;
  w.finishZones = w.finishZones.filter(z => !covered(z));
  if (!w.finishZones.length) delete w.finishZones;
}

/* Paint a wall. side: the only face to change, 0 for both. covers: colour goes
   on, so a texture on that face is gone; false changes the sheen alone. */
export function paintFace(w, side, { covers, sheen }) {
  // glass, railings and the like cannot show a coat on one face
  if (side && !["normal", "half"].includes(normalizeWallKind(w))) return;
  if (covers && w.tex) {
    if (!side || sideOf(w.texSide) === side) { delete w.tex; delete w.texSide; }
    else if (!sideOf(w.texSide)) w.texSide = -side;
  }
  if (covers) dropBaseTextures(w, side);
  setSheen(w, side, sheen || "matt");
  // Matt is what paint is: only over a texture does it need saying. Said on a
  // bare face it would dull the texture on the other one (paintCoats).
  const papered = [1, -1].filter(s => faceHasPaper(w, s));
  if (!w.sheen && w.faceSheen === "matt" && !papered.includes(w.faceSheenSide)) { delete w.faceSheen; delete w.faceSheenSide; }
  if (!papered.length && w.sheen === "matt") {
    delete w.sheen;
    if (w.faceSheen === "matt") { delete w.faceSheen; delete w.faceSheenSide; }
  }
}

/* A texture (or none) on both faces. */
export function coverWall(w, tex, scale, bump) {
  dropBaseTextures(w, 0);
  delete w.texSide;
  if (tex) for (const key of ["sheen", "faceSheen", "faceSheenSide"]) delete w[key]; // the paint's sheen went with the paint
  Object.assign(w, { tex, texScale: scale, texBump: bump });
}

/* A mirrored wall keeps each finish in the room it was put in. */
export function mirrorFaces(w) {
  for (const key of ["texSide", "faceSheenSide"]) if (sideOf(w[key])) w[key] = -w[key];
}

/* What of it a file may bring in. */
export function savedFaces(w) {
  const out = {};
  if (w.tex && sideOf(w.texSide)) out.texSide = w.texSide;
  if (sideOf(w.faceSheenSide) && PAINT_SHEENS.some(s => s.id === w.faceSheen)) Object.assign(out, { faceSheen: w.faceSheen, faceSheenSide: w.faceSheenSide });
  return out;
}

function sameLayers(a, b, reverse, wallTypes = S.wallTypes) {
  if (a.color !== b.color || a.wallColor !== b.wallColor ||
      JSON.stringify(a.layerOverrides ?? null) !== JSON.stringify(b.layerOverrides ?? null)) return false;
  // wallLayers normalizes its argument. A preview must leave both walls intact.
  const preview = {wallTypes, walls:[]};
  const colours = w => wallLayers({...w}, preview).map(layer => layer.color);
  const left = colours(a), right = colours(b);
  if (reverse) right.reverse();
  return left.length === right.length && left.every((color,i) => color === right[i]);
}

function sameBase(a, b, reverse) {
  const sign = reverse ? -1 : 1;
  return [1,-1].every(side => faceSheen(a,side) === faceSheen(b,side * sign)) && sameLayers(a,b,reverse);
}

function sameTexture(a, b, reverse) {
  if (!a.tex && !b.tex) return a.texBump === b.texBump ||
    !(a.finishZones?.some(usesRelief) || b.finishZones?.some(usesRelief));
  return a.tex === b.tex && a.texScale === b.texScale && a.texBump === b.texBump &&
    (sideOf(a.texSide) || 0) === (sideOf(b.texSide) || 0) * (reverse ? -1 : 1);
}

// A full-face paper under the user's zones is still a coat of the wall.
// As with paint coats, its sheen comes from the face. Two textures can
// share the wall's single relief setting or one can use its own default.
const paper = "paint:paper";
const reliefPaper = "paint:paper:relief";
const usesRelief = z => isDockPaper(z) && z.id.startsWith(reliefPaper);
export function faceHasPaper(w, side) {
  return (w.tex && (!sideOf(w.texSide) || w.texSide === side)) ||
    w.finishZones?.some(z => z.side === side && z.kind === "full" && isDockPaper(z));
}

export function wallPaperCoat(w, z) {
  if (!isDockPaper(z)) return z;
  return { ...z, sheen: w.faceSheenSide ? faceSheen(w,z.side) : w.sheen,
    bump: usesRelief(z) ? w.texBump : undefined };
}

// The lock protects the actual coat, including the library's own surface
// when no sheen was chosen. Ambiguous stacks cannot prove a transfer.
export function dockFaceFinish(w, side) {
  const papers = (w.finishZones || []).filter(z => z.side === side && isDockPaper(z));
  const textured = w.tex && (!w.texSide || w.texSide === side);
  if (papers.length > 1 || (textured && papers.length)) return null;
  const sheen = w.texSide && w.faceSheenSide ? faceSheen(w,side) : storedSheen(w,side);
  if (textured) return {tex:w.tex,scale:w.texScale,bump:w.texBump,sheen};
  if (!papers.length) return {sheen};
  const coat = wallPaperCoat(w,papers[0]);
  if (coat.kind !== "full" || coat.color != null) return null;
  return {tex:coat.tex,scale:coat.scale,bump:coat.bump,sheen:coat.sheen};
}

function roomFinish(w, side) {
  const textured = w.tex && (!sideOf(w.texSide) || w.texSide === side);
  const zones = (w.finishZones || []).filter(z=>z.side === side || !isDockPaper(z));
  return { sheen:faceSheen(w,side), zones, bump:textured || zones.some(usesRelief) ? w.texBump : undefined,
    ...(textured ? {tex:w.tex,scale:w.texScale} : {}) };
}

function sharedFinish(keep, drop, length, reverse, keepSide, dropSide) {
  const a = roomFinish(keep,keepSide), b = roomFinish(drop,dropSide);
  const look = {};
  const first = storedSheen(keep,keepSide);
  if (first) look.sheen = first;
  setSheen(look,-keepSide,storedSheen(drop,dropSide));
  if (a.bump != null && b.bump != null && a.bump !== b.bump) return null;
  // A surviving relief paper still owns the setting even if its old base is gone.
  const primary = a.bump != null || (a.tex && b.bump == null) ? a : b;
  if (primary.bump != null) look.texBump = primary.bump;
  if (primary.tex) {
    look.tex = primary.tex;
    if (primary.scale != null) look.texScale = primary.scale;
  }
  if (a.tex !== b.tex || a.scale !== b.scale || a.bump !== b.bump ||
      (normalizeWallKind(keep) === "half" && a.sheen !== b.sheen)) {
    if (primary.tex) look.texSide = primary === a ? keepSide : -keepSide;
    const other = primary === a ? b : a;
    if (other.tex) other.zones.unshift({id:other.bump == null ? paper : reliefPaper,
      kind:"full",side:primary === a ? dropSide : keepSide,tex:other.tex,scale:other.scale});
  }
  const zones = coincidentZones(a.zones,b.zones,length,reverse,{dock:true});
  if (!zones) return null;
  if (zones.length) look.finishZones = zones;
  return look;
}

export function fusedWallZones(keep, drop, length, {keepSide,dropSide,drawn,wallTypes} = {}) {
  const reverse = keep.a !== drop.a;
  // An unpainted stroke supplies no finish to merge with the host.
  if (drawn && !drop.tex && !drop.sheen && !drop.faceSheen && !drop.finishZones?.length &&
      drop.color == null && drop.wallColor == null && !drop.layerOverrides &&
      ((!drop.layers?.length && (!drop.wallTypeId || drop.wallTypeId === "generic")) ||
        sameLayers(keep,drop,reverse))) return {};
  // Only two opposed, singly owned faces identify which outside finishes
  // disappear. For loose or already shared walls retain the lossless check.
  if (keepSide && dropSide === (reverse ? keepSide : -keepSide) &&
      [keep,drop].every(w=>["normal","half"].includes(normalizeWallKind(w)))) {
    if (!sameLayers(keep,drop,reverse,wallTypes)) return null;
    const look = sharedFinish(keep,drop,length,reverse,keepSide,dropSide);
    return look && {look};
  }
  if (!sameBase(keep,drop,reverse) || !sameTexture(keep,drop,reverse)) return null;
  const zones = coincidentZones(keep.finishZones,drop.finishZones,length,reverse);
  return zones && {zones};
}

// A zone can carry a texture and scale on an individual face. A wall's
// relief and paint sheen have no equivalent in a saved zone.
function textureZones(w) {
  if (!w.tex) return w.finishZones;
  const sides = sideOf(w.texSide) ? [w.texSide] : [1,-1];
  return [...sides.map(side => ({id:"texture:" + side, kind:"full", side, tex:w.tex, scale:w.texScale})),
    ...(w.finishZones || [])];
}

export function joinedWallFinish(keep, drop, shared, keepL, dropL) {
  const before = keep.b === shared, reverse = before === (drop.b === shared);
  const near = before ? keepL : dropL, far = before ? keepL + dropL : 0;
  if (!sameBase(keep,drop,reverse)) return null;
  // On texture, an absent sheen leaves the material's roughness in effect.
  for (const side of [1,-1]) {
    const other = reverse ? -side : side;
    if ((faceHasPaper(keep,side) || faceHasPaper(drop,other)) &&
        shownSheen(keep,side) !== shownSheen(drop,other)) return null;
  }
  const spans = !sameTexture(keep,drop,reverse);
  if (spans && [keep,drop].some(w => w.texBump != null || [1,-1].some(side => faceHasPaper(w,side) ? shownSheen(w,side) : faceSheen(w,side) !== "matt") ||
      !["normal","half"].includes(normalizeWallKind(w)))) return null;
  const zones = w => spans ? textureZones(w) : w.finishZones;
  return {spans, zones: joinedZones(
    {zones:zones(keep), length:keepL, from:before ? 0 : dropL, to:before ? keepL : dropL + keepL},
    {zones:zones(drop), length:dropL, from:drop.a === shared ? near : far, to:drop.a === shared ? far : near})};
}
