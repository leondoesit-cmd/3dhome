"""Build the merged named targets and independently check protected split hashes."""
import hashlib
from collections import Counter, defaultdict
from PIL import Image

from qwen_plan_data import ROOT, read, write
from qwen_room_data import augment
from qwen_round7_targets import build_labels

RUN = ROOT / 'models/qwen-plan-runs/round9'
OUT = ROOT / 'bench/out/round9'
R7 = OUT.with_name('round7')
R8 = OUT.with_name('round8')
SPLITS = {
    'dev': RUN.with_name('round7') / 'dev.json',
    'gold15': R7 / 'gold15/pages.json',
    'holdout': R7 / 'holdout/pages.json',
}


def sha256(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def pixel_hash(path, page):
    with Image.open(path) as img:
        if img.size != (page['width'], page['height']):
            raise ValueError(f'Image size mismatch: {path}')
        rgb = img.convert('RGB')
        return hashlib.sha256(f'{rgb.width}x{rgb.height}:'.encode() + rgb.tobytes()).hexdigest()


def fingerprints():
    current = {
        key: dict(manifest=sha256(path), pages=[
            dict(id=p['id'], image=sha256(ROOT / p['png']), pixels=pixel_hash(ROOT / p['png'], p))
            for p in read(path)
        ]) for key, path in SPLITS.items()
    }
    prior = read(R7 / 'reference-fingerprints.json')
    for key, actual in current.items():
        if actual['manifest'] != prior[key]['manifestSHA256'] or len(actual['pages']) != prior[key]['pages']:
            raise ValueError(f'Reference manifest differs from round 7: {key}')
    return current


def verify_current():
    expected = read(OUT / 'reference-fingerprints.json')
    if fingerprints() != expected:
        raise ValueError('Dev, gold or holdout changed since target construction')
    return expected


def verify_training(pages, references):
    protected = [p for split in ['dev', 'holdout'] for p in read(SPLITS[split])]
    protected += read(ROOT / 'bench/harvest/il/gold.json')
    protected_docs = {p['sha'] for p in protected}
    protected_docs.add(sha256(ROOT / 'models/test/user_plan.jpg'))
    protected_pages = {(p['sha'], p['page']) for p in protected}
    protected_images = {p['image'] for split in references.values() for p in split['pages']}
    protected_pixels = {p['pixels'] for split in references.values() for p in split['pages']}
    source_hashes, image_hashes, keys, ids = {}, {}, set(), set()
    for page in pages:
        source = ROOT / page['path']
        if source not in source_hashes:
            source_hashes[source] = sha256(source)
        digest = source_hashes[source]
        key = (digest, page['page'])
        if digest != page['sha'] or digest in protected_docs or key in protected_pages or key in keys:
            raise ValueError(f'Invalid source hash, protected source, or duplicate page: {page["id"]}')
        keys.add(key)
        for image in [page, *page['variants']]:
            path = ROOT / image['png']
            tagged = image['id']
            binary, pixels = sha256(path), pixel_hash(path, image)
            if tagged in ids or binary in protected_images or pixels in protected_pixels:
                raise ValueError(f'Duplicate ID or protected image: {tagged}')
            ids.add(tagged)
            image_hashes[tagged] = dict(image=binary, pixels=pixels)
    return dict(sourceFiles=len(source_hashes), documents=len({key[0] for key in keys}),
                uniqueDocumentPages=len(keys), images=len(image_hashes), documentOverlap=0,
                pageOverlap=0, imageOverlap=0)


def label_summary(pages):
    names = Counter(label['nameSource'] for page in pages for label in page['labels'])
    rooms = [len(p['labels']) for p in pages]
    return dict(pages=len(pages), rooms=sum(rooms), roomsPerPage=sum(rooms) / len(pages) if pages else 0,
                names=dict(names), named=sum(n for s, n in names.items() if s != 'missing'),
                minRooms=min(rooms, default=0), maxRooms=max(rooms, default=0),
                emptyPages=[p['id'] for p in pages if not p['labels']])


def site_overlap(pages):
    gold_sites = {p['id']: p['site'] for p in read(ROOT / 'bench/harvest/il/gold.json')}
    references = {
        'gold15': {gold_sites[p['id']] for p in read(SPLITS['gold15']) if p['id'] in gold_sites},
        'dev': {p['site'] for p in read(SPLITS['dev'])},
        'holdout': {p['site'] for p in read(SPLITS['holdout'])},
    }
    return {split: {origin: dict(Counter(p['site'] for p in pages
                                         if p['origin'] == origin and p['site'] in sites))
                    for origin in sorted({p['origin'] for p in pages})}
            for split, sites in references.items()}


def build():
    old = read(RUN.with_name('round7') / 'train.json')
    queue = read(R8 / 'queue.json')
    terra = read(R8 / 'terra-train/results.json')
    if len(old) != 636 or len(queue) != 409 or [p['id'] for p in queue] != [r['id'] for r in terra]:
        raise ValueError('Round 7 and round 8 inputs differ from the expected splits')
    references = fingerprints()
    if sorted(len(s['pages']) for s in references.values()) != [15, 27, 48]:
        raise ValueError('Unexpected reference split sizes')
    if (OUT / 'reference-fingerprints.json').exists():
        verify_current()
    new, failed = [], []
    counts = Counter()
    for raw, row in zip(queue, terra, strict=True):
        if row['rooms'] is None:
            failed.append(dict(id=raw['id'], country=raw['country'], site=raw['site'], error=row['error']))
            continue
        labels, anchors = build_labels(raw, raw, row, counts)
        new.append(dict(raw, labels=labels, anchors=anchors, teacherSeconds=row['secs'], readNames=True))
    pages = [dict(p, country='IL') for p in old] + new
    country_groups = defaultdict(list)
    site_groups = defaultdict(Counter)
    for page in pages:
        country = page['country']
        country_groups[country].append(page)
        site_groups[country][page['site']] += 1
        old_variants = page.pop('variants', None)
        directory = None if old_variants else OUT / 'augmented'
        page['variants'] = [augment(page, i, directory) for i in (1, 2)]
        if old_variants and any(v['labels'] != w['labels'] or v['png'] != w['png']
                                for v, w in zip(page['variants'], old_variants, strict=True)):
            raise ValueError(f'Round 7 target changed during regeneration: {page["id"]}')
    check = verify_training(pages, references)
    inputs = [RUN.with_name('round7') / 'train.json', R8 / 'queue.json', R8 / 'terra-train/results.json']
    audit = dict(total=label_summary(pages), round7=label_summary(old), round8=label_summary(new),
                 failed=failed, round8RoomFilters=counts, variants=2*len(pages),
                 byCountry={k: label_summary(v) for k, v in sorted(country_groups.items())},
                 bySite={k: dict(v.most_common()) for k, v in sorted(site_groups.items())}, overlap=check,
                 round8SiteOverlap=site_overlap(new),
                 inputs={p.relative_to(ROOT).as_posix(): sha256(p) for p in inputs})
    write(OUT / 'reference-fingerprints.json', references)
    write(OUT / 'label-audit.json', audit)
    write(RUN / 'train.json', pages)
    print(f'Prepared {len(pages)} pages, {len(new)} from round 8, with {audit["variants"]} variants. {check}')


if __name__ == '__main__':
    build()
