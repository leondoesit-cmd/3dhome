"""Build room-extent targets from Inkling and matched PDF text anchors."""

import argparse
import hashlib
import json
import math
import random
import re
from collections import Counter
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter

from qwen_plan_data import ROOT, label_code, read, write

WORK = ROOT / "bench/out/qwen-room-round3"
PREVIOUS = ROOT / "bench/out/inkling-rooms/final"
PROMPT = ('Read this apartment floor plan. Return only JSON like '
          '{"rooms":[["b",120,230,350,410]]}. Each entry is [kind,x0,y0,x1,y1] on a '
          '0–1000 grid from the top-left. Box the full room interior or open-plan zone. '
          'Kinds: b bedroom or safe room, w bathroom, k kitchen, l living, d dining, '
          'a balcony, e entrance, u laundry, s storage, o office, x other. '
          'Skip common stairs, legends and voids.')
SKIP = re.compile(r'מסתור|מעלית|מדרגות|מעבר משותף|legend|elevator|stair|void', re.I)
NAMED_PROMPT = (PROMPT.replace('350,410','350,410,""').replace('[kind,x0,y0,x1,y1]', '[kind,x0,y0,x1,y1,name]')
                + ' Copy each printed name exactly, including Hebrew. Use an empty string when unreadable.')
UNIT_ID = re.compile(r'^(?:דיר[הי]|דייר[הי]?|apartment|apt\.?|unit)\s*\d+[a-zא-ת]?$',re.I)
AMBIGUOUS_SERVICE = {'שרות','שירות','חשרות','חשירות','חדרשרות','חדרשירות'}


def kind(item, key):
    return label_code(item['type'], item[key])


def normalized(text):
    return re.sub(r'[^\w]', '', text.casefold())


def link_rank(room,teacher_kind,anchor,nearby,distance,page):
    name, printed = normalized(room['label']), normalized(anchor['text'])
    exact = bool(name and printed and name==printed)
    if teacher_kind==anchor['kind']:
        return 0 if exact else 2
    if printed in AMBIGUOUS_SERVICE:
        return None
    a,b,c,d = room['box']
    if exact:
        return 1
    if nearby==1 and distance<.04 and (c-a)*(d-b)<.22*page['width']*page['height']:
        return 3
    return None


def merge_labels(page, rooms):
    anchors = [dict(item, kind=kind(item, 'text')) for item in page['labels'] if item['type']
               and not SKIP.search(item['text'])]
    rooms = [r for r in rooms if not SKIP.search(r['label']) and not UNIT_ID.fullmatch(r['label'].strip())
             and r['box'][2] > r['box'][0] and r['box'][3] > r['box'][1]]
    links = []
    kinds = [kind(room,'label') for room in rooms]
    for i, room in enumerate(rooms):
        a, b, c, d = room['box']
        contained = [(j,l) for j,l in enumerate(anchors) if a<=l['x']<=c and b<=l['y']<=d and l['kind']!='x']
        for j,anchor in contained:
            distance = ((anchor['x']-(a+c)/2)/(c-a))**2 + ((anchor['y']-(b+d)/2)/(d-b))**2
            rank = link_rank(room,kinds[i],anchor,len(contained),distance,page)
            if rank is not None:
                links.append((rank,distance,i,j))
    matches, used = {}, set()
    for _, _, i, j in sorted(links):
        if i not in matches and j not in used:
            matches[i] = anchors[j]
            used.add(j)
    targets = []
    for i, room in enumerate(rooms):
        a, b, c, d = room['box']
        anchor = matches.get(i)
        teacher_kind = kinds[i]
        targets.append(dict(box=[a, b, c, d], kind=anchor['kind'] if anchor else teacher_kind,
                            x=anchor['x'] if anchor else (a+c)/2, y=anchor['y'] if anchor else (b+d)/2,
                            provenance='inkling+pdf-text' if anchor else 'inkling', teacherKind=teacher_kind))
    return targets, anchors


def teacher_rows(path):
    return {row['id']:row for row in teacher_attempts(path)}


def teacher_attempts(path):
    if not path.is_file():
        return []
    raw = path.read_bytes()
    complete = raw if raw.endswith(b'\n') else raw.rpartition(b'\n')[0]
    return [json.loads(line) for line in complete.decode('utf-8').splitlines() if line.strip()]


def protected():
    gold = {p['sha'] for p in read(ROOT / 'bench/harvest/il/gold.json')}
    dev = read(PREVIOUS / 'dev.json')
    sites = {p['site'] for p in dev} | {'azorim.co.il', 'dimri.co.il', 'oron-group.co.il', 'tidhar.co.il'}
    return gold, {p['sha'] for p in dev}, sites


