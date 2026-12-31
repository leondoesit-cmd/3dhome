/* Open a window for a press only once that press is over. A tap goes on to send
   mouse events and a click where it was made, which would close the window or
   press whatever button came up there. A second finger or a lost press opens
   nothing. */
export function afterPress(run, target = globalThis.window, wait = setTimeout) {
  let timer = null;
  const types = ["pointerup", "pointercancel", "pointerdown", "click"];
  const stop = () => { clearTimeout(timer); for (const type of types) target.removeEventListener(type, on, { capture: true }); };
  const open = () => { stop(); wait(run, 0); };
  function on(e) {
    if (e.type === "pointercancel" || e.type === "pointerdown") stop();
    else if (e.type === "click") open();
    else if (e.pointerType === "touch" || e.pointerType === "pen") timer = wait(open, 350); // a long tap sends no click
    else open();
  }
  // the press being handled has already passed this point, so it is not heard here
  for (const type of types) target.addEventListener(type, on, { capture: true });
  return stop;
}
