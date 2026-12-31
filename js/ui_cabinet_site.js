/* The designer's "Site & run" pane: rules that keep a run aligned, walls out of
   plumb (measured opening → fillers to scribe) and a sloped ceiling. */
import { S } from "./state.js";
import { cabRun, cabRunGroup, layoutCab, normalizeSpec, runSetting } from "./cabinet.js";
import { applyRunRules, RUN_RULES, rulesOf, runMismatches, setRunRules, setRunSetting } from "./cabinet/run_rules.js";
import { PLUMB_DEFAULTS, cleanRows, wallFitOf } from "./cabinet/plumb.js";
import { SLOPE_SIDES, slopeBlocked } from "./cabinet/slope.js";
import { syncCabinetDefinition } from "./parametric_cabinet.js";
import { desLen, desT } from "./cabinet_design_strings.js";
import { toDisp, unitLabel } from "./display_units.js";
import { E, api, btn, checkbox, el, numInput, row, select, sp } from "./ui_cabinet_ctx.js";

/* Neighbours an edit reached: their own definitions follow, without pulling
   along copies of them elsewhere in the plan. */
export function syncRunUnits(units) {
  for (const u of units) {
    if (u === E.it) continue;
    normalizeSpec(u.cab, u.w, u.h, u.d);
    syncCabinetDefinition(S, u, { propagate: false, scope: "instance" });
  }
}
/* Called after every edit in the designer. */
export function followRun(it) {
  const rules = rulesOf(it, S.items);
  if (rules.length) syncRunUnits(applyRunRules(it, S.items, rules));
}

const head = (key, id) => { const h = el("h5", "cb-h5", desT(key)); h.dataset.sec = id; return h; };

function rulesSection(wrap) {
  const group = cabRunGroup(E.it, S.items), at = group.indexOf(E.it) + 1;
  wrap.appendChild(head("runRules", "rules"));
  if (group.length < 2) { wrap.appendChild(el("div", "cb-note", desT("runAlone"))); return; }
  wrap.appendChild(el("div", "cb-note", desT("runHelp", { i: at, n: group.length })));
  const on = rulesOf(E.it, S.items), miss = runMismatches(E.it, S.items);
  for (const rule of RUN_RULES) {
    const line = el("div", "cb-rule");
    line.appendChild(checkbox(desT("rule_" + rule), on.includes(rule), (v) => {
      api.act(desT("opRules") + " · " + desT("rule_" + rule));
      syncRunUnits(setRunRules(E.it, S.items, v ? [...on, rule] : on.filter((r) => r !== rule)));
      api.changed(true);
    }));
    const off = miss.filter((m) => m.rule === rule);
    if (off.length) {
      const b = btn(desT("runDiff", { n: off.map((m) => m.n).join(", ") }) + " · " + desT("runNow"), () => {
        api.act(desT("opRules") + " · " + desT("rule_" + rule));
        syncRunUnits(applyRunRules(E.it, S.items, [rule]));
        api.changed(true);
      }, "cb-sm");
      line.appendChild(b);
    }
    wrap.appendChild(line);
  }
  if (!miss.length) wrap.appendChild(el("div", "cb-note cb-ok", "✓ " + desT("runOk")));
}

