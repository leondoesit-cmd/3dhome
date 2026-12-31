/* "My 3D models": the imported pieces of this browser's library, and the
   import dialog (js/model_import reads and shrinks the file, js/mesh_models.js
   makes a catalogue piece of the result). */
import { canEditPlan, S } from "./state.js";
import { addFurnItem, flash, openModal } from "./ui.js";
import { refreshCatalogSelect } from "./model_catalog.js";
import { asLengthInput, fmtLen, parseLen } from "./display_units.js";
import { loadThumbCache, thumbAsync } from "./thumbs.js";
import { FURN } from "./furniture.js";
import {
  MAX_IMAGE_CHARS, MAX_PARTS, cleanMeshModel, libraryMeshModels, meshModelKey, registerMeshModel, removeMeshModel, saveMeshModel, setInLibrary,
} from "./mesh_models.js";
import { ModelFileError } from "./model_import/gltf.js";
import { MAX_FILE_BYTES, MODEL_ACCEPT, imageMime, readModelFiles } from "./model_import/read.js";
import {
  UNIT_CM, UP_AXES, encodeMesh, guessUnit, mergeParts, meshBounds, orient, silhouette, simplify, sizedLike, triangleCount, withNormals,
} from "./model_import/mesh.js";
import { drawMeshPreview } from "./model_import/preview.js";
import { catText } from "./catalog_strings.js";
import { toolText } from "./model_tools_strings.js";

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function button(label, run, cls) {
  const b = el("button", cls, label);
  b.type = "button"; b.onclick = run;
  return b;
}
function field(label, input) {
  const row = el("label", "mi-field");
  row.append(el("span", null, label), input);
  return row;
}
function choice(options, value) {
  const s = el("select");
  options.forEach(([v, label]) => s.add(new Option(label, v)));
  s.value = value;
  return s;
}
const cm2 = (v) => Math.round(v * 100) / 100;
const nextFrame = () => new Promise((done) => setTimeout(done, 30)); // let the message paint first
const errorText = (e) => toolText("mi_e_" + (e instanceof ModelFileError ? e.code : "broken"), { detail: e.detail || "" });

/* ---- reading --------------------------------------------------------------- */
async function readFiles(list) {
  const files = [];
  let total = 0;
  for (const f of list) {
    total += f.size;
    if (total > MAX_FILE_BYTES) throw new ModelFileError("size", String(MAX_FILE_BYTES / 1048576));
    files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  return readModelFiles(files);
}

/* A texture small enough to live in a project: 1024 px, less if it must. The
   mean colour stands in for it in the dialog's preview. */
async function shrinkImage(image) {
  const mime = imageMime(image.bytes);
  if (!mime) return null;
  let bitmap = null;
  try { bitmap = await createImageBitmap(new Blob([image.bytes], { type: mime })); } catch (_) { return null; }
  const canvas = el("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  let url = null;
  for (let side = 1024; side >= 128 && !url; side /= 2) {
    const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * k)); canvas.height = Math.max(1, Math.round(bitmap.height * k));
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const got = canvas.toDataURL("image/webp", 0.85);
    if (got.length <= Math.min(MAX_IMAGE_CHARS, 600000)) url = got;
  }
  canvas.width = canvas.height = 8;
  ctx.drawImage(bitmap, 0, 0, 8, 8);
  bitmap.close();
  const px = ctx.getImageData(0, 0, 8, 8).data, mean = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) mean[k] += px[i + k] / 64 / 255;
  return url && { url, mean };
}
async function preparePictures(parts, notes) {
  const done = new Map();
  for (const p of parts) {
    const image = p.material.image;
    if (!image || typeof image === "string") continue;
    if (!done.has(image)) done.set(image, await shrinkImage(image));
    const small = done.get(image);
    if (!small) notes.add("texture");
    p.material = { ...p.material, image: small ? small.url : null, tint: small ? small.mean.map((v, k) => v * p.material.color[k]) : undefined };
  }
}

/* ---- the import dialog ------------------------------------------------------ */
const DETAIL = [["5000", "mi_detail_low"], ["20000", "mi_detail_mid"], ["60000", "mi_detail_high"]];

function drawPlan(canvas, loops, w, d) {
  const c = canvas.getContext("2d"), css = getComputedStyle(canvas), k = 0.84 * Math.min(canvas.width / w, canvas.height / d);
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.save();
  c.translate(canvas.width / 2, canvas.height / 2);
  c.beginPath();
  loops.forEach((l) => { l.forEach(([x, z], i) => c[i ? "lineTo" : "moveTo"](x * w * k, z * d * k)); c.closePath(); });
  c.fillStyle = css.getPropertyValue("--btn-bg"); c.fill("evenodd");
  c.strokeStyle = css.color; c.lineWidth = 1.5; c.stroke();
  c.strokeStyle = css.getPropertyValue("--accent"); c.lineWidth = 4;
  c.beginPath(); c.moveTo(-w * k / 2, d * k / 2 + 6); c.lineTo(w * k / 2, d * k / 2 + 6); c.stroke();
  c.restore();
}

