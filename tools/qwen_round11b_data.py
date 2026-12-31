"""Build the shared named training corpus and freeze every protected split."""

import hashlib
from collections import Counter

from tokenizers import Tokenizer

from qwen_plan_data import ROOT, read, write
from qwen_room_data import augment
from qwen_room_train import compact_target, verify_train_pages
from qwen_round7_targets import build_labels
from qwen_round9_targets import SPLITS as PREVIOUS, fingerprints, label_summary, pixel_hash, sha256


OUT = ROOT / 'bench/out/round11b'
RUN = ROOT / 'models/qwen-plan-runs/round11b'
SPLITS = {**PREVIOUS, 'fresh': OUT.parent / 'round10/fresh/pages.json'}
CAP = 3072
SIZES = ('0.8B', '2B')


def base(size):
    return ROOT / f'models/hf/Qwen/Qwen3.5-{size}'


def protected_fingerprints():
    refs = fingerprints()
    fresh = SPLITS['fresh'].parent
    frozen = read(fresh / 'freeze.json')
    if sha256(fresh / 'SHA256SUMS') != frozen['manifestSHA256']:
        raise ValueError('Fresh-60 checksum manifest changed')
    for line in (fresh / 'SHA256SUMS').read_text(encoding='utf-8').splitlines():
        digest, name = line.split('  ', 1)
        if sha256(fresh / name) != digest:
            raise ValueError(f'Fresh-60 checksum changed for {name}')
    refs['fresh'] = dict(manifest=sha256(SPLITS['fresh']), pages=[
        dict(id=p['id'], image=sha256(ROOT / p['png']), pixels=pixel_hash(ROOT / p['png'], p))
        for p in read(SPLITS['fresh'])])
    if refs['fresh']['manifest'] != frozen['pagesSHA256'] or len(refs['fresh']['pages']) != 60:
        raise ValueError('Fresh-60 page manifest changed')
    prior = read(OUT.parent / 'round9/reference-fingerprints.json')
    if any(refs[k] != prior[k] for k in PREVIOUS):
        raise ValueError('Round-9 protected split changed')
    return refs


def audit_overlap(pages, refs):
    gold = read(ROOT / 'bench/harvest/il/gold.json')
    split_pages = {k: gold if k == 'gold15' else read(p) for k, p in SPLITS.items()}
    documents = {k: {p['sha'] for p in rows} for k, rows in split_pages.items()}
    documents['gold15'].add(sha256(ROOT / 'models/test/user_plan.jpg'))
    keys = {k: {(p['sha'], p['page']) for p in rows} for k, rows in split_pages.items()}
    renders = {k: {p['image'] for p in v['pages']} for k, v in refs.items()}
    pixels = {k: {p['pixels'] for p in v['pages']} for k, v in refs.items()}
    sites = {k: {p['site'].casefold().removeprefix('www.') for p in rows}
             for k, rows in split_pages.items()}
    seen, images, sources = set(), {}, {}
    overlap = {k: dict(documents=0, pages=0, image=0, pixels=0, sitePages=0) for k in refs}
    for page in pages:
        source = ROOT / page['path']
        if source not in sources:
            sources[source] = sha256(source)
        digest = sources[source]
        loc = digest, page['page']
        if digest != page['sha'] or loc in seen:
            raise ValueError(f'Training source mismatch or duplicate page: {page["id"]}')
        seen.add(loc)
        for name, stats in overlap.items():
            stats['documents'] += digest in documents[name]
            stats['pages'] += loc in keys[name]
            stats['sitePages'] += page['site'].casefold().removeprefix('www.') in sites[name]
        for row in [page, *page['variants']]:
            path = ROOT / row['png']
            image, rgb = sha256(path), pixel_hash(path, row)
            images[row['id']] = dict(path=row['png'], sha256=image)
            for name, stats in overlap.items():
                stats['image'] += image in renders[name]
                stats['pixels'] += rgb in pixels[name]
    if any(any(v[k] for k in ('documents', 'pages', 'image', 'pixels')) for v in overlap.values()):
        raise ValueError(f'Protected overlap: {overlap}')
    if overlap['fresh']['sitePages']:
        raise ValueError('Fresh-60 sites overlap training')
    return dict(uniqueDocuments=len({k[0] for k in seen}), sourceFiles=len(sources),
                uniqueDocumentPages=len(seen), images=len(images), splits=overlap), images


