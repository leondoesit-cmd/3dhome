/* The designer's sections for handle positions (Hardware), appliance classes
   and hobs (inspector), trim and grain matching (Look). Each one edits the spec
   and lets api.changed() redraw; the rules live in js/cabinet/*. */
import { S } from "./state.js";
import { cabRunGroup, cabRun, isCorner, isFloat, layoutCab } from "./cabinet.js";
import { HANDLE_CC, DEFAULT_CC, handleHasPosition, ruleOfFront, setHandleRule } from "./cabinet/handles.js";
import { APPLIANCES, autoFitNiche, hobClasses, hobCutout, nicheClasses } from "./cabinet/appliances.js";
import { hobsOver, issueText, nameOfClass, nicheReport } from "./cabinet/design_checks.js";
import { cleanTrim, trimIsEmpty } from "./cabinet/trim.js";
import { runSetting } from "./cabinet.js";
import { setRunSetting } from "./cabinet/run_rules.js";
import { desLen, desT } from "./cabinet_design_strings.js";
import { syncRunUnits } from "./ui_cabinet_site.js";
import { toDisp } from "./display_units.js";
import { E, api, btn, checkbox, el, numInput, row, select, sp } from "./ui_cabinet_ctx.js";

export const layoutNow = () => layoutCab(E.it, cabRun(E.it, S.items));
const head = (key, id) => { const h = el("h5", "cb-h5", desT(key)); if (id) h.dataset.sec = id; return h; };
const options = (prefix, keys) => keys.map((k) => [k, desT(prefix + k)]);

/* ---- handles ---- */
const mm = (v) => Math.round(v * 10) / 10;
function editRule(wrap, scope, front, L, label) {
  const place = sp().hw.place || {}, now = ruleOfFront(front, L.handleMounts) || { from: "top", dist: 6, inset: 5, dir: "v", align: "open" };
  const rule = scope === "door" || scope === "drawer" ? place[scope] : place.fronts?.[scope];
  const cur = { from: "auto", dir: "auto", align: "auto", ...rule };
  const ys = (L.handleMounts || []).filter((m) => m.unit === front.unit).map((m) => m.y), single = ["knob", "leather"].includes(sp().hw.handle);
  const distOf = (from) => mm(from === "bottom" ? Math.min(...ys) - front.y0 : from === "floor" ? (Math.min(...ys) + Math.max(...ys)) / 2 + (sp().elev || 0) : front.y1 - Math.max(...ys));
  const put = (change) => {
    const next = { ...cur, ...change };
    api.act(desT("opHandle"));
    for (const k of ["dir", "align"]) if (next[k] === "auto") delete next[k];
    if (next.from === "auto") { delete next.from; delete next.dist; }
    setHandleRule(sp(), scope, Object.keys(next).some((k) => k !== "inset") ? next : null);
    api.changed();
  };
  wrap.appendChild(row(label + " · " + desT("hpFrom"), select(options("from_", ["auto", "top", "middle", "bottom", "floor"]), cur.from, (v) => put({ from: v, dist: ys.length ? distOf(v) : 6 }))));
  if (["top", "bottom", "floor"].includes(cur.from))
    wrap.appendChild(row(desT(cur.from === "floor" ? "hpFloor" : "hpDist"), numInput(cur.dist ?? 6, (v) => put({ dist: v }), cur.from === "floor" ? 0 : 1.2, 260)));
  wrap.appendChild(row(desT("hpAlign"), select(options("al_", ["auto", "open", "center", "left", "right"]), cur.align, (v) => put({ align: v, inset: cur.inset ?? now.inset }))));
  if (["open", "left", "right"].includes(cur.align)) wrap.appendChild(row(desT("hpInset"), numInput(cur.inset ?? now.inset, (v) => put({ inset: v }), 1.2, 60)));
  if (!single) wrap.appendChild(row(desT("hpDir"), select(options("dir_", ["auto", "v", "h"]), cur.dir, (v) => put({ dir: v }))));
}
export function handleSection(wrap) {
  if (!sp() || isFloat(sp())) return;
  const s = sp(), L = layoutNow(), hw = s.hw;
  wrap.appendChild(head("handlePos", "handles"));
  const fronts = (L.fronts || []).filter((f) => f.key && (L.handleMounts || []).some((m) => m.unit === f.unit));
  if (!handleHasPosition(hw.handle) || !fronts.length) { wrap.appendChild(el("div", "cb-note", desT("hpNone"))); return; }
  if (!["knob", "leather"].includes(hw.handle))
    wrap.appendChild(row(desT("hpCC"), select(HANDLE_CC.map((v) => [v, desLen(v)]), hw.place?.cc || DEFAULT_CC, (v) => {
      api.act(desT("opHandle"));
      hw.place = { ...hw.place, cc: +v };
      if (+v === DEFAULT_CC) delete hw.place.cc;
      if (!Object.keys(hw.place).length) delete hw.place;
      api.changed();
    })));
  for (const [scope, role, label] of [["door", "door", "hpDoors"], ["drawer", "drawerFront", "hpDrawers"]]) {
    const first = fronts.find((f) => f.role === role && !hw.place?.fronts?.[f.key]) || fronts.find((f) => f.role === role);
    if (first) editRule(wrap, scope, first, L, desT(label));
  }
  const ci = E.sel?.col ?? 0, col = L.cols[ci];
  const own = col ? fronts.filter((f) => { const x = (f.x0 + f.x1) / 2; return x > col.x0 - 1 && x < col.x1 + 1; }) : [];
  if (own.length) {
    wrap.appendChild(el("div", "cb-note", desT("hpOwn", { n: ci + 1 })));
    let d = 0, w = 0;
    for (const f of own) {
      const name = f.role === "door" ? desT("hpDoor", { n: ++d }) : desT("hpDrawer", { n: ++w }), has = !!hw.place?.fronts?.[f.key];
      const cb = checkbox(name + " · " + desT("hpSet"), has, (on) => {
        api.act(desT("opHandle"));
        setHandleRule(s, f.key, on ? ruleOfFront(f, L.handleMounts) : null);
        api.changed();
      });
      cb.title = desT("hpOwnTip");
      wrap.appendChild(cb);
      if (has) editRule(wrap, f.key, f, L, name);
    }
  }
  if (hw.place) wrap.appendChild(btn('<i class="ph ph-arrow-counter-clockwise"></i> ' + desT("hpReset"), () => { api.act(desT("opHandle")); delete hw.place; api.changed(); }, "cb-more"));
}

