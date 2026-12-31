/* A small floor plan drawing of a generated layout: rooms tinted by use, walls,
   door gaps and windows. Returns an SVG element. */
const NS = "http://www.w3.org/2000/svg";
const KIND = { livingKitchen: "day", living: "day", dining: "day", office: "day", kitchen: "cook", bathroom: "wet", ensuite: "wet", wc: "wet", laundry: "wet", balcony: "out", terrace: "out", corridor: "hall", entry: "hall", storage: "hall", closet: "hall" };

export function planThumb(layout, { label = null } = {}) {
  const make = (tag, attrs, parent) => { const el = document.createElementNS(NS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); if (parent) parent.appendChild(el); return el; };
  const pad = 30, svg = make("svg", { viewBox: `${-pad} ${-pad} ${layout.w + pad * 2} ${layout.d + pad * 2}`, class: "gen-plan", "aria-hidden": "true", preserveAspectRatio: "xMidYMid meet" });
  const line = 14;
  for (const r of layout.rooms) make("rect", { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: "gen-room gen-" + (KIND[r.roomType] || "night"), "stroke-width": line }, svg);
  for (const door of layout.doors) if (door.at) {
    const r = layout.rooms.find(q => q.name === door.to), alongX = Math.min(Math.abs(door.at.z - r.z0), Math.abs(door.at.z - r.z1)) < 1, half = door.width / 2;
    make("line", { x1: door.at.x - (alongX ? half : 0), x2: door.at.x + (alongX ? half : 0), y1: door.at.z - (alongX ? 0 : half), y2: door.at.z + (alongX ? 0 : half), class: door.from === "Outside" ? "gen-front" : "gen-gap", "stroke-width": line + 4 }, svg);
  }
  if (label) for (const r of layout.rooms) {
    const w = r.x1 - r.x0, d = r.z1 - r.z0, text = label(r), size = Math.min(34, w / (text.length * 0.56 + 0.6), d / 1.6);
    if (size < 13) continue;
    make("text", { x: (r.x0 + r.x1) / 2, y: (r.z0 + r.z1) / 2 + size * 0.35, "font-size": size.toFixed(1), class: "gen-label" }, svg).textContent = text;
  }
  return svg;
}