def targets(pages):
    all_pages = [entry for p in pages for entry in (p, *p['variants'])]
    answers = [compact_target(p) + '<|im_end|>' for p in all_pages]
    result = {}
    for size in SIZES:
        tokenizer = Tokenizer.from_file(str(base(size) / 'tokenizer.json'))
        lengths = [len(t.ids) for t in tokenizer.encode_batch(answers, add_special_tokens=False)]
        longest = max(range(len(lengths)), key=lengths.__getitem__)
        if lengths[longest] > CAP:
            raise ValueError(f'Target exceeds {CAP} tokens on {all_pages[longest]["id"]}')
        result[size] = dict(targets=len(lengths), maxTokens=lengths[longest], page=all_pages[longest]['id'],
                            cap=CAP, truncated=0)
    return result


def build():
    old_path = RUN.parent / 'round9/train.json'
    old = read(old_path)
    new_dir = OUT.with_name('round11')
    queue_path, terra_path = new_dir / 'queue.json', new_dir / 'terra-train/results.json'
    queue, terra = read(queue_path), read(terra_path)
    if len(old) != 1045 or len(queue) != 379 or [p['id'] for p in queue] != [r['id'] for r in terra]:
        raise ValueError('Training inputs differ from the expected manifests')
    r7 = [dict(p, round=7) for p in old[:636]]
    r8 = [dict(p, round=8) for p in old[636:] if p['labels']]
    excluded8 = [p['id'] for p in old[636:] if not p['labels']]
    r11, excluded11, filters = [], [], Counter()
    for raw, row in zip(queue, terra, strict=True):
        if not row['rooms']:
            excluded11.append(dict(id=raw['id'], rooms=row['rooms'], error=row['error'], sheetType=raw['sheetType']))
            continue
        labels, anchors = build_labels(raw, raw, row, filters)
        r11.append(dict(raw, labels=labels, anchors=anchors, teacherSeconds=row['secs'], readNames=True, round=11))
    if tuple(map(len, (r7, r8, r11))) != (636, 406, 377):
        raise ValueError('Unexpected round-7, round-8 or round-11 counts')
    refs = protected_fingerprints()
    pages = r7 + r8 + r11
    for page in pages:
        old_variants = page.pop('variants', [])
        variants = [augment(page, n, OUT / 'augmented') for n in (1, 2)]
        for regenerated, previous in zip(variants, old_variants):
            if regenerated['labels'] != previous['labels']:
                raise ValueError(f'Round-9 augmentation labels changed for {regenerated["id"]}')
        page['variants'] = variants
    verify_train_pages(pages)
    overlap, images = audit_overlap(pages, refs)
    audit = dict(total=label_summary(pages), byRound={n: label_summary(group) for n, group in
                 ((7, r7), (8, r8), (11, r11))},
                 byCountry=Counter(p['country'] for p in pages), bySite=Counter(p['site'] for p in pages),
                 bySource=Counter(p['source'] for p in pages), byOrigin=Counter(p.get('origin', 'round7') for p in pages),
                 round11SheetTypes=Counter(p['sheetType'] for p in r11),
                 round11SourceSites=Counter(p.get('sourceSite', p['site']) for p in r11),
                 allSheetTypes=Counter(p.get('sheetType', 'unclassified') for p in pages),
                 excluded8=excluded8, excluded11=excluded11, roomFilters=filters, variants=2*len(pages),
                 overlap=overlap, answers=targets(pages),
                 inputs={p.relative_to(ROOT).as_posix(): sha256(p) for p in (old_path, queue_path, terra_path)})
    write(RUN / 'train.json', pages)
    write(OUT / 'protected-fingerprints.json', refs)
    write(OUT / 'training-fingerprints.json', dict(manifest=sha256(RUN / 'train.json'), images=images))
    write(OUT / 'data-audit.json', audit)
    print(f'{len(pages)} pages, {audit["variants"]} variants, cap check {audit["answers"]}; {overlap}', flush=True)


def verify_current():
    if protected_fingerprints() != read(OUT / 'protected-fingerprints.json'):
        raise ValueError('Protected split fingerprints changed')
    frozen = read(OUT / 'training-fingerprints.json')
    if sha256(RUN / 'train.json') != frozen['manifest']:
        raise ValueError('Training manifest changed')
    for image in frozen['images'].values():
        if sha256(ROOT / image['path']) != image['sha256']:
            raise ValueError(f'Training image changed: {image["path"]}')


if __name__ == '__main__':
    build()
