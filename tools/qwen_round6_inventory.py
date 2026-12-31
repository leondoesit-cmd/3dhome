"""Audit local PDF sources and find independent printed room labels for round 6."""

import csv
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlsplit

import pymupdf as pdf

from qwen_room_harvest import page_text, room_anchors

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'bench/out/round6'
HARVEST = ROOT / 'bench/harvest/il'


def read(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8-sig'))


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def sources():
    splits = []
    for parent in ('bench/out/inkling-rooms/final', 'models/qwen-plan-runs/round3'):
        for split in ('train', 'dev'):
            splits.extend(read(f'{parent}/{split}.json'))
    queue = read('bench/out/qwen-room-round3/queue.json')
    sites = {p['site'].removeprefix('www.') for p in splits + queue}
    banned = {p['sha'] for p in splits + queue + read('bench/harvest/il/gold.json')}
    owners = defaultdict(set)
    paths = {}
    for line in (HARVEST/'manifest.jsonl').read_text(encoding='utf-8-sig').splitlines():
        entry = json.loads(line)
        sha = entry.get('sha256')
        if sha and entry.get('site'):
            owners[sha].add(entry['site'].removeprefix('www.'))
    for path in (HARVEST/'files').glob('*.pdf'):
        paths[path.stem] = path
    for region, project, url, name in csv.reader((ROOT/'bench/plans/sources.tsv').open(encoding='utf-8'), delimiter='\t'):
        path = ROOT/'bench/plans'/region/project/name
        if region not in ('eu', 'us', 'il') or path.suffix.lower() != '.pdf' or not path.is_file():
            continue
        sha = digest(path)
        if not owners[sha]:
            owners[sha].add(urlsplit(url).hostname.removeprefix('www.'))
        paths.setdefault(sha, path)
    def shared_site(host):
        return any(host == site or host.endswith('.'+site) or site.endswith('.'+host) for site in sites)

    return [(sha, next(iter(owners[sha])), path) for sha, path in paths.items()
            if sha not in banned and len(owners[sha]) == 1 and not any(map(shared_site, owners[sha]))], sites, banned


def scan():
    OUT.mkdir(parents=True, exist_ok=True)
    candidates, sites, banned = sources()
    counts = Counter()
    path = OUT/'scan.jsonl'
    completed = {json.loads(line)['sha'] for line in path.read_text(encoding='utf-8').splitlines()} if path.exists() else set()
    print('eligible PDFs', len(candidates), 'sites', Counter(s for _, s, _ in candidates), flush=True)
    with path.open('a', encoding='utf-8') as log:
        for sha, site, source in candidates:
            if sha in completed:
                continue
            item = dict(sha=sha, site=site, path=source.relative_to(ROOT).as_posix(), pages=0, hits=[], errors=[])
            assert digest(source) == sha
            try:
                with pdf.open(source) as doc:
                    item['pages'] = len(doc)
                    for i, page in enumerate(doc):
                        try:
                            spans, _ = page_text(page)
                            if len(spans) < 2:
                                continue
                            region = page.rect
                            scale = 1200/max(region.width, region.height)
                            w, h = round(region.width*scale), round(region.height*scale)
                            labels = room_anchors(spans, region, w, h)
                            if len({a['type'] for a in labels}) < 2:
                                continue
                            item['hits'].append(dict(page=i+1, width=w, height=h, labels=labels))
                        except Exception as exc:
                            item['errors'].append([i+1, str(exc)])
            except Exception as exc:
                item['errors'].append([0, str(exc)])
            log.write(json.dumps(item, ensure_ascii=False)+'\n')
            log.flush()
            counts['pdfs'] += 1
            counts['pages'] += item['pages']
            counts['hits'] += len(item['hits'])
            if counts['pdfs'] % 25 == 0:
                print(dict(counts), flush=True)
    eligible = {sha for sha, _, _ in candidates}
    data = [d for l in path.read_text(encoding='utf-8').splitlines() if (d := json.loads(l))['sha'] in eligible]
    audit = dict(excludedSites=sorted(sites), excludedHashes=len(banned), eligiblePDFs=len(candidates),
                 examinedPages=sum(d['pages'] for d in data), scanErrors=sum(len(d['errors']) for d in data),
                 pagesWithMultipleKinds=sum(len(d['hits']) for d in data))
    (OUT/'inventory.json').write_text(json.dumps(audit, indent=2), encoding='utf-8')
    print(audit, flush=True)


if __name__ == '__main__':
    scan()
