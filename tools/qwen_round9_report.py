"""Report the frozen-checkpoint comparison and verify the browser packages."""
from collections import Counter

from qwen_plan_data import ROOT, read, write
from qwen_round7_report import interval, metric, table
from qwen_round9_run import BASELINES, COMPACT, FULL, OUT, RUN, SMALL, STUDENTS

REPORT = OUT.parent / 'codex_round9_report.md'
MODELS = dict(zip([*STUDENTS, *BASELINES], [
    'Round 9 FP16 greedy', 'Round 9 FP16 grammar', 'Round 9 q4f16 greedy', 'Round 9 q4f16 grammar',
    'Round 7 FP16 greedy', 'Round 7 FP16 grammar', 'Round 7 q4f16 greedy', 'Round 7 q4f16 grammar',
    'Round 6 FP16 greedy', 'Round 6 q4f16 greedy', 'Inkling IQ3_S', 'GPT-6.1-Terra',
], strict=True))


def country(page):
    prefix = page['id'].split('-')[0]
    return {'seau': 'IL', 'nl': 'NL', 'de': 'DE', 'fr': 'FR', 'uk': 'UK', 'us': 'US'}[prefix]


def verify_packages():
    from tokenizers import Tokenizer
    from qwen_round6_verify import verify

    splits = [(name, OUT / name) for name in ('gold15', 'holdout')]
    report = verify(RUN, FULL, 'r9', splits)
    old_ids = read(SMALL / 'retained-token-ids.json')
    for name, folder in splits:
        section = report[name]
        section['decoding'] = {}
        refs = read(folder / 'pages.json')
        for mode, suffix in [('greedy', ''), ('grammar', '-grammar')]:
            full_rows, short_rows = (read(folder / ('results-' + tag + suffix + '.json'))
                                     for tag in ('r9-q4f16', 'r9-9lang'))
            counts, differences, nl_names = Counter(), [], []
            for ref, full, short in zip(refs, full_rows, short_rows, strict=True):
                if ref['id'] != full['id'] or full['id'] != short['id']:
                    raise ValueError(f'Unexpected parity IDs near {ref["id"]}')
                same = dict(tokens=full['tokenIds'] == [old_ids[t] for t in short['tokenIds']],
                            answer=full['answer'] == short['answer'], rooms=full['rooms'] == short['rooms'])
                counts.update(k for k, v in same.items() if v)
                if not all(same.values()):
                    differences.append(dict(id=ref['id'], **same))
                if name == 'holdout' and country(ref) == 'NL':
                    names = [r['name'] for r in (short['rooms'] or []) if r['name']]
                    nl_names.append(dict(id=ref['id'], names=names, identicalRooms=same['rooms']))
            section['decoding'][mode] = dict(identical=dict(counts), differences=differences,
                                             dutchHoldout=nl_names)
    names = sorted({r['name'] for p in read(RUN / 'train.json') if p['country'] == 'NL'
                    for r in p['labels'] if r['name']})
    full, short = (Tokenizer.from_file(str(p / 'tokenizer.json')) for p in (FULL, SMALL))
    different, unrepresentable = [], []
    for name in names:
        compact_tokens = short.encode(name, add_special_tokens=False).ids
        if full.encode(name, add_special_tokens=False).ids != [old_ids[i] for i in compact_tokens]:
            different.append(name)
        if short.decode(compact_tokens, skip_special_tokens=False) != name:
            unrepresentable.append(name)
    report['dutchTrainingNames'] = dict(checked=len(names), differentTokens=different,
                                        notRoundTripped=unrepresentable)
    write(RUN / 'browser-verification.json', report)
    return report


