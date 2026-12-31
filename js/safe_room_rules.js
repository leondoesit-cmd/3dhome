/* Israeli safe-room (ממ״ד) minimums by the date the permit plans were
   approved: Civil Defence (Specifications for the Construction of Shelters)
   Regulations 1990, regs. 197A, 198, 208 and 230כ, with the changes each
   amendment made. A later amendment does not touch a plan approved before it
   (reg. 319), so an existing home is checked against its own period.

   Read on 27.12.2026 in Nevo's consolidated text, which shows the wording
   before and after every amendment. Lengths in cm, areas in m². Pure. */
export const SAFE_ROOM_SOURCE = "https://www.nevo.co.il/law_html/law01/125_020.htm";

// `outer` / `inner`: reinforced-concrete wall; `slidingOuter` / `slidingInner`:
// the same wall where a blast window that slides into the wall is fitted.
const PERIODS = [
  { id: "2009", from: "2.8.2009", outer: 25, slidingOuter: 30, inner: 20, slidingInner: 30, shared: 15, area: 9, areaApproved: 5, height: 250 },
  { id: "2018-frontline", from: "6.6.2018", frontline: true, outer: 40, slidingOuter: 40, inner: 20, slidingInner: 30, shared: 15, area: 9, areaApproved: 5, height: 250 },
  { id: "2007", from: "15.7.2007", to: "1.8.2009", outer: 25, slidingOuter: 30, inner: 20, slidingInner: 20, shared: 15, area: 9, areaApproved: 5, height: 250 },
  { id: "1994", from: "14.7.1994", to: "14.7.2007", outer: 25, slidingOuter: 30, inner: 20, slidingInner: 20, shared: 15, areaApproved: 5, height: 250 },
  { id: "1992", from: "2.4.1992", to: "13.7.1994", outer: 25, slidingOuter: 25, inner: 20, slidingInner: 20, shared: 15, height: 240 },
  { id: "before-1992", to: "1.4.1992", none: true },
];
const BY_ID = new Map(PERIODS.map(p => [p.id, p]));

export const safeRoomPeriodIds = () => PERIODS.map(p => p.id);
export const safeRoomPeriod = id => BY_ID.get(id) || PERIODS[0];

// what a wall needs less for, and when a thicker one is asked
const LESS = {
  en: "less is enough for a wall shared with a neighbour's safe room (15 cm) or at a right angle to the building's outer line (20 cm)",
  he: "די בפחות בקיר המשותף לממ״ד של שכן (15 ס״מ) או בקיר הניצב לקו החיצוני של הבניין (20 ס״מ)",
};
const SLIDING = {
  en: "the blast window slides into the wall",
  he: "חלון ההדף נגרר לתוך הקיר",
};
const FRONTLINE = { en: "a frontline community", he: "יישוב קדמי" };

/* The period's rules, in the form js/code_profiles.js holds them. */
export function safeRoomRules(id) {
  const p = safeRoomPeriod(id);
  if (p.none) return {};
  const since = { en: `from ${p.from}`, he: `מיום ${p.from}` };
  const rule = (value, reg, extra) => Object.freeze({
    value, verified: true, ...extra,
    clause: { en: `Civil Defence (shelter specification) regulations, reg. ${reg.en || reg}, ${since.en}`,
      he: `תקנות ההתגוננות האזרחית (מפרטים לבניית מקלטים), תקנה ${reg.he || reg}, ${since.he}` },
  });
  const outerReg = p.frontline ? "230כ" : { en: "208(a)", he: "208(א)" };
  return {
    safeRoomRequired: rule(true, { en: "Part 3", he: "חלק ג׳" }),
    ...(p.area ? { safeRoomArea: rule(p.area, { en: "197A", he: "197א" }) } : {}),
    ...(p.areaApproved ? { safeRoomAbsoluteMinArea: rule(p.areaApproved, { en: "197A", he: "197א" }) } : {}),
    safeRoomMinWidth: rule(160, { en: "198(b)", he: "198(ב)" }),
    safeRoomCeiling: rule(p.height, { en: "198(a)", he: "198(א)" }),
    safeRoomWallThickness: rule(p.inner, { en: "208(b)", he: "208(ב)" }),
    safeRoomSharedWall: rule(p.shared, { en: "208(c)", he: "208(ג)" }),
    safeRoomOuterWall: rule(p.outer, outerReg, { conditional: true, condition: p.frontline ? FRONTLINE : null, exception: LESS }),
    safeRoomWindowWall: rule(p.slidingOuter, outerReg, { conditional: true, condition: SLIDING }),
    safeRoomInnerWindowWall: rule(p.slidingInner, { en: "208(b)", he: "208(ב)" }, { conditional: true, condition: SLIDING }),
  };
}

/* The rules a safe room's walls miss, the thinnest wall of each. A wall is
   { id, thickness, side: "outer" | "inner" | "shared", window }: outer when no
   room of the plan lies behind it, shared when another safe room does. */
export function safeRoomWallFindings(walls, R, tolerance = 0.5) {
  const found = new Map();
  for (const wall of walls || []) {
    if (!(wall.thickness > 0)) continue;
    const misses = key => R[key] && wall.thickness < R[key].value - tolerance;
    const least = wall.side === "shared" ? "safeRoomSharedWall" : "safeRoomWallThickness";
    const sliding = wall.side === "outer" ? "safeRoomWindowWall" : "safeRoomInnerWindowWall";
    const keys = wall.side !== "outer" && misses(least) ? [least] : [
      wall.side === "outer" && misses("safeRoomOuterWall") && "safeRoomOuterWall",
      // said beside the plain minimum when a sliding window asks for more
      wall.window && misses(sliding) && !(wall.side === "outer" && R[sliding].value === R.safeRoomOuterWall?.value) && sliding,
    ];
    for (const key of keys) if (key && !(found.get(key)?.thickness <= wall.thickness)) found.set(key, wall);
  }
  // A neighbour's safe room may stand behind an outer wall, which the plan cannot
  // tell; an outer wall too thin even for that is an error.
  const hopeless = (rule, wall) => rule === "safeRoomOuterWall" && wall.thickness < R.safeRoomSharedWall.value - tolerance;
  return [...found].map(([rule, wall]) => ({ rule, wall, severity: R[rule].conditional && !hopeless(rule, wall) ? "warn" : "error" }));
}
