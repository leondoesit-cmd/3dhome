// STEP export that keeps the product tree: part and instance names, nested
// assemblies as NEXT_ASSEMBLY_USAGE_OCCURRENCE, shared parts written once, and
// body colours, through OpenCascade's XCAF document and STEPCAFControl writer.
//
//   node: { name, instanceName?, color?, placement?, brep } or { …, children:[node] }
// placement is { matrix: 9 numbers by row, translation:{x,y,z} } in the parent.
// Nodes that share one `brep` object (or one `key`) become instances of one product.
import { loadCadKernel } from "../cad_kernel.js";

const RGB = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

export async function exportStructuredStep(root, { outputUnit = "MM" } = {}) {
  const oc = await loadCadKernel(), owned = [], keep = (value) => { owned.push(value); return value; };
  const text = (value) => keep(new oc.TCollection_ExtendedString_2(String(value), true));
  const document = keep(new oc.Handle_TDocStd_Document_2(new oc.TDocStd_Document(text("XmlXCAF"))));
  const path = "/structured-" + Math.random().toString(36).slice(2) + ".step";
  try {
    const main = keep(document.get().Main());
    const shapes = keep(oc.XCAFDoc_DocumentTool.ShapeTool(main)).get(), colours = keep(oc.XCAFDoc_DocumentTool.ColorTool(main)).get();
    oc.XCAFDoc_ShapeTool.SetAutoNaming(false);
    const products = new Map(), name = (label, value) => { oc.TDataStd_Name.Set_1(label, text(value)).delete?.(); };
    const paint = (label, colour) => {
      const m = RGB.exec(colour || ""); if (!m) return;
      const rgb = keep(new oc.Quantity_Color_3(...m.slice(1).map((v) => parseInt(v, 16) / 255), oc.Quantity_TypeOfColor.Quantity_TOC_sRGB));
      colours.SetColor_2(label, rgb, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
    };
    const define = (node) => {
      const key = node.key ?? node.brep ?? node;
      if (products.has(key)) return products.get(key);
      let label;
      if (node.children) {
        label = keep(shapes.NewShape());
        for (const child of node.children) {
          const product = define(child), at = child.placement, trsf = keep(new oc.gp_Trsf_1());
          if (at) { const m = at.matrix, t = at.translation; trsf.SetValues(m[0], m[1], m[2], t.x, m[3], m[4], m[5], t.y, m[6], m[7], m[8], t.z); }
          const instance = keep(shapes.AddComponent_1(label, product, keep(new oc.TopLoc_Location_2(trsf))));
          name(instance, child.instanceName || child.name || "Part");
        }
      } else {
        if (!node.brep?.shape) throw new Error("STEP export needs an exact body for " + (node.name || "a part"));
        label = keep(shapes.AddShape(node.brep.shape, false, false));
        paint(label, node.color);
      }
      name(label, node.name || "Part");
      products.set(key, label);
      return label;
    };
    define(root);
    shapes.UpdateAssemblies();
    // Units are read when a writer is constructed; the first one registers them.
    keep(new oc.STEPControl_Writer_1());
    oc.Interface_Static.SetCVal("xstep.cascade.unit", "CM");
    oc.Interface_Static.SetCVal("write.step.unit", String(outputUnit).toUpperCase());
    oc.XCAFDoc_DocumentTool.SetLengthUnit_1(document, 0.01);
    const writer = keep(new oc.STEPCAFControl_Writer_1());
    writer.SetColorMode(true); writer.SetNameMode(true);
    if (!writer.Transfer_1(document, oc.STEPControl_StepModelType.STEPControl_AsIs, null, keep(new oc.Message_ProgressRange_1()))) throw new Error("STEP transfer failed");
    if (writer.Write(path).value !== oc.IFSelect_ReturnStatus.IFSelect_RetDone.value) throw new Error("STEP writer failed");
    return new Uint8Array(oc.FS.readFile(path));
  } finally {
    try { oc.FS.unlink(path); } catch (_) { /* nothing was written */ }
    for (const value of owned.reverse()) try { value.delete?.(); } catch (_) { /* already released by its owner */ }
  }
}

/* The product structure of a STEP file, read from its text: names, colours and
   who instances whom. Used to verify exports without a CAD system. */
export function readStepStructure(bytes) {
  const text = (typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes)).replace(/\r?\n\s*/g, "");
  const entities = new Map();
  for (const m of text.matchAll(/#(\d+)\s*=\s*([A-Z_0-9]*)\s*\(((?:'(?:[^']|'')*'|[^';])*)\)\s*;/g)) entities.set(Number(m[1]), { type: m[2], args: m[3] });
  const decode = (s) => s.replace(/''/g, "'").replace(/\\X2\\([0-9A-F]+)\\X0\\/g, (_, hex) => hex.match(/.{4}/g).map((h) => String.fromCharCode(parseInt(h, 16))).join(""));
  const strings = (e) => [...e.args.matchAll(/'((?:[^']|'')*)'/g)].map((m) => decode(m[1])), refs = (e) => [...e.args.replace(/'(?:[^']|'')*'/g, "").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  const of = (type) => [...entities].filter(([, e]) => e.type === type);
  const productOf = (definition) => { const formation = entities.get(refs(entities.get(definition))[0]); return strings(entities.get(refs(formation)[0]))[0]; };
  return {
    products: of("PRODUCT").map(([, e]) => strings(e)[0]),
    usages: of("NEXT_ASSEMBLY_USAGE_OCCURRENCE").map(([, e]) => ({ name: strings(e)[1], parent: productOf(refs(e)[0]), child: productOf(refs(e)[1]) })),
    colours: of("COLOUR_RGB").map(([, e]) => e.args.split(",").slice(-3).map(Number)),
    styled: of("STYLED_ITEM").concat(of("OVER_RIDING_STYLED_ITEM")).length,
    solids: of("MANIFOLD_SOLID_BREP").length + of("BREP_WITH_VOIDS").length,
    dangling: [...entities.values()].flatMap(refs).filter((id) => !entities.has(id)),
    millimetres: /SI_UNIT\(\.MILLI\.,\.METRE\.\)/.test(text),
  };
}
