/* Where the plan's item name tags go so they do not print over each other.
   Pure: screen-pixel boxes in, offsets out; js/plan2d/room_labels.js feeds it.
   A uniform grid keeps the cost per tag independent of the tag count. */
const CELL = 64;

function cellsOf(box, visit) {
  const x1 = Math.floor((box.x + box.w / 2) / CELL), y1 = Math.floor((box.y + box.h / 2) / CELL);
  for (let i = Math.floor((box.x - box.w / 2) / CELL); i <= x1; i++)
    for (let j = Math.floor((box.y - box.h / 2) / CELL); j <= y1; j++)
      if (visit(i + "," + j)) return true;
  return false;
}

function boxGrid() {
  const cells = new Map();
  return {
    add(box) {
      cellsOf(box, key => {
        const list = cells.get(key);
        if (list) list.push(box);
        else cells.set(key, [box]);
        return false;
      });
    },
    hits(box) {
      return cellsOf(box, key => !!cells.get(key)?.some(o =>
        Math.abs(box.x - o.x) < (box.w + o.w) / 2 && Math.abs(box.y - o.y) < (box.h + o.h) / 2));
    },
  };
}

/* `tags`: {key, rank, x, y, w, h, slots} where (x, y) is the item's screen
   anchor and `slots` the allowed vertical offsets of the tag's centre,
   preferred first. A lower rank chooses first; ties keep their order. `soft`
   boxes (lamp glyphs) are avoided when a slot allows it. Returns
   Map key -> offset, or null for a tag with no slot clear of earlier tags. */
export function placeTags(tags, soft = []) {
  const placed = boxGrid(), avoid = boxGrid(), out = new Map();
  for (const box of soft) if (Number.isFinite(box.x + box.y + box.w + box.h)) avoid.add(box);
  for (const tag of [...tags].sort((a, b) => a.rank - b.rank)) {
    if (!Number.isFinite(tag.x + tag.y + tag.w + tag.h)) continue;
    const at = dy => ({ x: tag.x, y: tag.y + dy, w: tag.w, h: tag.h });
    let dy = tag.slots.find(s => !placed.hits(at(s)) && !avoid.hits(at(s)));
    if (dy === undefined) dy = tag.slots.find(s => !placed.hits(at(s)));
    if (dy === undefined) out.set(tag.key, null);
    else {
      placed.add(at(dy));
      out.set(tag.key, dy);
    }
  }
  return out;
}
