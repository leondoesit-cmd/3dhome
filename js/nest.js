import { onSheet } from "./cabinet/shapes.js";
import { cutoutLoops } from "./cabinet/worktop_cut.js";
import { partNote } from "./cabinet/part_labels.js";
import { mergeGrainSets, splitGrainSets } from "./cabinet/grain_match.js";
import { rectangularFindPlace, rectangularPlace, rectangularOffcuts, validateRectangularNesting } from './nest_rectangular.js';
import { cabinetProductionParts } from './cabinet_production_parts.js';
import { cabinetManufacturingReport } from "./cabinet_manufacturing.js";
import { S } from "./state.js";
import { partCode } from "./part_codes.js";
// Cut plan and quote — turns cabinets into panels, panels into sheets, and
// sheets into a price.
//
// The costing that already existed prices board per square metre. That is the
// right answer for "roughly what does this cabinet cost" and the wrong answer
// for "what do I have to order": board comes in whole sheets, the saw eats 4 mm
// of it per cut, a grained board may not be turned 90°, and the offcut is paid
// for whether or not the next job can use it. So the real question is a packing
// problem, and this module solves it:
//
//   panelsOf(items)  every board every cabinet needs, at its cut size
//   nest(panels)     those boards laid out on real sheets, guillotine cuts only
//   quote(items)     the sheets, the banding, the ironmongery, the labour, VAT
//
// Nothing here touches the DOM — ui_nest.js draws it. Sizes are centimetres
// (the app's unit) and money is shekels; the drawings and the cut list are
// presented in millimetres, because that is how a joiner reads them.

import {
  layoutCab, hardwareList, cabPrice, cabQuote, boxCount, profileMeters, BOARD_ROLES,
  stockRole, sheetFor, bandLen, isFloat, roleLabelHe,
  cabSummary, famLabel, frontLabel, finishLabel,
} from "./cabinet.js";
import {
  sheetById, bandById, profileById, sheetPrice, bandPPM,
  profilePPM, laborRate, sheetArea, perM2, NEST, SUPPLIERS, offcuts, supLabel, supCity,
} from "./stock.js";

/* ========================= panelisation ========================= */

export function cabinetOrderName(it) {
  const name = it.name?.trim() || (it.type && it.type !== "cabsys" ? it.type : famLabel(it.cab?.fam) + " " + mm(it.w));
  return [name, partCode("item", it.id)].filter(Boolean).join(" · ");
}

/* Which way the grain runs on a part, worked out from how the part sits in the
   cabinet: up the panel on anything upright (a side, a divider, a door), along
   the panel on anything flat (a shelf, a top, a worktop). That is ordinary
   cabinetmaking practice, and it is what decides whether the nesting is allowed
   to turn the part 90° on the sheet. */
export function panelsOf(items, opt = {}) {
  const report = cabinetProductionParts(items || []);
  const numbers = new Map();
  const out = report.parts.filter(p => p.finished && p.sheetId).map(p => {
    const it = items[p.itemIndex], d = p.finished;
    const cut = p.rough || p.substrate || d;
    const alongIsLength = d.alongGrain >= d.acrossGrain;
    const gl = alongIsLength ? cut.length : cut.width, gw = alongIsLength ? cut.width : cut.length;
    // a board with its own contour or openings is its own numbered part
    const key = [p.itemId,p.role,p.material,gl,gw,cut.thickness,JSON.stringify(p.edges),
      JSON.stringify([p.outlineMm,p.bevelDeg,p.mitredEnds,cutoutLoops(p)])].join('|');
    if (!numbers.has(key)) numbers.set(key,numbers.size + 1);
    const name = opt.label?.(it) || cabinetOrderName(it);
    return { id: p.id, partId: p.partId, production: p, no: numbers.get(key), it,
      item: (items.length > 1 ? p.itemIndex + 1 + '· ' : '') + name, itemIx: p.itemIndex,
      role: p.role, mat: p.material, srole: p.stockRole, sheetId: p.sheetId,
      t: cut.thickness / 10, gl: gl / 10, gw: gw / 10,
      l: Math.max(gl,gw) / 10, w: Math.min(gl,gw) / 10, band: p.banding.lengthMm / 1000,
      bandId: p.banding.stockId, bandByStock: p.banding.byStock, grain: p.grain,
      grainSet: p.grainSet, grainRow: p.grainRow, grainCol: p.grainCol };
  });
  return out;
}

/* ========================= the packer ========================= */

/* A guillotine packer, because a panel saw can only make cuts that run right
   across whatever is in front of it — a nesting that needs an L-shaped cut is
   a nesting nobody can actually produce. Free space is kept as a list of
   rectangles; placing a board splits its rectangle in two along the shorter
   leftover axis, which is the rule that leaves the most useful offcuts.
   Placement itself is best-short-side-fit across every sheet already open.
   Typical yield on real cabinet work: 82-92%. */

function usable(sheet, opt) {
  // the mill's edges are never square or clean, so a strip comes off all round
  return { w: sheet.w - 2 * opt.trim, h: sheet.l - 2 * opt.trim };
}

function newSheet(sheet, opt, i) {
  var u = usable(sheet, opt);
  return { sheet: sheet, i: i, place: [], free: [{ x: opt.trim, y: opt.trim, w: u.w + (opt.algorithm === "router-rectangular" ? opt.kerf : 0), h: u.h + (opt.algorithm === "router-rectangular" ? opt.kerf : 0) }] };
}

/* The best place this board could go on this sheet, without committing to it —
   so the caller can compare every open sheet and pick the tightest fit anywhere
   rather than the first one that happens to work. */
function findPlace(sh, p, opt) {
  if (opt.algorithm === "router-rectangular") return rectangularFindPlace(sh,p,opt);
  if (![p.gl,p.gw].every(v=>Number.isFinite(v)&&v>0)) return null;
  var best = null,
    // across the sheet × along the sheet; the grain runs along `l`
    forms = [[p.gw, p.gl, 0]];
  if (!(opt.grainLock && p.grain)) forms.push([p.gl, p.gw, 1]);
  for (var i = 0; i < sh.free.length; i++) {
    var f = sh.free[i];
    for (var j = 0; j < forms.length; j++) {
      var pw = forms[j][0],
        ph = forms[j][1];
      if (pw > f.w + 1e-6 || ph > f.h + 1e-6) continue;
      var score = Math.min(f.w - pw, f.h - ph); // best short side fit
      if (!best || score < best.score) best = { fi: i, w: pw, h: ph, rot: forms[j][2], score: score };
    }
  }
  return best;
}

