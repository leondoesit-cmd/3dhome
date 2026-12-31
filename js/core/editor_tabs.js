// Which tabs have the model editor loaded. A tab's undo and redo steps live in
// its own memory, so no other tab can know which stored geometry they still
// need. Each editor tab holds a Web Lock for as long as it lives; the browser
// frees it when the tab closes or crashes.
const PREFIX = "home3d-editor-tab:";
let own = null;

export function announceEditorTab(locks = globalThis.navigator?.locks) {
  if (own || !locks) return;
  own = PREFIX + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2));
  locks.request(own, { mode: "shared" }, () => new Promise(() => {})).catch(() => { own = null; });
}

/* True when another editor tab is open, and also when nobody can tell. */
export async function otherEditorTabOpen(locks = globalThis.navigator?.locks) {
  if (!locks) return true;
  try {
    const { held = [], pending = [] } = await locks.query();
    return [...held, ...pending].some(({ name }) => name.startsWith(PREFIX) && name !== own);
  } catch { return true; }
}

if (typeof document !== "undefined") announceEditorTab();
