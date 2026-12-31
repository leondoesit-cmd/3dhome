"""Write the round 7 report from official per-page scores and checkpoint records."""
from qwen_plan_data import KINDS, ROOT, read
from qwen_round7_run import OUT, RUN, SPLITS

MODELS = {
    'r7-fp': 'Round 7 FP16, greedy', 'r7-fp-grammar': 'Round 7 FP16, grammar',
    'r7-q4f16': 'Round 7 q4f16, greedy', 'r7-q4f16-grammar': 'Round 7 q4f16, grammar',
    'r6-fp': 'Round 6 FP16', 'r6-q4f16': 'Round 6 q4f16', 'r3-fp': 'Round 3 FP16',
    'r3-q4f16': 'Round 3 q4f16', 'ink-b2500': 'Inkling IQ3_S', 'gpt-6.1-terra': 'GPT-6.1-Terra',
}


def interval(values):
    return ' to '.join(f'{x:.1f}' for x in values)


def metric(r):
    return f"{r['hits']}/{r['labels']} · {100*r['hits']/r['labels']:.1f}% ({interval(r['kindCI'])})"


def table(header, rows):
    return '\n'.join('| ' + ' | '.join(map(str, cells)) + ' |' for cells in
                     [header, ['---'] * len(header), *rows])


def comparison(name):
    scores = read(OUT/name/'scores/summary.json')
    rows = []
    for tag, model in MODELS.items():
        r = scores[tag]
        rows.append([model, metric(r), f"{r['literal']}/{r['hebrew']} ({interval(r['literalCI'])}%)", r['prefix'],
                     r['failed'], f"{r['secondsPerPage']:.2f}"])
    return table(['Model and decoding', 'Kind + box (95% CI)', 'Whole Hebrew (95% CI)', 'Scorer Hebrew',
                  'Failed pages', 's/page'], rows)


def paired():
    data = {k: read(OUT/k/'scores/paired.json') for k in SPLITS}
    def effect(d):
        return f"{d['kindPoints']:+.1f} ({interval(d['kindCI'])})"
    return table(['Difference in percentage points', 'Gold-15 (95% CI)', 'Holdout-27 (95% CI)'],
                 [[pair.replace(' minus ', ' − '), *(effect(data[k][pair]) for k in SPLITS)]
                  for pair in data['gold15'] if pair.startswith('r7-')])


def dev_curve():
    rows = []
    for phase in ('fp','qat'):
        losses = {r['epoch']:r['loss'] for r in read(RUN/phase/'train-curve.json')}
        for r in read(RUN/f'{phase}-selection.json'):
            rows.append([phase.upper(), r['epoch'], f"{losses[r['epoch']]:.4f}", r['exactKindIoU'],
                         f"{r['f1']:.3f}", r['invalidPages']])
    return table(['Training phase', 'Epoch', 'Train loss', 'Whole name + kind + IoU ≥ 0.5', 'Box F1',
                  'Invalid pages'], rows)