function place(sh, p, best, opt) {
  if (opt.algorithm === "router-rectangular") return rectangularPlace(sh,p,best,opt);
  var f2 = sh.free[best.fi],
    k = opt.kerf,
    restW = f2.w - best.w - k,
    restH = f2.h - best.h - k,
    add = [];
  sh.place.push({ p: p, x: f2.x, y: f2.y, w: best.w, h: best.h, rot: best.rot });
  if (f2.w - best.w < f2.h - best.h) {
    // split across first: a full-width strip survives below
    if (restW > 0) add.push({ x: f2.x + best.w + k, y: f2.y, w: restW, h: best.h });
    if (restH > 0) add.push({ x: f2.x, y: f2.y + best.h + k, w: f2.w, h: restH });
  } else {
    if (restW > 0) add.push({ x: f2.x + best.w + k, y: f2.y, w: restW, h: f2.h });
    if (restH > 0) add.push({ x: f2.x, y: f2.y + best.h + k, w: best.w, h: restH });
  }
  sh.free.splice(best.fi, 1);
  add.forEach(function (r) {
    if (r.w >= 1 && r.h >= 1) sh.free.push(r);
  });
  return true;
}

function finishSheet(sh, opt) {
  var used = 0;
  sh.place.forEach(function (q) {
    used += q.w * q.h;
  });
  var area = sh.sheet.l * sh.sheet.w;
  sh.used = used / 10000;
  sh.area = area / 10000;
  sh.eff = area ? used / area : 0;
  // what is left that is worth putting back on the rack
  sh.offcuts = (opt.algorithm === "router-rectangular" ? rectangularOffcuts(sh,opt) : sh.free)
    .filter(function (r) {
      return r.w >= opt.minOffcut && r.h >= opt.minOffcut;
    })
    .sort(function (a, b) {
      return b.w * b.h - a.w * a.h;
    })
    .slice(0, 4);
  return sh;
}

/* The orders worth trying: longest side first, biggest area first, and widest
   first (which tends to build clean full-width rows on tall sheets). */
const SORTS = [
  function (a, b) {
    return Math.max(b.gl, b.gw) - Math.max(a.gl, a.gw) || b.gl * b.gw - a.gl * a.gw;
  },
  function (a, b) {
    return b.gl * b.gw - a.gl * a.gw;
  },
  function (a, b) {
    return b.gw - a.gw || b.gl - a.gl;
  },
];

/* A piece off the rack, dressed up as a sheet so the packer needs to know
   nothing about where board comes from. It costs nothing — it is already paid
   for — and it is never trimmed again, because it was trimmed when it was cut. */
function rackSheet(o, sheet, i, opt) {
  return {
    sheet: { id: sheet.id, l: o.l, w: o.w, t: sheet.t, grain: sheet.grain, hand: sheet.hand, he: sheet.he, en: sheet.en, sup: sheet.sup },
    stock: o,
    i: i,
    place: [],
    free: [{ x: 0, y: 0, w: o.w + (opt.algorithm === "router-rectangular" ? opt.kerf : 0), h: o.l + (opt.algorithm === "router-rectangular" ? opt.kerf : 0) }],
  };
}

function packWith(list, sheet, opt, stock) {
  var sheets = [],
    unplaced = [];
  /* The rack goes first, smallest piece that will do before the big ones, so a
     job eats the awkward leftovers rather than adding to them. */
  (stock || []).forEach(function (o, i) {
    sheets.push(rackSheet(o, sheet, -1 - i, opt));
  });
  list.forEach(function (p) {
    /* Best fit across every sheet already open, not the first one that happens
       to work: the tightest gap anywhere is the one to fill, and leaving the
       loose gaps loose is what keeps a big offcut whole. */
    var bestSh = null,
      bestCand = null;
    sheets.forEach(function (sh) {
      var cand = findPlace(sh, p, opt);
      if (cand && (!bestCand || cand.score < bestCand.score)) {
        bestCand = cand;
        bestSh = sh;
      }
    });
    if (bestCand) return place(bestSh, p, bestCand, opt);
    var fresh = newSheet(sheet, opt, sheets.filter(function (s) { return !s.stock; }).length),
      cand2 = findPlace(fresh, p, opt);
    if (cand2) {
      place(fresh, p, cand2, opt);
      sheets.push(fresh);
      return;
    }
    unplaced.push(p);
  });
  // how much of the last sheet is still whole — the tie-breaker between two
  // nestings that need the same number of sheets: the one that leaves a bigger
  // usable piece behind is the better one to cut
  // an unused rack piece is not part of the plan; drop it before reporting
  sheets = sheets.filter(function (s) {
    return s.place.length;
  });
  var last = sheets[sheets.length - 1],
    lastFree = 0;
  if (last)
    last.free.forEach(function (r) {
      lastFree = Math.max(lastFree, r.w * r.h);
    });
  return {
    sheets: sheets,
    unplaced: unplaced,
    // what has to be BOUGHT — a rack piece is already paid for, so the heuristics
    // are compared on purchases, not on how many pieces of board got used
    bought: sheets.filter(function (s) {
      return !s.stock;
    }).length,
    lastFree: -lastFree,
  };
}

/* Nest a panel list. Panels are grouped by the sheet they are cut from — you
   cannot nest an 18 mm melamine door into a 4 mm back sheet. */
