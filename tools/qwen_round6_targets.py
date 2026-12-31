"""Validate the cached Inkling/PDF names against round 3 and attach them to its targets."""
from collections import Counter
from time import perf_counter

from qwen_room_data import ROOT, WORK, read, write, teacher_rows
from qwen_round5_data import with_names


def main():
    started = perf_counter()
    runs = ROOT/'models/qwen-plan-runs'
    out = runs/'round6'
    raw = {p['id']:p for p in read(WORK/'queue.json')}
    replies = teacher_rows(WORK/'teacher.jsonl')
    holdout = read(ROOT/'bench/out/round6/holdout/pages.json')
    excluded = {p['sha'] for p in holdout+read(ROOT/'bench/harvest/il/gold.json')}
    dev = read(runs/'round3/dev.json')
    dev_sites = {p['site'] for p in dev}
    audit = {}
    for split in ('train','dev'):
        named = {p['id']:p for p in read(runs/'round5'/f'{split}.json')}
        originals = read(runs/'round3'/f'{split}.json')
        counts = Counter()
        for source in originals:
            assert source['sha'] not in excluded
            assert (source['site'] in dev_sites) == (split=='dev')
            rebuilt = with_names(source,raw[source['id']],replies[source['id']],split)
            assert [r['name'] for r in rebuilt['labels']] == [r['name'] for r in named[source['id']]['labels']]
            for page in [source,*source.get('variants',[])]:
                saved = named[page['id']]
                assert all(page[key] == saved[key] for key in ('id','sha','site','width','height','png'))
                page['readNames'] = True
                for label, cached in zip(page['labels'],saved['labels'],strict=True):
                    assert label['kind']==cached['kind'] and label['box']==cached['box']
                    label.update(name=cached['name'],nameSource=cached['nameSource'])
                    if page is source:
                        counts[cached['nameSource']] += 1
        write(out/f'{split}.json',originals)
        audit[split] = dict(pages=len(originals),rooms=sum(counts.values()),nameSources=counts)
    audit['seconds'] = perf_counter()-started
    write(out/'name-audit.json',audit)
    print(audit)


if __name__ == '__main__':
    main()
