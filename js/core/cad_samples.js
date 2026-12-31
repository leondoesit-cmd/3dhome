/* The CAD editor's ready-made sample parts: the welcome screen's Samples row
   (js/modeler/welcome_samples.js). Each sample is a Planchard tutorial
   reproduction or drawing-tutorial part taken from tests/fixtures/ (each
   one clean in both the editor's own rebuild and the exact kernel; the
   Planchard BULB is left out until its Dome's face reference resolves in the
   editor's rebuild) and shipped, with a rendered
   thumbnail, under assets/cad-samples/ by tools/cad_samples_build.mjs.

   Pure on purpose (no DOM, no i18n import): the Node tests read the same
   catalogue and rebuild every shipped document through the kernel. Labels are
   [he, en] pairs in the editor's TXT order; js/modeler_strings.js is frozen at
   its size, so the samples carry their own words. */

export const CAD_SAMPLE_DIR = "assets/cad-samples/";

export const CAD_SAMPLE_TEXT = {
  group: ["דוגמאות", "Samples"],
  badge: ["דוגמה", "Sample"],
  docName: ["{name} (דוגמה)", "{name} (sample)"],
  loadFailed: ["לא ניתן לפתוח את הדוגמה", "Couldn't open the sample"],
};

/* `art` picks one of the welcome screen's existing tile gradients. */
export const CAD_SAMPLES = [
  { id: "soap-case", art: "cyl", title: ["קופסת סבון", "Soap case"],
    desc: ["שליפה, עיגול פינות וקליפה", "Extrude, fillet and shell"] },
  { id: "bracket", art: "box", title: ["תושבת משופעת", "Tapered bracket"],
    desc: ["חיתוכים, קידוח ושרטוט עם חתך", "Cuts, a hole and a section drawing"] },
  { id: "stepped-tube", art: "sph", title: ["צינור מדורג", "Stepped tube"],
    desc: ["שלוש שליפות וקידוח עיוור", "Three bosses and a blind bore"] },
  { id: "o-ring", art: "assembly", title: ["טבעת O", "O-ring"],
    desc: ["גריפה עם טבלת תצורות", "Sweep driven by a design table"] },
];

export function cadSampleText(pair, lang) {
  return pair[lang === "en" ? 1 : 0];
}

export function cadSampleById(id) {
  return CAD_SAMPLES.find(function (sample) { return sample.id === id; }) || null;
}

export function cadSampleDocumentUrl(sample) {
  return CAD_SAMPLE_DIR + sample.id + ".json";
}

export function cadSampleThumbUrl(sample) {
  return CAD_SAMPLE_DIR + sample.id + ".png";
}

/* Identity, caches and derived bodies never ship: a sample is design intent
   (sketches, features, history, drawing), rebuilt on open. */
const IDENTITY_KEYS = ["id", "key", "definitionId", "name", "parts", "exactTopologyCache", "verifiedExactTopology"];

export function shippedCadSample(source) {
  var document = JSON.parse(JSON.stringify(source && source.document || source));
  IDENTITY_KEYS.forEach(function (key) { delete document[key]; });
  document.parts = [];
  return document;
}

/* The document a sample opens as: a fresh copy under a key no saved model
   has, so saving it adds a new library entry and never replaces one. */
export function cadSampleDocument(shipped, sample, options) {
  if (!shipped || !Array.isArray(shipped.features) || !shipped.features.length || !Array.isArray(shipped.sketches))
    throw new Error("Sample " + (sample && sample.id) + " has no feature history");
  var opts = options || {};
  var document = shippedCadSample(shipped);
  document.key = opts.key || "cm_" + Date.now().toString(36);
  var name = cadSampleText(sample.title, opts.lang);
  if (document.drawing?.title) document.drawing.title.title = name; // the title block names the part
  document.name = cadSampleText(CAD_SAMPLE_TEXT.docName, opts.lang).replace("{name}", name);
  return document;
}
