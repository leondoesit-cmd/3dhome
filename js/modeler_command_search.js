/* The CAD editor's command search (Ctrl+K or "/"), as data: which commands
   answer a typed query and in what order, which letters of each name matched,
   where on the ribbon each command lives, its shortcut as separate key caps,
   and the commands this browser ran last. renderCommandResults in
   js/modeler/command_manager.js only draws what this returns, so the logic is
   testable in Node (tests/modeler_command_search.test.mjs).

   Ranking follows the app-wide matcher (matchTools in js/pro_catalog.js), so a
   query finds the same command in both searches:
     0 the name IS the query                 ("extrude")
     1 the name starts with it               ("extr" → Extrude, Extruded cut)
     2 a word of the name starts with it     ("cut" → Extruded cut)
     3 the name contains it
     4 every word of the query is somewhere in the name, its search terms, its
       ribbon tab and group, or its shortcut ("fillet edge")
   Ties keep catalog order. */

export const RECENT_COMMANDS_KEY = "mf.cadRecentCommands";
export const RECENT_COMMANDS_LIMIT = 6;
export const COMMAND_SEARCH_LIMIT = 12;

// Select is where every tool returns to, not a pick worth remembering.
const NOT_REMEMBERED = new Set(["select"]);

/* The two headings the empty state shows. modeler_strings.js is frozen at its
   size, so they live with the only code that uses them. */
const TEXT = {
  recent: ["אחרונים", "Recent"],
  all: ["פקודות", "Commands"],
};
export function commandSearchText(key, lang) {
  var pair = TEXT[key];
  if (!pair) return key;
  return lang === "he" ? pair[0] : pair[1];
}

function lower(text) {
  return String(text == null ? "" : text).toLowerCase();
}

function normalQuery(query) {
  return lower(query).trim().replace(/\s+/g, " ");
}

/* Where `needle` starts a word of `hay`, else -1. Words split on spaces and the
   punctuation command names use ("Extrude · cut", "Center/rectangle"). */
function wordStartIndex(hay, needle) {
  var at = hay.indexOf(needle);
  while (at >= 0) {
    if (at === 0 || /[\s\-–·/(),.]/.test(hay.charAt(at - 1))) return at;
    at = hay.indexOf(needle, at + 1);
  }
  return -1;
}

function mergeRanges(ranges) {
  var sorted = ranges.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
  var out = [];
  sorted.forEach(function (r) {
    var last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  });
  return out;
}

/* "Tab › Group" for every command that has a ribbon button, from entries
   {id, tab, group} in ribbon order. A command on two panes keeps the first. */
export function commandLocationIndex(entries) {
  var index = Object.create(null);
  (entries || []).forEach(function (entry) {
    if (!entry || !entry.id || index[entry.id]) return;
    var parts = [entry.tab, entry.group].map(function (p) { return String(p || "").trim(); }).filter(Boolean);
    if (parts.length) index[entry.id] = parts.join(" › ");
  });
  return index;
}

/* The pro ribbon's places, from its catalog (proTools("model") in
   js/pro_catalog.js): one entry per tool bound to a model-editor command
   ("mcmd:<id>"). `name` turns a tab or group into the UI language. The pro
   ribbon fills only its open tab, so the catalog, not the DOM, has them all. */
export function proRibbonLocationEntries(tools, name) {
  var label = name || function (text) { return text; };
  return (tools || []).filter(function (tool) {
    return tool && typeof tool.bind === "string" && tool.bind.indexOf("mcmd:") === 0;
  }).map(function (tool) {
    return { id: tool.bind.slice(5), tab: label(tool.tab), group: label(tool.group) };
  });
}

/* The ribbon names some commands differently from their menu names (Hebrew
   "סיבוב" for "גוף סיבוב"), so what is printed on a button must find it too.
   `name` turns a ribbon label into the UI language. */
export function withRibbonNames(catalog, tools, name) {
  var names = Object.create(null);
  proRibbonLocationEntries(tools.map(function (tool) { return { bind: tool.bind, tab: tool.label }; }), name)
    .forEach(function (entry) { names[entry.id] = (names[entry.id] || "") + " " + entry.tab; });
  return catalog.map(function (command) { return names[command.id] ? { ...command, terms: (command.terms || "") + names[command.id] } : command; });
}

/* Where a command lives: its ribbon place, else the catalog's group (commands
   with no ribbon button are reached through search alone). */
export function commandLocation(command, index) {
  if (!command) return "";
  return (index && index[command.id]) || String(command.group || "");
}

/* The match of one command, or null. `ranges` are [start, end) spans of the
   label to draw bold. */
export function matchCommand(command, query, index) {
  var q = normalQuery(query);
  if (!command || !q) return null;
  var label = String(command.label || "");
  var name = lower(label);
  // A case fold that changes length (rare) cannot map back onto the label.
  var mappable = name.length === label.length;
  var rank = 9, at = -1;
  if (name === q) { rank = 0; at = 0; }
  else if (name.indexOf(q) === 0) { rank = 1; at = 0; }
  else if ((at = wordStartIndex(name, q)) >= 0) rank = 2;
  else if ((at = name.indexOf(q)) >= 0) rank = 3;
  if (rank <= 3) return { command: command, rank: rank, ranges: mappable ? [[at, at + q.length]] : [] };
  var words = q.split(" ");
  var hay = [name, command.terms, command.group, commandLocation(command, index), command.shortcut].map(lower).join(" ");
  if (!words.every(function (w) { return hay.indexOf(w) >= 0; })) return null;
  var ranges = [];
  if (mappable) words.forEach(function (w) {
    var i = wordStartIndex(name, w);
    if (i < 0) i = name.indexOf(w);
    if (i >= 0) ranges.push([i, i + w.length]);
  });
  return { command: command, rank: 4, ranges: mergeRanges(ranges) };
}