export function nest(panels, opt) {
  opt = Object.assign({algorithm:'guillotine'}, NEST, opt || {});
  if (!['guillotine','router-rectangular'].includes(opt.algorithm)) throw new Error('Unknown rectangular nesting algorithm.');
  if (!['kerf','trim','minOffcut'].every(key=>Number.isFinite(opt[key])&&opt[key]>=0)) throw new Error('Nesting kerf, trim and minimum offcut must be finite nonnegative lengths.');
  var groups = {},
    order = [],
    unplaced = [],
    cutM = 0,
    slabCutM = 0,
    bandM = 0,
    bandBy = {};

  panels.forEach(function (p) {
    if (!groups[p.sheetId]) {
      groups[p.sheetId] = { sheetId: p.sheetId, sheet: sheetById(p.sheetId), panels: [] };
      order.push(p.sheetId);
    }
    groups[p.sheetId].panels.push(p);
    bandM += p.band;
    if (p.bandByStock) Object.entries(p.bandByStock).forEach(([id,lengthMm]) => { bandBy[id] = (bandBy[id] || 0) + lengthMm / 1000; });
    else if (p.band > 0) bandBy[p.bandId] = (bandBy[p.bandId] || 0) + p.band;
  });

  order.forEach(function (id) {
    var g = groups[id],
      sheet = g.sheet;
    if (!sheet) { unplaced.push(...g.panels); return; }
    // grain-matched fronts are packed as one blank, then taken apart again
    var list = mergeGrainSets(g.panels, sheet, opt);
    var best = null,
      // what the rack already holds in this material, biggest first
      stock = (opt.useStock === false ? [] : offcuts(id)).slice().sort(function (a, b) {
        return b.l * b.w - a.l * a.w;
      });
    /* Decreasing-first is the right family of heuristic but there is no one
       right order within it, and which one wins depends on the parts. Nesting
       software tries several and keeps the best sheet count; so do we — the
       panel counts here are small enough that three passes are free. */
    SORTS.forEach(function (cmp) {
      var r = packWith(list.slice().sort(cmp), sheet, opt, stock);
      if (!best || r.unplaced.length < best.unplaced.length || (r.unplaced.length === best.unplaced.length && (r.bought < best.bought || (r.bought === best.bought && r.lastFree < best.lastFree)))) best = r;
    });
    const violations=validateRectangularNesting(best.sheets,opt);
    if(violations.length) throw new Error('Invalid nesting: '+violations.map(v=>v.code).join(', '));
    best.unplaced = splitGrainSets(best.sheets, best.unplaced);
    best.unplaced.forEach(function (p) {
      // bigger than the sheet it was assigned to — say so rather than drop it
      unplaced.push(p);
    });
    best.sheets.forEach(function (sh) {
      finishSheet(sh, opt);
      sh.place.forEach(function (q) {
        var run = (q.w + q.h) / 100 * (opt.algorithm === "router-rectangular" ? 2 : 1); // two cuts free each board
        if (sheet.hand === "slab") slabCutM += run;
        else cutM += run;
      });
    });
    g.sheets = best.sheets;
    // sheets that had to be bought, versus pieces taken off the rack
    g.fromStock = g.sheets.filter(function (s) {
      return s.stock;
    }).length;
    g.count = g.sheets.length - g.fromStock;
    g.area = g.count * sheetArea(sheet);
    g.used = g.sheets.reduce(function (s, x) {
      return s + (x.stock ? 0 : x.used);
    }, 0);
    g.stockUsed = g.sheets.reduce(function (s, x) {
      return s + (x.stock ? x.used : 0);
    }, 0);
    g.eff = g.area ? g.used / g.area : 0;
    /* Whole sheets, unless this is something a supplier cuts to size and
       invoices by the square metre (sprayed fronts, stone, glass) — then the
       offcut is theirs and you pay for the parts plus their own allowance. */
    g.bySqm = !!sheet.bySqm;
    if (g.bySqm) {
      g.unit = perM2(sheet);
      g.billedM2 = orderQuantity(g.used * (1 + opt.sqmWaste));
      g.cost = lineAmount(g.billedM2, g.unit);
    } else {
      g.unit = sheetPrice(sheet);
      g.cost = lineAmount(g.count, g.unit);
    }
    // what is actually paid for, in m² — whole sheets, or the invoiced area
    g.bought = g.bySqm ? g.billedM2 : g.area;
  });

  var gl = order
    .map(function (id) {
      return groups[id];
    })
    .filter(function (g) {
      return g.sheet && g.sheets;
    })
    .sort(function (a, b) {
      return b.cost - a.cost;
    });

  return {
    opt: opt,
    algorithm: opt.algorithm,
    geometry: "rectangular-blanks",
    machineReady: false,
    validation: {valid:true,issues:[]},
    panels: panels,
    groups: gl,
    unplaced: unplaced,
    sheetCount: gl.reduce(function (s, g) {
      return s + g.count;
    }, 0),
    stockCount: gl.reduce(function (s, g) {
      return s + (g.fromStock || 0);
    }, 0),
    // every usable piece this job would leave behind, ready to bank on the rack
    leftovers: gl.reduce(function (acc, g) {
      g.sheets.forEach(function (sh) {
        sh.offcuts.forEach(function (r) {
          // The rack stores millimetres; round recoverable stock down, never enlarge it.
          const length=g.sheet.grain ? r.h : Math.max(r.w,r.h), width=g.sheet.grain ? r.w : Math.min(r.w,r.h);
          acc.push({ sheet:g.sheetId,l:Math.floor((length+1e-8)*10)/10,w:Math.floor((width+1e-8)*10)/10 });
        });
      });
      return acc;
    }, []),
    boardArea: gl.reduce(function (s, g) {
      return s + g.bought;
    }, 0),
    usedArea: gl.reduce(function (s, g) {
      return s + g.used;
    }, 0),
    materialCost: round2(gl.reduce(function (s, g) {
      return s + g.cost;
    }, 0)),
    cutM: cutM,
    slabCutM: slabCutM,
    bandM: bandM,
    bandBy: bandBy,
  };
}

/* ========================= the quote ========================= */

function round2(n) {
  return Math.round(n * 100) / 100;
}

// Order quantities have nine decimal places. Keep the multiplication exact
// through the half-agora boundary, including large jobs and fractional rates.
const priceScale = 1_000_000_000n;
function scaledPrice(value) {
  return BigInt(Math.round(value * Number(priceScale)));
}
function lineAmount(quantity, rate) {
  const product = scaledPrice(quantity) * scaledPrice(rate) * 100n;
  const divisor = priceScale * priceScale;
  return Number((product + divisor / 2n) / divisor) / 100;
}
function percentageAmount(amount, rate) {
  const agorot = BigInt(Math.round(amount * 100));
  return Number((agorot * scaledPrice(rate) + priceScale / 2n) / priceScale) / 100;
}

// Strip floating-point noise without rounding a cut length to currency precision.
function orderQuantity(value) {
  return Number(value.toFixed(9));
}