def assemble(manifest, checkpoint, split):
    gold, dev, held_sites = protected()
    rows = teacher_rows(checkpoint)
    result, seen = [], set()
    for page in read(manifest):
        if page['split'] != split:
            continue
        if (page['id'] in seen or page['sha'] in gold or (split == 'train' and
                (page['sha'] in dev or page['site'].removeprefix('www.') in held_sites)) or
                (split == 'dev' and (page['sha'] not in dev or page['site'] not in held_sites))):
            raise ValueError(f'Invalid split or duplicated page: {page["id"]}')
        seen.add(page['id'])
        taught = rows.get(page['id'])
        if not taught or taught['retry'] or not taught['accepted']:
            continue
        if taught['sha'] != page['sha'] or taught.get('split', split) != split:
            raise ValueError(f'Conflicting teacher provenance for {page["id"]}')
        rooms, anchors = merge_labels(page, taught['rooms'])
        if len(rooms) < 3 or len({r['kind'] for r in rooms}) < 2:
            continue
        result.append(dict(page, labels=rooms, anchors=anchors, teacherSeconds=taught['secs']))
    return result


def augment(page, copy, directory=None):
    seed = hashlib.sha256(f"{page['id']}:{copy}".encode()).digest()
    rng = random.Random(seed)
    width, height = page['width'], page['height']
    angle = math.radians(rng.uniform(-3, 3))
    scale = rng.uniform(.86, 1.02)
    cos, sin = math.cos(angle), math.sin(angle)
    mx, my = width/2, height/2
    tx, ty = rng.uniform(-.018,.018)*width, rng.uniform(-.018,.018)*height
    cx, cy = mx+tx, my+ty

    def point(x, y):
        dx, dy = (x-mx)*scale, (y-my)*scale
        return cx+cos*dx-sin*dy, cy+sin*dx+cos*dy

    def transform(label):
        a, b, c, d = label['box']
        xs, ys = zip(*(point(x,y) for x,y in ((a,b),(a,d),(c,b),(c,d))))
        x,y = point(label['x'], label['y'])
        if not (0 <= x <= width and 0 <= y <= height):
            return None
        box = [max(0,min(x)) for x in (xs,ys)] + [min(width,max(xs)),min(height,max(ys))]
        return dict(label, box=[round(v) for v in box], x=x, y=y)

    variant = f"{page['id']}-aug{copy}"
    path = (directory or WORK / 'augmented') / f'{variant}.jpg'
    if not path.is_file():
        with Image.open(ROOT / page['png']) as source:
            inverse = (cos/scale,sin/scale,mx-(cos*cx+sin*cy)/scale,
                       -sin/scale,cos/scale,my-(-sin*cx+cos*cy)/scale)
            image = source.convert('RGB').transform((width,height),Image.Transform.AFFINE,inverse,
                                                     Image.Resampling.BICUBIC,fillcolor=(248,248,245))
        if copy % 2 == 0:
            image = ImageEnhance.Contrast(image).enhance(rng.uniform(.68,.94))
            image = ImageEnhance.Color(image).enhance(rng.uniform(.6,1))
            image = ImageEnhance.Brightness(image).enhance(rng.uniform(.88,1.08))
            image = image.filter(ImageFilter.GaussianBlur(rng.uniform(.1,.7)))
        path.parent.mkdir(parents=True,exist_ok=True)
        temporary = path.with_suffix('.tmp')
        image.save(temporary,format='JPEG',quality=rng.randrange(55,90))
        temporary.replace(path)
    return dict(page, id=variant, parent=page['id'], png=path.relative_to(ROOT).as_posix(),
                labels=[label for item in page['labels'] if (label := transform(item))], anchors=[])


def counts(pages):
    result = {}
    for page in pages:
        row = result.setdefault(page['source'], Counter())
        row['pages'] += 1
        row['teacherBoxes'] += len(page['labels'])
        row['pdfTextMatches'] += sum(l['provenance']=='inkling+pdf-text' for l in page['labels'])
        row['kindCorrections'] += sum(l['teacherKind']!=l['kind'] for l in page['labels'])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest',type=Path)
    parser.add_argument('--checkpoint',type=Path,default=WORK/'teacher.jsonl')
    parser.add_argument('--split',choices=['train','dev'],default='train')
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--take',type=int)
    parser.add_argument('--augment',type=int,default=0)
    args = parser.parse_args()
    if args.split=='dev' and args.augment:
        parser.error('Augment training pages only')
    pages = assemble(args.manifest,args.checkpoint,args.split)[:args.take]
    if not pages or args.take and len(pages)!=args.take:
        raise RuntimeError(f'Only {len(pages)} accepted pages available')
    if args.augment:
        for page in pages:
            page['variants'] = [augment(page,copy) for copy in range(1,args.augment+1)]
    write(args.out,pages)
    print(json.dumps(dict(source=counts(pages),sites=Counter(p['site'] for p in pages),pages=len(pages),
                          augmentations=sum(len(p.get('variants',[])) for p in pages)),indent=2))


if __name__=='__main__':
    main()
