/* A DXF R2000 (AC1015) file: real entities on named layers with linetypes and
   lineweights, handles and owner links on every record, the way AutoCAD and
   the strict readers want them. Callers give geometry in drawing units, y up.
   Pure text: js/core/dxf_sheet.js decides what goes in it. */

const UNIT_CODE = { mm: 4, cm: 5, m: 6, in: 1 };
const WEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const DEG = 180 / Math.PI, TAU = Math.PI * 2;

const num = (value) => {
  const text = (Math.round(value * 1e8) / 1e8).toFixed(8).replace(/\.?0+$/, "");
  return text === "-0" || text === "" ? "0" : text;
};
const turn = (angle) => { const t = ((angle % TAU) + TAU) % TAU; return TAU - t < 1e-9 ? 0 : t; };

/* R2000 text is code-page text: everything beyond ASCII goes as \U+XXXX, and
   the drafting signs as the %% codes every reader knows. */
export function dxfText(value) {
  return String(value ?? "").replace(/[\\{}]/g, "\\$&").replace(/\r\n?|\n/g, "\\P")
    .replace(/[⌀Ø]/g, "%%c").replace(/°/g, "%%d").replace(/±/g, "%%p")
    .replace(/[^\x20-\x7e]/g, (char) => [...Array(char.length)].map((_, i) => "\\U+" + char.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")).join(""));
}

export class DxfDocument {
  /** layers: {NAME: {color, linetype, weight}}; linetypes: {NAME: [dash, gap …]}
   * in drawing units (positive pen down, negative pen up). */
  constructor({ unit = "mm", layers = {}, linetypes = {} } = {}) {
    this.unit = unit;
    this.layers = { 0: { color: 7 }, ...layers };
    this.linetypes = linetypes;
    this.entities = [];
    this.next = 0x100;
    this.box = null;
  }
  handle() { return (this.next++).toString(16).toUpperCase(); }
  grow(...points) {
    for (const [x, y] of points) {
      this.box = this.box ? { x0: Math.min(this.box.x0, x), y0: Math.min(this.box.y0, y), x1: Math.max(this.box.x1, x), y1: Math.max(this.box.y1, y) } : { x0: x, y0: y, x1: x, y1: y };
    }
  }
  add(type, layer, subclasses) {
    if (!this.layers[layer]) throw new Error("Unknown DXF layer " + layer);
    const out = [[0, type], [5, this.handle()], [330, "1F"], [100, "AcDbEntity"], [8, layer]];
    for (const [name, codes] of subclasses) out.push([100, name], ...codes);
    this.entities.push({ type, layer, codes: out });
  }
  line(layer, x1, y1, x2, y2) {
    this.grow([x1, y1], [x2, y2]);
    this.add("LINE", layer, [["AcDbLine", [[10, x1], [20, y1], [30, 0], [11, x2], [21, y2], [31, 0]]]]);
  }
  circle(layer, x, y, r) {
    this.grow([x - r, y - r], [x + r, y + r]);
    this.add("CIRCLE", layer, [["AcDbCircle", [[10, x], [20, y], [30, 0], [40, r]]]]);
  }
  /** Counter-clockwise from a0 to a1, radians. */
  arc(layer, x, y, r, a0, a1) {
    const span = turn(a1 - a0) || TAU;
    this.grow([x + r * Math.cos(a0), y + r * Math.sin(a0)], [x + r * Math.cos(a1), y + r * Math.sin(a1)]);
    for (let q = 0; q < 4; q++) if (turn(q * Math.PI / 2 - a0) <= span) this.grow([x + r * Math.cos(q * Math.PI / 2), y + r * Math.sin(q * Math.PI / 2)]);
    this.add("ARC", layer, [["AcDbCircle", [[10, x], [20, y], [30, 0], [40, r]]], ["AcDbArc", [[50, turn(a0) * DEG], [51, turn(a1) * DEG]]]]);
  }
  /** Major axis (mx, my) from the centre, minor/major ratio, parameters. */
  ellipse(layer, x, y, mx, my, ratio, a0 = 0, a1 = TAU) {
    /* DXF wants the longer axis named first. A quarter turn of the axes moves
       the parameters back by the same quarter. */
    if (ratio > 1) {
      [mx, my, ratio] = [-my * ratio, mx * ratio, 1 / ratio];
      if (a1 - a0 < TAU - 1e-9) [a0, a1] = [turn(a0 - Math.PI / 2), turn(a1 - Math.PI / 2)];
    }
    const reach = Math.hypot(mx, my);
    this.grow([x - reach, y - reach], [x + reach, y + reach]);
    this.add("ELLIPSE", layer, [["AcDbEllipse", [[10, x], [20, y], [30, 0], [11, mx], [21, my], [31, 0], [210, 0], [220, 0], [230, 1], [40, ratio], [41, a0], [42, a1]]]]);
  }
  polyline(layer, points, closed = false) {
    this.grow(...points);
    this.add("LWPOLYLINE", layer, [["AcDbPolyline", [[90, points.length], [70, closed ? 1 : 0], [43, 0], ...points.flatMap(([x, y]) => [[10, x], [20, y]])]]]);
  }
  /** A filled triangle or quadrilateral as SOLID, anything else as a solid HATCH. */
  fill(layer, points) {
    this.grow(...points);
    if (points.length === 3 || points.length === 4) {
      const [a, b, c, d] = points, ends = d ? [d, c] : [c, c];           // SOLID crosses its last two corners
      this.add("SOLID", layer, [["AcDbTrace", [a, b, ...ends].flatMap(([x, y], i) => [[10 + i, x], [20 + i, y], [30 + i, 0]])]]);
      return;
    }
    this.add("HATCH", layer, [["AcDbHatch", [[10, 0], [20, 0], [30, 0], [210, 0], [220, 0], [230, 1], [2, "SOLID"], [70, 1], [71, 0], [91, 1],
      [92, 2], [72, 0], [73, 1], [93, points.length], ...points.flatMap(([x, y]) => [[10, x], [20, y]]), [97, 0], [75, 0], [76, 1], [98, 0]]]]);
  }
  /** attach: 1-9, rows top/middle/bottom, columns left/centre/right.
   * height is the height of a capital; rotate in degrees, anticlockwise. */
  text(layer, x, y, value, { height, attach = 7, rotate = 0 } = {}) {
    const chunks = dxfText(value).match(/[\s\S]{1,250}/g) || [""];
    this.grow([x, y]);
    /* The turn goes as the text's X direction (11, 21): readers disagree on
       whether MTEXT's own angle, code 50, is degrees or radians. */
    const turned = rotate / DEG;
    this.add("MTEXT", layer, [["AcDbMText", [[10, x], [20, y], [30, 0], [40, height], [41, 0], [71, attach], [72, 1],
      ...chunks.slice(0, -1).map((chunk) => [3, chunk]), [1, chunks.at(-1)], [7, "Standard"], [11, Math.cos(turned)], [21, Math.sin(turned)], [31, 0]]]]);
  }

  toString() {
    const lines = [], put = (...pairs) => { for (const [code, value] of pairs) lines.push(String(code), typeof value === "number" && code >= 10 && code < 60 ? num(value) : String(value)); };
    const box = this.box || { x0: 0, y0: 0, x1: 1, y1: 1 }, section = (name, body) => { put([0, "SECTION"], [2, name]); body(); put([0, "ENDSEC"]); };
    const table = (name, handle, records) => {
      put([0, "TABLE"], [2, name], [5, handle], [330, "0"], [100, "AcDbSymbolTable"], [70, records.length]);
      if (name === "DIMSTYLE") put([100, "AcDbDimStyleTable"]);
      for (const [type, own, codes] of records) put([0, type], [type === "DIMSTYLE" ? 105 : 5, own], [330, handle], [100, "AcDbSymbolTableRecord"], ...codes);
      put([0, "ENDTAB"]);
    };
    const linetypes = [["ByBlock", []], ["ByLayer", []], ["Continuous", []], ...Object.entries(this.linetypes)];
    const layerRows = Object.entries(this.layers).map(([name, spec]) => ["LAYER", this.handle(), [[100, "AcDbLayerTableRecord"], [2, name], [70, 0], [62, spec.color ?? 7], [6, spec.linetype || "Continuous"],
      [370, spec.weight ? WEIGHTS.reduce((best, w) => (Math.abs(w - spec.weight * 100) < Math.abs(best - spec.weight * 100) ? w : best), 0) : -3], [390, "F"]]]);
    const typeRows = linetypes.map(([name, pattern]) => ["LTYPE", this.handle(), [[100, "AcDbLinetypeTableRecord"], [2, name], [70, 0], [3, ""], [72, 65], [73, pattern.length],
      [40, pattern.reduce((sum, part) => sum + Math.abs(part), 0)], ...pattern.flatMap((part) => [[49, part], [74, 0]])]]);
    const height = Math.max(box.y1 - box.y0, 1), viewport = this.handle(), style = this.handle();
    const block = (name, record, begin, end, paper) => put([0, "BLOCK"], [5, begin], [330, record], [100, "AcDbEntity"], ...(paper ? [[67, 1]] : []), [8, "0"], [100, "AcDbBlockBegin"], [2, name], [70, 0],
      [10, 0], [20, 0], [30, 0], [3, name], [1, ""], [0, "ENDBLK"], [5, end], [330, record], [100, "AcDbEntity"], ...(paper ? [[67, 1]] : []), [8, "0"], [100, "AcDbBlockEnd"]);
    const layoutModel = "22", layoutPaper = "1E";

    section("HEADER", () => put([9, "$ACADVER"], [1, "AC1015"], [9, "$DWGCODEPAGE"], [3, "ANSI_1252"], [9, "$INSBASE"], [10, 0], [20, 0], [30, 0],
      [9, "$EXTMIN"], [10, box.x0], [20, box.y0], [30, 0], [9, "$EXTMAX"], [10, box.x1], [20, box.y1], [30, 0], [9, "$LTSCALE"], [40, 1],
      [9, "$LUNITS"], [70, 2], [9, "$MEASUREMENT"], [70, this.unit === "in" ? 0 : 1], [9, "$INSUNITS"], [70, UNIT_CODE[this.unit] ?? 4], [9, "$LWDISPLAY"], [290, 1],
      [9, "$HANDSEED"], [5, (this.next + 16).toString(16).toUpperCase()]));
    section("CLASSES", () => {});
    section("TABLES", () => {
      table("VPORT", "8", [["VPORT", viewport, [[100, "AcDbViewportTableRecord"], [2, "*Active"], [70, 0], [10, 0], [20, 0], [11, 1], [21, 1], [12, (box.x0 + box.x1) / 2], [22, (box.y0 + box.y1) / 2],
        [13, 0], [23, 0], [14, 10], [24, 10], [15, 10], [25, 10], [16, 0], [26, 0], [36, 1], [17, 0], [27, 0], [37, 0], [40, height * 1.1], [41, 1.5], [42, 50], [43, 0], [44, 0], [50, 0], [51, 0],
        [71, 0], [72, 100], [73, 1], [74, 3], [75, 0], [76, 0], [77, 0], [78, 0]]]]);
      table("LTYPE", "5", typeRows);
      table("LAYER", "2", layerRows);
      table("STYLE", "3", [["STYLE", style, [[100, "AcDbTextStyleTableRecord"], [2, "Standard"], [70, 0], [40, 0], [41, 1], [50, 0], [71, 0], [42, 2.5], [3, "arial.ttf"], [4, ""]]]]);
      table("VIEW", "6", []);
      table("UCS", "7", []);
      table("APPID", "9", [["APPID", "12", [[100, "AcDbRegAppTableRecord"], [2, "ACAD"], [70, 0]]]]);
      table("DIMSTYLE", "A", [["DIMSTYLE", "27", [[100, "AcDbDimStyleTableRecord"], [2, "Standard"], [70, 0]]]]);
      table("BLOCK_RECORD", "1", [["BLOCK_RECORD", "1F", [[100, "AcDbBlockTableRecord"], [2, "*Model_Space"], [340, layoutModel]]],
        ["BLOCK_RECORD", "1B", [[100, "AcDbBlockTableRecord"], [2, "*Paper_Space"], [340, layoutPaper]]]]);
    });
    section("BLOCKS", () => { block("*Model_Space", "1F", "20", "21"); block("*Paper_Space", "1B", "1C", "1D", true); });
    section("ENTITIES", () => { for (const entity of this.entities) put(...entity.codes); });
    section("OBJECTS", () => {
      const dictionary = (own, owner, entries) => put([0, "DICTIONARY"], [5, own], [330, owner], [100, "AcDbDictionary"], [281, 1], ...entries.flatMap(([name, handle]) => [[3, name], [350, handle]]));
      dictionary("C", "0", [["ACAD_GROUP", "D"], ["ACAD_LAYOUT", "1A"], ["ACAD_PLOTSTYLENAME", "E"]]);
      dictionary("D", "C", []);
      dictionary("1A", "C", [["Layout1", layoutPaper], ["Model", layoutModel]]);
      put([0, "ACDBDICTIONARYWDFLT"], [5, "E"], [330, "C"], [100, "AcDbDictionary"], [281, 1], [3, "Normal"], [350, "F"], [100, "AcDbDictionaryWithDefault"], [340, "F"],
        [0, "ACDBPLACEHOLDER"], [5, "F"], [330, "E"]);
      const layout = (own, name, record, flags, order) => put([0, "LAYOUT"], [5, own], [330, "1A"], [100, "AcDbPlotSettings"], [1, ""], [2, "none_device"], [4, ""], [6, ""],
        [40, 0], [41, 0], [42, 0], [43, 0], [44, 0], [45, 0], [46, 0], [47, 0], [48, 0], [49, 0], [140, 0], [141, 0], [142, 1], [143, 1], [70, flags], [72, 1], [73, 0], [74, 5], [7, ""], [75, 16],
        [147, 1], [148, 0], [149, 0], [100, "AcDbLayout"], [1, name], [70, 1], [71, order], [10, 0], [20, 0], [11, 12], [21, 9], [12, 0], [22, 0], [32, 0],
        [14, box.x0], [24, box.y0], [34, 0], [15, box.x1], [25, box.y1], [35, 0], [146, 0], [13, 0], [23, 0], [33, 0], [16, 1], [26, 0], [36, 0], [17, 0], [27, 1], [37, 0], [76, 0], [330, record]);
      layout(layoutPaper, "Layout1", "1B", 688, 1);
      layout(layoutModel, "Model", "1F", 1712, 0);
    });
    put([0, "EOF"]);
    return lines.join("\r\n") + "\r\n";
  }
}