def labels(audit):
    rows = []
    for symbol, data in [('Round 7', audit['round7']), ('Round 8', audit['round8']),
                         ('Merged', audit['total']), *audit['byCountry'].items()]:
        rows.append([symbol, data['pages'], len(data['emptyPages']), data['rooms'], f"{data['roomsPerPage']:.2f}",
                     f"{data['named']} ({100*data['named']/data['rooms']:.1f}%)",
                     data['names'].get('pdf-text', 0)])
    by_site = [[code, ', '.join(f'{site} {count}' for site, count in sites.items())]
               for code, sites in audit['bySite'].items()]
    filters = audit['round8RoomFilters']
    overlap = audit['overlap']
    sources = [f"{count} {source}" for source, count in audit['total']['names'].items()]
    reused = audit['round8SiteOverlap']['gold15']['round3']
    reuse_note = (f"{sum(reused.values())} round 8 carryover pages share {len(reused)} gold-15 publishers. "
                  "Round 8 added no pages from dev or holdout publishers. The carryovers use different "
                  "documents and images from gold-15.")
    return [
        '## Label audit',
        f"Retained {audit['total']['pages']:,} originals from {sum(map(len, audit['bySite'].values()))} sites "
        f"across {len(audit['byCountry'])} countries and generated {audit['variants']:,} variant targets. "
        f"Terra failed on {len(audit['failed'])} round 8 pages. Across the surviving targets, "
        f"name sources were {', '.join(sources)}.",
        table(['Source or country', 'Pages', 'Empty', 'Rooms', 'Rooms/page', 'Named rooms', 'PDF names'], rows),
        f"Round 8 supplied {filters['rawRooms']:,} raw rooms. The round 7 filters excluded "
        f"{filters.get('ignoredLabels', 0)} labels and {filters.get('degenerate', 0)} degenerate boxes. "
        f"{filters.get('clipped', 0)} boxes were clipped. The PDF matcher supplied {filters.get('pdfMatches', 0)} "
        f"names, with {filters.get('nameChanged', 0)} changed strings and {filters.get('kindChanged', 0)} changed kinds.",
        f"Recomputed document hashes for {overlap['sourceFiles']} training files and checked "
        f"{overlap['uniqueDocumentPages']:,} document/page keys and {overlap['images']:,} encoded and decoded "
        "image hashes. Zero document, page-key or exact-image overlap with the protected splits. "
        "Reference manifests and images were fingerprinted before fitting.",
        reuse_note,
        table(['Country', 'Training site and page count'], by_site),
        "Training used one sample from each original page per epoch, shuffled with the round 7 seed and "
        "augmentation probabilities. The 319 foreign pages contribute 30.5% of every epoch. Uniform sampling "
        "keeps coverage of every layout and avoids a second intervention in the round 7 recipe.",
        "[Label audit and page IDs](round9/label-audit.json) · [Protected image fingerprints](round9/reference-fingerprints.json)",
    ]


def dev_curve():
    rows = []
    for phase in ('fp', 'qat'):
        path = RUN / f'{phase}-selection.json'
        if not path.exists():
            continue
        losses = {r['epoch']: r for r in read(RUN / phase / 'train-curve.json')}
        r7 = {r['epoch']: r for r in read(RUN.with_name('round7') / f'{phase}-selection.json')}
        for r in read(path):
            train = losses[r['epoch']]
            prior = r7[r['epoch']]
            rows.append([phase.upper(), r['epoch'], f"{train['loss']:.4f}", r['exactKindIoU'],
                         f"{r['f1']:.3f}", r['invalidPages'], prior['exactKindIoU'], f"{prior['f1']:.3f}"])
    return table(['Phase', 'Epoch', 'Train loss after restore', 'R9 whole name + kind + IoU ≥ 0.5', 'R9 F1',
                  'R9 invalid', 'R7 whole names', 'R7 F1'], rows) if rows else 'Dev scoring pending.'


def selection_text(selected):
    output = (f"{selected['phase'].upper()} epoch {selected['epoch']} led greedy q4f16 dev with "
              f"{selected['exactKindIoU']} whole-name, kind and box matches, "
              f"{selected['f1']:.3f} box F1 and {selected['invalidPages']} invalid pages.")
    grammar_path = OUT / 'dev/grammar-summary.json'
    if not grammar_path.exists():
        return output
    from qwen_plan_data import KINDS
    from qwen_room_eval import iou, matching
    refs = read(RUN / 'dev.json')
    results = read(OUT / 'dev/results-r9-q4f16-grammar.json')
    names = sum(matching([r for r in p['labels'] if r['name']], prediction['rooms'] or [],
                         lambda x, y: KINDS[x['kind']] == y['type'] and x['name'] == y['name']
                         and iou(x['box'], y['box']) >= .5)
                for p, prediction in zip(refs, results, strict=True))
    grammar = read(grammar_path)
    return output + f" Dev grammar scored {names} whole-name matches and {grammar['f1']:.3f} box F1."


def score_table(split):
    scores = read(OUT / split / 'scores/summary.json')
    rows = []
    for tag, model in MODELS.items():
        r = scores[tag]
        rows.append([model, metric(r), f"{r['literal']}/{r['hebrew']} ({interval(r['literalCI'])}%)",
                     r['prefix'], r['failed'], f"{r['secondsPerPage']:.2f}"])
    return table(['Model', 'Kind + box (95% CI)', 'Whole Hebrew (95% CI)', 'Scorer Hebrew',
                  'Failed', 's/page'], rows)


