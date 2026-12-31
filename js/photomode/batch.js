// Several saved views in one go: open each, wait for it to be built, render,
// and keep the file. One view that fails does not lose the others.
export async function renderViews(views, job) {
  const files = [];
  let bad = 0;
  for (let i = 0; i < views.length && !job.stopped(); i++) {
    const view = views[i];
    job.report(i, view);
    try {
      if (!await job.recall(view)) throw new Error("view not available");
      if (job.stopped()) break;
      const blob = await job.render() ? await job.file() : null;
      if (blob) files.push({ name: job.name(view, i + 1, views.length), blob });
      else if (!job.stopped()) bad++;
    } catch (error) {
      console.warn("Photo batch: " + view.name, error);
      bad++;
    }
  }
  return { files, bad };
}

/* Keep the screen on while nobody touches it; browsers without the API, or
   on a low battery, simply go without. */
export async function keepAwake() {
  try {
    const lock = await navigator.wakeLock.request("screen");
    return () => lock.release();
  } catch {
    return () => {};
  }
}
