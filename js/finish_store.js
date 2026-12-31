/* Recent and favourite finishes of this browser. Favourites share the
   material gallery's store, so a star given in one shows in the other. */
const RECENT_KEY = "home3d_finish_recent", FAV_KEY = "3dhome_tex_favs", TYPE_KEY = "home3d_finish_type_favs";

function read(key, empty) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value && typeof value === "object" ? value : empty;
  } catch (e) { return empty; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked: this session only */ }
}
export function recentIds() {
  const list = read(RECENT_KEY, []);
  return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
}
export function noteRecent(id) {
  write(RECENT_KEY, [id, ...recentIds().filter((other) => other !== id)].slice(0, 24));
}
export function favourites() {
  const map = read(FAV_KEY, {});
  return Array.isArray(map) ? {} : map;
}
export function saveFavourites(map) { write(FAV_KEY, map); }
/** Toggle; returns whether `record.id` is a favourite now. */
export function toggleFavourite(record) {
  const map = favourites();
  if (map[record.id]) delete map[record.id];
  else map[record.id] = record;
  saveFavourites(map);
  return !!map[record.id];
}

/* Favourites of one kind of furniture (oak for tables, linen for sofas), newest first. */
function typeMap() {
  const map = read(TYPE_KEY, {});
  return Array.isArray(map) ? {} : map;
}
export function typeFavourites(type) {
  const list = Object.hasOwn(typeMap(), type) ? typeMap()[type] : [];
  return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
}
/** Toggle; returns whether `id` is a favourite of this kind now. */
export function toggleTypeFavourite(type, id) {
  const list = typeFavourites(type), on = !list.includes(id), map = typeMap();
  map[type] = on ? [id, ...list].slice(0, 60) : list.filter((other) => other !== id);
  if (!map[type].length) delete map[type];
  write(TYPE_KEY, map);
  return on;
}
