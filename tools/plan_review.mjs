// node tools/plan_review.mjs [port] — local plan-labelling tool (loopback only).
// Shows each page of bench/out/review/set.json with its draft rooms (Terra's boxes);
// the user turns them into polygons, adds the outline, doors, windows and scale. Each
// reviewed page is saved to bench/out/review/done/<id>.json (version 2: room polygons on inner
// wall faces, outer outline, door/window segments, one printed scale). Page UI: tools/plan_review.html.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REVIEW = path.join(HERE, '..', 'bench', 'out', 'review');
const DONE = path.join(REVIEW, 'done');
const port = Number(process.argv[2]) || 8791;
fs.mkdirSync(DONE, { recursive: true });

const set = () => JSON.parse(fs.readFileSync(path.join(REVIEW, 'set.json'), 'utf8'));
const safeId = id => /^[\w.-]+$/.test(id) ? id : null;

function pages() {
  return set().map(p => {
    const file = path.join(DONE, p.id + '.json');
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    return { id: p.id, set: p.set, site: p.site, width: p.width, height: p.height,
      draft: p.rooms, saved: saved?.version === 2 ? saved : null, status: saved?.version === 2 ? saved.status : null, note: saved?.note || '' };
  });
}

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(HERE, 'plan_review.html')));
    }
    if (req.method === 'GET' && url.pathname === '/pages') return send(res, 200, 'application/json', JSON.stringify(pages()));
    if (req.method === 'GET' && url.pathname === '/img') {
      const page = set().find(p => p.id === url.searchParams.get('id'));
      if (!page) return send(res, 404, 'text/plain', 'no such page');
      return send(res, 200, 'image/png', fs.readFileSync(page.png));
    }
    if (req.method === 'GET' && url.pathname === '/export') {
      // The saved label plus its image: Import Blueprint opens this file directly.
      const id = safeId(url.searchParams.get('id') || ''), page = set().find(p => p.id === id), file = id && path.join(DONE, id + '.json');
      if (!page || !fs.existsSync(file)) return send(res, 404, 'text/plain', 'save the page first');
      const label = JSON.parse(fs.readFileSync(file, 'utf8'));
      const image = 'data:image/png;base64,' + fs.readFileSync(page.png).toString('base64');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${id}.plan.json"`, 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ...label, image }));
    }
    if (req.method === 'POST' && url.pathname === '/save') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 2e6) req.destroy(); });
      req.on('end', () => { try {
        const data = JSON.parse(body);
        const id = safeId(data.id);
        if (!id || !set().some(p => p.id === id)) return send(res, 400, 'text/plain', 'bad id');
        if (!['ok', 'skip'].includes(data.status) || !Array.isArray(data.rooms)) return send(res, 400, 'text/plain', 'bad body');
        const pt = p => { if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) throw new Error('bad point'); return [p[0], p[1]]; };
        const seg = o => ({ a: pt(o.a), b: pt(o.b) });
        const page = set().find(p => p.id === id);
        const record = { version: 2, id, status: data.status, note: String(data.note || ''), width: page.width, height: page.height,
          rooms: data.rooms.map(r => ({ type: String(r.type), name: String(r.name || ''), poly: r.poly.map(pt) })),
          outline: data.outline ? data.outline.map(pt) : null,
          doors: (data.doors || []).map(d => ({ ...seg(d), swing: String(d.swing || 'L_IN') })),
          windows: (data.windows || []).map(seg),
          scale: data.scale ? { ...seg(data.scale), cm: Number(data.scale.cm) || null } : null,
          savedAt: new Date().toISOString() };
        fs.writeFileSync(path.join(DONE, id + '.json'), JSON.stringify(record, null, 1));
        send(res, 200, 'application/json', '{"ok":true}');
      } catch (error) { send(res, 400, 'text/plain', String(error?.message || error)); } });
      return;
    }
    send(res, 404, 'text/plain', 'not found');
  } catch (error) {
    send(res, 500, 'text/plain', String(error?.message || error));
  }
});

server.listen(port, '127.0.0.1', () => console.log(`plan review on http://localhost:${port}/  (saves to ${DONE})`));
