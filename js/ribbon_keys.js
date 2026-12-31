/* Keyboard path through a row of tools: the whole row is one Tab stop and the
   arrow keys move inside it (Home and End jump to its ends), as in any toolbar. */

/** The index a key leads to from `at` in a row of `count`, or -1. */
export function toolbarStep(key, at, count, rtl = false) {
  if (!count) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const by = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : key === "ArrowRight" ? (rtl ? -1 : 1) : key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
  return by ? (at + by + count) % count : -1;
}

/** Leaves exactly one of `tools` as the Tab stop: the one that was, if it is
 *  still there, else the first. */
export function keepOneStop(tools, all = tools) {
  const stop = tools.find((tool) => tool.tabIndex === 0 && tool.dataset.stop) || tools[0];
  for (const tool of all) {
    if (tool.tabIndex !== (tool === stop ? 0 : -1)) tool.tabIndex = tool === stop ? 0 : -1;
    if (tool === stop) tool.dataset.stop = "1"; else delete tool.dataset.stop;
  }
  return stop || null;
}