/* What a labour line is billed by. Kept here next to the lines themselves so
   the quote panel and the exported CSV say the same thing. */
const UNITS = {
  sheet: ["פלטות", "sheets"], m: ["מ׳", "m"], u: ["יח׳", "u"],
  pair: ["זוגות", "pairs"], hole: ["קידוחים", "holes"], box: ["גופים", "boxes"],
  shelf: ["מדפים", "shelves"], run: ["נסיעה", "run"],
};
export function unitLabel(u, en) {
  var x = UNITS[u];
  return x ? (en ? x[1] : x[0]) : u;
}

/* Merge every cabinet's ironmongery into one order: five cabinets with the same
   soft-close hinge is one line of 34 hinges, not five lines of 6-8. */
function mergeHardware(items) {
  const by = new Map();
  for (const it of items) {
    if (!it.cab) continue;
    for (const r of hardwareList(it)) {
      const sup = r.supplier || "hardware";
      const key = JSON.stringify([sup, r.key, r.unit]);
      if (!by.has(key)) by.set(key, { key: r.key, he: r.he, en: r.en, label: r.label, sup, unit: r.unit, qty: 0, total: 0 });
      const line = by.get(key);
      line.qty += r.exactQty;
    }
  }
  for (const line of by.values()) {
    line.qty = orderQuantity(line.qty);
    line.total = lineAmount(line.qty, line.unit);
  }
  return [...by.values()].sort((a, b) => b.total - a.total);
}

/* The full job price, line by line. `opt.bandWaste` is the allowance a shop
   makes on banding (you always feed a little more than the finished edge);
   `opt.margin`/`opt.vat` come from the price book unless overridden. */
export function quote(items, opt) {
  opt = Object.assign({ bandWaste: 0.1 }, NEST, opt || {});
  var list = (items || []).filter(function (it) {
    return it && it.cab;
  });
  var production = cabinetProductionParts(list);
  var productionIssues = production.issues.filter(issue => !['allowances-unknown'].includes(issue.code));
  var panels = panelsOf(list, opt),
    res = nest(panels, opt);

  // --- boards ---
  var lines = [], material = res.materialCost;
  res.groups.forEach(function (g) {
    lines.push({
      kind: "sheet", id: g.sheetId, sheet: g.sheet, qty: g.count,
      bySqm: g.bySqm, m2: g.billedM2, unit: g.unit, cost: g.cost,
      eff: g.eff, sup: g.sheet.sup,
    });
  });

  // --- edge banding, per type, with the shop's feed allowance ---
  var bandCost = 0,
    bandLines = [];
  Object.keys(res.bandBy).forEach(function (id) {
    var b = bandById(id);
    if (!b) return;
    var m = orderQuantity(res.bandBy[id] * (1 + opt.bandWaste)),
      cost = lineAmount(m, bandPPM(b));
    bandCost += cost;
    bandLines.push({ kind: "band", id: id, band: b, meters: m, exactMeters: m, unit: bandPPM(b), cost: cost, sup: b.sup });
  });

  const bandBilledM = orderQuantity(bandLines.reduce((sum, line) => sum + line.meters, 0));
  // --- worked stone edges ---
  var profCost = 0,
    profLines = [],
    profBy = {};
  list.forEach(function (it) {
    var sp = it.cab;
    if (!sp.top || !sp.profile || sp.profile === "none") return;
    // the exposed run, not the unit: cabinet.js owns that rule (a unit buried
    // mid-run has no end returns), so ask it rather than keeping a second copy
    profBy[sp.profile] = (profBy[sp.profile] || 0) + profileMeters(it);
  });
  Object.keys(profBy).forEach(function (id) {
    var pr = profileById(id),
      m = orderQuantity(profBy[id]),
      cost = lineAmount(m, profilePPM(pr));
    profCost += cost;
    profLines.push({ kind: "profile", id: id, profile: pr, meters: m, unit: profilePPM(pr), cost: cost });
  });

  // --- ironmongery ---
  var hw = mergeHardware(list),
    hwCost = round2(hw.reduce(function (s, r) {
      return s + r.total;
    }, 0));

  // --- labour, measured rather than guessed ---
  var bores = 0,
    slides = 0,
    pins = 0,
    boxes = 0,
    floatShelves = 0;
  list.forEach(function (it) {
    var L = layoutCab(it),
      c = L.hw;
    bores += c.hinges || 0;
    slides += c.slides || 0;
    pins += c.pins || 0;
    if (isFloat(L.sp)) floatShelves += c.floatShelves || 0;
    else boxes += boxCount(it, L);
  });
  var lab = [];
  function labLine(key, he, en, qty, unit) {
    if (qty <= 0) return;
    var rate = laborRate(key);
    qty = orderQuantity(qty);
    lab.push({ key: key, he: he, en: en, qty, unit: unit, rate: rate, cost: lineAmount(qty, rate) });
  }
  labLine("sheetHandle", "טיפול בפלטות", "Sheet handling", res.sheetCount, "sheet");
  labLine("cutPerM", opt.algorithm === "router-rectangular" ? "מסלול היקף משוער" : "ניסור", opt.algorithm === "router-rectangular" ? "Router perimeter estimate (saw-rate proxy)" : "Sawing", res.cutM, "m");
  labLine("slabCutPerM", "ניסור אבן", "Stone cutting", res.slabCutM, "m");
  labLine("bandPerM", "הדבקת קנטים", "Edge banding", bandBilledM, "m");
  labLine("hingeBore", "קידוח צירים", "Hinge boring", bores, "u");
  labLine("slideFit", "הרכבת מסילות", "Runner fitting", slides, "pair");
  labLine("shelfBore", "קידוח פינים", "Shelf-pin boring", pins, "hole");
  labLine("assemblyPerUnit", "הרכבת גוף", "Carcass assembly", boxes, "box");
  labLine("fitPerUnit", "התקנה באתר", "On-site fitting", boxes, "box");
  labLine("fitPerShelf", "התקנת מדף צף", "Floating shelf fitting", floatShelves, "shelf");
  labLine("delivery", "הובלה", "Delivery", list.length ? 1 : 0, "run");
  var laborCost = round2(lab.reduce(function (s, r) {
    return s + r.cost;
  }, 0));

  var net = round2(material + bandCost + profCost + hwCost + laborCost),
    marginRate = opt.marginRate != null ? opt.marginRate : laborRate("margin"),
    vatRate = opt.vatRate != null ? opt.vatRate : laborRate("vat"),
    margin = percentageAmount(net, marginRate),
    sub = round2(net + margin),
    vat = percentageAmount(sub, vatRate);

  return {
    items: list,
    productionIssues: productionIssues,
    manufacturingReviewRequired: productionIssues.length > 0 || list.some((item) => S.parametric?.definitions?.[item.definitionId]?.metadata?.manufacturingReviewRequired),
    nest: res,
    panelCount: panels.length,
    sheets: lines,
    material: material,
    bandLines: bandLines,
    bandM: orderQuantity(res.bandM), // finished edge
    bandBilledM,
    band: round2(bandCost),
    profileLines: profLines,
    profile: round2(profCost),
    hardware: hw,
    hardwareCost: hwCost,
    labor: lab,
    laborCost: laborCost,
    net: net,
    marginRate: marginRate,
    margin: margin,
    subtotal: sub,
    vatRate: vatRate,
    vat: vat,
    total: round2(sub + vat),
    /* For comparison with the per-unit estimate in the cost panel. That
       estimate prices board pro-rata with a fixed offcut allowance; this one
       counts whole sheets. `estimateMaterial` is the pro-rata board figure, so
       the two can be set against each other and the difference attributed to
       the nesting rather than to VAT or delivery, which the estimate has no
       notion of. */
    estimate: list.reduce(function (s, it) {
      return s + cabPrice(it);
    }, 0),
    estimateMaterial: list.reduce(function (s, it) {
      return s + cabQuote(it).material;
    }, 0),
    waste: res.boardArea - res.usedArea,
    yield: res.boardArea ? res.usedArea / res.boardArea : 0,
    leadDays: leadTime(lines, bandLines),
  };
}

