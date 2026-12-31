/* Which way a line of sheet text reads. The app's chrome stays left to right,
   so a Hebrew note has to say so itself, or its numbers and full stops land on
   the wrong side of it. */

const FIRST_STRONG = /[A-Za-z\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff]|([\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc])/;

/** True when the first letter of `value` belongs to a right-to-left script. */
export const isRtlText = (value) => !!FIRST_STRONG.exec(String(value ?? ""))?.[1];

/* SVG measures text-anchor from the reading start, which in a right-to-left
   line is its right edge: swapping the ends keeps the text where the scene
   put it. (A canvas's textAlign "left" and "right" are already absolute.) */
export const svgTextAnchor = (anchor, value) => {
  const resolved = anchor === "middle" ? "middle" : anchor === "end" ? "end" : "start";
  if (!isRtlText(value) || resolved === "middle") return resolved;
  return resolved === "start" ? "end" : "start";
};
