// Qwen 3.5 0.8B plan reader for Import Blueprint, run in this browser on WebGPU.
// Loaded with a dynamic import only when the user parses with this engine, so
// nothing here runs at app start or when the dialog opens. The model works in
// js/blueprint_qwen_worker.js, which stays alive so the next plan needs no load.

let worker = null, jobs = 0;

function dropWorker() {
  worker?.terminate();
  worker = null;
}

// imageUrl: a data or object URL of the plan. onLoading runs only when the
// model is not in memory yet; onReady runs once the model is usable, before
// the reading starts, so the caller can switch its status text. Cancelling
// ends the worker: a reading in progress cannot be stopped any other way.
export function readQwenRooms(imageUrl, { onLoading, onReady, signal } = {}) {
  signal?.throwIfAborted();
  worker ||= new Worker(new URL('./blueprint_qwen_worker.js', import.meta.url), { type: 'module' });
  const own = worker, id = ++jobs;
  return new Promise((resolve, reject) => {
    const finish = (settle, value) => {
      signal?.removeEventListener('abort', cancel);
      own.removeEventListener('message', message);
      own.removeEventListener('error', fail);
      settle(value);
    };
    const end = reason => {
      if (worker === own) dropWorker();
      finish(reject, reason);
    };
    const cancel = () => end(signal.reason);
    const fail = event => end(new Error(event.message || 'The plan reader stopped.'));
    const message = ({ data }) => {
      if (data.id !== id) return;
      if (data.stage === 'loading') onLoading?.();
      else if (data.stage === 'ready') onReady?.();
      else if (data.error) finish(reject, new Error(data.error));
      else finish(resolve, data.rooms);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    own.addEventListener('message', message);
    own.addEventListener('error', fail);
    own.postMessage({ id, imageUrl });
  });
}
