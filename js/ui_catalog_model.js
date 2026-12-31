/* The maker's own 3D file for a catalogue product: read from the shop when its
   page names one, else a file the user downloaded from the maker. From then on
   the product is placed as that model, at the listed size. */
import { FURN } from "./furniture.js";
import { flash } from "./ui.js";
import { saveCatalog } from "./catalog/store.js";
import { catError, catText as c } from "./catalog_strings.js";
import { importProductModel, modelErrorText } from "./ui_import_model.js";
import { MODEL_ACCEPT } from "./model_import/read.js";

async function fromShop(url) {
  let r;
  try { r = await fetch("/api/catalog?" + new URLSearchParams({ model: url })); } catch { throw Object.assign(new Error("offline"), { code: "offline" }); }
  if (!r.ok) throw Object.assign(new Error("refused"), { code: (await r.json().catch(() => null))?.error || "offline" });
  return new File([await r.blob()], "model.glb");
}

export function modelButton(product, catalog, place) {
  const used = !!product.mesh && !!FURN[product.mesh], b = document.createElement("button"), icon = document.createElement("i"), label = c(used ? "model3dOn" : "model3d");
  b.type = "button"; b.className = "cat-model" + (used ? " on" : ""); b.title = label; b.setAttribute("aria-label", label);
  icon.className = "ph ph-cube"; b.append(icon);
  const use = async (files) => {
    try {
      await importProductModel(files, product, (key, now) => {
        product.mesh = key; product.own = { ...product.own, mesh: key };
        saveCatalog(catalog).catch(() => flash(catError("store"), "error"));
        if (now) place(product, catalog);
      });
    } catch (error) { flash(modelErrorText(error), "error"); }
  };
  const choose = () => {
    const input = document.createElement("input");
    input.type = "file"; input.multiple = true; input.accept = MODEL_ACCEPT;
    input.onchange = () => { if (input.files.length) use([...input.files]); };
    input.click();
  };
  b.onclick = async () => {
    if (!/^https?:/.test(product.model || "") || used) return choose();
    b.disabled = true; flash(c("modelReading"));
    try { await use([await fromShop(product.model)]); } catch (error) { flash(c("modelFailed", { why: catError(error.code) }), "error"); product.model = ""; } // the next press asks for a file
    b.disabled = false;
  };
  return b;
}