/* The colour the piece has on the plan: its largest part's, picture included. */
function mainColour(mesh) {
  const m = mesh.reduce((a, b) => (b.index.length > a.index.length ? b : a)).material;
  return "#" + (m.tint || m.color).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

/** A 3D file for a catalogue product: named and sized like it. done(key, place). */
export async function importProductModel(list, product, done) {
  const file = await readFiles(list), notes = new Set(file.notes);
  await preparePictures(file.parts, notes);
  openImport({ ...file, name: product.name || file.name, notes: [...notes] }, { product, done });
}
export { errorText as modelErrorText };

function openImport(file, { product = null, done = null } = {}) {
  const dlg = openModal(toolText("mi_setup"));
  dlg.modal.classList.add("mi-modal");
  const notes = new Set(file.notes);
  const total = triangleCount(file.parts), listed = product && [product.w, product.h, product.d].some((v) => v > 0) ? [product.w, product.h, product.d] : null;
  const raw = meshBounds(file.parts).size;
  const st = { turn: 0, mesh: null, box: null, loops: null, size: null };
  const name = el("input"); name.type = "text"; name.maxLength = 60; name.value = file.name;
  const unit = choice(Object.keys(UNIT_CM).map((u) => [u, toolText("mi_unit_" + u)]), guessUnit(raw, file.kind));
  const up = choice(UP_AXES.map((a) => [a, a.toUpperCase().replace("-", "−")]), file.kind === "stl" ? "+z" : "+y");
  const detail = choice(DETAIL.map(([n, key]) => [n, toolText(key)]), "20000");
  const ratio = el("input"); ratio.type = "checkbox"; ratio.checked = true;
  const price = el("input"); price.type = "number"; price.min = "0"; price.step = "1"; price.inputMode = "numeric";
  const sizes = ["w", "h", "d"].map(() => el("input"));
  sizes.forEach((i, k) => { i.dataset.axis = "whd"[k]; });
  const view = el("canvas", "mi-canvas"), plan = el("canvas", "mi-canvas");
  view.width = plan.width = 440; view.height = plan.height = 340;
  const shape = el("small", "mi-note", catText("modelShape")), counts = el("small"), status = el("p", "mi-status error");
  status.setAttribute("role", "status"); shape.hidden = true;

  function showSizes() { sizes.forEach((input, i) => asLengthInput(input, st.size[i], "furniture")); }
  /* axis, turn or detail changed: a new mesh; the size starts from the file's */
  function rebuild(keepSize) {
    const turned = mergeParts(orient(file.ready, up.value, st.turn));
    st.mesh = simplify(turned, Number(detail.value));
    st.box = meshBounds(st.mesh);
    if (!keepSize) st.size = st.box.size.map((v) => cm2(v * UNIT_CM[unit.value]));
    if (!keepSize && listed) { const fit = sizedLike(st.size, listed); st.size = fit.size; shape.hidden = !fit.off; }
    st.loops = silhouette(st.mesh, st.box);
    counts.textContent = toolText("mi_counts", { from: total.toLocaleString("en-US"), to: triangleCount(st.mesh).toLocaleString("en-US") });
    showSizes();
    draw();
  }
  function draw() {
    drawMeshPreview(view, st.mesh, st.box);
    drawPlan(plan, st.loops, st.size[0] || 1, st.size[2] || 1);
  }
  sizes.forEach((input, i) => {
    input.onchange = () => {
      const cm = parseLen(input.value, "furniture");
      if (!(cm > 0)) { showSizes(); return; }
      const k = cm / (st.size[i] || cm);
      st.size = st.size.map((v, j) => (j === i ? cm : ratio.checked ? cm2(v * k) : v));
      showSizes(); draw();
    };
  });
  unit.onchange = up.onchange = () => rebuild(false);
  detail.onchange = () => rebuild(true);

  async function add(place) {
    status.textContent = "";
    if (!st.size.every((v) => v >= 0.5 && v <= 800)) { status.textContent = toolText("mi_badSize"); return; }
    const [w, h, d] = st.size, def = { name: name.value.trim() || file.name || "3D model", w, h, d, price: Number(price.value) || 0,
      col: mainColour(st.mesh), outline: st.loops, parts: encodeMesh(st.mesh, st.box) };
    def.key = meshModelKey(def);
    const clean = def.parts.length <= MAX_PARTS && cleanMeshModel(def);
    if (!clean) { status.textContent = toolText("mi_e_heavy"); return; }
    registerMeshModel(clean);
    setInLibrary(def.key, true);
    refreshCatalogSelect();
    dlg.close();
    try {
      await saveMeshModel(clean);
      flash(toolText("mi_added", { name: clean.name }), "success");
    } catch (_) { flash(toolText("mi_notStored"), "error"); }
    if (done) done(def.key, place); else if (place) placeModel(def.key);
  }

  const ratioRow = el("label", "check-row"); ratioRow.append(ratio, el("span", null, toolText("mi_ratio")));
  const sizeRow = el("div", "mi-sizes"); sizeRow.append(...["mi_w", "mi_h", "mi_d"].map((k, i) => field(toolText(k), sizes[i])));
  const turn = button(toolText("mi_turn"), () => { st.turn = (st.turn + 1) % 4; rebuild(false); });
  const pictures = el("div", "mi-pictures");
  [[view, "mi_view3d"], [plan, "mi_viewPlan"]].forEach(([c, key]) => {
    const f = el("figure"); c.setAttribute("role", "img"); c.setAttribute("aria-label", toolText(key));
    f.append(c, el("figcaption", null, toolText(key))); pictures.append(f);
  });
  const form = el("div", "mi-form");
  form.append(field(toolText("mi_name"), name), field(toolText("mi_unit"), unit), field(toolText("mi_up"), up), turn, field(toolText("mi_detail"), detail), field(toolText("mi_price"), price));
  dlg.body.append(pictures, form, sizeRow, ratioRow, shape, counts, status);
  dlg.actions.append(button(toolText("cancel"), dlg.close), button(toolText("mi_add"), () => add(false)), button(toolText("mi_addPlace"), () => add(true), "btn-accent"));

  file.ready = file.parts.map(withNormals);
  if (listed) { // a file drawn sideways: turned so its long side follows the listed width
    const own = meshBounds(orient(file.ready, up.value, 0)).size;
    if (sizedLike([own[2], own[1], own[0]], listed).spread < sizedLike(own, listed).spread * 0.98) st.turn = 1;
  }
  rebuild(false);
  notes.forEach((n) => dlg.body.insertBefore(el("small", "mi-note", toolText("mi_n_" + n)), status));
}

/* Into the middle of the view, or onto the point selected on the plan. */
function placeModel(key) {
  if (!canEditPlan() || !FURN[key]) return;
  addFurnItem(key);
}

/* ---- the library ------------------------------------------------------------ */
export function openMeshLibrary() {
  const dlg = openModal(toolText("mi_title"));
  dlg.modal.classList.add("mi-modal");
  const input = el("input"); input.type = "file"; input.multiple = true; input.accept = MODEL_ACCEPT; input.hidden = true;
  const drop = el("div", "mi-drop"), list = el("div", "mi-list"), status = el("p", "mi-status");
  status.setAttribute("role", "status");

  async function take(files) {
    if (!files?.length) return;
    status.classList.remove("error");
    status.textContent = toolText("mi_reading");
    await nextFrame();
    try {
      const file = await readFiles([...files]), notes = new Set(file.notes);
      await preparePictures(file.parts, notes);
      file.notes = [...notes];
      if (dlg.overlay.isConnected) openImport(file); // openModal takes this dialog's place
    } catch (error) {
      status.classList.add("error");
      status.textContent = errorText(error);
    }
    input.value = "";
  }
  input.onchange = () => take(input.files);
  drop.append(button(toolText("mi_choose"), () => input.click(), "btn-accent"), el("span", "t", toolText("mi_drop")), input);
  const over = (on) => (e) => { e.preventDefault(); drop.classList.toggle("over", on); };
  drop.addEventListener("dragover", over(true));
  drop.addEventListener("dragleave", over(false));
  drop.addEventListener("drop", (e) => { over(false)(e); take(e.dataTransfer.files); });

  function draw() {
    const models = libraryMeshModels();
    list.replaceChildren(...(models.length ? models.map((def) => {
      const row = el("div", "mi-row"), pic = el("img"), text = el("div");
      pic.alt = "";
      loadThumbCache().then(() => thumbAsync(def.key)).then((url) => { if (url) pic.src = url; }, () => {});
      text.append(el("strong", null, def.name), el("small", null, [def.w, def.d, def.h].map((v) => fmtLen(v, "furniture")).join(" × ")));
      row.append(pic, text, button(toolText("mi_place"), () => { dlg.close(); placeModel(def.key); }),
        button(toolText("mi_remove"), async () => {
          if (!window.confirm(toolText("mi_confirmRemove", { name: def.name }))) return;
          try { await removeMeshModel(def.key); } catch (_) { /* never stored */ }
          setInLibrary(def.key, false);
          refreshCatalogSelect(); draw();
        }, "danger"));
      return row;
    }) : [el("p", "t", toolText("mi_none"))]));
  }
  dlg.body.append(el("p", "t", toolText("mi_intro")), drop, status, list);
  dlg.actions.append(button(toolText("close"), dlg.close));
  draw();
}
