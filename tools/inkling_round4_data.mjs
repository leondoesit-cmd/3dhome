// Materialize the app's worked-example request and a deterministic train-only calibration set.
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBlueprintVision } from '../server/blueprint_vision.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const work = resolve(root, 'bench/out/inkling-round4');
export const readJson = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
export const imageUrl = bytes => 'data:image/png;base64,' + bytes.toString('base64');

export function appRooms(request) {
  process.env.HOME3D_BLUEPRINT_MODEL = 'inkling';
  const infer = createBlueprintVision({
    root, allowedOrigin: () => true, readJsonBody: async req => req.payload,
    json: (res, status, value) => Object.assign(res, { status, value, writableEnded: true }),
    fetchImpl: (url, options) => new URL(url).pathname === '/health'
      ? Promise.resolve(new Response())
      : request(JSON.parse(options.body), options.signal),
  });
  return async (page, image) => {
    const req = Object.assign(new EventEmitter(), {
      method: 'POST', headers: {}, url: '/api/blueprint',
      payload: { mode: 'automatic', task: 'rooms', width: page.width, height: page.height, image },
    });
    const res = new EventEmitter();
    await infer(req, res);
    if (res.status !== 200) throw new Error(res.value?.error ?? 'The app did not return room predictions');
    return res.value;
  };
}

export async function captureWorked(page, image) {
  let captured;
  const infer = appRooms(body => {
    captured = body;
    return Promise.resolve(Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"rooms":[]}' } }] }));
  });
  await infer(page, image);
  if (captured?.messages.length !== 3) throw new Error(`Worked example absent for ${page.id}`);
  return captured;
}

const fingerprint = page => createHash('sha256').update('round4-calibration:' + page.id).digest('hex');
function ordered(pages) {
  return [...pages].sort((a, b) => fingerprint(a).localeCompare(fingerprint(b)));
}

async function prepare() {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(work, { recursive: true });
  const run = 'models/qwen-plan-runs/round3/';
  const [train, dev, gold, example, exampleId, taught] = await Promise.all([
    readJson(run + 'train.json'), readJson(run + 'dev.json'), readJson('bench/harvest/il/gold.json'),
    readJson('bench/out/blueprint-room-example.json'), readJson('bench/out/inkling-rooms/example.json'),
    readFile(resolve(root, 'bench/out/qwen-room-round3/teacher.jsonl'), 'utf8'),
  ]);
  const held = new Set([...dev, ...gold].map(page => page.sha));
  const devSites = new Set(dev.map(page => page.site));
  const teacher = new Map(taught.trimEnd().split('\n').map(line => {
    const row = JSON.parse(line);
    return [row.id, row];
  }));
  const chosen = ordered(train.filter(page => {
    const row = teacher.get(page.id);
    if (page.split !== 'train' || held.has(page.sha) || devSites.has(page.site)) {
      throw new Error(`Calibration crosses the training split at ${page.id}`);
    }
    return page.id !== exampleId.id && row?.split === 'train' && row?.accepted && row.rooms.length;
  })).slice(0, 300);
  if (chosen.length !== 300) throw new Error('Expected 300 distinct training plans');

  const examplePath = resolve(work, 'example.png');
  await writeFile(examplePath, Buffer.from(example.image.split(',')[1], 'base64'));
  const rows = [];
  for (const [i, page] of chosen.entries()) {
    const image = resolve(root, page.png);
    const body = await captureWorked(page, imageUrl(await readFile(image)));
    const messages = body.messages.map((m, index) => ({
      role: m.role,
      content: Array.isArray(m.content) ? m.content.map(part => part.type === 'image_url'
        ? { type: 'image', path: index ? image : examplePath } : part) : m.content,
    }));
    const rooms = teacher.get(page.id).rooms.map(({ label, name, type, dims, box }) => ({
      name: name ?? label ?? '', type, dims: dims ?? '', box,
    }));
    rows.push({
      id: page.id, sha: page.sha, source: page.source, messages,
      answer: JSON.stringify({ rooms }),
      generate: i < 50, effort: body.reasoning_effort, responseFormat: body.response_format,
    });
  }
  await writeFile(resolve(work, 'train-calibration.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  await writeFile(resolve(work, 'dev20.json'), JSON.stringify(ordered(dev).slice(0, 20), null, 2));
  const counts = {};
  for (const row of rows) counts[row.source] = (counts[row.source] ?? 0) + 1;
  console.log('Calibration', JSON.stringify({ teacherForced: rows.length, generation: 50, sources: counts, dev: 20 }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await prepare();
