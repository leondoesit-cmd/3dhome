// The height of a wall's foot and top at any distance along it: level walls,
// top/base profiles and the older compact topA/topB form. Shared by the
// elevations and the exports, so they cannot disagree.
import { WALL_H } from "./state.js";
import { normalizeWallProfile, wallProfileHeight } from "./wall_curves.js";

export function finiteNumber(value, fallback) {
  value = Number(value);
  return Number.isFinite(value) ? value : fallback;
}

function profileEntries(source) {
  if (!Array.isArray(source)) return [];
  return source.map(function (entry) {
    if (Array.isArray(entry)) return { s: finiteNumber(entry[0], 0), height: finiteNumber(entry[1], 0) };
    return {
      s: finiteNumber(entry && (entry.s ?? entry.distance ?? entry.at ?? entry.position), 0),
      height: finiteNumber(entry && (entry.height ?? entry.h ?? entry.y ?? entry.base), 0),
    };
  }).sort(function (a, b) { return a.s - b.s; });
}

export function baseProfile(w, length) {
  var profile = w && w.profile;
  var source = profile && !Array.isArray(profile) && Array.isArray(profile.base)
    ? profile.base
    : Array.isArray(w && w.baseProfile) ? w.baseProfile : [];
  return profileEntries(source).map(function (entry) {
    return { s: Math.max(0, Math.min(length, entry.s)), height: Math.max(0, entry.height) };
  });
}

function interpolateControls(points, s, fallback) {
  if (!points.length) return fallback;
  if (s <= points[0].s) return points[0].height;
  for (var i = 1; i < points.length; i++) {
    if (s > points[i].s) continue;
    var a = points[i - 1], b = points[i], span = b.s - a.s;
    return span > 1e-9 ? a.height + (b.height - a.height) * ((s - a.s) / span) : b.height;
  }
  return points[points.length - 1].height;
}

// Evaluate the two curves independently. wallVerticalAt clips the visible
// top to the base, which would lose a crossing between two control points.
export function wallProfileSpan(wall, length, lo, hi) {
  const shaped = {...wall,length}, height = finiteNumber(wall.height,WALL_H);
  const top = normalizeWallProfile(shaped), base = baseProfile(wall,length);
  const span = (points,at) => [
    {s:0,height:at(lo)},
    ...points.filter(p=>p.s>lo && p.s<hi).map(p=>({s:p.s-lo,height:p.height})),
    {s:hi-lo,height:at(hi)},
  ];
  const fields = {};
  const source = wall.profile ?? wall.heightProfile ?? wall.wallProfile;
  const profile = source && !Array.isArray(source) ? {...source} : {};
  const endpoints = (name,fallback) => {
    const a = name+"A", b = name+"B";
    if (profile[a]==null && profile[b]==null) return;
    const start = finiteNumber(profile[a],fallback), end = finiteNumber(profile[b],start);
    profile[a] = start+(end-start)*lo/length;
    profile[b] = start+(end-start)*hi/length;
  };
  if (top.length) {
    const values = span(top,s=>wallProfileHeight(shaped,s,height));
    if (Array.isArray(source)) fields.profile = values;
    else profile[profile.points != null ? "points" : profile.top != null ? "top" : "heights"] = values;
  } else endpoints("top",height);
  if (base.length) {
    const values = span(base,s=>interpolateControls(base,s,0));
    if (Array.isArray(profile.base)) profile.base = values;
    else fields.baseProfile = values;
  } else endpoints("base",0);
  if (Object.keys(profile).length) fields.profile = profile;
  return fields;
}

export function wallVerticalAt(w, s, length) {
  var profile = w && w.profile;
  var shaped = Object.assign({}, w, { length: length });
  var topControls = normalizeWallProfile(shaped);
  var top = wallProfileHeight(shaped, s, finiteNumber(w && w.height, WALL_H));
  var bottomControls = baseProfile(w, length);
  var bottom = interpolateControls(bottomControls, s, 0);

  // Compatibility with the compact endpoint profile written by schedules and
  // older saved projects.  The richer {top:[...],base:[...]} form above wins.
  if (!topControls.length && profile && !Array.isArray(profile)) {
    var topA = finiteNumber(profile.topA, finiteNumber(w && w.height, WALL_H));
    var topB = finiteNumber(profile.topB, topA);
    top = topA + (topB - topA) * (length > 1e-9 ? s / length : 0);
  }
  if (!bottomControls.length && profile && !Array.isArray(profile)) {
    var baseA = finiteNumber(profile.baseA, 0), baseB = finiteNumber(profile.baseB, baseA);
    bottom = baseA + (baseB - baseA) * (length > 1e-9 ? s / length : 0);
  }
  bottom = Math.max(0, bottom);
  return { bottom: bottom, top: Math.max(bottom, top) };
}
