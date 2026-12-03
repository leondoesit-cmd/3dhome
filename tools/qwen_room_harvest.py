"""Find and render eligible pages from every locally harvested PDF."""

import argparse
import hashlib
import json
import math
import re
from collections import Counter, defaultdict, deque
from pathlib import Path

import numpy as np
import pymupdf as pdf
from PIL import Image, ImageChops

from qwen_plan_data import ROOT, read, write
from qwen_room_data import PREVIOUS, WORK, protected

HARVEST = ROOT/'bench/harvest/il'
LABELS = [
    ('bedroom',r'ח(?:דר|\.)?\s*שינה|חדר הורים|יח(?:ידת|[.׳])?\s*הורים|ממ\s*[^\w\s]?\s*ד|bedroom|safe room'),
    ('bathroom',r'ח(?:דר|\.)?\s*רחצה|רחצה|אמבטיה|מקלחת|שירותים|שרותים|wc|bathroom|toilet'),
    ('living',r'(?:ח(?:דר|\.)?\s*)?(?:דיור|מגורים)|סלון|living(?: room)?|lounge'),
    ('dining',r'(?:פ(?:ינת|\.)?\s*)?אוכל|dining(?: room)?'),
    ('kitchen',r'מטבח|kitchen'),
    ('balcony',r'מרפסת(?: שמש)?|balcony|terrace'),
    ('entrance',r'כניסה|מבואה|entrance|entry'),
    ('other',r'(?:ח(?:דר|\.)?\s*)?(?:כביסה|שירות|שרות|עבודה|מחסן)|utility|office|laundry|storage'),
]
LABELS = [(kind,re.compile(r'^(?:'+pattern+r')\.?$',re.I)) for kind,pattern in LABELS]


def jsonl(path):
    return [json.loads(line) for line in path.read_text(encoding='utf-8-sig').splitlines() if line.strip()]


def collect_sources():
    gold,dev,held_sites = protected()
    owners = defaultdict(set)
    for row in jsonl(HARVEST/'manifest.jsonl'):
        if row.get('sha256') and row.get('site'):
            owners[row['sha256']].add(row['site'].removeprefix('www.'))
    files = list(sorted((HARVEST/'files').glob('*.pdf')))
    eligible = {path.stem:next(iter(owners[path.stem])) for path in files
                if path.stem not in gold|dev and len(owners[path.stem])==1 and not held_sites&owners[path.stem]}
    triage = {}
    paths = sorted((HARVEST/'triage').glob('triage-*.jsonl'))
    for path in paths:
        for row in jsonl(path):
            key = row['sha'],row['page']
            previous = triage.get(key,{})
            if not previous.get('crop') or row.get('crop') and row.get('paths',0)>=previous.get('paths',0):
                triage[key] = row
    summary = dict(localPDFs=len(files),eligiblePDFs=len(eligible),uniqueTriagedPages=len(triage),
                   eligibleTriagedPages=sum(sha in eligible for sha,_ in triage),
                   goldPDFs=len(gold),heldOutDevPDFs=len(dev),heldOutDevSites=sorted(held_sites))
    return files,eligible,triage,summary


def text_kind(text):
    clean = re.sub(r'[\u0591-\u05bd\u05bf-\u05c7\u200e\u200f\u202a-\u202e]', '',text).strip()
    if not clean or len(clean)>26:
        return None
    for candidate in (clean,clean[::-1]):
        for kind,rule in LABELS:
            if rule.fullmatch(candidate):
                return kind,candidate
    return None


def page_text(page):
    spans, char_count = [], 0
    blocks = page.get_text('dict',flags=pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES)['blocks']
    for block in blocks:
        for line in block.get('lines',[]):
            items = line['spans']
            char_count += sum(len(span['text']) for span in items)
            readings = [(span['text'],pdf.Rect(span['bbox'])) for span in items]
            if len(items)>1:
                readings.append((' '.join(span['text'] for span in items),pdf.Rect(line['bbox'])))
            for text,box in readings:
                label = text_kind(text)
                if label:
                    spans.append((*label,box*page.rotation_matrix))
    return spans,char_count