/* The longest lead time in the order — a quote has to say when, not just how
   much, and one slab yard at seven days sets the date for everything. */
function leadTime(sheetLines, bandLines) {
  var d = 0;
  sheetLines.concat(bandLines).forEach(function (l) {
    var s = l.sheet || l.band,
      sup = s && SUPPLIERS[s.sup];
    if (sup) d = Math.max(d, sup.lead || 0);
  });
  return d;
}

/* Who has to be ordered from, and how long each of them takes. `what` carries
   the catalogue entries themselves, not their names, so the caller labels them
   in whatever language it is showing. */
export function supplierPlan(q) {
  const by = new Map();
  function add(sup, entry, line) {
    if (!by.has(sup)) by.set(sup, { sup, lead: 0, cost: 0, what: [], lines: [] });
    const plan = by.get(sup);
    if (!line.article) plan.lead = SUPPLIERS[sup]?.lead || 0;
    plan.cost = round2(plan.cost + line.cost);
    plan.lines.push({ entry, ...line, qty: orderQuantity(line.qty), cost: round2(line.cost) });
    if (!plan.what.includes(entry)) plan.what.push(entry);
  }
  for (const l of q.sheets) {
    add(l.sup, l.sheet, { qty: l.bySqm ? l.m2 : l.qty, measure: l.bySqm ? "m²" : "sheet",
      size: l.bySqm ? "" : mm(l.sheet.l) + "×" + mm(l.sheet.w) + "×" + mm(l.sheet.t), unit: l.unit, cost: l.cost });
  }
  for (const l of q.bandLines) {
    add(l.sup, l.band, { qty: l.exactMeters ?? l.meters, measure: "m", size: mm(l.band.t) + " mm", unit: l.unit, cost: l.cost });
  }
  for (const r of q.hardware) {
    add(r.sup || r.supplier || "hardware", r, { article: r.key, qty: r.qty, unit: r.unit, cost: r.total });
  }
  return [...by.values()].sort((a, b) => b.lead - a.lead || b.cost - a.cost);
}

/* ========================= exports ========================= */

function mm(cm) {
  return Number((cm * 10).toFixed(9));
}

/* The cut list a workshop actually cuts from: one line per board, in mm, with
   its banding and which sheet number it comes off. */