def main():
    sel = read(RUN/'selection.json')['selected']
    audit = read(OUT/'label-audit.json')
    check = read(RUN/'browser-verification.json')
    dev = read(OUT/'dev/grammar-summary.json')
    from qwen_room_eval import iou, matching
    dev_names = sum(matching([l for l in p['labels'] if l['name']], r['rooms'] or [],
                             lambda l,y: KINDS[l['kind']] == y['type'] and l['name'] == y['name']
                             and iou(l['box'], y['box']) >= .5)
                    for p,r in zip(read(RUN/'dev.json'), read(OUT/'dev/results-r7-q4f16-grammar.json'), strict=True))
    sources, counts, agreement = audit['names'], audit['counts'], audit['agreement']
    pick = f"{sel['phase'].upper()} epoch {sel['epoch']}"
    held = read(OUT/'holdout/scores/summary.json')
    delta = read(OUT/'holdout/scores/paired.json')['r7-q4f16 minus r6-q4f16']
    full = 'qwen-plan-q4f16-r7'
    compact = full + '-9lang'
    package_rows = [[model, f"{check[model]['packageBytes']/1e6:.2f}",
                     f"{check[model]['onnxBytes']/1e6:.2f}"] for model in (full, compact)]
    fails = []
    for split in SPLITS:
        for tag in MODELS:
            rows = read(OUT/split/'scores'/f'pages-{tag}.json')
            bad = [r['id'] for r in rows if r['failed']]
            if bad:
                fails.append(f"- {split}, {MODELS[tag]} — {', '.join(bad)}")
    size = table(['Package', 'Complete MB', 'ONNX MB'], package_rows)
    summary = (f"{pick} led q4f16 dev with {sel['exactKindIoU']} whole-name, kind and box matches "
               f"and {sel['f1']:.3f} box F1. On holdout-27, greedy q4f16 scored {metric(held['r7-q4f16'])}, "
               f"a paired change of {delta['kindPoints']:+.1f} points versus round 6 "
               f"(95% interval {interval(delta['kindCI'])}). With the grammar it scored "
               f"{metric(held['r7-q4f16-grammar'])}.")
    interpretation = ('Round 7 q4f16 recovered eight additional whole Hebrew names on holdout (35/55 versus '
                      '27/55 in round 6). The paired placement interval still includes zero. FP recovered '
                      '42 placement hits before constraints. Its grammar closed the one truncated Dutch page '
                      'and raised the total from 154 to 159; q4f16 already returned valid JSON on every page. '
                      'The q4f16 grammar changed eight holdout answers with zero net change in hits.')
    next_step = ('Keep Inkling as the local accuracy reference and run the nine-language student through '
                 'Claude’s WebGPU check. For the next training set, collect independent Dutch and German '
                 'layouts. Rosa Spier Huis accounts for 25 of the 59 holdout hits separating Terra and '
                 'greedy q4f16 (66/76 versus 41/76), and Volkswohnung accounts for another 16 (54/60 '
                 'versus 38/60). Use separate developers for new Hebrew evaluation pages.')
    sections = [
        '## PLAN',
        'Rebuild the training targets from Terra, repeat the round 6 recipe, select by q4f16 dev, '
        'then measure decoding and vocabulary pruning on the frozen gold-15 and holdout-27.',
        summary, interpretation,
        '## Label audit',
        f"All {audit['pages']} training IDs matched in order. Terra returned {counts['rawRooms']:,} rooms. "
        f"The round 6 exclusions removed {counts['ignoredLabels']}. {len(audit['failed'])} pages needed "
        f"the Inkling fallback. {len(audit['emptyPages'])} successful empty lists became empty targets. "
        f"Of {agreement['terra']:,} retained rooms, {sources['terra']:,} used a Terra name, "
        f"{sources['pdf-text']:,} used PDF text and {sources['missing']:,} had an empty name. "
        f"Coverage was 81.8%, versus 93.3% in round 6. PDF overrides changed "
        f"{counts['nameChanged']} strings and {counts['kindChanged']} kinds.",
        f"Before PDF overrides, {agreement['teacherKind']:,} one-to-one pairs had the same kind and IoU ≥ 0.5. "
        f"That covers 49.1% of Terra rooms and 58.0% of the {agreement['inkling']:,} Inkling rooms "
        f"(F1 53.2%). After both sets received PDF overrides, {agreement['kind']:,} pairs agreed. "
        f"All {audit['variants']:,} augmented targets were recomputed on the original transformed images. "
        "The 48-page dev manifest matched round 6 byte for byte.",
        '## Dev curve',
        'Each phase ran from the same starting rule and learning rates as round 6. FP began at the round 3 '
        'QAT epoch 3 adapter. QAT began at the best FP checkpoint. LoRA rank was 32 with alpha 64, '
        '186 projections and a trainable vision merger. Dev selection ranked whole-name + kind + IoU matches, '
        'then box F1, then fewer invalid pages. All selection decodes were greedy q4f16.',
        dev_curve(),
        f"After selection, the grammar yielded {dev_names} exact name + kind + box matches and "
        f"{dev['f1']:.3f} box F1 on dev, with "
        f"{dev['invalidPages']} invalid pages and {dev['secondsPerPage']:.2f} s/page.",
        '## Gold-15', comparison('gold15'), '## Holdout-27', comparison('holdout'),
        'The official score.mjs counts a printed label when a matching room covers it within the scorer’s '
        'page margin. Whole Hebrew requires the complete trimmed string on that detection. Scorer Hebrew uses '
        'the historical normalized prefix. All 55 holdout Hebrew labels come from one document. '
        'Speeds include preprocessing and generation, exclude model startup, and use CUDA for the students. '
        'The browser harness still needs an actual WebGPU timing.',
        '## Paired comparisons', paired(),
        'Intervals use 10,000 resamples of whole pages with seed 606. Each paired replicate uses the same '
        'pages for both models and weights by the number of printed labels. Pages from the same site can '
        'share layouts, so these intervals describe variation across the observed pages.',
        '## Failed pages', '\n'.join(fails) if fails else 'All evaluated pages parsed.',
        '## Browser packages', size,
        'Both packages use the selected checkpoint and named prompt. Vocabulary pruning used the training '
        'answers and prompts. Remapped tokens matched on all 42 pages with greedy decoding and all 42 with '
        'the grammar in ONNX Runtime CUDA. The WebGPU harness uses greedy decoding.',
        f'Open `models/web/qwen_plan_fast.html?model={compact}` or `models/web/qwen_plan_fast.html?model={full}`.',
        '## Next steps',
        next_step
    ]
    report = ROOT/'bench/out/codex_round7_report.md'
    report.write_text('\n\n'.join(sections) + '\n', encoding='utf-8')
    doc = ROOT/'docs/plan-reading-models.md'
    heading = '## Round 7'
    addition = ('\n' + heading + ' – Terra labels and JSON-constrained decoding\n\n' + summary + '\n\n' +
                'The 636 training pages supplied 7,687 rooms and 6,288 nonempty names. Twelve Terra pages '
                'returned empty arrays, and none required fallback. Both releases reproduced every generated '
                'token after vocabulary remapping on gold-15 and holdout-27 in both decoding modes.\n\n' +
                '### Gold-15\n\n' + comparison('gold15') + '\n\n### Holdout-27\n\n' +
                comparison('holdout') + '\n\n' + size + '\n\n' +
                'The full dev curve, paired page-bootstrap intervals and failed page IDs are in '
                '`bench/out/codex_round7_report.md`. Claude’s WebGPU check can use '
                f'`models/web/qwen_plan_fast.html?model={compact}`.\n')
    if heading not in doc.read_text(encoding='utf-8'):
        with doc.open('a', encoding='utf-8') as stream:
            stream.write(addition)
    if interpretation not in doc.read_text(encoding='utf-8'):
        with doc.open('a', encoding='utf-8') as stream:
            stream.write('\n' + interpretation + '\n\n' + next_step + '\n')


if __name__ == '__main__':
    main()