def room_anchors(spans,region,width,height):
    sx,sy = width/region.width,height/region.height
    labels = []
    for kind,text,bbox in spans:
        center = (bbox.tl+bbox.br)/2
        if not region.contains(center):
            continue
        x,y = (center.x-region.x0)*sx,(center.y-region.y0)*sy
        if any(p['type']==kind and math.hypot(p['x']-x,p['y']-y)<9 for p in labels):
            continue
        box = bbox & region
        labels.append(dict(type=kind,text=text,x=x,y=y,box=[(box.x0-region.x0)*sx,(box.y0-region.y0)*sy,
                                                          (box.x1-region.x0)*sx,(box.y1-region.y0)*sy]))
    return labels


def axis_ink(image):
    grey = image.convert('L')
    grey.thumbnail((384,384),Image.Resampling.BOX)
    pixels = np.asarray(grey,dtype=np.int16)
    if pixels.shape[0]<32 or pixels.shape[1]<32:
        return 0.
    pixels = pixels[4:-4,4:-4]
    density = np.mean(pixels<180)
    if not .004<density<.45:
        return 0.

    def supported(source):
        edge = np.abs(np.diff(source,axis=0))>24
        changes = np.diff(np.pad(edge.astype(np.int8),((0,0),(1,1))),axis=1)
        lengths = np.nonzero(changes==-1)[1]-np.nonzero(changes==1)[1]
        return float(lengths[lengths>=10].sum()/source.size)

    horizontal,vertical = supported(pixels),supported(pixels.T)
    return min(horizontal,vertical)


def candidate(page,row,recovery=False):
    spans,chars = page_text(page)
    region = page.rect
    known = row.get('status') in ('train','review') and row.get('paths',0)>40
    if len(row.get('crop') or [])==4 and known:
        crop = pdf.Rect(row['crop']) & region
        if min(crop.width,crop.height)>=75 and min(crop.width,crop.height)/max(crop.width,crop.height)>.28:
            if not spans or any(crop.contains((box.tl+box.br)/2) for _,_,box in spans):
                region = crop
    scale = 1200/max(region.width,region.height)
    width,height = round(region.width*scale),round(region.height*scale)
    if min(width,height)<320:
        return None,'unusable-aspect'
    anchors = room_anchors(spans,region,width,height)
    kinds = {item['type'] for item in anchors}
    if known or len(anchors)>=3 and len(kinds)>=2:
        source = 'additional-vector' if anchors or chars>=30 else 'outlined-pdf'
        priority = 5+min(len(anchors),12)+2*(row.get('status')=='train')
    else:
        images = [pdf.Rect(i['bbox'])*page.rotation_matrix for i in page.get_image_info()]
        main = max((box&region for box in images),key=lambda box:box.get_area(),default=pdf.Rect())
        coverage = main.get_area()/region.get_area()
        if coverage>=.45 and (chars<650 or len(anchors)>=2):
            source,priority = 'raster-pdf',2+min(len(anchors),8)+2*(coverage>.8)
        elif chars<=100 and row.get('status')!='reject' and (row.get('paths',0)>100 or len(page.get_cdrawings())>=100):
            source,priority = 'outlined-pdf',3+len(anchors)
        elif recovery and coverage>=.16 and min(main.width,main.height)>=110 and chars<2400:
            region = main
            scale = 1200/max(region.width,region.height)
            width,height = round(region.width*scale),round(region.height*scale)
            anchors = room_anchors(spans,region,width,height)
            source,priority = 'raster-pdf',1
        elif recovery and (len(anchors)>=1 or chars<260) and len(page.get_cdrawings())>=130:
            source,priority = ('additional-vector' if anchors else 'outlined-pdf'),1
        else:
            return None,'no-plan-signals'
    return (region,width,height,anchors,source,priority),None