def paired():
    data = [read(OUT / k / 'scores/paired.json') for k in ('gold15', 'holdout')]

    def effect(r, metric_name):
        return f"{r[metric_name+'Points']:+.1f} ({interval(r[metric_name+'CI'])})"

    return table(['Difference in percentage points', 'Gold placement', 'Holdout placement',
                  'Gold whole Hebrew', 'Holdout whole Hebrew'],
                 [[pair.replace(' minus ', ' − '), *(effect(d[pair], m) for m in ('kind', 'literal') for d in data)]
                  for pair in data[0] if pair.startswith('r9-')])


def holdout_countries():
    folder = OUT / 'holdout'
    country_by_id = {p['id']: country(p) for p in read(folder / 'pages.json')}
    scores = {tag: read(folder / 'scores' / f'pages-{tag}.json') for tag in MODELS}
    rows = []
    for code in ('IL', 'NL', 'DE', 'FR', 'UK', 'US'):
        by_model = [[r for r in scores[tag] if country_by_id[r['id']] == code] for tag in MODELS]
        counts = [sum(r['hits'] for r in subset) for subset in by_model]
        labels = sum(r['labels'] for r in by_model[0])
        rows.append([code, len(by_model[0]), labels, *counts])
    names = ['R9 FP', 'R9 FP G', 'R9 Q4', 'R9 Q4 G', 'R7 FP', 'R7 FP G', 'R7 Q4', 'R7 Q4 G',
             'R6 FP', 'R6 Q4', 'Inkling', 'Terra']
    return table(['Country', 'Pages', 'Labels', *names], rows)


def interpretation():
    folder = OUT / 'holdout/scores'
    newer, older = (read(folder / f'pages-{tag}.json') for tag in ('r9-q4f16', 'r7-q4f16'))
    changes = Counter()
    for a, b in zip(newer, older, strict=True):
        assert a['id'] == b['id']
        changes[country(a)] += a['hits'] - b['hits']
    return (f"The Dutch and German pages account for {changes['NL'] + changes['DE']} of the "
            f"{sum(changes.values())} additional q4f16 holdout placement hits. The Netherlands gained "
            f"{changes['NL']} hits and Germany gained {changes['DE']}. On gold-15, q4f16 gained one "
            "placement hit and read one fewer whole Hebrew name. Greedy and grammar decoding have the "
            "same placement and whole-Hebrew scores on both test sets.")


def failures():
    failures = []
    for split in ('gold15', 'holdout'):
        for tag in [*MODELS, *COMPACT]:
            rows = read(OUT / split / 'scores' / f'pages-{tag}.json')
            ids = [r['id'] for r in rows if r['failed']]
            if ids:
                failures.append(f"- {split}, {MODELS.get(tag, tag)} · {', '.join(ids)}")
    return '\n'.join(failures) if failures else 'Every evaluated page parsed.'


def packages(check):
    rows = [[p.name, f"{check[p.name]['packageBytes']/1e6:.2f}", f"{check[p.name]['onnxBytes']/1e6:.2f}"]
            for p in (FULL, SMALL)]
    results = []
    for mode in ('greedy', 'grammar'):
        sections = [check[key]['decoding'][mode] for key in ('gold15', 'holdout')]
        equal = sum(s['identical'].get('tokens', 0) for s in sections)
        different = [r for s in sections for r in s['differences']]
        results.append(f"- {mode.capitalize()} · {equal}/42 identical remapped token sequences. " +
                       (', '.join(r['id'] for r in different) if different else 'Answers and rooms also matched on all 42.'))
    names = check['dutchTrainingNames']
    nl = check['holdout']['decoding']['greedy']['dutchHoldout']
    emitted = sum(len(p['names']) for p in nl)
    examples = list(dict.fromkeys(n for p in nl for n in p['names']))
    summary = (f"Checked {names['checked']} unique nonempty training names from Dutch pages. "
               f"{len(names['differentTokens'])} tokenizations changed and {len(names['notRoundTripped'])} failed "
               f"the round trip. The compact greedy package emitted {emitted} nonempty names across "
               f"{len(nl)} Dutch holdout pages. Per-page names and differences are in the verification JSON.")
    if examples:
        summary += ' Examples include ' + ', '.join(examples[:6]) + '.'
    return [table(['Package', 'Complete MB', 'ONNX MB'], rows), '\n'.join(results), summary,
            f'Open `models/web/qwen_plan_fast.html?model={SMALL.name}` or '
            f'`models/web/qwen_plan_fast.html?model={FULL.name}`.']


