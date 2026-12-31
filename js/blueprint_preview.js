/* The recognised draft drawn over the photo it came from, for the import
   dialog (js/ui_blueprint.js): what was read well sits on the photo's own
   lines, and what was not stands out. */
import { t } from "./i18n.js";
import { blueprintNotes, sizeNote } from "./blueprint_notes.js";

const DRAFT_COLORS = { wall: "#17313c", window: "#1692c9", odd: "#c62828", door: "#d9822b", item: "rgba(120,130,110,.55)", name: "#17313c" };

/* Where the photo lies under the imported plan. The readers give the plan
   position of the photo's top left corner (`calibration`); a trace reference is
   held by its centre (js/blueprint_trace.js). */
export function photoPlacement(bounds, size, layout, calibration) {
  const cmPerPx = calibration?.cmPerPx || layout.w / (bounds.x1 - bounds.x0);
  const left = calibration?.originX ?? -bounds.x0 * cmPerPx, top = calibration?.originZ ?? -bounds.y0 * cmPerPx;
  return { cmPerPx, originX: left + (size.width * cmPerPx) / 2, originZ: top + (size.height * cmPerPx) / 2 };
}

/* The printed sizes the draft does not match, by the reader's own allowance
   (js/core/blueprint_vision.js), in the order of its notes. */
export function oddSpans(graph) {
  return (graph?.annotations || []).filter(a => a.kind === "dimension" && a.sourceValueCm > 0 &&
    Math.abs(Math.hypot(a.x2 - a.x, a.z2 - a.z) - a.sourceValueCm) > Math.max(3, a.sourceValueCm * 0.03));
}

/* Draws `res.reconstruction` into a canvas `cssWidth` wide; the photo appears
   when it has loaded. */
export function drawBlueprintDraft(canvas, res, cssWidth, maxHeight = 460) {
  const graph = res.reconstruction, lay = res.layout, b = res.bounds, size = res.imageSize, pad = 12;
  // the photo's frame in plan centimetres, or the drawing's own
  const cm = b && size ? lay.w / (b.x1 - b.x0) : 0;
  const frame = cm ? { x: -b.x0 * cm, z: -b.y0 * cm, w: size.width * cm, d: size.height * cm } : { x: 0, z: 0, w: lay.w, d: lay.d };
  const scale = Math.min((cssWidth - pad * 2) / frame.w, (maxHeight - pad * 2) / frame.d);
  const height = Math.round(frame.d * scale + pad * 2), dpr = window.devicePixelRatio || 1;
  canvas.width = cssWidth * dpr;
  canvas.height = height * dpr;
  canvas.style.width = cssWidth + "px";
  canvas.style.height = height + "px";
  const ctx = canvas.getContext("2d");
  const left = (cssWidth - frame.w * scale) / 2, at = p => [left + (p.x - frame.x) * scale, pad + (p.z - frame.z) * scale];
  const stroke = (from, to, width, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(...at(from));
    ctx.lineTo(...at(to));
    ctx.stroke();
  };
  function draw(photo) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cssWidth, height);
    if (photo) {
      ctx.globalAlpha = 0.45;
      ctx.drawImage(photo, left, pad, frame.w * scale, frame.d * scale);
      ctx.globalAlpha = 1;
    }
    for (const it of graph.items) {
      ctx.save();
      ctx.translate(...at(it));
      ctx.rotate((it.rot * Math.PI) / 180);
      ctx.fillStyle = DRAFT_COLORS.item;
      ctx.fillRect((-it.w * scale) / 2, (-it.d * scale) / 2, it.w * scale, it.d * scale);
      ctx.restore();
    }
    const walls = new Map(graph.walls.map(w => [w.id, w]));
    for (const w of graph.walls) stroke(graph.nodes[w.a], graph.nodes[w.b], Math.max(1.5, w.thickness * scale), DRAFT_COLORS.wall);
    for (const o of graph.openings) {
      const w = walls.get(o.wall), a = graph.nodes[w.a], e = graph.nodes[w.b], L = Math.hypot(e.x - a.x, e.z - a.z) || 1;
      const on = s => ({ x: a.x + ((e.x - a.x) * s) / L, z: a.z + ((e.z - a.z) * s) / L });
      stroke(on(o.s - o.width / 2), on(o.s + o.width / 2), Math.max(3, w.thickness * scale), o.type === "window" ? DRAFT_COLORS.window : DRAFT_COLORS.door);
    }
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(255,255,255,.92)";
    ctx.fillStyle = DRAFT_COLORS.name;
    for (const r of graph.rooms) if (r.name && r.seed) {
      ctx.strokeText(r.name, ...at(r.seed));
      ctx.fillText(r.name, ...at(r.seed));
    }
    // Sizes to check, each with the number its note carries.
    oddSpans(graph).forEach((a, i) => {
      const from = at(a), to = at({ x: a.x2, z: a.z2 }), x = (from[0] + to[0]) / 2, y = (from[1] + to[1]) / 2;
      stroke(a, { x: a.x2, z: a.z2 }, 2.5, DRAFT_COLORS.odd);
      ctx.fillStyle = DRAFT_COLORS.odd;
      for (const [px, py] of [from, to]) ctx.fillRect(px - 3.5, py - 3.5, 7, 7);
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(String(i + 1), x, y);
    });
  }
  draw(null);
  if (!res.sourceDataUrl || !cm) return;
  const photo = new Image();
  photo.onload = () => { if (canvas.isConnected) draw(photo); };
  photo.src = res.sourceDataUrl;
}

const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};

/* What the colours of the draft mean. */
export function draftKey() {
  const key = make("p", null, "bp-key");
  for (const kind of ["wall", "door", "window"]) {
    const name = make("span", t("bp3_key_" + kind)), swatch = make("i");
    swatch.style.background = DRAFT_COLORS[kind];
    name.prepend(swatch);
    key.append(name);
  }
  return key;
}

/* The reading's notes: what to check in view, the rest behind "more notes". Returns how many there are to check. */
export function fillBlueprintNotes(box, warnings, graph) {
  const notes = blueprintNotes(warnings), marked = oddSpans(graph).length === notes.sizes.length;
  const sizes = notes.sizes.map((size, i) => sizeNote(size, marked ? i + 1 : 0)), check = notes.check.concat(sizes);
  const list = lines => {
    const ul = make("ul");
    ul.append(...lines.map(line => make("li", line)));
    return ul;
  };
  box.replaceChildren();
  box.className = "bp-warn bp-notes";
  box.style.display = warnings.length ? "block" : "none";
  if (check.length) box.append(make("strong", t("bp3_check")), list(check));
  if (!notes.more.length) return check.length;
  const more = make("details");
  more.append(make("summary", t("bp3_details", { n: notes.more.length })), list(notes.more));
  box.append(more);
  return check.length;
}
