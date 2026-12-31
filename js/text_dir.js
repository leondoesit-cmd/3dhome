/* Which way a language reads. The app's frame stays left to right (drawings,
   sizes and the place of the panels do not mirror); every menu, panel and
   dialog takes the language's own direction. Styles read it from
   <html data-text-dir="rtl">, code from uiDir(). A new right-to-left language
   needs its code here and nothing else. */
export const RTL_LANGS = new Set(["he", "iw", "ar", "fa", "ur", "yi", "ps", "sd", "ug", "dv", "ckb", "syr"]);
export const isRtlLang = (lang) => RTL_LANGS.has(String(lang || "").toLowerCase().split(/[-_]/)[0]);
export const uiDir = (lang = globalThis.document?.documentElement?.lang) => isRtlLang(lang) ? "rtl" : "ltr";

/* "עומק 2 cm" turns into "cm 2" inside a right-to-left sentence; a size wrapped
   in an isolate keeps its order. For text on screen only, never for stored or
   parsed values. */
const SIZE = /(?:[Ø⌀] ?|[-+±])?\d[\d.,]*(?:\s?[×x]\s?\d[\d.,]*)*\s?(?:mm|cm|m²|m³|m|km|in|ft|kg|g|px|%|°)(?![A-Za-z])(?:\s?·\s?-?\d[\d.,]*°)?/g;
export const keepSizes = (text, lang) => uiDir(lang) === "rtl" && !/[\u2066-\u2069]/.test(text) ? String(text).replace(SIZE, "\u2066$&\u2069") : String(text);

/* A right-to-left sentence that opens with a Latin word ("Google shows...")
   would be laid out from the left: the first letter decides. An invisible
   right-to-left mark in front keeps the sentence in its own direction. */
const LATIN_FIRST = /^[^\p{L}\u200f]*\p{Script=Latin}/u, RTL_LETTER = /[\u0590-\u08ff]/;
export function rtlSentence(text, lang) {
  return isRtlLang(lang) && typeof text === "string" && RTL_LETTER.test(text) && LATIN_FIRST.test(text) ? "\u200f" + text : text;
}

/* The mirrored frame: in a right-to-left language the task bar, the panels, the
   header and the footer change sides, like a page in that language. On unless
   switched off in the More menu; the drawing, the 3D view and sizes never flip.
   Styles read <html data-mirror="1">, code asks mirrored(). */
const LS_MIRROR = "mf.mirror";
export function mirrorWanted() {
  try { return globalThis.localStorage?.getItem(LS_MIRROR) !== "0"; } catch { return true; }
}
export const mirrored = () => globalThis.document?.documentElement?.getAttribute?.("data-mirror") === "1";
export function applyTextDir(lang) {
  const root = document.documentElement, rtl = isRtlLang(lang);
  if (!root.setAttribute) return;
  root.setAttribute("data-text-dir", rtl ? "rtl" : "ltr");
  root.setAttribute("data-mirror", rtl && mirrorWanted() ? "1" : "0");
}
export function chooseMirror(on) {
  try { localStorage.setItem(LS_MIRROR, on ? "1" : "0"); } catch { /* private window: this visit only */ }
  document.documentElement.setAttribute("data-mirror", on && isRtlLang(document.documentElement.lang) ? "1" : "0");
  window.dispatchEvent(new CustomEvent("mirror-change"));
  window.dispatchEvent(new Event("resize"));
}
/* Does the page read from the right? (menus, trees and radio groups, for their arrow keys and opening side) */
export const readsRtl = (doc = globalThis.document) => doc?.documentElement?.getAttribute?.("data-text-dir") === "rtl";
