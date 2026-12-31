/* The first drawing of a part in the real room compiles every material of the
   home for the editor's own renderer. Done inside that drawing it froze the
   page (over 30 s without a graphics card); here it is compiled ahead, between
   frames, while the part stays on its plain background. */

/** True when the room may be drawn now. Starts the compiling otherwise, and
 *  calls `drawAgain` once it is over. Call it with the part already in the scene. */
export function roomIsWarm(view, scene, drawAgain) {
  const renderer = view.rr;
  if (view.roomWarm?.scene === scene) return view.roomWarm.done;
  if (!renderer?.initialized) return false;
  const state = view.roomWarm = { scene, done: !renderer.compileAsync };
  if (state.done) return true;
  let compiling;
  try { compiling = renderer.compileAsync(scene, view.cam); } catch (error) { compiling = Promise.reject(error); }
  // a failed warm-up is no reason to keep the room away: the drawing itself then says what is wrong
  Promise.resolve(compiling).catch((error) => console.warn("room view warm-up", error)).then(() => { state.done = true; if (view.roomWarm === state && view.inRoom) drawAgain(); });
  return false;
}