export function cutCSV(q, en) {
  var rows = [
    en
      ? ["Part #", "Sheet material", "Sheet #", "Part", "Item", "Length (mm)", "Width (mm)", "Thk (mm)", "Grain locked", "Banding (m)", "X (mm)", "Y (mm)", "Rotated", "Production part ID", "Dimension basis"]
      : ["מס׳ חלק", "חומר", "פלטה", "חלק", "פריט", 'אורך (מ"מ)', 'רוחב (מ"מ)', 'עובי (מ"מ)', "כיוון סיב", "קנט (מ׳)", 'X (מ"מ)', 'Y (מ"מ)', "מסובב", "מזהה חלק ייצור", "בסיס מידות"],
  ];
  // what a blank's size does not say (contour, angle, mitre, openings) gets a
  // last column, only on a job that has any such board
  var shaped = q.nest.panels.some(function (p) { return partNote(p.production); });
  if (shaped) rows[0].push(en ? "Shape" : "צורה");
  rows.unshift(["NESTING",q.nest.algorithm || "guillotine","RECTANGULAR BLANKS — REVIEW ONLY, NOT CAM", "kerf mm", mm(q.nest.opt.kerf), "trim mm", mm(q.nest.opt.trim)]);
  if (q.manufacturingReviewRequired) rows.unshift([en ? "PARTIAL ESTIMATE — unsupported parts or production changes require manufacturing review" : "אומדן חלקי — חלקים לא נתמכים או שינויי ייצור דורשים בדיקה"]);
  (q.productionIssues || []).forEach(issue => rows.push(['PRODUCTION REVIEW',issue.code,issue.itemId || '',issue.partId || '',issue.message]));
  q.nest.groups.forEach(function (g) {
    g.sheets.forEach(function (sh) {
      sh.place
        .slice()
        .sort(function (a, b) {
          return a.y - b.y || a.x - b.x;
        })
        .forEach(function (pl) {
          var p = pl.p;
          rows.push([
            p.no,
            en ? g.sheet.en : g.sheet.he,
            sh.i + 1,
            roleLabelHe(p.role, en),
            p.item,
            mm(p.l), mm(p.w), mm(p.t),
            p.grain ? (en ? "yes" : "כן") : "",
            p.band ? orderQuantity(p.band) : "",
            mm(pl.x), mm(pl.y),
            pl.rot ? (en ? "yes" : "כן") : "",
            p.id, p.production?.rough ? "rough" : p.production?.substrate ? "substrate" : "finished-only",
            ...(shaped ? [partNote(p.production)] : []),
          ]);
        });
    });
  });
  rows.push([]);
  rows.push([en ? "QUOTE" : "הצעת מחיר"]);
  for (const [label, quantity, amount] of quoteRows(q, en)) {
    rows.push(["", label, quantity, "", "", "", "", "", "", "", "", "", amount]);
  }
  return rows
    .map(function (r) {
      return r
        .map(function (c) {
          return '"' + String(c == null ? "" : c).replace(/"/g, '""') + '"';
        })
        .join(",");
    })
    .join("\r\n");
}

export function quoteRows(q, en) {
  const rows = [];
  q.sheets.forEach(function (l) {
    rows.push([en ? l.sheet.en : l.sheet.he, l.bySqm ? l.m2 + " m²" : l.qty, l.cost]);
  });
  q.bandLines.forEach(function (l) {
    rows.push([en ? l.band.en : l.band.he, l.meters + " m", l.cost]);
  });
  q.profileLines.forEach(function (l) {
    rows.push([en ? l.profile.en : l.profile.he, l.meters + " m", l.cost]);
  });
  q.hardware.forEach(function (r) {
    rows.push([en ? r.en : r.he, r.qty, r.total]);
  });
  q.labor.forEach(function (r) {
    rows.push([en ? r.en : r.he, r.qty + " " + unitLabel(r.unit, en), r.cost]);
  });
  rows.push([en ? "Margin" : "רווח קבלני", Math.round(q.marginRate * 100) + "%", q.margin]);
  rows.push([en ? "VAT" : 'מע"מ', Math.round(q.vatRate * 100) + "%", q.vat]);
  rows.push([en ? "TOTAL" : 'סה"כ', "", q.total]);
  return rows;
}

/* The document that goes to the customer.

   Deliberately NOT the internal breakdown: a client is quoted units, sizes,
   finishes, what is included, when it arrives and what it costs. Sheet counts,
   yields, saw metres and the shop's margin are nobody's business but the shop's,
   and putting them in front of a customer invites a negotiation about the wrong
   thing. The real total is allocated across the units by their share of it, so
   the lines add up to the figure the shop actually calculated.

   Self-contained HTML with print styles: openable, printable, saveable as PDF,
   with no dependency on this app being around. */
export function quoteHTML(q, opt) {
  opt = opt || {};
  var en = !!opt.en,
    dir = en ? "ltr" : "rtl",
    L = function (h, e) {
      return en ? e : h;
    },
    esc = function (s) {
      return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
      });
    },
    ils = function (n) {
      return "₪" + Math.round(n).toLocaleString("en-US");
    };

  // each unit's share of the real quote, so the lines sum to the total
  var shares = q.items.map(function (it) {
      return Math.max(1, cabQuote(it).total);
    }),
    sum = shares.reduce(function (a, b) {
      return a + b;
    }, 0),
    rows = q.items
      .map(function (it, i) {
        var sp = it.cab,
          price = (q.subtotal * shares[i]) / sum;
        return (
          "<tr><td>" + (i + 1) + "</td>" +
          "<td><b>" + esc(famLabel(sp.fam)) + "</b><div class=sub>" + esc(cabSummary(it)) + "</div></td>" +
          "<td class=n>" + Math.round(it.w) + " × " + Math.round(it.d) + " × " + Math.round(it.h) + "</td>" +
          "<td>" + esc(frontLabel(sp.front)) + "<div class=sub>" + esc(finishLabel(sp.finFront)) + "</div></td>" +
          "<td class=n>" + ils(price) + "</td></tr>"
        );
      })
      .join("");

  var incl = en
      ? ["Design and shop drawings", "Board, edge banding and worked edges", "Soft-close ironmongery as specified", "Assembly in the workshop", "Delivery and installation on site", "Removal of packaging"]
      : ["תכנון ושרטוטי ייצור", "לוחות, קנטים ועיבודי קצה", "פרזול בלימה לפי המפרט", "הרכבה בבית המלאכה", "הובלה והתקנה באתר", "פינוי אריזות"],
    excl = en
      ? ["Appliances, sinks, taps and the television", "Electrical, plumbing and gas work", "Wall preparation, plaster and paint", "Anything not listed above"]
      : ["מוצרי חשמל, כיורים, ברזים וטלוויזיה", "עבודות חשמל, אינסטלציה וגז", "הכשרת קירות, שפכטל וצבע", "כל דבר שאינו מפורט לעיל"];

  var imgs = (opt.images || [])
    .map(function (src) {
      return '<img src="' + src + '" alt="">';
    })
    .join("");

  return (
    '<!doctype html><html lang="' + (en ? "en" : "he") + '" dir="' + dir + '"><meta charset="utf-8">' +
    "<title>" + esc(opt.title || L("הצעת מחיר", "Quotation")) + "</title>" +
    "<style>" +
    "*{box-sizing:border-box}body{margin:0;padding:28px;font:14px/1.55 'Inter','Rubik',system-ui,sans-serif;color:#1b1f24;background:#fff}" +
    ".wrap{max-width:820px;margin:0 auto}" +
    "header{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:2px solid #1b1f24;padding-bottom:14px}" +
    "h1{margin:0;font-size:26px;letter-spacing:-.02em}h2{font-size:13px;text-transform:uppercase;letter-spacing:.09em;color:#6b7280;margin:26px 0 8px}" +
    ".meta{font-size:12px;color:#6b7280;text-align:" + (en ? "right" : "left") + "}" +
    "table{width:100%;border-collapse:collapse;margin-top:6px}" +
    "th{text-align:" + (en ? "left" : "right") + ";font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b7280;border-bottom:1px solid #d7dbe0;padding:6px 8px}" +
    "td{padding:9px 8px;border-bottom:1px solid #eef0f2;vertical-align:top}" +
    "td.n,th.n{text-align:" + (en ? "right" : "left") + ";white-space:nowrap;font-variant-numeric:tabular-nums;direction:ltr}" +
    ".sub{font-size:11.5px;color:#6b7280;margin-top:2px}" +
    ".tot{margin-top:14px;margin-inline-start:auto;width:min(340px,100%)}" +
    ".tot div{display:flex;justify-content:space-between;padding:5px 8px}" +
    ".tot .big{border-top:2px solid #1b1f24;margin-top:6px;padding-top:9px;font-weight:700;font-size:19px}" +
    ".cols{display:flex;gap:26px;flex-wrap:wrap}.cols>div{flex:1;min-width:230px}" +
    "ul{margin:0;padding-inline-start:18px}li{margin:3px 0;font-size:13px}" +
    ".terms{font-size:12px;color:#4b5563;border-top:1px solid #d7dbe0;margin-top:26px;padding-top:12px}" +
    "img{max-width:100%;border:1px solid #d7dbe0;border-radius:6px;margin-top:10px}" +
    "@media print{body{padding:0}.noprint{display:none}}" +
    "</style><div class=wrap>" +
    "<header><div><h1>" + esc(opt.title || L("הצעת מחיר", "Quotation")) + "</h1>" +
    "<div class=sub>" + esc(opt.shop || L("נגרות ומטבחים", "Joinery & kitchens")) + "</div></div>" +
    "<div class=meta>" +
    (opt.client ? L("לכבוד: ", "For: ") + esc(opt.client) + "<br>" : "") +
    (opt.date ? esc(opt.date) + "<br>" : "") +
    (opt.ref ? L("סימוכין: ", "Ref: ") + esc(opt.ref) : "") +
    "</div></header>" +
    (q.manufacturingReviewRequired ? "<p><strong>" + L("אומדן חלקי — חלקים לא נתמכים או שינויי ייצור דורשים בדיקה", "PARTIAL ESTIMATE — unsupported parts or production changes require manufacturing review") + "</strong></p>" : "") +
    "<h2>" + L("הפריטים", "Items") + "</h2><table><thead><tr><th>#</th><th>" + L("פריט", "Item") +
    "</th><th class=n>" + L('רוחב × עומק × גובה (ס"מ)', "W × D × H (cm)") + "</th><th>" + L("חזית וגימור", "Front & finish") +
    "</th><th class=n>" + L("מחיר", "Price") + "</th></tr></thead><tbody>" + rows + "</tbody></table>" +
    '<div class=tot><div><span>' + L("סה״כ לפני מע״מ", "Subtotal") + "</span><span>" + ils(q.subtotal) + "</span></div>" +
    "<div><span>" + L('מע"מ', "VAT") + " " + Math.round(q.vatRate * 100) + "%</span><span>" + ils(q.vat) + "</span></div>" +
    '<div class=big><span>' + L('סה"כ לתשלום', "Total") + "</span><span>" + ils(q.total) + "</span></div></div>" +
    "<h2>" + L("מה כלול", "Scope") + '</h2><div class=cols><div><b>' + L("כולל", "Included") + "</b><ul>" +
    incl.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></div>" +
    "<div><b>" + L("לא כולל", "Not included") + "</b><ul>" +
    excl.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></div></div>" +
    (imgs ? "<h2>" + L("שרטוטים", "Drawings") + "</h2>" + imgs : "") +
    "<div class=terms>" +
    "<b>" + L("זמן אספקה", "Lead time") + ":</b> " +
    L("כ-" + (q.leadDays + 14) + " ימי עסקים ממועד אישור התכנון והמידות באתר.",
      "About " + (q.leadDays + 14) + " working days from approval of the design and a site survey.") +
    "<br><b>" + L("תשלומים", "Payment") + ":</b> " +
    L("50% במועד ההזמנה, 40% לפני הובלה, 10% בגמר ההתקנה.",
      "50% on order, 40% before delivery, 10% on completion.") +
    "<br><b>" + L("תוקף ההצעה", "Validity") + ":</b> " + L("14 יום.", "14 days.") +
    "<br><b>" + L("הערות", "Notes") + ":</b> " +
    L("המידות באחריות המזמין עד לביצוע מדידה באתר. גוני עץ טבעי עשויים להשתנות בין מקבצים.",
      "Dimensions are subject to a site survey. Natural timber tones vary between batches.") +
    "</div></div></html>"
  );
}

