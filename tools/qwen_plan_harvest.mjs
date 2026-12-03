// Build a provenance-checked manifest of additional train pages from the local PDF harvest.
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blueprintRoomKind } from '../js/core/blueprint_text.js';
import { textFromContent } from '../js/plan_recog/pdf_primitives.js';
import { loadPdfjs } from './pdfjs_node.mjs';

const harvest = 'bench/harvest/il';
const previous = 'bench/out/inkling-rooms/final';
const out = 'bench/out/qwen-plan';
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const jsonl = async path => (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse);
const normalizeSite = site => site.replace(/^www\./, '');
const typeMap = {bed:'bedroom',safe:'bedroom',bath:'bathroom',entry:'entrance'};

function labelKind(text) {
  if (/מסתור|מעלית|מדרגות|מ["״]ר|קומה|שטח|\d{2,}/.test(text) || text.length > 24) return '';
  if (/^(?:חדר|ח\.)?\s*(?:דיור|מגורים)$/.test(text)) return 'living';
  if (/^מבואה$/.test(text)) return 'entrance';
  if (/^(?:(?:חדר|ח\.)\s*)?(?:כביסה|מחסן|עבודה|שירות|שרות)$|^(?:laundry|storage|study|office)$/i.test(text)) return 'other';
  const kind = blueprintRoomKind(text);
  return typeMap[kind] || kind;
}

function collectLabels(page, runs) {
  const [x0, y0, x1, y1] = page.region;
  const scale = 1200 / Math.max(x1-x0,y1-y0);
  const labels = [];
  for (const t of runs) {
    if (Math.abs(Math.sin(t.angle)) > .06 || t.size * scale < 4 || t.width <= 0) continue;
    const text = t.str.replace(/[\u0591-\u05bd\u05bf-\u05c7\u200e\u200f\u202a-\u202e]/g, '').trim();
    const type = labelKind(text);
    if (!type || /[,؛;:]/.test(text)) continue;
    const direction = Math.sign(Math.cos(t.angle));
    const otherX = t.x + direction*t.width;
    const x = (t.x+otherX)/2;
    const y = t.y-direction*t.size*.32;
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    const box = [Math.min(t.x,otherX),y-t.size*.55,Math.max(t.x,otherX),y+t.size*.55]
      .map((value,i) => Math.max(0,Math.min(i%2?page.height:page.width,Math.round((value-(i%2?y0:x0))*scale))));
    if (box[2]<=box[0] || box[3]<=box[1]) continue;
    labels.push({text,type,box,x:Math.round((x-x0)*scale),y:Math.round((y-y0)*scale)});
  }
  return labels.filter((label,i) => !labels.slice(0,i).some(other => other.type===label.type
    && Math.hypot(other.x-label.x,other.y-label.y)<13));
}

function metadata(row, viewport, site) {
  const [x0,y0,x1,y1] = row.crop ?? [0,0,viewport.width,viewport.height];
  const region = [Math.max(0,x0),Math.max(0,y0),Math.min(x1,viewport.width),Math.min(y1,viewport.height)];
  const width = region[2]-region[0], height = region[3]-region[1];
  const scale = 1200/Math.max(width,height);
  if (Math.min(width,height)<75 || Math.min(width,height)/Math.max(width,height)<.32) return null;
  const id = `${row.sha.slice(0,16)}-p${row.page}`;
  return {id,sha:row.sha,page:row.page,site,split:'train',region,width:Math.round(width*scale),height:Math.round(height*scale),
    path:join(harvest,'files',row.sha+'.pdf'),png:join(out,'images',id+'.png')};
}

const limits = process.argv.slice(2).map(Number);
const [vectorLimit=100, outlinedLimit=60, rasterLimit=12] = limits;
if ([vectorLimit,outlinedLimit,rasterLimit].some(value => !Number.isSafeInteger(value) || value<0)) throw new Error('Expected nonnegative vector, outlined, and raster limits');
const [gold, train, dev, manifest, triageFiles, files] = await Promise.all([
  json(join(harvest,'gold.json')), json(join(previous,'train.json')), json(join(previous,'dev.json')),
  jsonl(join(harvest,'manifest.jsonl')), readdir(join(harvest,'triage')), readdir(join(harvest,'files')),
]);
const onDisk = new Set(files);
const blocked = new Set([...gold,...dev].map(p=>p.sha));
if (train.some(p=>blocked.has(p.sha))) throw new Error('Inherited training split overlaps held-out PDFs');
const used = new Set(train.map(p=>p.sha));
const devSites = new Set(['azorim.co.il','dimri.co.il','oron-group.co.il','tidhar.co.il',...dev.map(p=>p.site)]);
const sites = new Map();
for (const {sha256,site} of manifest) {
  if (!sha256 || !site) continue;
  if (!sites.has(sha256)) sites.set(sha256,new Set());
  sites.get(sha256).add(normalizeSite(site));
}
const rows = (await Promise.all(triageFiles.filter(f=>f.endsWith('.jsonl')).map(f=>jsonl(join(harvest,'triage',f))))).flat();
const eligible = rows.filter(row=>!blocked.has(row.sha) && !used.has(row.sha) && onDisk.has(row.sha+'.pdf')
  && sites.get(row.sha)?.size===1 && !devSites.has([...sites.get(row.sha)][0]));
const vector = eligible.filter(row=>['train','review'].includes(row.status) && row.crop?.length===4 && row.texts>10 && row.paths>40)
  .sort((a,b)=>Number(b.status==='train')-Number(a.status==='train') || b.texts-a.texts);
const outlined = eligible.filter(row=>row.texts<=10 && row.crop?.length===4)
  .sort((a,b)=>Number(a.page!==1)-Number(b.page!==1) || a.sha.localeCompare(b.sha));
const raster = eligible.filter(row=>row.texts<=10 && row.status==='raster' && row.images>0 && row.pages===1)
  .sort((a,b)=>a.sha.localeCompare(b.sha));

const pdfjs = await loadPdfjs();
const result = [];
for (const [queue,limit] of [[vector,vectorLimit],[outlined,outlinedLimit],[raster,rasterLimit]]) {
  let count = 0;
  for (const row of queue) {
    if (count>=limit) break;
    if (used.has(row.sha)) continue;
    const task = pdfjs.getDocument({data:new Uint8Array(await readFile(join(harvest,'files',row.sha+'.pdf'))),verbosity:0,isEvalSupported:false});
    try {
      const pdfPage = await (await task.promise).getPage(row.page);
      const viewport = pdfPage.getViewport({scale:1});
      const selected = metadata(row,viewport,[...sites.get(row.sha)][0]);
      if (!selected) continue;
      selected.labels = collectLabels(selected,textFromContent(await pdfPage.getTextContent(),viewport.transform));
      if (queue===vector && (selected.labels.length<4 || selected.labels.length>18
        || selected.labels.filter(l=>l.type==='kitchen').length!==1 || !selected.labels.some(l=>l.type==='bedroom'))) continue;
      selected.source = queue===vector?'additional-vector':queue===outlined?'outlined-pdf':'raster-pdf';
      result.push(selected);
      used.add(row.sha);
      count++;
    } catch (error) {
      console.warn(row.sha,row.page,error.message);
    } finally {
      await task.destroy();
    }
  }
}
await mkdir(join(out,'images'),{recursive:true});
await writeFile(join(out,'harvest.json'),JSON.stringify(result,null,2)+'\n');
console.table(Object.entries(Object.groupBy(result,p=>p.source)).map(([source,list])=>({source,pages:list.length,
  pdfTextLabels:list.reduce((total,p)=>total+p.labels.length,0)})));
