// Worker half of the Qwen 3.5 0.8B plan reader (js/blueprint_qwen.js): loads the
// model on WebGPU and reads one plan at a time. It lives in a worker because
// loading and reading take many seconds, which would freeze the page.

const MODELS_URL = '/models/';
const READER_ID = 'qwen-plan-q4f16-r12-08b-eu-he-ar-chunk';
// The -chunk package runs its Gated-DeltaNet layers over 64-token chunks, so the
// prompt is read in one block (54 s -> 15 s at 1,200 px in Chrome, same answer).
const PREFILL_BLOCK = 2048;
// Kind letters the reader emits, mapped to the room types the vision pipeline
// already understands (see server/blueprint_vision.mjs ROOM_BOX_TYPES).
const KINDS = { b: 'bedroom', w: 'bathroom', k: 'kitchen', l: 'living', d: 'dining', a: 'balcony', e: 'entrance', u: 'other', s: 'other', o: 'other', x: 'other' };

let readerPromise = null;

async function loadReader() {
  if (!navigator.gpu) throw new Error('Qwen 3.5 0.8B needs WebGPU, which this browser does not expose.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('WebGPU returned no adapter for Qwen 3.5 0.8B.');
  if (!adapter.features.has('shader-f16')) throw new Error('The WebGPU adapter lacks shader-f16, which Qwen 3.5 0.8B needs.');
  const config = await fetch(MODELS_URL + READER_ID + '/config.json');
  if (!config.ok) throw new Error('Qwen 3.5 0.8B files are missing from models/' + READER_ID + '/.');
  const reader = (await config.json()).room_reader;
  const transformers = await import(MODELS_URL + 'web/transformers/transformers.min.js');
  const { env, AutoProcessor, Qwen3_5ForConditionalGeneration, RawImage } = transformers;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = MODELS_URL;
  env.backends.onnx.wasm.wasmPaths = MODELS_URL + 'web/ort/';
  const { generatePlanFast, PLAN_OUTPUT_TOKENS } = await import(MODELS_URL + 'web/qwen_plan_fast.js');
  const processor = await AutoProcessor.from_pretrained(READER_ID);
  const model = await Qwen3_5ForConditionalGeneration.from_pretrained(READER_ID, {
    device: 'webgpu', dtype: { embed_tokens: 'q4f16', vision_encoder: 'q4f16', decoder_model_merged: 'q4f16' },
  });
  return { processor, model, RawImage, generatePlanFast, PLAN_OUTPUT_TOKENS, prompt: reader?.prompt };
}

// Rooms as [{ type, name, box: [x0, y0, x1, y1] }] on a 0–1000 grid, top-left origin.
function decodeRooms(answer) {
  let parsed;
  try { parsed = JSON.parse(answer); } catch { throw new Error('Qwen 3.5 0.8B returned no readable room list.'); }
  if (!parsed || !Array.isArray(parsed.rooms)) throw new Error('Qwen 3.5 0.8B returned no rooms array.');
  return parsed.rooms.flatMap(row => {
    if (!Array.isArray(row) || row.length !== 6 || !Object.hasOwn(KINDS, row[0]) || typeof row[5] !== 'string') return [];
    const box = row.slice(1, 5);
    if (!box.every(n => Number.isInteger(n) && n >= 0 && n <= 1000) || box[0] >= box[2] || box[1] >= box[3]) return [];
    return [{ type: KINDS[row[0]], name: row[5].trim(), box }];
  });
}

self.onmessage = async ({ data: { id, imageUrl } }) => {
  try {
    if (!readerPromise) {
      self.postMessage({ id, stage: 'loading' });
      readerPromise = loadReader().catch(error => { readerPromise = null; throw error; });
    }
    const { processor, model, RawImage, generatePlanFast, PLAN_OUTPUT_TOKENS, prompt } = await readerPromise;
    self.postMessage({ id, stage: 'ready' });
    const image = await RawImage.fromURL(imageUrl);
    const chat = processor.apply_chat_template([
      { role: 'user', content: [{ type: 'image' }, { type: 'text', text: prompt }] },
    ], { add_generation_prompt: true, enable_thinking: false });
    const inputs = await processor(chat, image, null, { add_special_tokens: false });
    const { suffix } = await generatePlanFast(model, inputs, PLAN_OUTPUT_TOKENS, PREFILL_BLOCK);
    const answer = processor.batch_decode(suffix, { skip_special_tokens: true })[0].trim();
    self.postMessage({ id, rooms: decodeRooms(answer) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