/* One purchase order per supplier, using the same lines as the workbook. */
export function purchaseOrders(q, en) {
  return supplierPlan(q).map(function (plan) {
    const supId = plan.sup, sup = SUPPLIERS[supId] || {};
    const size = en ? "Size" : "מידה", article = en ? "Article" : "מק״ט";
    const detailHeader = plan.lines.every(l => l.article) ? article : plan.lines.some(l => l.article) ? size + " / " + article : size;
    const rows = [
      [en ? "PURCHASE ORDER" : "הזמנת רכש", supLabel(supId, en), supCity(supId, en) || "", sup.site || "", plan.lead ? plan.lead + (en ? " days" : " ימים") : ""],
      [],
      en ? ["Item", "Qty", detailHeader, "Unit (ILS)", "Total (ILS)"] : ["פריט", "כמות", detailHeader, "מחיר יח׳", 'סה"כ'],
    ];
    for (const l of plan.lines) {
      const detail = l.article || l.size || (en ? "cut to size" : "נמדד וחתוך");
      rows.push([en ? l.entry.en : l.entry.he, l.qty + (l.measure === "m" || l.measure === "m²" ? " " + l.measure : ""),
        detail, l.unit, round2(l.cost)]);
    }
    rows.push([], [en ? "TOTAL (ex VAT)" : 'סה"כ (ללא מע"מ)', "", "", "", round2(plan.cost)]);
    return {
      sup: supId,
      name: supLabel(supId, en),
      total: plan.cost,
      csv: rows
        .map(function (r) {
          return r
            .map(function (c) {
              return '"' + String(c == null ? "" : c).replace(/"/g, '""') + '"';
            })
            .join(",");
        })
        .join("\r\n"),
    };
  });
}

/* Review data, not machine instructions. Each operation identifies a physical
   panel, an explicit face, and the fixed board datum used by both setups. */
export function drillCSV(items, en) {
  var report = cabinetManufacturingReport(items);
  var rows = [[en ? "REVIEW REQUIRED — NOT MACHINE CODE" : "נדרשת בדיקה — אינו קוד מכונה"],
    ["Units", "mm"], ["Coordinate convention", report.coordinateConvention],
    ...report.issues.map(function (issue) { return ["REVIEW", issue.code, issue.itemId || "", issue.panelId || "", issue.message]; }),
    ["Item", "Panel ID", "Role", "Part ID", "Datum", "Face", "Face direction", "Panel L (mm)", "Panel W (mm)", "Thickness (mm)", "Operation ID", "X (mm)", "Y (mm)", "Dia (mm)", "Depth (mm)", "Through", "Purpose", "Template"]];
  report.items.forEach(function (item) {
    item.panels.forEach(function (panel) {
      panel.holes.forEach(function (h) {
        rows.push([item.id, panel.id, roleLabelHe(panel.role, en), panel.partId, panel.datumCode,
          h.face, panel.faces[h.face], panel.l, panel.w, panel.thickness, h.id, h.x, h.y, h.d,
          h.through ? "THROUGH" : h.depth, h.through ? "yes" : "no", h.kind, h.templateId]);
      });
    });
  });
  return rows.map(function (row) {
    return row.map(function (value) { return '"' + String(value == null ? "" : value).replace(/"/g, '""') + '"'; }).join(",");
  }).join("\r\n");
}

/* The nesting as DXF, in mm, for a CNC nesting table or just to hand to
   somebody with a CAD seat: one outline per sheet on layer SHEET, one per part
   on layer PART, the part number as text inside it — and, laid out beneath the
   sheets, a drilling detail per panel pattern on layer DRILL. The holes are
   drawn as their own details rather than inside the nested parts because a hole
   position is stated from the panel's datum, and a nested part may have been
   turned 90° on the sheet; a detail cannot be misread that way. */
export function nestDXF(q, en) {
  var out = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  function line(x1, y1, x2, y2, layer) {
    out.push("0", "LINE", "8", layer, "10", String(x1), "20", String(y1), "30", "0.0", "11", String(x2), "21", String(y2), "31", "0.0");
  }
  function rect(x, y, w, h, layer) {
    line(x, y, x + w, y, layer);
    line(x + w, y, x + w, y + h, layer);
    line(x + w, y + h, x, y + h, layer);
    line(x, y + h, x, y, layer);
  }
  function text(x, y, h, s, layer) {
    out.push("0", "TEXT", "8", layer, "10", String(x), "20", String(y), "30", "0.0", "40", String(h), "1", String(s).replace(/[\r\n]/g, " "));
  }
  function circle(x, y, r, layer) {
    out.push("0", "CIRCLE", "8", layer, "10", String(x), "20", String(y), "30", "0.0", "40", String(r));
  }
  function loop(pl, points, layer) {
    points.forEach(function (q, i) {
      var a = onSheet(pl, q), b = onSheet(pl, points[(i + 1) % points.length]);
      line(ox + a.x, a.y, ox + b.x, b.y, layer);
    });
  }
  text(0, -100, 30, "RECTANGULAR BLANKS / " + (q.nest.algorithm || "guillotine") + " / NOT CAM", "REVIEW");
  var ox = 0,
    lowest = 0;
  q.nest.groups.forEach(function (g) {
    g.sheets.forEach(function (sh) {
      var SW = mm(sh.sheet.w),
        SL = mm(sh.sheet.l);
      rect(ox, 0, SW, SL, "SHEET");
      text(ox + 20, SL + 40, 60, (g.sheet.en || g.sheetId) + " #" + (sh.i + 1) + " — " + Math.round(sh.eff * 100) + "%", "LABEL");
      sh.place.forEach(function (pl) {
        var x = ox + mm(pl.x),
          y = mm(pl.y),
          w = mm(pl.w),
          h = mm(pl.h);
        rect(x, y, w, h, "PART");
        // a board cut to a slope or a scribe: its real contour inside the blank
        var shape = pl.p.production && pl.p.production.outlineMm;
        if (shape) loop(pl, shape, "CONTOUR");
        // hob and sink openings, inside the worktop's blank
        cutoutLoops(pl.p.production).forEach(function (hole) { loop(pl, hole.loop, "CUTOUT"); });
        if (w > 220 && h > 90) {
          text(x + 20, y + h / 2 + 10, 40, "#" + pl.p.no + " " + roleLabelHe(pl.p.role, en), "PART_TEXT");
          text(x + 20, y + h / 2 - 40, 26, mm(pl.p.l) + "x" + mm(pl.p.w) + "  " + pl.p.item, "PART_TEXT");
        } else if (w > 90 && h > 40) {
          text(x + 10, y + h / 2, 30, "#" + pl.p.no, "PART_TEXT");
        }
      });
      sh.offcuts.forEach(function (r) {
        rect(ox + mm(r.x), mm(r.y), mm(r.w), mm(r.h), "OFFCUT");
      });
      ox += SW + 200;
      lowest = Math.min(lowest, 0);
    });
  });

  // Separate face setups share the same labelled board datum. These are
  // review drawings; their sheet placement is not a machining transform.
  var report = cabinetManufacturingReport(q.items || []);
  text(0, -200, 50, "REVIEW REQUIRED - NOT MACHINE CODE", "REVIEW");
  report.issues.forEach(function (issue, i) { text(0, -300 - i * 60, 30, issue.code + ": " + issue.message, "REVIEW"); });
  var dy = -600 - report.issues.length * 60, dx = 0;
  report.items.forEach(function (item) {
    item.panels.forEach(function (panel) {
      ["A", "B"].forEach(function (face) {
        var holes = panel.holes.filter(function (h) { return h.face === face; });
        if (!holes.length) return;
        rect(dx, dy - panel.w, panel.l, panel.w, "DRILL_" + face);
        line(dx, dy - panel.w, dx + 120, dy - panel.w, "DRILL_DATUM");
        line(dx, dy - panel.w, dx, dy - panel.w + 120, "DRILL_DATUM");
        text(dx, dy + 60, 30, panel.id + " FACE " + face + " " + panel.datumCode + " (fixed datum, not mirrored)", "DRILL_TEXT");
        holes.forEach(function (h) {
          circle(dx + h.x, dy - panel.w + h.y, h.d / 2, "DRILL_" + face);
          text(dx + h.x + h.d, dy - panel.w + h.y, 12, h.through ? "THROUGH" : "DEPTH " + h.depth, "DRILL_DEPTH");
        });
        dx += panel.l + 300;
      });
    });
  });

  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n");
}