/* Every command that answers the query, best first. */
export function matchCommands(catalog, query, index, limit) {
  var hits = [];
  (catalog || []).forEach(function (command, order) {
    var hit = matchCommand(command, query, index);
    if (hit) { hit.order = order; hits.push(hit); }
  });
  // equally good names: the one that can run now comes first
  var ready = new Map();
  var blocked = function (hit) {
    if (!ready.has(hit)) ready.set(hit, hit.command.available && !hit.command.available() ? 1 : 0);
    return ready.get(hit);
  };
  hits.sort(function (a, b) { return a.rank - b.rank || blocked(a) - blocked(b) || a.order - b.order; });
  return limit ? hits.slice(0, limit) : hits;
}

/* The label cut into plain and matched runs: [{text, hit}]. */
export function highlightSegments(text, ranges) {
  var s = String(text == null ? "" : text);
  var out = [], at = 0;
  mergeRanges((ranges || []).filter(function (r) {
    return r && r[1] > r[0] && r[0] >= 0 && r[1] <= s.length;
  })).forEach(function (r) {
    if (r[0] > at) out.push({ text: s.slice(at, r[0]), hit: false });
    out.push({ text: s.slice(r[0], r[1]), hit: true });
    at = r[1];
  });
  if (at < s.length || !out.length) out.push({ text: s.slice(at), hit: false });
  return out.filter(function (seg) { return seg.text || out.length === 1; });
}

/* "Ctrl+Shift+K" → ["Ctrl", "Shift", "K"]; a "+" key stays a key. */
export function shortcutKeys(shortcut) {
  var s = String(shortcut == null ? "" : shortcut).trim();
  if (!s) return [];
  var keys = s.split("+").map(function (k) { return k.trim(); }).filter(Boolean);
  if (/\+\s*$/.test(s) && (s.length === 1 || /\+\s*\+\s*$/.test(s))) keys.push("+");
  return keys;
}

/* localStorage can be missing, or throw on read or write (private windows,
   blocked site data), so every touch is guarded. `storage` is the store or a
   function returning it — reading window.localStorage can itself throw. */
function resolveStorage(storage) {
  try { return typeof storage === "function" ? storage() : storage; } catch (error) { return null; }
}

export function readRecentCommands(storage, key) {
  var store = resolveStorage(storage);
  if (!store) return [];
  var raw = null;
  try { raw = store.getItem(key || RECENT_COMMANDS_KEY); } catch (error) { return []; }
  var list;
  try { list = JSON.parse(raw || "[]"); } catch (error) { return []; }
  if (!Array.isArray(list)) return [];
  var seen = new Set();
  return list.filter(function (id) {
    if (typeof id !== "string" || !id || seen.has(id)) return false;
    seen.add(id);
    return true;
  }).slice(0, RECENT_COMMANDS_LIMIT);
}

/* The list with `id` moved to the front, at most `limit` long. */
export function pushRecentCommand(list, id, limit) {
  var max = limit || RECENT_COMMANDS_LIMIT;
  if (!id || NOT_REMEMBERED.has(id)) return (list || []).slice(0, max);
  return [id].concat((list || []).filter(function (x) { return x !== id; })).slice(0, max);
}

/* Records a command run; returns the new list (unchanged when it cannot be
   stored). */
export function rememberRecentCommand(storage, id, key) {
  var before = readRecentCommands(storage, key);
  var next = pushRecentCommand(before, id);
  var store = resolveStorage(storage);
  if (!store) return before;
  try { store.setItem(key || RECENT_COMMANDS_KEY, JSON.stringify(next)); } catch (error) { return before; }
  return next;
}

function row(command, index, ranges, section) {
  return {
    command: command,
    section: section,
    location: commandLocation(command, index),
    segments: highlightSegments(command.label, ranges),
    keys: shortcutKeys(command.shortcut),
  };
}

/* Everything the search list draws for one query.
   A query: its matches, best first.
   No query: the recent commands (those still in the catalog), then the rest of
   the catalog in ribbon order up to the limit. */
export function commandSearchRows(catalog, query, options) {
  var opts = options || {};
  var index = opts.locations || null;
  var limit = opts.limit || COMMAND_SEARCH_LIMIT;
  var list = catalog || [];
  if (normalQuery(query)) {
    return matchCommands(list, query, index, limit).map(function (hit) {
      return row(hit.command, index, hit.ranges, "match");
    });
  }
  var byId = new Map();
  list.forEach(function (c) { if (c && c.id && !byId.has(c.id)) byId.set(c.id, c); });
  var recent = (opts.recent || []).map(function (id) { return byId.get(id); }).filter(Boolean).slice(0, limit);
  var shown = new Set(recent.map(function (c) { return c.id; }));
  var rest = list.filter(function (c) { return c && !shown.has(c.id); }).slice(0, Math.max(0, limit - recent.length));
  return recent.map(function (c) { return row(c, index, [], "recent"); })
    .concat(rest.map(function (c) { return row(c, index, [], "all"); }));
}
