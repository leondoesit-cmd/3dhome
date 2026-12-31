/* A mouse button let go where the page cannot see it (another window came to
   the front, the OS took the pointer) sends no pointerup. The drag then stayed
   on, and the piece followed the bare cursor until the next click dropped it
   wherever that was. The next move says no button is down: that is the release. */
export function dragReleaseLost(dragId, e) {
  return dragId != null && e.pointerId === dragId && e.pointerType === "mouse" && e.buttons === 0;
}

export function trackMouseRelease() {
  let held = null;
  return {
    down(e) { held = e.isTrusted && e.pointerType === "mouse" && e.buttons ? e.pointerId : null; },
    ended() { held = null; },
    /** True once, for the first move that shows the held button is up. */
    lost(e) {
      if (!dragReleaseLost(held, e)) return false;
      held = null;
      return true;
    },
  };
}
