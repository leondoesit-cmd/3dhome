"""Build named Terra targets and quantify one-to-one agreement before and after PDF overrides."""
import hashlib
import shutil
from collections import Counter

from qwen_room_data import WORK, ROOT, SKIP, UNIT_ID, augment, merge_labels, read, write
from qwen_room_eval import iou, matching

RUN = ROOT / 'models/qwen-plan-runs/round7'
OUT = ROOT / 'bench/out/round7'


def build_labels(page, raw, row, counts):
    rooms = []
    for room in row['rooms']:
        label = room['name'] or ''
        counts['rawRooms'] += 1
        if SKIP.search(label) or UNIT_ID.fullmatch(label.strip()):
            counts['ignoredLabels'] += 1
            continue
        box = [max(0, min(value, limit)) for value, limit in
               zip(room['box'], [page['width'], page['height']] * 2, strict=True)]
        counts['clipped'] += box != room['box']
        if box[0] >= box[2] or box[1] >= box[3]:
            counts['degenerate'] += 1
            continue
        rooms.append(dict(room, label=label, box=box))
    targets, anchors = merge_labels(raw, rooms)
    printed = {(a['kind'], a['x'], a['y']): a['text'] for a in anchors}
    for room, target in zip(rooms, targets, strict=True):
        pdf = target['provenance'] == 'inkling+pdf-text'
        name = printed[target['kind'], target['x'], target['y']] if pdf else room['label']
        counts['pdfMatches'] += pdf
        counts['kindChanged'] += target['teacherKind'] != target['kind']
        counts['nameChanged'] += name != room['label']
        target.update(name=name if name.strip() else '', nameSource=('pdf-text' if pdf else 'terra')
                      if name.strip() else 'missing', provenance='terra+pdf-text' if pdf else 'terra')
    return targets, anchors


def main():
    old = RUN.parent / 'round6'
    pages = read(old / 'train.json')
    terra = read(OUT / 'terra-train/results.json')
    assert [p['id'] for p in pages] == [r['id'] for r in terra] and len(pages) == 636
    raw = {p['id']: p for p in read(WORK / 'queue.json')}
    excluded = {p['sha'] for path in (old / 'dev.json', ROOT / 'bench/harvest/il/gold.json',
                                      ROOT / 'bench/out/round6/holdout/pages.json') for p in read(path)}
    counts, sources, fallback, per_page = Counter(), Counter(), [], []
    for page, row in zip(pages, terra, strict=True):
        assert page['sha'] not in excluded and page['readNames']
        old_variants = page.pop('variants')
        if row['rooms'] is None:
            fallback.append(dict(id=page['id'], error=row['error']))
        else:
            old_labels = page['labels']
            labels, anchors = build_labels(page, raw[page['id']], row, counts)
            entry = dict(id=page['id'], terra=len(labels), inkling=len(old_labels))
            for key in ('teacherKind', 'kind'):
                entry[key] = matching(labels, old_labels,
                                      lambda a, b: a[key] == b[key] and iou(a['box'], b['box']) >= .5)
            per_page.append(entry)
            page.update(labels=labels, anchors=anchors, teacherSeconds=row['secs'])
        sources.update(l['nameSource'] for l in page['labels'])
        variants = [augment(page, i) for i in (1, 2)]
        assert [v['png'] for v in variants] == [v['png'] for v in old_variants]
        page['variants'] = variants
    write(RUN / 'train.json', pages)
    shutil.copyfile(old / 'dev.json', RUN / 'dev.json')
    assert (old / 'dev.json').read_bytes() == (RUN / 'dev.json').read_bytes()
    audit = dict(pages=len(pages), variants=sum(len(p['variants']) for p in pages), failed=fallback,
                 counts=counts, names=sources, emptyPages=[p['id'] for p in pages if not p['labels']],
                 agreement={k: sum(r[k] for r in per_page) for k in ('terra','inkling','teacherKind','kind')},
                 devSHA256=hashlib.sha256((RUN / 'dev.json').read_bytes()).hexdigest())
    write(OUT / 'label-audit.json', audit)
    write(OUT / 'agreement-pages.json', per_page)
    print(audit)


if __name__ == '__main__':
    main()