def inspect_file(path,site,triage,inherited,recovery=False):
    pages, stats = [], Counter()
    with pdf.open(path) as document:
        for index in range(len(document)):
            sha = path.stem
            stats['pdfPages'] += 1
            if (sha,index+1) in inherited:
                stats['inheritedPages'] += 1
                continue
            try:
                page = document[index]
                record,reason = candidate(page,triage.get((sha,index+1),{}),recovery)
                if not record:
                    stats[reason] += 1
                    continue
                crop,width,height,labels,source,priority = record
                id = f'{sha[:16]}-p{index+1}'
                target = WORK/'images'/f'{id}.png'
                if not target.is_file():
                    factor = 1200/max(crop.width,crop.height)
                    pixmap = page.get_pixmap(matrix=pdf.Matrix(factor,factor),clip=crop,colorspace=pdf.csRGB,alpha=False)
                    image = Image.frombytes('RGB',(pixmap.width,pixmap.height),pixmap.samples)
                    image = image.resize((width,height),Image.Resampling.BICUBIC)
                    if recovery and (min(width,height)<320 or axis_ink(image)<.0025):
                        stats['tooFewAxisAlignedEdges'] += 1
                        continue
                    target.parent.mkdir(parents=True,exist_ok=True)
                    temp = target.with_suffix('.tmp')
                    image.save(temp,format='PNG')
                    temp.replace(target)
                pages.append(dict(id=id,sha=sha,page=index+1,site=site,split='train',path=path.relative_to(ROOT).as_posix(),
                                  png=target.relative_to(ROOT).as_posix(),region=list(crop),width=width,height=height,
                                  labels=labels,source=source,priority=priority))
                stats['candidatePages'] += 1
            except Exception as error:
                print(f'{path.name}:{index+1}: {error}',flush=True)
                stats['pageErrors'] += 1
    return pages,stats


def fingerprint(page):
    with Image.open(ROOT/page['png']) as source:
        image = source.convert('L').resize((48,48),Image.Resampling.BOX)
    # Float coverage ignores minor brightness differences between copies of the same plan.
    values = image.point(lambda value: min(255,3*(255-value)))
    digest = hashlib.sha256(values.tobytes()).hexdigest()
    return digest,round(16*math.log(page['width']/page['height'])),values


def deduplicate(pages):
    exact,buckets = set(),defaultdict(list)
    kept,counts = [],Counter()
    for p in pages:
        digest,aspect,image = fingerprint(p)
        if digest in exact:
            counts['identicalThumbnailPages'] += 1
            continue
        key = p['site'],aspect
        ink = sum(image.tobytes())
        neighbors = (other for other in buckets[key] if .8*ink <= other[0] <= 1.25*ink)
        if ink and any(sum(ImageChops.difference(image,other).tobytes()) < .12*max(ink,other_ink)
                       for other_ink,other in neighbors):
            counts['nearDuplicateThumbnailPages'] += 1
            continue
        exact.add(digest)
        buckets[key].append((ink,image))
        kept.append(p)
    return kept,counts


def balanced(pages):
    sites = defaultdict(deque)
    for p in sorted(pages,key=lambda p:(-p['priority'],p['id'])):
        sites[p['site']].append(p)
    while sites:
        for site,queue in list(sites.items()):
            yield queue.popleft()
            if not queue:
                del sites[site]


