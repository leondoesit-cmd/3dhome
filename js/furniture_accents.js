/* Accent and occasional pieces the core catalogue had no model for.
   Same frame as furniture_models.js (x width, z depth, front +z, cm, on the
   floor) and the same shared source colours, so every part takes the finishes
   of js/item_finishes.js. */
import { FABRIC, WOOD, CAB, HANDLE, GREEN, BEDC } from "./state.js";
import { box, cyl, sph, lathe, tube, torus } from "./primitives.js";
import { leg, slab, front } from "./furniture_helpers.js";
import { FURN } from "./furniture_models.js";

const FRAME = 0x6f5535, CUSHION = 0xb4bdbd, IRON = 0x2b2f33, SOIL = 0x4a3a2c;
const METAL = { metal: 0.85, rough: 0.3 }, CLOTH = { rough: 0.95 }, WARE = { rough: 0.35, seg: 32 };
const each4 = (x, z, draw) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => draw(a * x, b * z, a, b));
/* A straight round bar between two points. */
const bar = (g, a, b, r, col, opt) => tube(g, [a, b], r, col, { steps: 1, seg: 12, ...opt });

/* Leaves on arching stems: enough of them to read as a crown, few enough to
   stay cheap. Deterministic, so a rebuild is the same plant. */
function crown(g, y, R, stems, col) {
  for (let i = 0; i < stems; i++) {
    const a = i * 2.39996, up = 0.25 + 0.75 * ((i * 0.618) % 1), reach = R * (0.45 + 0.5 * ((i * 0.381) % 1));
    const x = Math.cos(a) * reach, z = Math.sin(a) * reach, top = y + R * (up * 1.7 - 0.45);
    bar(g, [0, y - R * 0.5, 0], [x * 0.9, top - 2, z * 0.9], 0.45, SOIL, { rough: 0.9, seg: 5 });
    const m = sph(g, x, top, z, R * 0.29, i % 3 ? GREEN : 0x638554, { rough: 0.9, seg: 9, segV: 6 });
    if (m) { m.scale.set(1.15, 0.7, 0.9); m.rotation.set(0.3 * Math.sin(i), a, 0.35 * Math.cos(i * 2)); }
  }
}

