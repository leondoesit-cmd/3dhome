/* The drawn glyphs of the commands in js/cadflow_commands.js. js/modeler_icons.js
   spreads them into CAD_ICONS and wraps each in its 20x20 <svg>. */

const stroke = (d, width = 1.3, extra = "") =>
  '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round"' + extra + "/>";
const solid = (d, opacity = 1) =>
  '<path d="' + d + '" fill="currentColor" fill-opacity="' + opacity + '" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>';
const DASH = ' stroke-dasharray="2 1.6"';
const sheet = stroke("M2 3 H18 V13 M10 17 H2 V3 M2 7.5 H18 M2 12 H12 M8 3 V17", 1.1);

export const CADFLOW_ICONS = {
  mirrorcomponent: () => stroke("M10 1.5 V18.5", 1.1, DASH) + solid("M7.5 5 V15 H1.5 V11 H4.5 V5 Z", .35) + stroke("M12.5 5 V15 H18.5 V11 H15.5 V5 Z"),
  updatemirror: () => stroke("M5 2 V18", 1.1, DASH) + stroke("M8 9 A5 5 0 1 1 9.5 14.5 M8 5.5 V9 H11.5"),
  unlinkmirror: () => stroke("M10 1.5 V5 M10 15 V18.5", 1.1, DASH) + solid("M6 6 V14 H1.5 V6 Z", .35) + stroke("M14 6 V14 H18.5 V6 Z M8 8 L12 12 M12 8 L8 12"),
  variablesexport: () => sheet + stroke("M15 11 V18 M12.6 15.6 L15 18 L17.4 15.6"),
  variablesimport: () => sheet + stroke("M15 18 V11.5 M12.6 14 L15 11.5 L17.4 14"),
  explodevideo: () => stroke("M1.5 6 H13 V16 H1.5 Z M13 9.5 L18.5 6.5 V15.5 L13 12.5") + solid("M5.5 8.7 L9.5 11 L5.5 13.3 Z", .5) + stroke("M4 1.5 V4 M7.2 1.5 V4 M10.4 1.5 V4", 1.1),
  assemblyinstructions: () => stroke("M3 2 H17 V18 H3 Z M11 5.5 H14.5 M11 8 H14.5 M6 12.5 H14.5 M6 15 H12", 1.1) + solid("M5.5 5 L8.9 5 V9 H5.5 Z", .35),
  rebuildreport: () => stroke("M10 4.5 A6.5 6.5 0 1 1 9.99 4.5 M8 1.8 H12 M10 1.8 V4.5 M10 11 L13 8") ,
  prevview: () => stroke("M1.5 10 C4.5 4.5 15.5 4.5 18.5 10 C15.5 15.5 4.5 15.5 1.5 10 Z", 1.1) + stroke("M13 10 H7 M9.4 7.6 L7 10 L9.4 12.4"),
  nextview: () => stroke("M1.5 10 C4.5 4.5 15.5 4.5 18.5 10 C15.5 15.5 4.5 15.5 1.5 10 Z", 1.1) + stroke("M7 10 H13 M10.6 7.6 L13 10 L10.6 12.4"),
};