/* ---- appliances ---- */
function ventText(v) {
  const out = [["rear", "ventRear"], ["top", "ventTop"], ["side", "ventSide"]].filter(([k]) => v[k]).map(([k, t]) => desT(t, { v: desLen(v[k]) }));
  if (v.area) out.push(desT("ventArea", { v: v.area }));
  return out.join(", ") || desT("ventNone");
}
const span = (r) => (r[0] === r[1] ? desLen(r[0]) : desLen(r[0]) + "–" + desLen(r[1]));
function fitNow(id) {
  const c = E.sel.col, s = E.sel.sec, r = autoFitNiche(layoutNow(), c, s, id);
  if (r.ok) { E.needSize = null; api.touch(); }
  return r;
}
export function growTo(dim, v) {
  const input = E.host.querySelector(dim === "width" ? "#cbW" : dim === "depth" ? "#cbD" : "#cbH");
  input.value = String(toDisp(v, "cabinet"));
  api.applyOverallSize(dim, input);
}
export function applianceSection(wrap, s) {
  if (s.t !== "appl") return;
  const pick = select([["", desT("applNone")]].concat(nicheClasses().map((k) => [k, nameOfClass(k)])), s.appl || "", (v) => {
    api.act(desT("opAppl") + " · " + (v ? nameOfClass(v) : desT("applNone")));
    if (!v) delete s.appl; else if (!fitNow(v).ok) s.appl = v;
    api.touch();
    api.changed();
  });
  pick.dataset.prop = "appliance";
  const r0 = row(desT("appliance"), pick);
  r0.dataset.sec = "appliance";
  wrap.appendChild(r0);
  if (!s.appl) { wrap.appendChild(el("div", "cb-note", desT("applHelp"))); return; }
  const a = APPLIANCES[s.appl], L = layoutNow(), col = L.cols[E.sel.col], cell = col?.secs[E.sel.sec];
  if (!a || !cell) return;
  const rep = nicheReport(L, col, cell), ltr = (t) => "\u2066" + t + "\u2069";
  const facts = el("div", "cb-note");
  for (const [k, t] of [["applNiche", ltr(span(a.niche.w) + " × " + span(a.niche.h) + " × " + desLen(a.niche.d))], ["applHave", ltr([rep.n.w, rep.n.h, rep.n.d].map(desLen).join(" × "))], ["applVent", ventText(a.vent)]]) {
    const line = el("div"); line.textContent = desT(k) + ": " + t; facts.appendChild(line);
  }
  wrap.appendChild(facts);
  for (const i of rep.issues) wrap.appendChild(el("div", "cb-check cb-" + i.level, issueText(s.appl, i)));
  if (!rep.issues.some((i) => i.level !== "info")) wrap.appendChild(el("div", "cb-note cb-ok", "✓ " + desT("applFits")));
  else {
    // a trial on a copy says whether the cabinet itself has to grow
    const trial = autoFitNiche({ ...L, sp: JSON.parse(JSON.stringify(L.sp)) }, E.sel.col, E.sel.sec, s.appl), acts = el("div", "cb-btnrow cb-wrap");
    const grow = (dim, need, text, button) => {
      wrap.appendChild(el("div", "cb-note", desT(text, { v: desLen(dim === "depth" ? trial.needD : need) })));
      acts.appendChild(btn(desT(button, { v: desLen(need) }), () => { growTo(dim, need); if (fitNow(s.appl).ok) { api.act(desT("applFit")); api.changed(); } }, "cb-sm"));
    };
    if (trial.needW) grow("width", trial.needW, "applNeedW", "applMakeW");
    if (trial.needH) grow("height", trial.needH, "applNeedH", "applMakeH");
    if (trial.needD) grow("depth", Math.ceil((L.d + trial.needD) * 10) / 10, "applNeedD", "applMakeD");
    if (trial.ok && rep.issues.some((i) => ["narrow", "wide", "low", "tall"].includes(i.code)))
      acts.appendChild(btn('<i class="ph ph-arrows-in-line-horizontal"></i> ' + desT("applFit"), () => { api.act(desT("applFit")); fitNow(s.appl); api.changed(); }, "cb-sm"));
    if (acts.childNodes.length) wrap.appendChild(acts);
  }
  wrap.appendChild(el("div", "cb-note", desT("applHelp")));
}
export function hobSection(wrap) {
  const s = sp();
  if (!s.top || isCorner(s)) return;
  const L = layoutNow(), here = hobsOver(L), pick = select([["", desT("hobNone")]].concat(hobClasses().map((k) => [k, nameOfClass(k)])), here[0]?.appl || "", (v) => {
    api.act(desT("hob"));
    const lo = L.run.before, hi = lo + L.w, group = cabRunGroup(E.it, S.items);
    // the slab belongs to the run, so every unit carries the same list of holes
    const list = (runSetting(group, "worktopCutouts") || s.worktopCutouts || []).filter((h) => { const m = (h.x0 + h.x1) / 2; return h.kind !== "hob" || m < lo || m >= hi; });
    if (v) list.push(hobCutout(v, L));
    for (const u of group) { if (list.length) u.cab.worktopCutouts = list.map((h) => ({ ...h })); else delete u.cab.worktopCutouts; }
    syncRunUnits(group);
    api.changed(true);
  });
  const r = row(desT("hob"), pick);
  r.dataset.sec = "hob";
  wrap.appendChild(r);
  if (here[0]) wrap.appendChild(el("div", "cb-note", desT("applVent") + ": " + desT("ventBelow", { v: desLen(APPLIANCES[here[0].appl].vent.below) })));
}

