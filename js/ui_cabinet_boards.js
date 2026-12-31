/* "My boards" in the designer's Look pane: the user's own supplier boards, as
   colour swatches and as sheets. One pick sets both the colour and the stock,
   because one board is both (js/cabinet/custom_boards.js). */
import { S } from "./state.js";
import { STD } from "./cabinet.js";
import { cleanBoard, customBoards, forgetBoard, inLibrary, isCustomBoard, projectBoards, saveBoard } from "./cabinet/custom_boards.js";
import { desLen, desT } from "./cabinet_design_strings.js";
import { E, api, btn, checkbox, el, numInput, row, sp } from "./ui_cabinet_ctx.js";

const FIN = { front: "finFront", carcass: "finCarcass" };
export const fitsFronts = (b) => Math.abs(b.t - STD.doorT) < 0.01;

/* The board for a role: colour, sheet and — for the carcass — its thickness. */
export function useBoard(role, board) {
  const s = sp();
  if (role === "front" && !fitsFronts(board)) { api.flashHint(desT("bFrontT", { v: desLen(board.t) })); return; }
  api.act(desT("opBoard") + " · " + board.name);
  s[FIN[role]] = board.id;
  s.stock = { ...s.stock, [role]: board.id };
  if (role === "carcass") { if (!s.shelf || s.shelf === s.panel) s.shelf = board.t; s.panel = board.t; }
  api.changed(true);
}
/* A plain colour, or another sheet, picked where one of the user's boards was:
   the other half of the pair lets go of it too. */
export function finishPicked(role, id) {
  const s = sp();
  s[FIN[role]] = id;
  if (!isCustomBoard(id) && isCustomBoard(s.stock?.[role])) delete s.stock[role];
}
export function stockPicked(role, id) {
  const s = sp();
  if (!FIN[role]) return;
  if (isCustomBoard(id)) s[FIN[role]] = id;
  else if (isCustomBoard(s[FIN[role]])) s[FIN[role]] = "auto";
}

