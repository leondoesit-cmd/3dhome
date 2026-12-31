// Evaluate local multimodal GGUFs on the fixed gold and developer splits.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { appendFile, open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { plainRequest } from '../bench/out/vlm_cmp/run.mjs';
import { appRooms, imageUrl, readJson, root, work as round4 } from './inkling_round4_data.mjs';

const runFile = promisify(execFile);
const runtime = resolve(root, '.local/blueprint-vision');
const gold = resolve(root, 'bench/out/vlm_cmp');
const inkStem = 'Inkling-2-Mini-GSQ-RCO-IQ3_S';
const candidates = {
  q36: ['qwen3.6-35b', 'Qwen3.6-35B-A3B-UD-IQ3_S.gguf'],
  g4: ['gemma4-26b', 'gemma-4-26B-A4B-it-UD-IQ3_S.gguf'],
};
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { thinking: { type: 'boolean' }, port: { type: 'string', default: '8094' } },
});
const [name] = positionals;
const healed = name === 'ink-e96-healed';
const round6 = process.env.ROUND6_GPU_FLAG && name === 'ink';
const work = round6 ? resolve(root, process.env.INKLING_BENCH_DIR || 'bench/out/round6/holdout')
  : healed ? resolve(root, 'bench/out/round5/router') : round4;
const inkling = healed || /^(ink|ink-e(?:96|64|48))$/.test(name);
if (positionals.length !== 1 || !(inkling || Object.hasOwn(candidates, name))) {
  throw new Error('Choose ink, ink-e96, ink-e96-healed, ink-e64, ink-e48, q36, or g4');
}
const modelDir = inkling ? runtime : resolve(root, '.local/moe-candidates', candidates[name][0]);
const model = healed ? resolve(work, 'e96-selected.gguf') : inkling ? resolve(name === 'ink' ? runtime : resolve(runtime, 'round4'), inkStem + name.slice(3) + '.gguf')
  : resolve(modelDir, candidates[name][1]);
const mmproj = resolve(modelDir, inkling ? 'mmproj-Inkling-2-Mini-BF16.gguf' : 'mmproj-BF16.gguf');
const series = inkling ? name : name + (values.thinking ? '-on' : '-off');
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid localhost port');
const base = 'http://127.0.0.1:' + port;
const apiKey = randomBytes(24).toString('hex');
const request = (path, options) => fetch(base + path, { ...options, headers: {
  'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey,
} });

async function gpuReady() {
  if (round6) {
    if (await stat(process.env.ROUND6_GPU_FLAG).catch(() => null))
      throw Object.assign(new Error('Pause at completed page'), {code:'GPU_HOLD'});
    return;
  }
  const lines = (await readFile('C:/iron/lanes/coord-gpu.md', 'utf8')).split(/\r?\n/);
  const last = lines.findLast(line => /^(?:\s*[-*]\s*)?(?:RESUME OK|(?:STATUS:\s*)?PAUS(?:E|ING|ED)\b)/i.test(line));
  if (!last || !/^(?:\s*[-*]\s*)?RESUME OK\b/i.test(last)) {
    throw Object.assign(new Error('GPU hold at page checkpoint. ' + last), { code: 'GPU_HOLD' });
  }
}

async function memoryUsed() {
  const { stdout } = await runFile('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'],
    { timeout: 4000, windowsHide: true });
  return Number(stdout.trim());
}

function bodyForModel(body) {
  const bodyForRequest = { ...body, model: 'blueprint-vision', stream: false };
  if (inkling) return bodyForRequest;
  delete bodyForRequest.reasoning_effort;
  bodyForRequest.chat_template_kwargs = { enable_thinking: !!values.thinking };
  if (!values.thinking) {
    bodyForRequest.reasoning_budget_tokens = 0;
    bodyForRequest.reasoning_effort = 'none';
  } else {
    bodyForRequest.max_tokens = Math.max(bodyForRequest.max_tokens, 6000);
  }
  return bodyForRequest;
}

async function evaluate(page, mode) {
  const image = imageUrl(await readFile(resolve(root, page.png)));
  const start = performance.now();
  let reply, rooms = null, error = null, warnings;
  const query = async body => {
    const response = await request('/v1/chat/completions', {
      method: 'POST', body: JSON.stringify(bodyForModel(body)), signal: AbortSignal.timeout(240000),
    });
    reply = await response.json();
    if (!response.ok) throw new Error(reply.error?.message ?? 'HTTP ' + response.status);
    return Response.json(reply);
  };
  try {
    if (mode === 'worked') {
      const result = await appRooms(body => {
        if (body.messages.length !== 3) throw new Error('Worked example absent for ' + page.id);
        return query(body);
      })(page, image);
      rooms = result.rooms.map(({ label, ...room }) => ({ ...room, name: label }));
      warnings = result.warnings;
    } else {
      await query(plainRequest(page, image, 'qwen'));
      rooms = JSON.parse(reply.choices?.[0]?.message?.content).rooms;
    }
  } catch (failure) {
    error = failure.message;
  }
  const secs = (performance.now() - start) / 1000;
  const choice = reply?.choices?.[0];
  const message = choice?.message ?? {};
  return { id: page.id, secs, prompt: reply?.usage?.prompt_tokens, completion: reply?.usage?.completion_tokens,
    reasoningChars: message.reasoning_content?.length ?? 0, finish: choice?.finish_reason,
    answer: message.content, error, rooms, warnings };
}

async function save(path, data) {
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(data, null, 2) + '\n');
  await rename(temporary, path);
}