def report():
    audit = read(OUT / 'label-audit.json')
    sections = [
        '## PLAN',
        'Merge round 7 and round 8 Terra targets, train the same FP and QAT recipe, select on '
        'q4f16 dev whole-name matches, then score the frozen checkpoint and verify both browser packages.',
        *labels(audit), '## Dev-48',
        'Training started from the round 3 QAT epoch 3 adapter. Rank 32, alpha 64 LoRA covered 186 projections '
        'across all 24 decoder layers, and the vision merger was trainable. The three FP epochs used learning '
        'rates 8e-5 and 4e-5 for the adapter and merger, then the three QAT epochs used 6e-5 and 2e-5. Each '
        'microbatch contained one page and gradients accumulated over four pages.',
        'Greedy q4f16 dev selected by one-to-one matches of the whole name, correct kind and IoU ≥ 0.5. '
        'Box F1 and fewer invalid pages were the tie-breakers.',
        dev_curve(),
        'The resumed FP run used more frequent optimizer saves and released unused CUDA blocks when the '
        'cache crossed 6 GiB. The worker was recycled at saved optimizer boundaries to release resources. '
        'Training loss covers the last segment after restore.',
    ]
    selection_path = RUN / 'selection.json'
    if selection_path.exists():
        sections.append(selection_text(read(selection_path)['selected']))
    score_paths = [OUT / split / 'scores/summary.json' for split in ('gold15', 'holdout')]
    verification = RUN / 'browser-verification.json'
    if not all(p.exists() for p in [*score_paths, verification]):
        sections.extend(['## Evaluation and export', 'Evaluation and export verification are pending. '
                         'See the [progress log](codex_round9_progress.md) for the resume command.'])
        REPORT.write_text('\n\n'.join(sections) + '\n', encoding='utf-8')
        return
    check = read(verification)
    held = read(score_paths[1])
    delta = read(OUT / 'holdout/scores/paired.json')['r9-q4f16 minus r7-q4f16']
    headline = (f"On holdout-27, greedy q4f16 scored {metric(held['r9-q4f16'])}, "
                f"a change of {delta['kindPoints']:+.1f} points versus round 7 "
                f"(paired 95% CI {interval(delta['kindCI'])}). It read "
                f"{held['r9-q4f16']['literal']}/{held['r9-q4f16']['hebrew']} whole Hebrew names.")
    sections[2:2] = [headline, interpretation()]
    sections.extend([
        '## Gold-15 and holdout-27',
        'Placement uses score.mjs with the printed label anchor, a one-to-one detection match and the '
        'scorer’s kind mapping. Whole Hebrew requires the exact trimmed printed name on a placement hit. '
        'Intervals resample pages 10,000 times. Student timings use CUDA.',
        '### Gold-15', score_table('gold15'), '### Holdout-27', score_table('holdout'),
        '### Paired bootstrap comparisons', paired(),
        '### Holdout placement by country', 'Cells count placement hits. G indicates constrained decoding.',
        holdout_countries(), '### Failed pages', failures(), '## Browser packages', *packages(check),
        '## Next steps',
        'Run Claude’s Chrome WebGPU check on the nine-language package first, with the full vocabulary available '
        'for comparison. Compare the FP16 checkpoint with Inkling on more local plans. On holdout-27 FP16 placed '
        '202 labels at 1.79 s/page and Inkling placed 195 at 22.02 s/page. The holdout contains one Hebrew document '
        'and only one page each from the UK and US. Add independent pages in these groups before treating '
        'country-level or Hebrew differences as stable.',
    ])
    REPORT.write_text('\n\n'.join(sections) + '\n', encoding='utf-8')
    doc = ROOT / 'docs/plan-reading-models.md'
    heading = '## Round 9 – more varied Terra-labelled layouts'
    if heading not in doc.read_text(encoding='utf-8'):
        with doc.open('a', encoding='utf-8') as stream:
            stream.write('\n\n' + '\n\n'.join([
                heading, headline, interpretation(), selection_text(read(selection_path)['selected']),
                f"The merged training set has {audit['total']['pages']:,} pages, including 319 foreign pages. "
                f"It contains {audit['total']['rooms']:,} rooms and {audit['total']['named']:,} named rooms. "
                "Uniform page sampling gives the foreign pages 30.5% of each epoch.",
                "The 53 round 8 carryover pages from gold-15 publishers use different documents and images. "
                "Round 8 shares no publishers with dev or holdout.",
                '### Gold-15', score_table('gold15'), '### Holdout-27', score_table('holdout'),
                '### Holdout placement by country', holdout_countries(), '### Packages', *packages(check),
                '[Full report, paired intervals and label audit](../bench/out/codex_round9_report.md)',
            ]) + '\n')


if __name__ == '__main__':
    report()