const hex = (n) => "#" + (n | 0).toString(16).padStart(6, "0");
function readPicture(file) {
  return new Promise((done, fail) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const out = [0.85, 0.7, 0.5, 0.3].map((q) => c.toDataURL("image/jpeg", q)).find((d) => d.length < 390000);
      // the average colour stands in wherever the picture cannot be shown
      const px = g.getImageData(0, 0, c.width, c.height).data, sum = [0, 0, 0];
      for (let i = 0; i < px.length; i += 4) { sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2]; }
      const n = px.length / 4;
      out ? done({ img: out, col: (Math.round(sum[0] / n) << 16) | (Math.round(sum[1] / n) << 8) | Math.round(sum[2] / n) }) : fail(new Error("size"));
    };
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error("image")); };
    img.src = url;
  });
}
function textInput(value, cb, name) {
  const i = el("input");
  i.type = "text"; i.value = value || ""; i.maxLength = 60; i.dataset.prop = "board-" + name; i.dir = "auto";
  i.addEventListener("input", () => cb(i.value));
  return i;
}
function form(wrap) {
  const d = E.boardDraft, box = el("div", "cb-board-form"), redraw = () => api.fillLook();
  box.appendChild(row(desT("bName"), textInput(d.name, (v) => (d.name = v), "name")));
  box.appendChild(row(desT("bSupplier"), textInput(d.supplier, (v) => (d.supplier = v), "supplier")));
  box.appendChild(row(desT("bCode"), textInput(d.code, (v) => (d.code = v), "code")));
  const colour = el("input");
  colour.type = "color"; colour.value = hex(d.col);
  colour.addEventListener("input", () => (d.col = parseInt(colour.value.slice(1), 16)));
  box.appendChild(row(desT("bColour"), colour));
  const file = el("input");
  file.type = "file"; file.accept = "image/png,image/jpeg,image/webp";
  file.addEventListener("change", async () => {
    if (!file.files?.[0]) return;
    try { Object.assign(d, await readPicture(file.files[0])); redraw(); } catch { api.flashHint(desT("bPictureBad")); }
  });
  box.appendChild(row(desT("bPicture"), file));
  if (d.img) {
    const pic = el("img", "cb-board-pic");
    pic.src = d.img; pic.alt = desT("bPicture");
    box.appendChild(pic);
    box.appendChild(row(desT("bPictureW"), numInput(d.imgCm, (v) => (d.imgCm = v), 2, 400)));
    box.appendChild(btn(desT("bNoPicture"), () => { d.img = null; redraw(); }, "cb-sm"));
  }
  box.appendChild(checkbox(desT("bGrain"), d.grain, (v) => (d.grain = v)));
  box.appendChild(checkbox(desT("bTop"), d.use.includes("top"), (v) => (d.use = v ? ["carcass", "front", "top"] : ["carcass", "front"])));
  box.appendChild(row(desT("bLen"), numInput(d.l, (v) => (d.l = v), 50, 420)));
  box.appendChild(row(desT("bWid"), numInput(d.w, (v) => (d.w = v), 30, 260)));
  box.appendChild(row(desT("bThk"), numInput(d.t, (v) => (d.t = v), 0.3, 6)));
  box.appendChild(row(desT("bPrice"), numInput(d.price, (v) => (d.price = v), 0, 1e6, null)));
  const acts = el("div", "cb-btnrow cb-wrap");
  acts.appendChild(btn('<i class="ph ph-check"></i> ' + desT("bSave"), () => {
    if (!cleanBoard(d)) { api.flashHint(desT("bNeedName")); box.querySelector("input")?.focus(); return; }
    const r = saveBoard(d);
    E.boardDraft = null;
    if (!r.stored) api.flashHint(desT("bNotStored"));
    // a changed thickness reaches the cabinet that is built from it
    if (sp().stock?.carcass === r.board.id && sp().panel !== r.board.t) { api.act(desT("opBoard")); if (sp().shelf === sp().panel) sp().shelf = r.board.t; sp().panel = r.board.t; }
    S.dirty3D = true;
    api.changed(true);
  }, "cb-sm"));
  acts.appendChild(btn(desT("bCancel"), () => { E.boardDraft = null; redraw(); }, "cb-sm"));
  box.appendChild(acts);
  wrap.appendChild(box);
}
export function boardsSection(wrap) {
  const h = el("h5", "cb-h5", desT("boards")), used = new Set((projectBoards(S.items) || []).map((b) => b.id));
  h.dataset.sec = "boards";
  wrap.appendChild(h);
  const list = customBoards();
  if (!list.length && !E.boardDraft) wrap.appendChild(el("div", "cb-note", desT("boardsHelp")));
  for (const b of list) {
    const card = el("div", "cb-board"), sw = el("span", "cb-board-sw"), name = el("span", "cb-board-name");
    sw.style.background = b.img ? "center / cover url(" + b.img + ")" : hex(b.col);
    name.textContent = [b.name, b.supplier, b.code].filter(Boolean).join(" · ");
    const sub = el("small");
    sub.textContent = "\u2066" + desLen(b.l) + " × " + desLen(b.w) + " × " + desLen(b.t) + "\u2069 · ₪" + b.price + (used.has(b.id) ? " · " + desT("bInUse") : "");
    name.appendChild(sub);
    const acts = el("div", "cb-btnrow cb-wrap"), front = btn(desT("bUseF"), () => useBoard("front", b), "cb-sm" + (fitsFronts(b) ? "" : " cb-off"));
    if (!fitsFronts(b)) { front.disabled = true; front.title = desT("bFrontT", { v: desLen(b.t) }); }
    acts.append(front, btn(desT("bUseC"), () => useBoard("carcass", b), "cb-sm"));
    const icon = (ic, key, cb) => { const x = btn('<i class="ph ' + ic + '"></i>', cb, "cb-sm cb-move"); x.title = desT(key); x.setAttribute("aria-label", desT(key) + ": " + b.name); return x; };
    acts.appendChild(icon("ph-pencil-simple", "bEdit", () => { E.boardDraft = { ...b }; api.fillLook(); }));
    if (inLibrary(b.id)) acts.appendChild(icon("ph-trash", "bRemove", () => { forgetBoard(b.id, S.items); api.fillLook(); }));
    card.append(sw, name, acts);
    wrap.appendChild(card);
  }
  if (E.boardDraft) form(wrap);
  else wrap.appendChild(btn('<i class="ph ph-plus"></i> ' + desT("bAdd"), () => {
    E.boardDraft = { name: "", col: 0xd8d2c4, imgCm: 60, l: 280, w: 207, t: 1.8, price: 0, grain: false, use: ["carcass", "front"] };
    api.fillLook();
    E.host.querySelector('[data-prop="board-name"]')?.focus();
  }, "cb-more"));
}