async function plan(folder, dataset, mode, tag) {
  const path = resolve(folder, 'results-' + tag + '.json');
  const pages = await readJson(dataset);
  const rows = await readJson(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  if (rows.some((row, index) => row.id !== pages[index]?.id)) throw new Error('Saved page order changed for ' + tag);
  return { path, pages, rows, mode, tag };
}

const jobs = round6 ? [await plan(work,resolve(work,'pages.json'),'worked','ink-b2500')] : inkling
  ? [await plan(gold, resolve(gold, 'pages.json'), 'worked', name),
    ...(healed ? [] : [await plan(work, resolve(round4, 'dev20.json'), 'worked', name + '-dev')])]
  : await Promise.all(['plain', 'worked'].map(mode =>
    plan(gold, resolve(gold, 'pages.json'), mode, name + '-' + mode + (values.thinking ? '-on' : '-off'))));
if (jobs.every(job => job.rows.length === job.pages.length)) process.exit(0);
if (await request('/health', { signal: AbortSignal.timeout(1500) }).catch(() => null)) {
  throw new Error('Local benchmark port already has a listener');
}
const modelBytes = (await stat(model)).size, projectorBytes = (await stat(mmproj)).size;
await gpuReady();
const idleMiB = await memoryUsed();
const log = await open(resolve(work, series + '-engine.log'), 'w');
const child = spawn(resolve(runtime, 'runtime-cuda/llama-server.exe'), [
  '-m', model, '--mmproj', mmproj, '--alias', 'blueprint-vision', '--host', '127.0.0.1', '--port', String(port),
  '--fit', 'on', '--fit-target', inkling ? '1024' : '1536', '--ctx-size', '16384', '--parallel', '1',
  '--threads', '8', '--jinja', '--verbosity', '4', '--offline', '--api-key', apiKey,
  ...(round6 ? ['--reasoning-budget', '2500'] : []),
  ...(inkling ? [] : ['--reasoning', values.thinking ? 'on' : 'off']),
], { windowsHide: true, stdio: ['ignore', log.fd, log.fd] });
const done = once(child, 'exit');
done.catch(() => {});
await log.close();
const stop = () => {
  if (child.exitCode === null && child.signalCode === null) child.kill();
};
process.once('exit', stop);
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
let peakMiB = idleMiB;
let paused = false;
const sampler = setInterval(() => {
  memoryUsed().then(used => { peakMiB = Math.max(peakMiB, used); }).catch(() => {});
}, 2000);

try {
  let healthy = false;
  for (let attempt = 0; attempt < 240 && !healthy; ++attempt) {
    if (child.exitCode !== null || child.signalCode) throw new Error('Engine exited. See ' + series + '-engine.log');
    healthy = !!(await request('/health', { signal: AbortSignal.timeout(1500) }).catch(() => null))?.ok;
    if (!healthy) await delay(500);
  }
  if (!healthy) throw new Error('Engine startup timed out');
  for (const job of jobs) {
    for (const page of job.pages.slice(job.rows.length)) {
      await gpuReady();
      if (child.exitCode !== null || child.signalCode) throw new Error('Engine exited before ' + page.id);
      const result = await evaluate(page, job.mode);
      job.rows.push(result);
      await save(job.path, job.rows);
      console.log(job.tag, result.id, result.secs.toFixed(2) + ' s', result.rooms?.length ?? result.error, result.reasoningChars);
      if (values.thinking && job.rows.length === 1 && result.secs > 30) {
        throw Object.assign(new Error('Thinking-on probe exceeded 30 seconds'), { code: 'THINKING_SLOW' });
      }
      if (job.rows.length >= 3 && job.rows.slice(-3).every(row => row.error)) {
        throw new Error('Three requests failed in succession. Last error: ' + result.error);
      }
    }
  }
} catch (failure) {
  paused = failure.code === 'GPU_HOLD';
  if (failure.code === 'THINKING_SLOW') {
    console.log(failure.message);
    process.exitCode = 75;
  } else {
    throw failure;
  }
} finally {
  clearInterval(sampler);
  stop();
  await Promise.race([done.catch(() => {}), delay(5000, null, { ref: false })]);
  const engine = await readFile(resolve(work, series + '-engine.log'), 'utf8');
  const offload = engine.split(/\r?\n/).filter(line => /offloaded .*layers|(?:CUDA\d*|CPU\w*) model buffer size|expert.*CPU/i.test(line));
  await save(resolve(work, series + '-run.json'), {
    modelBytes, projectorBytes, idleMiB, peakMiB, incrementalMiB: peakMiB - idleMiB, offload,
    runs: jobs.map(({ tag, rows, pages }) => ({ tag, expected: pages.length, pages: rows.length,
      secondsPerPage: rows.reduce((sum, row) => sum + row.secs, 0) / Math.max(1, rows.length),
      reasoningPages: rows.filter(row => row.reasoningChars > 0).length,
      failedPages: rows.filter(row => !row.rooms).length })),
  });
  if (paused && round6) process.exitCode = 75;
  if (paused && !round6) {
    const time = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }).format(new Date());
    const checkpoint = jobs.map(job => job.tag + ' ' + job.rows.length + '/' + job.pages.length).join(', ');
    const message = 'GPU benchmark stopped at ' + checkpoint + '. Resume from the result JSON files.';
    await appendFile('C:/iron/lanes/coord-gpu.md', '\nPAUSED ' + time + ' IST (3dhome ' + (healed ? 'Astra' : 'Sol') + ': ' + message + ')\n');
    await appendFile(resolve(root, healed ? 'bench/out/codex_round5_progress.md' : 'bench/out/codex_round4_progress.md'), '\n- ' + time + ' IST · ' + message + '\n');
  }
}
