// Load the local Transformers.js package through a loopback-only file server.
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, resolve } from 'node:path';
import { env, AutoProcessor } from '../models/web/transformers/transformers.min.js';

const [target] = process.argv.slice(2);
if (!target) throw new Error('Provide the local model directory');
const folder = resolve(target);
const assets = new Map();
for (const relative of ['', 'onnx']) {
  for (const file of await readdir(resolve(folder, relative), { withFileTypes: true })) {
    if (file.isFile()) {
      const path = relative ? relative + '/' + file.name : file.name;
      assets.set('/models/' + basename(folder) + '/' + path, resolve(folder, path));
    }
  }
}
const mime = { json: 'application/json' };
const server = createServer(async (request, response) => {
  const path = assets.get(request.url);
  if (!path) return response.writeHead(404).end();
  const { size } = await stat(path);
  response.writeHead(200, { 'Content-Length': size, 'Content-Type': mime[path.split('.').at(-1)] ?? 'application/octet-stream' });
  if (request.method === 'HEAD') response.end();
  else createReadStream(path).pipe(response);
});
await new Promise((done, fail) => {
  server.once('error', fail);
  server.listen(0, '127.0.0.1', done);
});
const base = 'http://127.0.0.1:' + server.address().port;
try {
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = '/models/';
  env.fetch = (path, options) => fetch(new URL(path, base), options);
  const modelId = basename(folder);
  const processor = await AutoProcessor.from_pretrained(modelId);
  const config = await (await env.fetch(env.localModelPath + modelId + '/config.json')).json();
  for (const [key, token] of Object.entries({
    image_token_id: '<|image_pad|>', video_token_id: '<|video_pad|>',
    vision_start_token_id: '<|vision_start|>', vision_end_token_id: '<|vision_end|>',
  })) {
    const ids = processor.tokenizer.encode(token, { add_special_tokens: false });
    if (ids.length !== 1 || ids[0] !== config[key]) throw new Error('Transformers.js token ID mismatch for ' + token);
  }
  console.log('Transformers.js loaded', processor.constructor.name, 'and verified the four vision token IDs.');
} catch (failure) {
  console.error(failure.message);
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
}