function wallsSection(wrap) {
  const group = cabRunGroup(E.it, S.items), fit = runSetting(group, "wallFit"), L = layoutCab(E.it, cabRun(E.it, S.items)), s = sp();
  wrap.appendChild(head("walls", "walls"));
  const put = (next) => {
    api.act(desT("opWalls"));
    syncRunUnits(setRunSetting(E.it, S.items, "wallFit", next));
    api.changed(true);
  };
  const span = L.run.span;
  wrap.appendChild(checkbox(desT("wallsOn"), !!fit, (v) => put(v ? { left: true, right: true, ...PLUMB_DEFAULTS, rows: [{ y: 0, w: span + 4, left: 0 }, { y: (s.elev || 0) + E.it.h, w: span + 4, left: 0 }] } : null)));
  if (!fit) return;
  wrap.appendChild(el("div", "cb-note", desT("wallsHelp")));
  const table = el("div", "cb-measure"), rows = (fit.rows || []).map((r) => ({ ...r }));
  table.setAttribute("role", "table");
  const hr = el("div", "cb-measure-row cb-measure-head");
  hr.setAttribute("role", "row");
  for (const k of ["mY", "mW", "mL", "mB"]) { const h = el("span", "", desT(k)); h.setAttribute("role", "columnheader"); hr.appendChild(h); }
  hr.appendChild(el("span", "", unitLabel("cabinet")));
  table.appendChild(hr);
  rows.forEach((r, i) => {
    const line = el("div", "cb-measure-row");
    line.setAttribute("role", "row");
    for (const [key, name, lo, hi] of [["y", "mY", 0, 400], ["w", "mW", 10, 1500], ["left", "mL", -30, 30], ["back", "mB", -30, 30]]) {
      const inp = numInput(r[key] || 0, (v) => { rows[i][key] = v; put({ ...fit, rows }); }, lo, hi);
      inp.setAttribute("aria-label", desT(name) + " " + (i + 1));
      inp.dataset.prop = "wall-" + key + "-" + i;
      line.appendChild(inp);
    }
    const del = btn('<i class="ph ph-x"></i>', () => { rows.splice(i, 1); put({ ...fit, rows }); }, "cb-sm");
    del.title = desT("mDel");
    del.setAttribute("aria-label", desT("mDel"));
    del.disabled = rows.length < 3;
    line.appendChild(del);
    table.appendChild(line);
  });
  wrap.appendChild(table);
  const bar = el("div", "cb-btnrow cb-wrap");
  bar.appendChild(btn('<i class="ph ph-plus"></i> ' + desT("mAdd"), () => {
    // halfway up the widest untouched stretch
    const c = cleanRows(rows);
    let best = 0;
    for (let i = 1; i < c.length - 1; i++) if (c[i + 1].y - c[i].y > c[best + 1].y - c[best].y) best = i;
    const a = c[best], b = c[best + 1] || { ...a, y: a.y + 50 }, mid = (k) => Math.round(((a[k] || 0) + (b[k] || 0)) * 5) / 10;
    put({ ...fit, rows: [...c, { y: mid("y"), w: mid("w"), left: mid("left"), back: mid("back") }].sort((p, q) => p.y - q.y) });
  }, "cb-sm"));
  wrap.appendChild(bar);
  const sides = el("div", "cb-btnrow cb-wrap");
  sides.appendChild(checkbox(desT("fillL"), fit.left !== false, (v) => put({ ...fit, left: v })));
  sides.appendChild(checkbox(desT("fillR"), fit.right !== false, (v) => put({ ...fit, right: v })));
  wrap.appendChild(sides);
  wrap.appendChild(row(desT("fillMin"), numInput(fit.min ?? PLUMB_DEFAULTS.min, (v) => put({ ...fit, min: v }), 0, 20)));
  wrap.appendChild(row(desT("fillSpare"), numInput(fit.spare ?? PLUMB_DEFAULTS.spare, (v) => put({ ...fit, spare: v }), 0, 10)));
  const f = wallFitOf(L);
  if (!f) return;
  wrap.appendChild(el("div", "cb-note", desT("planBody", { v: desLen(f.plan.body) }) + ". " + desT("planNow", { v: desLen(span) })));
  for (const side of ["left", "right"]) {
    const p = f.sides[side];
    if (p) wrap.appendChild(el("div", "cb-note", desT("planSide", { s: desT(side === "left" ? "fillL" : "fillR"), b: desLen(p.board), a: desLen(p.min), c: desLen(p.max) })));
  }
  const backs = cleanRows(fit.rows).map((r) => r.back || 0), lean = Math.max(...backs) - Math.min(...backs);
  if (lean > 0.05) wrap.appendChild(el("div", "cb-note", desT("planBack", { v: desLen(lean) })));
  if (f.sides.extra < -0.05) wrap.appendChild(el("div", "cb-check cb-err", desT("fitWide", { v: desLen(-f.sides.extra) })));
  const want = Math.floor((E.it.w + f.sides.extra) * 10) / 10;
  if (Math.abs(f.sides.extra) > 0.3 && want > 20) wrap.appendChild(btn(desT("planUse", { v: desLen(want) }), () => {
    const input = E.host.querySelector("#cbW");
    input.value = String(toDisp(want, "cabinet"));
    api.applyOverallSize("width", input);
  }, "cb-more"));
}

function slopeSection(wrap) {
  const s = sp(), sl = s.slope, blocked = slopeBlocked(s);
  wrap.appendChild(head("slope", "slope"));
  if (blocked && !sl) { wrap.appendChild(el("div", "cb-note", desT("sf_blocked_" + blocked))); return; }
  const put = (next) => { api.act(desT("opSlope")); if (next) s.slope = next; else delete s.slope; api.changed(true); };
  wrap.appendChild(row(desT("slopeSide"), select(["none", ...SLOPE_SIDES].map((k) => [k, desT("sl_" + k)]), sl?.side || "none", (v) => {
    const reach = v === "back" ? E.it.d : E.it.w;
    put(v === "none" ? null : { side: v, low: Math.round(sl?.low ?? E.it.h * 0.6), run: Math.round(Math.min(sl?.run ?? reach / 2, reach)) });
  })));
  if (!sl) return;
  wrap.appendChild(row(desT("slopeLow"), numInput(sl.low, (v) => put({ ...sl, low: v }), 10, E.it.h - 2)));
  wrap.appendChild(row(desT("slopeRun"), numInput(sl.run, (v) => put({ ...sl, run: v }), 5, sl.side === "back" ? E.it.d : E.it.w)));
  const L = layoutCab(E.it);
  if (L.slope) wrap.appendChild(el("div", "cb-note", desT("slopeInfo", { a: Math.round(L.slope.angle) })));
}

export function fillSite() {
  const wrap = E.host?.querySelector("#cbSite");
  if (!wrap || !sp()) return;
  api.keepFocus(wrap, () => {
    wrap.innerHTML = "";
    rulesSection(wrap);
    wallsSection(wrap);
    slopeSection(wrap);
  });
}
