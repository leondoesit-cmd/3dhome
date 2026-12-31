/* Notices a 3D view that shows nothing, and gets it back.
   The labels and selection lines lie on a canvas of their own, so an empty
   scene canvas looks like a black room with a few lines in it. Nothing threw
   and no device was lost: the other recovery paths (render_recovery.js) never
   hear of it.
   The watch is armed when the view is shown or changes size. It then
   - says that the picture is on its way when no frame arrives in time, and
   - looks at one drawn frame. An empty one sets off the remedies, one per
     look, and a message with "Try again" when none of them helped.
   A view that is merely dark is left alone: only a frame with no light at all
   in any pixel counts as empty. */

export const LATE_MS = 900;
const SETTLED = 2; // the first frame after a resize may still be a cleared one

/** Is a small RGBA picture without any content? Unpainted (alpha 0) or pure
    black counts; a night scene has a sky and lit surfaces above it. */
export function pictureEmpty(data) {
  if (!data?.length) return false;
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] && Math.max(data[i], data[i + 1], data[i + 2]) > 3) return false;
  return true;
}

export function createPictureWatch({
  sample, remedies, notify, repaint, visible = () => true, exempt = () => false,
  schedule = setTimeout, cancel = clearTimeout,
}) {
  let armed = false, frames = 0, tried = 0, turn = 0, timer = null, shown = null;

  function say(state) {
    if (state === shown) return;
    shown = state;
    notify(state);
  }
  function stop() {
    armed = false;
    turn++;
    cancel(timer);
    timer = null;
  }
  function arm() {
    stop();
    if (exempt() || !visible()) return say(null);
    armed = true;
    frames = 0;
    timer = schedule(() => { if (armed && !frames && visible()) say("late"); }, LATE_MS);
    repaint();
  }
  function judge(data) {
    if (!pictureEmpty(data)) {
      tried = 0;
      return say(null);
    }
    if (tried >= remedies.length) return say("empty");
    const remedy = remedies[tried++];
    say("late");
    remedy();
    arm();
  }

  return {
    get state() { return shown; },
    /** The view came on screen or changed size. */
    shown() { tried = 0; arm(); },
    hidden() { stop(); say(null); },
    /** The user asks again: every remedy gets another turn. */
    retry() { tried = 0; judge([0, 0, 0, 0]); },
    /** After each drawn frame, in the same task. `work` settles when the
        graphics card has finished it: reading earlier would wait for it. */
    frame(work) {
      if (!armed) return;
      if (exempt()) return void (stop(), say(null));
      if (shown === "late" && !tried) say(null);
      if (++frames < SETTLED) return repaint();
      const read = sample();
      stop();
      const mine = turn;
      Promise.resolve(work).then(() => {
        if (mine === turn && visible() && !exempt()) judge(read());
      }, () => {});
    },
  };
}

/** Copy the canvas now, while its frame is still presented; read it later. */
export function canvasSampler(canvas, make = () => document.createElement("canvas")) {
  let small, context;
  return function () {
    if (!small) {
      small = make();
      small.width = 24;
      small.height = 16;
      context = small.getContext("2d");
    }
    context.clearRect(0, 0, 24, 16);
    context.drawImage(canvas, 0, 0, 24, 16);
    return () => context.getImageData(0, 0, 24, 16).data;
  };
}