export const ACCENTS = {
  daybed: { label: "מיטת יום", en: "Daybed", w: 200, d: 90, h: 68, col: "#a9b2b2", price: 3200,
    build(g, it) {
      const hw = it.w / 2, hd = it.d / 2, base = 24;
      each4(hw - 5, hd - 5, (x, z) => leg(g, x, z, 0, base, FRAME, "taper"));
      box(g, -hw, hw, base, base + 6, -hd, hd, WOOD, { rough: 0.55, radius: 1 });
      box(g, -hw + 2, hw - 2, base + 5.5, base + 21, -hd + 5, hd - 1, FABRIC, { ...CLOTH, radius: 4, crown: 1.5 });
      // timber back and one raised end
      for (let i = 0; i < 11; i++) { const x = -hw + 4 + i * ((it.w - 8) / 10); bar(g, [x, base + 5, -hd + 2.5], [x, it.h - 3, -hd + 2.5], 0.9, WOOD, { rough: 0.55 }); }
      box(g, -hw, hw, it.h - 5, it.h, -hd + 0.5, -hd + 4.5, WOOD, { rough: 0.55, radius: 1.2 });
      box(g, -hw, -hw + 4, base + 5, it.h - 8, -hd + 2, hd, WOOD, { rough: 0.55, radius: 1.2 });
      const n = Math.max(2, Math.round(it.w / 70));
      for (let i = 0; i < n; i++) {
        const w = (it.w - 10) / n, x = -hw + 6 + i * w;
        const c = box(g, x + 0.5, x + w - 0.5, base + 20, base + 20 + Math.min(36, it.h - base - 16), -hd + 6, -hd + 20, CUSHION, { ...CLOTH, radius: 5, crown: 2.5, crownAxis: "z" });
        if (c) c.rotation.x = -0.16;
      }
      cyl(g, -hw + 13, base + 28, 4, 8, it.d - 26, FABRIC, { ...CLOTH, rx: Math.PI / 2, seg: 24 }); // bolster
    } },
  beanBag: { label: "פוף שק", en: "Bean bag", w: 90, d: 95, h: 78, col: "#a9b2b2", price: 450,
    build(g, it) {
      const k = it.w / 90, prof = [[0, 0], [30, 0.5], [41, 6], [45, 18], [43, 31], [35, 44], [25, 54], [14, 62], [5, 66], [0, 67]];
      const body = lathe(g, 0, 0, 0, prof.map(([r, y]) => [r * k, (y * it.h) / 67]), FABRIC, { ...CLOTH, seg: 40 });
      if (body) {
        // sat in: a hollow in front, slumped back
        const p = body.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const y = p.getY(i) / it.h, z = p.getZ(i), x = p.getX(i);
          const lean = Math.pow(Math.max(0, y), 1.6) * it.d * 0.24;
          const seat = Math.exp(-((x / (24 * k)) ** 2) - ((z - 14) / 24) ** 2) * y * it.h * 0.34;
          p.setZ(i, z * (it.d / (90 * k)) * 0.98 - lean + 2);
          p.setY(i, p.getY(i) - seat);
        }
        body.geometry.computeVertexNormals();
      }
      torus(g, 0, it.h * 0.845, -it.d * 0.17, 3.2 * k, 1, FABRIC, { ...CLOTH, seg: 18 }); // carry loop
    } },
  rockingChair: { label: "כיסא נדנדה", en: "Rocking chair", w: 64, d: 86, h: 102, col: "#9c7a4e", price: 1100,
    build(g, it) {
      const hw = it.w / 2 - 3, hd = it.d / 2, seat = 40;
      [-1, 1].forEach((s) => {
        const x = s * hw, pts = [];
        for (let i = 0; i <= 8; i++) { const t = i / 4 - 1; pts.push([x, 1.8 + 9 * t * t, t * (hd - 2)]); }
        tube(g, pts, 1.7, WOOD, { rough: 0.55, steps: 24, seg: 10 });
        bar(g, [x, 4, 20], [x, 62, 23], 1.7, WOOD, { rough: 0.55 }); // front leg to the arm
        bar(g, [x, 4, -20], [x * 0.94, it.h - 6, -34], 1.8, WOOD, { rough: 0.55 }); // back post
        box(g, x - 3, x + 3, 61, 63.6, -29, 27, WOOD, { rough: 0.5, radius: 1.1 });
        bar(g, [x, 18, 20], [x, 18, -22], 1.1, FRAME, { rough: 0.55 });
      });
      bar(g, [-hw, 20, 20], [hw, 20, 20], 1.1, FRAME, { rough: 0.55 });
      const s = box(g, -hw + 1, hw - 1, seat - 3, seat, -23, 25, WOOD, { rough: 0.55, radius: 1 });
      if (s) s.rotation.x = -0.07;
      const pad = box(g, -hw + 3, hw - 3, seat, seat + 6, -20, 24, CUSHION, { ...CLOTH, radius: 2.8, crown: 1.2 });
      if (pad) pad.rotation.x = -0.07;
      for (let i = -3; i <= 3; i++) bar(g, [i * 6.6, seat, -24], [i * 6.4, it.h - 7, -34], 0.8, WOOD, { rough: 0.55, seg: 8 });
      box(g, -hw, hw, it.h - 10, it.h, -36, -33, WOOD, { rough: 0.5, radius: 1.3 });
    } },
  nestingTables: { label: "שולחנות קינון", en: "Nesting tables", w: 78, d: 52, h: 48, col: "#9c7a4e", price: 900,
    build(g, it) {
      const r1 = it.d / 2, x1 = -it.w / 2 + r1, r2 = r1 * 0.72, x2 = it.w / 2 - r2, low = it.h * 0.78;
      [[x1, -0, r1, it.h], [x2, it.d / 2 - r2, r2, low]].forEach(([x, z, r, h]) => {
        cyl(g, x, h - 1.2, z, r, 2.4, WOOD, { rough: 0.45, seg: 48 });
        torus(g, x, 0.9, z, r * 0.78, 0.8, IRON, { ...METAL, seg: 40 });
        for (let i = 0; i < 3; i++) {
          const a = i * 2.0944 + 0.5, c = Math.cos(a) * r * 0.78, s = Math.sin(a) * r * 0.78;
          bar(g, [x + c, 0.9, z + s], [x + c, h - 2.4, z + s], 0.8, IRON, METAL);
        }
      });
    } },
  barCart: { label: "עגלת בר", en: "Bar cart", w: 76, d: 42, h: 84, col: "#b08d4a", price: 1200,
    build(g, it) {
      const hw = it.w / 2 - 2, hd = it.d / 2 - 2, BRASS = 0xb08d4a, m = { metal: 0.95, rough: 0.22 };
      each4(hw, hd, (x, z, a, b) => {
        bar(g, [x, 7, z], [x, it.h - 4, z], 0.9, BRASS, m);
        cyl(g, x, 3.6, z, 3.6, 2, IRON, { rough: 0.6, rx: 0, rz: Math.PI / 2, seg: 20 });
        cyl(g, x, 3.6, z, 1, 2.6, BRASS, { ...m, rz: Math.PI / 2, seg: 12 });
      });
      [18, it.h - 16].forEach((y) => {
        box(g, -hw, hw, y, y + 1.2, -hd, hd, 0x9fc4d6, { trans: true, opacity: 0.35, rough: 0.05, sharp: true, cast: false });
        [-1, 1].forEach((s) => {
          bar(g, [-hw, y, s * hd], [hw, y, s * hd], 0.8, BRASS, m); bar(g, [-hw, y + 7, s * hd], [hw, y + 7, s * hd], 0.5, BRASS, m);
          bar(g, [s * hw, y, -hd], [s * hw, y, hd], 0.8, BRASS, m); bar(g, [s * hw, y + 7, -hd], [s * hw, y + 7, hd], 0.5, BRASS, m);
        });
      });
      tube(g, [[-hw, it.h - 5, -hd], [-hw - 1, it.h - 1, 0], [-hw, it.h - 5, hd]], 0.9, BRASS, m);
      // bottles and glasses
      const bottle = [[0, 0], [3.6, 0], [3.8, 1], [3.8, 15], [3, 18], [1.3, 21], [1.3, 27], [0, 27]];
      [[-24, -6, 0x2f4a36], [-15, 4, 0x6b3d1f], [-5, -7, 0x23303a]].forEach(([x, z, c]) => lathe(g, x, 19.2, z, bottle, c, { rough: 0.1, seg: 20 }));
      [[14, -4], [22, 5], [11, 7]].forEach(([x, z]) => lathe(g, x, it.h - 14.8, z, [[0, 0], [3, 0], [0.4, 0.6], [0.4, 7], [3.4, 11], [3.1, 16]], 0xcfe0e6, { trans: true, opacity: 0.35, rough: 0.04, seg: 20, cast: false }));
    } },
  ladderShelf: { label: "מדף סולם", en: "Ladder shelf", w: 64, d: 42, h: 180, col: "#9c7a4e", price: 700,
    build(g, it) {
      const hw = it.w / 2, hd = it.d / 2, n = 5;
      [-1, 1].forEach((s) => {
        const x = s * (hw - 1.6);
        bar(g, [x, 0, hd - 2], [x, it.h, -hd + 2], 1.5, WOOD, { rough: 0.55 });
        bar(g, [x, 0, -hd + 1.5], [x, it.h, -hd + 1.5], 1.2, WOOD, { rough: 0.55 });
      });
      for (let i = 0; i < n; i++) {
        const y = 20 + i * ((it.h - 34) / (n - 1)), zf = hd - 2 - ((it.d - 4) * y) / it.h;
        box(g, -hw + 2, hw - 2, y, y + 2.2, -hd + 0.5, Math.max(zf + 1, -hd + 8), WOOD, { rough: 0.55, radius: 0.5 });
      }
      const y0 = 22.2, col = [0x7a4a3a, 0x4a6a7a, 0xd8cfbf, 0x2f3b45, 0x8a8a4a];
      for (let i = 0; i < 7; i++) box(g, -24 + i * 3.4, -21 + i * 3.4, y0, y0 + 19 + ((i * 5) % 6), -hd + 3, -hd + 18, col[i % 5], { rough: 0.85, radius: 0.25 });
      const p = 22.2 + 2 * ((it.h - 34) / 4);
      lathe(g, 12, p, -hd + 10, [[0, 0], [4, 0], [6, 6], [5, 12], [2.6, 15], [3.2, 17]], 0xe9e4da, WARE);
    } },
  displayCabinet: { label: "ויטרינה", en: "Display cabinet", w: 90, d: 40, h: 190, col: "#cebfa4", price: 2900,
    build(g, it) {
      const hw = it.w / 2, hd = it.d / 2, zf = hd - 2, foot = 10, split = 62, t = 2;
      each4(hw - 6, hd - 6, (x, z) => leg(g, x, z, 0, foot, FRAME, "taper"));
      box(g, -hw, hw, foot, split, -hd, zf, CAB, { rough: 0.6, sharp: true });
      box(g, -hw, hw, split, it.h, -hd, -hd + 1.5, CAB, { rough: 0.6, sharp: true });
      [-1, 1].forEach((s) => box(g, s < 0 ? -hw : hw - t, s < 0 ? -hw + t : hw, split, it.h - t, -hd, zf, CAB, { rough: 0.6, sharp: true }));
      box(g, -hw - 0.6, hw + 0.6, it.h - t, it.h, -hd, zf + 2.4, CAB, { rough: 0.6, radius: 0.5 });
      [-1, 1].forEach((s) => {
        const a = s < 0 ? -hw : 0, b = s < 0 ? 0 : hw;
        front(g, a, b, foot, split, zf, CAB, { kind: "door", hinge: s, handle: "knob", handleAt: "top" });
        front(g, a, b, split, it.h - t, zf, CAB, { kind: "door", hinge: s, handle: "knob", glass: true, handleAt: "bottom" });
      });
      for (let i = 1; i < 4; i++) {
        const y = split + (i * (it.h - split)) / 4;
        box(g, -hw + t, hw - t, y, y + 0.8, -hd + 1.5, zf - 1, 0x9fc4d6, { trans: true, opacity: 0.4, rough: 0.05, sharp: true, cast: false });
        for (let k = -1; k <= 1; k++) lathe(g, k * (hw * 0.55), y + 0.8, -2, i % 2
          ? [[0, 0], [3, 0], [6.5, 4], [7, 6], [6.6, 6]] : [[0, 0], [3, 0], [4.6, 7], [3, 13], [1.6, 15], [2.4, 17]], [0xe9e4da, 0x8a9dad, 0xb98d74][(i + k + 3) % 3], WARE);
      }
    } },
  roomDivider: { label: "מחיצת סרגלים", en: "Slatted divider", w: 160, d: 26, h: 200, col: "#9c7a4e", price: 1600,
    build(g, it) {
      const hw = it.w / 2, n = Math.max(6, Math.round(it.w / 8));
      box(g, -hw, hw, 0, 5, -6, 6, WOOD, { rough: 0.55, radius: 0.8 });
      box(g, -hw, hw, it.h - 5, it.h, -3, 3, WOOD, { rough: 0.55, radius: 0.8 });
      [-1, 1].forEach((s) => box(g, s * (hw - 10) - 3, s * (hw - 10) + 3, 0, 3, -it.d / 2, it.d / 2, FRAME, { rough: 0.55, radius: 0.8 }));
      for (let i = 0; i < n; i++) { const x = -hw + 2 + (i * (it.w - 4)) / (n - 1); box(g, x - 1.5, x + 1.5, 5, it.h - 5, -2.2, 2.2, WOOD, { rough: 0.55, radius: 0.5 }); }
    } },
  oliveTree: { label: "עץ זית בעציץ", en: "Potted olive tree", w: 80, d: 80, h: 185, col: "#6f8f5a", price: 650,
    build(g, it) {
      const pot = Math.min(it.w, it.d) * 0.24, ph = it.h * 0.2, R = Math.min(it.w, it.d) * 0.42;
      lathe(g, 0, 0, 0, [[0, 0], [pot * 0.72, 0], [pot * 0.95, ph * 0.5], [pot, ph - 3], [pot * 1.06, ph - 3], [pot * 1.06, ph], [pot * 0.92, ph], [pot * 0.9, ph - 4]], 0xb58a66, { rough: 0.85, seg: 32 });
      cyl(g, 0, ph - 4, 0, pot * 0.9, 1, SOIL, { rough: 1, seg: 28 });
      const top = it.h - R * 1.95;
      tube(g, [[0, ph - 5, 0], [2.5, ph + 20, 1], [-1.5, top - 15, -1], [0, top, 0]], 2, 0x7d6b57, { rough: 0.95, seg: 10 });
      crown(g, top + R * 0.5, R, 52);
    } },
  floorVase: { label: "אגרטל רצפה", en: "Floor vase", w: 36, d: 36, h: 120, col: "#d9d1c2", price: 280,
    build(g, it) {
      const r = Math.min(it.w, it.d) * 0.36, vh = it.h * 0.45;
      lathe(g, 0, 0, 0, [[0, 0], [r * 0.6, 0], [r * 0.95, vh * 0.28], [r, vh * 0.5], [r * 0.7, vh * 0.8], [r * 0.36, vh * 0.93], [r * 0.46, vh], [r * 0.38, vh], [r * 0.3, vh * 0.92]], 0xd9d1c2, { rough: 0.6, seg: 40 });
      for (let i = 0; i < 11; i++) { // pampas stems
        const a = i * 2.39996, s = it.w * (0.12 + 0.3 * ((i * 0.618) % 1)), top = it.h * (0.8 + 0.12 * ((i * 0.381) % 1));
        const x = Math.cos(a) * s, z = Math.sin(a) * s;
        tube(g, [[0, vh * 0.8, 0], [x * 0.35, (vh + top) / 2, z * 0.35], [x, top, z]], 0.25, 0xb09a6e, { rough: 0.95, seg: 5, steps: 6 });
        const plume = sph(g, x, top, z, 2.6, 0xd8c39c, { rough: 1, seg: 10, segV: 8 });
        if (plume) { plume.scale.y = 3.4; plume.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3); }
      }
    } },
  wineRack: { label: "מתקן יין", en: "Wine rack", w: 60, d: 28, h: 88, col: "#9c7a4e", price: 550,
    build(g, it) {
      const hw = it.w / 2, hd = it.d / 2, cols = Math.max(2, Math.round(it.w / 12)), rows = Math.max(2, Math.round(it.h / 14)), cw = (it.w - 6) / cols, ch = (it.h - 8) / rows;
      each4(hw - 1.5, hd - 2, (x, z) => box(g, x - 1.5, x + 1.5, 0, it.h - 2, z - 1.5, z + 1.5, WOOD, { rough: 0.55, radius: 0.4 }));
      box(g, -hw, hw, it.h - 2.5, it.h, -hd, hd, WOOD, { rough: 0.5, radius: 0.6 });
      for (let r = 0; r < rows; r++) {
        const y = 4 + r * ch;
        [-1, 1].forEach((s) => box(g, -hw + 2, hw - 2, y, y + 1.6, s * (hd - 2) - 0.8, s * (hd - 2) + 0.8, WOOD, { rough: 0.55, sharp: true }));
        for (let c = 0; c < cols; c++) if ((r * 3 + c * 5) % 4) {
          const x = -hw + 3 + (c + 0.5) * cw, col = [0x24382b, 0x3a1f1c, 0x2a2f22][(r + c) % 3];
          cyl(g, x, y + 5.4, -2, 3.7, 20, col, { rough: 0.12, rx: Math.PI / 2, seg: 18 });
          cyl(g, x, y + 5.4, 10.5, 3.7, 5, col, { r2: 1.4, rough: 0.12, rx: Math.PI / 2, seg: 18 });
          cyl(g, x, y + 5.4, 15, 1.4, 5, [0x6b1f24, 0xb08d4a][(r + c) % 2], { rough: 0.4, rx: Math.PI / 2, seg: 14 });
        }
      }
    } },
  umbrellaStand: { label: "מעמד מטריות", en: "Umbrella stand", w: 26, d: 26, h: 84, col: "#2b2f33", price: 220,
    build(g, it) {
      const r = Math.min(it.w, it.d) / 2 - 1, h = it.h * 0.6;
      cyl(g, 0, 1, 0, r, 2, IRON, { ...METAL, seg: 36 });
      [h, h * 0.5].forEach((y) => torus(g, 0, y, 0, r, 0.6, IRON, { ...METAL, seg: 40 }));
      for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6; bar(g, [Math.cos(a) * r, 1, Math.sin(a) * r], [Math.cos(a) * r, h, Math.sin(a) * r], 0.35, IRON, { ...METAL, seg: 6 }); }
      [[0x2b394e, 3, -2], [0x7d4238, -4, 3]].forEach(([c, x, z]) => {
        lathe(g, x, 3, z, [[0, 0], [1, 4], [3, 30], [2.6, 48], [0.8, 55], [0, 55]], c, { rough: 0.85, seg: 14 });
        bar(g, [x, 55, z], [x, it.h - 6, z], 0.5, HANDLE, METAL);
        tube(g, [[x, it.h - 7, z], [x, it.h - 2, z], [x + 2.5, it.h - 0.8, z], [x + 5, it.h - 3, z], [x + 5, it.h - 6, z]], 0.9, WOOD, { rough: 0.5 });
      });
    } },
  standingDesk: { label: "שולחן עמידה חשמלי", en: "Sit-stand desk", w: 150, d: 75, h: 105, col: "#9c7a4e", price: 2400,
    build(g, it) {
      const hw = it.w / 2, hd = it.d / 2, ty = it.h - 2.5;
      slab(g, -hw, hw, ty, it.h, -hd, hd, WOOD, { rough: 0.45, radius: 0.8 });
      [-1, 1].forEach((s) => {
        const x = s * (hw - 22);
        box(g, x - 4, x + 4, 0, 3, -hd + 4, hd - 4, IRON, { rough: 0.45, metal: 0.5, radius: 0.8 });
        const mid = Math.min(62, ty * 0.62);
        box(g, x - 4, x + 4, 3, mid, -4, 4, IRON, { rough: 0.45, metal: 0.5, radius: 0.6 }); // outer column
        box(g, x - 3.2, x + 3.2, mid, ty - 3, -3.2, 3.2, IRON, { rough: 0.4, metal: 0.5, radius: 0.5 }); // telescoped out
        box(g, x - 3, x + 3, ty - 3, ty, -hd + 8, hd - 8, IRON, { rough: 0.45, metal: 0.5, sharp: true });
      });
      box(g, -hw + 22, hw - 22, ty - 7, ty - 3, -5, 5, IRON, { rough: 0.45, metal: 0.5, sharp: true });
      box(g, hw - 34, hw - 20, ty - 2.4, ty, hd - 6, hd - 0.5, 0x1a1c1e, { rough: 0.4, radius: 0.5 }); // height keypad
      box(g, hw - 30, hw - 24, ty - 1.6, ty - 0.6, hd - 0.5, hd - 0.35, 0x9fe0c0, { emis: 0x4f9f80, sharp: true, cast: false });
    } },
  wallHooks: { label: "מתלה קיר", en: "Wall coat hooks", w: 90, d: 12, h: 14, col: "#9c7a4e", price: 260,
    build(g, it) {
      const y = 165, hw = it.w / 2, back = -it.d / 2, n = Math.max(3, Math.round(it.w / 16));
      box(g, -hw, hw, y, y + it.h, back, back + 2.2, WOOD, { rough: 0.5, radius: 0.8 });
      for (let i = 0; i < n; i++) {
        const x = -hw + ((i + 0.5) * it.w) / n, z = back + 2.2;
        cyl(g, x, y + it.h * 0.62, z + 0.3, 1.8, 0.6, HANDLE, { ...METAL, rx: Math.PI / 2, seg: 18 });
        tube(g, [[x, y + it.h * 0.62, z], [x, y + it.h * 0.6, z + 5], [x, y + it.h * 0.85, z + 8]], 0.7, HANDLE, METAL);
        sph(g, x, y + it.h * 0.88, z + 8, 1.2, HANDLE, METAL);
        tube(g, [[x, y + it.h * 0.5, z], [x, y + it.h * 0.2, z + 3], [x, y + it.h * 0.34, z + 5.4]], 0.6, HANDLE, METAL);
      }
    } },
  sunLounger: { label: "מיטת שיזוף", en: "Sun lounger", w: 70, d: 200, h: 80, col: "#a57440", price: 1300,
    build(g, it) {
      const hw = it.w / 2, hd = it.d / 2, y = 30, hinge = -hd + 72;
      [-1, 1].forEach((s) => box(g, s < 0 ? -hw : hw - 4, s < 0 ? -hw + 4 : hw, y - 7, y, -hd + 2, hd, WOOD, { rough: 0.65, radius: 0.8 }));
      each4(hw - 3, hd - 16, (x, z) => box(g, x - 3, x + 3, 0, y - 6, z - 3, z + 3, WOOD, { rough: 0.65, radius: 0.8 }));
      for (let z = hinge + 4; z < hd - 3; z += 9) box(g, -hw + 4, hw - 4, y - 3, y - 0.8, z, z + 7, WOOD, { rough: 0.65, radius: 0.4 });
      box(g, -hw + 5, hw - 5, y - 0.5, y + 7, hinge + 1, hd - 2, BEDC, { ...CLOTH, radius: 3, crown: 1 });
      const L = 74, a = 0.68, dz = -Math.cos(a) * L / 2, dy = Math.sin(a) * L / 2; // raised back
      const frame = box(g, -hw + 5, hw - 5, -1.1, 1.1, -L / 2, L / 2, WOOD, { rough: 0.65, radius: 0.6 });
      const pad = box(g, -hw + 5, hw - 5, -3.6, 3.6, -L / 2, L / 2, BEDC, { ...CLOTH, radius: 3, crown: 1 });
      [[frame, 0], [pad, 4.6]].forEach(([m, up]) => { if (m) { m.rotation.x = a; m.position.set(0, y - 1 + dy + up * Math.cos(a), hinge + dz + up * Math.sin(a)); } });
      bar(g, [-hw + 9, y - 5, hinge - 34], [-hw + 9, y + 22, hinge - 30], 1.2, HANDLE, METAL);
      bar(g, [hw - 9, y - 5, hinge - 34], [hw - 9, y + 22, hinge - 30], 1.2, HANDLE, METAL);
    } },
  parasol: { label: "שמשייה", en: "Parasol", w: 270, d: 270, h: 250, col: "#ece7dd", price: 900,
    build(g, it) {
      const R = Math.min(it.w, it.d) / 2, eave = it.h - 42, n = 8;
      cyl(g, 0, 3, 0, 26, 6, 0x6f757a, { rough: 0.8, seg: 36 });
      cyl(g, 0, 16, 0, 3.4, 22, HANDLE, { ...METAL, seg: 16 });
      cyl(g, 0, it.h / 2 + 2, 0, 2.2, it.h - 8, WOOD, { rough: 0.55, seg: 16 });
      lathe(g, 0, 0, 0, [[R, eave - 10], [R, eave], [R * 0.5, eave + 21], [0.1, it.h - 3]], BEDC, { ...CLOTH, seg: n, open: true });
      for (let i = 0; i < n; i++) {
        const a = (i * 2 * Math.PI) / n, x = Math.sin(a), z = Math.cos(a);
        bar(g, [x * 3, it.h - 6, z * 3], [x * (R - 3), eave - 0.5, z * (R - 3)], 0.8, WOOD, { rough: 0.6, seg: 6 });
        bar(g, [x * 3, eave - 30, z * 3], [x * R * 0.5, eave + 17, z * R * 0.5], 0.7, WOOD, { rough: 0.6, seg: 6 });
      }
      sph(g, 0, it.h - 2.4, 0, 2.4, WOOD, { rough: 0.5 });
    } },
};
for (const [type, entry] of Object.entries(ACCENTS)) if (!FURN[type]) FURN[type] = entry;
