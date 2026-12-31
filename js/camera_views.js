/* Saved camera views: named viewpoints kept with the project on
   S.workspace.cameraViews, so they are saved, exported and undone with it.
   This file is the pure half; js/camera_views_ui.js captures, recalls and
   lists them. A view is
     { id, name, nav, lens, hour, floor }
   nav being view3d's getNavigationView() (walk or orbit pose). */
import { normalizeLens } from "./view3d/view_lens.js";

export const MAX_VIEWS = 100;
const NAME_LENGTH = 60;
const num = (v, fallback = 0) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
const point = p => ({ x: num(p?.x), y: num(p?.y), z: num(p?.z) });
export const cleanViewName = name => String(name ?? "").replace(/\s+/g, " ").trim().slice(0, NAME_LENGTH);

function cleanView(raw, id) {
  const nav = raw?.nav;
  if (!nav || typeof nav !== "object") return null;
  const orbit = nav.orbit || {};
  return {
    id,
    name: cleanViewName(raw.name) || id,
    nav: {
      walk: !!nav.walk, walkView: nav.walkView === "tpv" ? "tpv" : "fpv", freeMove: !!nav.freeMove,
      position: point(nav.position), yaw: num(nav.yaw), pitch: Math.max(-1.5, Math.min(1.5, num(nav.pitch))),
      orbit: { theta: num(orbit.theta), phi: num(orbit.phi, 1), radius: num(orbit.radius, 1000), target: point(orbit.target) },
    },
    lens: normalizeLens(raw.lens),
    hour: Math.max(0, Math.min(24, num(raw.hour, 12))),
    floor: typeof raw.floor === "string" ? raw.floor : null,
  };
}

/* The project's views, cleaned: an imported file can hold anything. */
export function cameraViews(workspace) {
  const list = Array.isArray(workspace?.cameraViews) ? workspace.cameraViews : [], seen = new Set(), views = [];
  for (const raw of list.slice(0, MAX_VIEWS)) {
    let id = typeof raw?.id === "string" && raw.id && raw.id.length < 40 ? raw.id : "view-" + (views.length + 1);
    while (seen.has(id)) id += "-";
    const view = cleanView(raw, id);
    if (!view) continue;
    seen.add(id);
    views.push(view);
  }
  return views;
}

/* A name not in use yet: "View 3". */
export function freshViewName(views, format) {
  const used = new Set(views.map(v => v.name));
  let n = views.length + 1;
  while (used.has(format(n))) n++;
  return format(n);
}

/* Each edit writes a new array, so history snapshots never share one. */
export function addView(workspace, pose) {
  const views = cameraViews(workspace);
  if (views.length >= MAX_VIEWS) return null;
  const id = "view-" + crypto.randomUUID().replaceAll("-", "");
  const view = cleanView(pose, id);
  if (!view) return null;
  workspace.cameraViews = [...views, view];
  return view;
}
export function editView(workspace, id, change) {
  const views = cameraViews(workspace), at = views.findIndex(v => v.id === id);
  if (at < 0) return null;
  const view = cleanView({ ...views[at], ...change, name: cleanViewName(change.name) || views[at].name }, id);
  workspace.cameraViews = views.map((v, i) => i === at ? view : v);
  return view;
}
export function removeView(workspace, id) {
  const views = cameraViews(workspace), kept = views.filter(v => v.id !== id);
  if (kept.length === views.length) return false;
  workspace.cameraViews = kept;
  return true;
}