/* ---- trim and grain ---- */
export function trimSection(wrap) {
  const s = sp();
  if (isCorner(s) || isFloat(s)) return;
  const group = cabRunGroup(E.it, S.items), tr = cleanTrim(runSetting(group, "trim") || s.trim);
  wrap.appendChild(head("trim", "trim"));
  if (group.length > 1) wrap.appendChild(el("div", "cb-note", desT("trimRun", { n: group.length })));
  const put = (change) => {
    api.act(desT("opTrim"));
    const next = cleanTrim({ ...tr, ...change });
    syncRunUnits(setRunSetting(E.it, S.items, "trim", trimIsEmpty(next) ? null : next));
    api.changed(true);
  };
  const height = (key, hi) => { const n = numInput(tr[key], (v) => put({ [key]: v }), 0, hi); n.title = desT("zeroNone"); return n; };
  if (!s.top) wrap.appendChild(row(desT("cornice"), height("cornice", 30)));
  if (tr.cornice && !s.top) wrap.appendChild(row(desT("corniceOut"), numInput(tr.out, (v) => put({ out: v }), 0, 10)));
  if (s.elev > 0) wrap.appendChild(row(desT("pelmet"), height("pelmet", 20)));
  if ((tr.cornice && !s.top) || (tr.pelmet && s.elev > 0)) wrap.appendChild(row(desT("returns"), select(options("rt_", ["both", "left", "right", "none"]), tr.returns, (v) => put({ returns: v }))));
  const ends = el("div", "cb-btnrow cb-wrap");
  ends.appendChild(checkbox(desT("endL"), tr.endL, (v) => put({ endL: v })));
  ends.appendChild(checkbox(desT("endR"), tr.endR, (v) => put({ endR: v })));
  wrap.appendChild(ends);
}
export function grainSection(wrap) {
  if (isFloat(sp())) return;
  const c = checkbox(desT("grain"), sp().grainMatch, (v) => { api.act(desT("opGrain")); if (v) sp().grainMatch = true; else delete sp().grainMatch; api.changed(); });
  c.title = desT("grainTip");
  c.dataset.sec = "grain";
  wrap.appendChild(c);
}