def sanity_manifest(train):
    example = read(ROOT/'bench/out/inkling-rooms/example.json')['id']
    sites = defaultdict(list)
    for p in train:
        if p['id']!=example and len(p['labels'])>=5:
            sites[p['site']].append(p)
    groups = [sorted(g,key=lambda p:(len(p['labels']),p['id'])) for g in sites.values()]
    selected,used = [],set()
    for i in range(1,5):
        for group in groups:
            p = group[i*len(group)//5]
            if p['sha'] not in used:
                selected.append(p)
                used.add(p['sha'])
    return selected[:22]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dev-pages',type=int,default=48)
    parser.add_argument('--sanity-only',action='store_true')
    parser.add_argument('--recover',action='store_true',help='Look for plan overlays and image panels missed by first pass')
    args = parser.parse_args()
    WORK.mkdir(parents=True,exist_ok=True)
    train = [dict(p,source='inherited-vector',priority=30) for p in read(PREVIOUS/'train.json')]
    sanity_path = WORK/'sanity-candidates.json'
    if not sanity_path.exists():
        write(sanity_path,sanity_manifest(train))
    if args.sanity_only:
        return
    files,sites,triage,summary = collect_sources()
    checkpoint = WORK/'harvest.jsonl'
    records = {row['sha']:row for row in jsonl(checkpoint)} if checkpoint.is_file() else {}
    if any(sites.get(p['sha'])!=p['site'] for p in train):
        raise ValueError('Inherited training sources do not match the harvest provenance')
    inherited = {(p['sha'],p['page']) for p in train}
    print(json.dumps(summary),flush=True)
    scan(files,sites,triage,checkpoint,records,inherited)
    all_candidates = [p for sha,row in records.items() if sha in sites for p in row['pages']]
    totals = Counter()
    for sha,row in records.items():
        if sha in sites:
            totals.update(row['stats'])
    if args.recover:
        recovery_path = WORK/'harvest-recovery.jsonl'
        recovery = {row['sha']:row for row in jsonl(recovery_path)} if recovery_path.is_file() else {}
        scan(files,sites,triage,recovery_path,recovery,inherited|{(p['sha'],p['page']) for p in all_candidates},True)
        discovered = [p for sha,row in recovery.items() if sha in sites for p in row['pages']]
        totals['additionalPlanLikePages'] = len(discovered)
        all_candidates.extend(discovered)
    # Preserve all sanity candidates if two exports of the same drawing collide.
    sanity = {p['id'] for p in read(sanity_path)}
    order = sorted(train+all_candidates,key=lambda p:(p['id'] not in sanity,-p['priority'],p['id']))
    unique,duplicates = deduplicate(order)
    queue = list(balanced(unique))
    dev = [dict(p,source='dev-vector',priority=len(p['labels'])) for p in read(PREVIOUS/'dev.json')]
    dev = deque(list(balanced(dev))[:args.dev_pages])
    dev_count = len(dev)
    combined = []
    for index,page in enumerate(queue):
        if dev and index%5==0:
            combined.append(dev.popleft())
        combined.append(page)
    write(WORK/'queue.json',combined+list(dev))
    report = dict(summary,**totals,**duplicates,candidatePagesBySource=Counter(p['source'] for p in unique),
                  candidatesBySite=Counter(p['site'] for p in unique),trainTeacherQueue=len(queue),devTeacherQueue=dev_count)
    write(WORK/'harvest-report.json',report)
    print(json.dumps(report,indent=2),flush=True)


def scan(files,sites,triage,checkpoint,records,inherited,recovery=False):
    with checkpoint.open('a',encoding='utf-8') as output:
        for index,path in enumerate((p for p in files if p.stem in sites),1):
            if path.stem not in records:
                try:
                    pages,stats = inspect_file(path,sites[path.stem],triage,inherited,recovery)
                except Exception as error:
                    print(f'{path.name}: {error}',flush=True)
                    pages,stats = [],{'pdfErrors':1}
                record = dict(sha=path.stem,pages=pages,stats=stats)
                output.write(json.dumps(record,ensure_ascii=False)+'\n')
                output.flush()
                records[path.stem] = record
            if index%100==0:
                print(f'Inspected {index}/{len(sites)} PDFs',flush=True)


if __name__=='__main__':
    main()
