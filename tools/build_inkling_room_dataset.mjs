// node tools/build_inkling_room_dataset.mjs [output-directory]
// Builds local-only vector PDF room labels and 1200-pixel plan crops.
import { createHash } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { loadPdfjs } from './pdfjs_node.mjs';
import { textFromContent } from '../js/plan_recog/pdf_primitives.js';

const harvest = 'bench/harvest/il';
const out = resolve(process.argv[2] || 'bench/out/inkling-rooms');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const jsonl = async path => (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse);
const digest = str => createHash('sha256').update(str).digest('hex');
const devSites = new Set(['azorim.co.il', 'dimri.co.il', 'oron-group.co.il', 'tidhar.co.il']);
const types = [
  ['bedroom', /^(?:(?:חדר|ח|ת|יחידת|יח)\s*\.?\s*)?(?:שינה(?:\s+הורים)?|ממ\s*["״”]?\s*ד|הורים\s+שינה)(?:\s*[/|–-]?\s*(?:ממ\s*["״”]?\s*ד|(?:חדר|ח|ת)\s*\.?\s*שינה|[1-6]))?$|^(?:חדר|יחידת|סוויטת|יח[.'׳])\s*הורים$|^(?:master|bedroom)(?: room)?(?: [1-6])?$/i],
  ['bathroom', /^(?:(?:חדר|ח|ת)\s*\.?\s*)?(?:רחצה|אמבט(?:יה)?|מקלחת|ש[י]?רותים)(?:\s+(?:הורים|אורחים|כללי))?$|^(?:bath(?:room)?|wc|toilet|shower)(?: [1-6])?$/i],
  ['kitchen', /^מטבח$|^kitchen$/i],
  ['living', /^(?:(?:חדר|חלל|ח)\s*\.?\s*)?(?:סלון|דיור|מגורים)$|^(?:living(?: room)?|lounge)$/i],
  ['dining', /^(?:(?:חדר|פינת|פ)\s*\.?\s*)?אוכל$|^dining(?: room)?$/i],
  ['balcony', /^מרפסת(?:\s+(?:שמש|מקורה|פתוחה|שרות|שירות))?$|^(?:balcony|terrace)$/i],
  ['entrance', /^(?:כניסה(?:\s+לדירה)?|מבואה)$|^(?:entry|entrance|foyer)$/i],
  ['other', /^(?:(?:חדר|ח|ת|אזור)\s*\.?\s*)?(?:כביסה|עבודה|ש[י]?רות|ארונות|אחסון|משפחה|משחקים|מחסן|מסדרון)$|^חצי חדר$|^(?:laundry|storage|study|office|utility)(?: room)?$/i],
];
const excluded = /מסתור|שטח|מ״ר|מ"ר|דירה\s*(?:מס|טיפוס)|קומ[הת]|מפלס|(?:^|\s)מעלית(?:$|\s)|(?:^|\s)מדרגות(?:$|\s)/;
const clean = str => str.replace(/[\u0591-\u05bd\u05bf-\u05c7\u200e\u200f\u202a-\u202e]/g, '')
  .replace(/\s+/g, ' ').trim();
const kind = str => types.find(([, rx]) => rx.test(str))?.[0];
const within = (label, [x0,y0,x1,y1]) => label.x >= x0 && label.x <= x1 && label.y >= y0 && label.y <= y1;

function candidateLabels(runs) {
  const words = runs.filter(t => t.size > 1 && t.width > 0 && Math.abs(Math.sin(t.angle)) < .06)
    .map(t => {
      const x2 = t.x + Math.cos(t.angle) * t.width;
      return { text:clean(t.str), x0:Math.min(t.x,x2), x1:Math.max(t.x,x2),
        base:t.y, y:t.y - Math.sign(Math.cos(t.angle))*t.size*.32, size:t.size };
    }).filter(t => t.text);
  const lines = [], covered = new Set();
  // PDF authors often put every word and the abbreviation punctuation in a separate run.
  const sorted = [...words].sort((a,b) => b.x1-a.x1);
  for (const word of sorted) {
    if (covered.has(word)) continue;
    const group = [word];
    let right = word;
    if (/[א-ת.]/.test(word.text)) {
      while (group.length < 7) {
        const left = sorted.find(t => t.x0 < right.x0 && !covered.has(t)
          && Math.abs(word.base-t.base) <= word.size*.28 && Math.abs(word.size-t.size) <= word.size*.23
          && right.x0-t.x1 >= -word.size*.15 && right.x0-t.x1 <= word.size*.65);
        if (!left) break;
        group.push(left);
        right = left;
      }
    }
    const text = group.map(t => t.text).join(' ').replace(/\s+([.'׳])/g,'$1');
    group.forEach(t => covered.add(t));
    lines.push({text,x:(right.x0+word.x1)/2,y:word.y,
      box:[right.x0,word.y-word.size*.55,word.x1,word.y+word.size*.55],size:word.size});
  }
  const used = new Set(), labels = [];
  const sameColumn = (a,b) => b.y > a.y+a.size*.65 && b.y < a.y+a.size*1.9
    && Math.abs(a.x-b.x) < a.size*1.25 && Math.abs(a.size-b.size) < a.size*.3;
  for (const line of lines.sort((a,b)=>a.y-b.y)) {
    if (used.has(line)) continue;
    const {text} = line;
    const next = lines.find(other=>sameColumn(line,other));
    if (next && /^מסתור$/.test(text) && /^כביסה$/.test(next.text)) used.add(next);
    const type = excluded.test(text) ? null : kind(text);
    if (!type) continue;
    if (next && (/^(bedroom|bathroom)$/.test(type) && next.text==='הורים'
      || type==='bedroom' && /שינה/.test(text) && /^ממ\s*["״”]?\s*ד$/.test(next.text)
      || text==='מרפסת' && /^(?:שמש|מקורה|פתוחה|שרות|שירות)$/.test(next.text))) {
      used.add(next);
      const box = [Math.min(line.box[0],next.box[0]),line.box[1],Math.max(line.box[2],next.box[2]),next.box[3]];
      labels.push({...line,text:text+' '+next.text,type,box,x:(box[0]+box[2])/2,y:(box[1]+box[3])/2});
    } else labels.push({...line,type});
  }
  return labels.filter((l,i) => !labels.slice(0,i).some(m => l.type === m.type
    && Math.hypot(l.x-m.x,l.y-m.y) < Math.max(l.size,m.size)));
}

function selectCrop(row, viewport, labels) {
  const [x0,y0,x1,y1] = row.crop;
  const clip = [Math.max(0,x0), Math.max(0,y0), Math.min(viewport.width,x1), Math.min(viewport.height,y1)];
  const span = Math.max(clip[2]-clip[0],clip[3]-clip[1]);
  if (span < 100 || Math.min(clip[2]-clip[0],clip[3]-clip[1])/span < .29) return null;
  const inside = labels.filter(l => within(l,clip) && l.size/span >= .003);
  const count = (list, type) => list.filter(l => l.type === type).length;
  const outside = labels.filter(l => !within(l,clip) && l.size/span >= .005);
  if (inside.length < 5 || inside.length > 18 || count(inside,'bedroom') < 1 || count(inside,'bedroom') > 5
    || count(inside,'kitchen') !== 1 || count(inside,'living') > 1 || count(inside,'dining') > 1
    || count(inside,'bathroom') > 4 || count(outside,'kitchen')
    || (count(outside,'bedroom') >= 2 && count(outside,'bathroom'))) return null;
  if (row.status === 'review' && (!count(inside,'bathroom') || !count(inside,'living'))) return null;
  const scale = 1200/span;
  const x = p => Math.round((p-clip[0])*scale), y = p => Math.round((p-clip[1])*scale);
  return { region:clip, width:Math.round((clip[2]-clip[0])*scale), height:Math.round((clip[3]-clip[1])*scale),
    labels:inside.map(l => ({text:l.text,type:l.type,x:x(l.x),y:y(l.y),
      box:l.box.map((p,i) => Math.min(i%2?Math.round((clip[3]-clip[1])*scale):Math.round((clip[2]-clip[0])*scale),
        Math.max(0,i%2?y(p):x(p))))})) };
}

async function sourcePages() {
  const [gold, files, manifest, triage] = await Promise.all([
    json(join(harvest,'gold.json')), readdir(join(harvest,'files')),
    jsonl(join(harvest,'manifest.jsonl')), readdir(join(harvest,'triage')),
  ]);
  const blocked = new Set(gold.map(p => p.sha));
  const existing = new Set(files);
  const pdfs = new Map();
  for (const m of manifest) {
    if (!m.sha256 || !m.site) continue;
    if (!pdfs.has(m.sha256)) pdfs.set(m.sha256,new Set());
    pdfs.get(m.sha256).add(m.site.replace(/^www\./,''));
  }
  const rows = (await Promise.all(triage.filter(f => f.endsWith('.jsonl'))
    .map(f => jsonl(join(harvest,'triage',f))))).flat();
  return rows.filter(r => !blocked.has(r.sha) && existing.has(r.sha+'.pdf') && pdfs.get(r.sha)?.size === 1
    && r.paths > 40 && r.texts > 10 && r.crop?.length === 4 && ['train','review'].includes(r.status))
    .map(r => ({...r, site:[...pdfs.get(r.sha)][0]}))
    .sort((a,b) => Number(b.status==='train')-Number(a.status==='train') || a.sha.localeCompare(b.sha) || a.page-b.page);
}

async function extract(rows) {
  const pdfjs = await loadPdfjs(), seen = new Set(), pageIds = new Set(), result = [];
  for (const row of rows) {
    const key = row.sha+':'+row.page;
    if (pageIds.has(key)) continue;
    pageIds.add(key);
    const path = join(harvest,'files',row.sha+'.pdf');
    const task = pdfjs.getDocument({data:new Uint8Array(await readFile(path)),verbosity:0,isEvalSupported:false});
    try {
      const page = await (await task.promise).getPage(row.page), viewport = page.getViewport({scale:1});
      const labels = candidateLabels(textFromContent(await page.getTextContent(),viewport.transform));
      const data = selectCrop(row,viewport,labels);
      if (!data) continue;
      const fingerprint = digest(JSON.stringify(data.labels.map(l => [l.text,Math.round(l.x/12),Math.round(l.y/12)]).sort()));
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      const id = row.sha.slice(0,16)+'-p'+row.page;
      result.push({id,path,sha:row.sha,page:row.page,site:row.site,verdict:row.status,
        split:devSites.has(row.site)?'dev':'train',png:join(out,'images',id+'.png'),...data});
    } catch (error) { console.warn(key,error.message); }
    finally { await task.destroy(); }
  }
  return result;
}

await mkdir(join(out,'images'),{recursive:true});
const candidates = await sourcePages();
const pages = await extract(candidates);
await writeFile(join(out,'candidates.json'),JSON.stringify(pages,null,1));
console.log(candidates.length,'eligible triage records;',pages.length,'selected pages');
console.table(Object.entries(Object.groupBy(pages,p=>p.site))
  .map(([site,list]) => ({site,split:list[0].split,pages:list.length,labels:list.reduce((n,p)=>n+p.labels.length,0)})));
