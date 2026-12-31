/* The drawn glyphs of the drawing annotation, table and DXF commands (ids as in
   js/drawing_annotation_commands.js). js/modeler_icons.js spreads them into
   CAD_ICONS and wraps each in its 20x20 <svg>. */

const stroke = (d, width = 1.35, extra = "") =>
  '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round"' + extra + "/>";
const solid = (d, opacity = 1) =>
  '<path d="' + d + '" fill="currentColor" fill-opacity="' + opacity + '" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>';
const ring = (x, y, r) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="none" stroke="currentColor" stroke-width="1.1"/>';

export const DRAWING_ANNOTATION_ICONS = {
  ordinatedims: () => stroke("M3 2 V17 H18", 1.6) + stroke("M7 17 V7 M11 17 V11 M15 17 V4", 1.1) + ring(3, 17, 1.6),
  baselinedims: () => stroke("M3 2 V18", 1.8) + stroke("M3 5 H9 M7 3.5 L9 5 L7 6.5 M3 10 H13 M11 8.5 L13 10 L11 11.5 M3 15 H17 M15 13.5 L17 15 L15 16.5", 1.15),
  holetable: () => stroke("M2 3 H18 V17 H2 Z M2 7.5 H18 M2 12.25 H18 M8 3 V17", 1.1) + ring(5, 9.9, 1.4) + ring(5, 14.6, 1.4),
  gdt: () => stroke("M1 6 H19 V14 H1 Z M8.5 6 V14") + ring(4.75, 10, 2) + stroke("M4.75 7 V13 M1.8 10 H7.7", .8) +
    stroke("M11.5 12.3 L13.75 7.7 L16 12.3 M12.4 10.8 H15.1", 1.1),
  datumfeature: () => stroke("M6 2 H14 V9 H6 Z M8 7.5 L10 3.5 L12 7.5 M8.8 6.2 H11.2 M10 9 V13", 1.1) + solid("M10 12.5 L13 17 H7 Z") + stroke("M2 17 H18", 1.6),
  surfacefinish: () => stroke("M3 9 L7.5 16 L13.5 3 H19", 1.6) + stroke("M4.9 12 H9.3") + stroke("M1 16.2 H19", .8),
  weldsymbol: () => stroke("M7 9 H18 L19.5 7 M18 9 L19.5 11 M7 9 L2 17 M2 17 L2.4 13.8 M2 17 L4.9 15.7") + solid("M10 9 V14.5 L15.5 9 Z", .35) + ring(7, 9, 1.7),
  revisiontable: () => stroke("M2 3 H15 V8.5 M9.5 13 H2 V3 M2 7 H15 M6 3 V13", 1.15) + stroke("M18.5 14.5 A3.6 3.6 0 1 1 16.4 11.2 M16.6 9 V11.4 H14.2"),
  drawingdxf: () => stroke("M4 2 H12 L16 6 V18 H4 Z M12 2 V6 H16") + stroke("M6.5 14.5 C8 8.5 12 16 13.5 10", 1.2) + ring(6.5, 14.5, 1) + ring(13.5, 10, 1),
  flatdxf: () => solid("M7 2 H13 V6 H18 V14 H13 V18 H7 V14 H2 V6 H7 Z", .18) + stroke("M7 6 H13 V14 H7 Z", .9, ' stroke-dasharray="1.6 1.4"'),
};
