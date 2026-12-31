/* The CAD editor welcome screen's Samples row: ready-made parts, each a
   Planchard tutorial reproduction with a rendered thumbnail (catalogue in
   js/core/cad_samples.js, files under assets/cad-samples/). Picking one opens
   a fresh, unsaved copy under a new key, so it never replaces a saved model;
   openModeler() still asks before discarding unsaved edits. */
import {
  CAD_SAMPLES, CAD_SAMPLE_TEXT, cadSampleById, cadSampleDocument,
  cadSampleDocumentUrl, cadSampleText, cadSampleThumbUrl,
} from "../core/cad_samples.js";
import { sampleBodies } from "../core/sample_bodies.js";
import { getLang } from "../i18n.js";
import { flash } from "./drawing_sheet_touch.js";
import { E, openModeler } from "../modeler.js";

function sampleWords(pair) {
  return String(cadSampleText(pair, getLang())).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
  });
}

function welcomeSampleTile(sample) {
  return '<button type="button" data-welcome-sample="' + sample.id + '" class="md-welcome-tile">' +
    '<span class="md-welcome-art art-' + sample.art + '" aria-hidden="true">' +
      '<img class="md-cad-glyph" src="' + cadSampleThumbUrl(sample) + '" alt="" width="176" height="124" loading="lazy" decoding="async">' +
      '<em>' + sampleWords(CAD_SAMPLE_TEXT.badge) + '</em></span>' +
    '<span class="md-welcome-meta"><b>' + sampleWords(sample.title) + '</b><small>' + sampleWords(sample.desc) + '</small></span>' +
  '</button>';
}

/* The section sits right after the start grid. It is built here rather than
   in the editor's markup (buildEditorShellMarkup is frozen at its size), and
   re-rendered on every open so a language switch relabels it. */
function renderWelcomeSamples(scroll, start, onPick) {
  if (!scroll || !start) return null;
  var section = scroll.querySelector("#mdWelcomeSamplesSection");
  if (!section) {
    section = document.createElement("div");
    section.id = "mdWelcomeSamplesSection";
    section.className = "md-welcome-samples";
    start.insertAdjacentElement("afterend", section);
  }
  section.innerHTML =
    '<h4 class="md-welcome-group"><i class="ph ph-cube-focus"></i>' + sampleWords(CAD_SAMPLE_TEXT.group) + '</h4>' +
    '<div class="md-welcome-grid" id="mdWelcomeSamples">' + CAD_SAMPLES.map(welcomeSampleTile).join("") + '</div>';
  section.querySelectorAll("[data-welcome-sample]").forEach(function (tile) {
    tile.addEventListener("click", function () { onPick(tile.getAttribute("data-welcome-sample")); });
  });
  return section;
}

/* Resolves true once the sample is the open document, false when it could
   not load or the user kept their unsaved work. */
async function openWelcomeSample(id) {
  var sample = cadSampleById(id);
  if (!sample) return false;
  var shipped;
  try {
    var response = await fetch(cadSampleDocumentUrl(sample));
    if (!response.ok) throw new Error("HTTP " + response.status);
    shipped = await response.json();
  } catch (error) {
    flash(cadSampleText(CAD_SAMPLE_TEXT.loadFailed, getLang()));
    return false;
  }
  var def = cadSampleDocument(shipped, sample, { lang: getLang() });
  def.parts = sampleBodies(def);
  await openModeler(null, def, null);
  return !!(E.def && E.def.key === def.key);
}

export { openWelcomeSample, renderWelcomeSamples };
