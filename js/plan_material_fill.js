/* Image-backed floor fills for the presentation plan (plan2d.js).

   The presentation plan used to fill every room from its floor TYPE's
   procedural painter, so a room given a library material or an uploaded
   texture still showed plain oak in 2D. floorImageSource() answers the
   patternFill() contract — a canvas `level` px square, or null while the
   image is still loading (patternFill then uses the flat colour and does not
   cache) — and asks for one repaint when the bitmap arrives. */
import { finishTint, linearToSrgb, srgbToLinear } from "./material_finishes.js";
import { materialById, materialFromRef, materialUrl } from "./material_library.js";

var images = new Map(); // url → HTMLImageElement
var canvases = new Map(); // url@level → canvas

function imageFor(url, onReady) {
  var img = images.get(url);
  if (img) return img.complete && img.naturalWidth ? img : null;
  if (typeof Image !== "function") return null;
  img = new Image();
  img.decoding = "async";
  img.onload = function () { if (onReady) onReady(); };
  img.src = url;
  images.set(url, img);
  return null;
}

/**
 * The image a room's custom floor shows in 2D, and its tile size.
 * @param {string} floorTex  roomMeta.floorTex ("mat:<id>", data URL, http URL)
 * @param {number} [floorScale] roomMeta.floorScale (cm)
 * @returns {{url: string, tileCm: number}|null}
 */
export function floorImageFor(floorTex, floorScale) {
  if (!floorTex || typeof floorTex !== "string") return null;
  var m = materialFromRef(floorTex);
  // 2D never needs more than the 1k colour map: a tile on screen is rarely
  // even 512 device px across.
  // A recoloured finish names itself in the fragment: the same picture to the
  // browser, another entry in every cache here, and what floorImageSource tints by.
  if (m) return { url: materialUrl(m.id, "color", "1k") + (m.base ? "#" + m.id : ""), tileCm: floorScale || m.sizeCm };
  return { url: floorTex, tileCm: floorScale || 200 };
}

/** Recolour sRGB bytes in place as the 3D surface does (pbr_material.js). */
export function recolour(bytes, finish) {
  var tint = finishTint(finish.color, finish.base, finish.keep, finish.metal), linear = [], i;
  for (i = 0; i < 256; i++) linear.push(srgbToLinear(i / 255));
  for (i = 0; i < bytes.length; i += 4) {
    var r = linear[bytes[i]], g = linear[bytes[i + 1]], b = linear[bytes[i + 2]], grey = r * 0.2126 + g * 0.7152 + b * 0.0722;
    bytes[i] = 255 * linearToSrgb(Math.min(1, (grey + (r - grey) * finish.keep) * tint[0]));
    bytes[i + 1] = 255 * linearToSrgb(Math.min(1, (grey + (g - grey) * finish.keep) * tint[1]));
    bytes[i + 2] = 255 * linearToSrgb(Math.min(1, (grey + (b - grey) * finish.keep) * tint[2]));
  }
}

/** patternFill() source: canvas of `level` px, or null until loaded. */
export function floorImageSource(url, level, onReady) {
  var key = url + "@" + level;
  var c = canvases.get(key);
  if (c) return c;
  var img = imageFor(url, onReady);
  if (!img || typeof document === "undefined") return null;
  c = document.createElement("canvas");
  c.width = c.height = level;
  var x = c.getContext("2d");
  if (!x) return null;
  x.imageSmoothingQuality = "high";
  x.drawImage(img, 0, 0, level, level);
  var finish = materialById(url.split("#")[1]);
  if (finish && finish.base) {
    var data = x.getImageData(0, 0, level, level);
    recolour(data.data, finish);
    x.putImageData(data, 0, 0);
  }
  canvases.set(key, c);
  return c;
}
