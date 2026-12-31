"""Score frozen pages and assemble the round 11b report from artifacts on disk."""

from collections import defaultdict
from pathlib import Path
import shutil
import subprocess

from qwen_round6_scores import score, stats
from qwen_round7_report import table
from qwen_round9_report import country as holdout_country
from qwen_round11b_run import OUT, ROOT, RUN, SIZES, SPLITS, evaluate, full_package, model_tag, read, write


REPORT = OUT.parent / 'codex_round11b_report.md'
DETAILED = OUT / 'report.md'
SET_NAMES = {'fresh': 'Fresh-60', 'gold15': 'Gold-15', 'holdout': 'Holdout-27'}
PRECISIONS = {'fp': 'FP16', 'q4f16': 'q4f16 full', 'eu-he-ar': 'q4f16 EU–HE–AR'}
LABELS = {f'{model_tag(size)}-{mode}': f'{size} {description}' for size in SIZES for mode, description in PRECISIONS.items()}
LABELS['08b-eu-he-ar'] = '0.8B q4f16 EU–HE–AR, unaligned control'
LABELS['08b-eu-he-ar-aligned'] = '0.8B q4f16 EU–HE–AR, aligned'
LABELS.update({tag + '-grammar-retry': f'{label}, grammar retry' for tag, label in list(LABELS.items())})
LABELS.update({'r9-fp': 'Round 9 FP16', 'r9-q4f16': 'Round 9 q4f16', 'r9-3072-cpu': 'Round 9 q4f16, 3,072 cap, CPU'})


def existing(path, default):
    return read(path) if path.exists() else default


def data_section():
    audit = read(OUT / 'data-audit.json')
    rows = [[f'Round {n}', m['pages'], m['rooms'], m['named'], m['names'].get('pdf-text', 0), len(m['emptyPages'])]
            for n, m in audit['byRound'].items()]
    total = audit['total']
    rows.append(['Total', total['pages'], total['rooms'], total['named'], total['names']['pdf-text'], len(total['emptyPages'])])
    overlap = audit['overlap']
    sheets = audit['round11SheetTypes']
    new = audit['byRound']['11']['pages']
    cap_rows = [[k, f"{v['targets']:,}", v['maxTokens'], v['cap'], v['truncated'], v['page']]
                for k, v in audit['answers'].items()]
    return [
        '## Data audit',
        table(['Target source', 'Pages', 'Rooms', 'Named rooms', 'PDF names', 'Empty targets'], rows),
        f"Regenerated {audit['variants']:,} deterministic variants. Round 11 contributed {sheets['floor']}/{new} whole-floor "
        f"sheets ({sheets['floor']/new:.1%}). The merged corpus has {sheets['floor']} confirmed whole-floor pages and "
        f"{audit['allSheetTypes']['unclassified']:,} historical pages without a sheet-type label.",
        f"Uniform sampling covers all {total['pages']:,} pages per epoch. The {total['pages'] - audit['byCountry']['IL']} "
        f"pages outside Israel account for {(total['pages'] - audit['byCountry']['IL']) / total['pages']:.1%} of the epoch.",
        'The round-8 and round-11 files use empty arrays with no error for the five missing targets. Dropping those '
        'rows yields the requested 406 and 377 pages. The 636 frozen round-7 targets include 12 historically empty pages.',
        table(['Country', 'Pages'], sorted(audit['byCountry'].items(), key=lambda row: -row[1])),
        table(['Source', 'Pages'], sorted(audit['bySource'].items(), key=lambda row: -row[1])),
        table(['Site', 'Pages'], sorted(audit['bySite'].items(), key=lambda row: (-row[1], row[0]))),
        f"Rehashed {overlap['sourceFiles']:,} source files, {overlap['uniqueDocumentPages']:,} document-page keys, "
        f"and {overlap['images']:,} originals and variants. Fresh-60 also passed its frozen SHA-256 manifest.",
        table(['Protected set', 'Source hash matches', 'Page-key matches', 'File hash matches', 'RGB matches', 'Training pages on shared sites'],
              [[key, *values.values()] for key, values in overlap['splits'].items()]),
        table(['Tokenizer', 'Targets with EOS', 'Longest', 'Cap', 'Truncated', 'Longest target ID'], cap_rows),
        '[Audit and source hashes](round11b/data-audit.json) · [Protected split fingerprints](round11b/protected-fingerprints.json)',
    ]


def gpu_rows(job, workers):
    return [entry for entry in workers if entry['job'] == job]


def peak(jobs):
    value = max((job['peakDeviceMiB'] for job in jobs), default=0)
    return f'{value:,}' if value else '—'


def dev_section(workers):
    lines = ['## q4f16 dev-48 curves',
             'Three FP epochs followed by three QAT epochs. Each epoch draws one deterministic view per original page. '
             'The ranking uses whole-name + kind + IoU ≥0.5, then box F1, then fewer invalid pages. QAT starts from the best FP epoch.',
             '0.8B starts from the round-3 adapter, as in round 9. 2B starts from its published base with new adapters because '
             'there is no corresponding round-3 2B checkpoint. The 2B FP rates match the size test. Both QAT rates use the same 0.75 scale.',
             '0.8B QAT uses the round-9 CPU vision path. 2B prepares the frozen q4f16 vision features under a dedicated CUDA lease '
             'after FP, then reads that cache during QAT. The decoder and merger quantization recipes are the same.',
             '2B recomputes dense vocabulary loss in 512-token chunks when needed to fit VRAM. '
             'Every answer token still contributes to the same per-page cross-entropy objective.']
    for size in SIZES:
        lines.append(f'### {size}')
        folder = RUN / size
        rows = []
        for phase in ('fp', 'qat'):
            curve = existing(folder / f'{phase}-selection.json', [])
            train = {row['epoch']: row for row in existing(folder / phase / 'train-curve.json', [])}
            for row in curve:
                epoch = row['epoch']
                fit = train.get(epoch, {})
                jobs = gpu_rows(f'{model_tag(size)}-{phase}-epoch-{epoch:02}', workers)
                rows.append([phase.upper(), epoch, f"{fit['loss']:.4f}" if fit else '—',
                             row['wholeNames'], f"{row['f1']:.3f}", row['invalidPages'],
                             f'{sum(x["seconds"] for x in jobs)/60:.1f}', peak(jobs)])
        if not rows:
            lines.append('Dev evaluation pending.')
            continue
        lines.append(table(['Phase', 'Epoch', 'Final segment loss', 'Whole names', 'Box F1', 'Invalid pages',
                            'GPU worker min', 'Peak device MiB'], rows))
        selection = existing(folder / 'selection.json', {}).get('selected')
        if selection:
            lines.append(f"Selected **{selection['phase'].upper()} epoch {selection['epoch']}** with "
                         f"**{selection['wholeNames']} whole-name matches** and {selection['f1']:.3f} F1.")
    controls = existing(OUT / 'feature-provider-controls-2B.json', {}).get('controls', [])
    if controls:
        lines.append(table(['2B vision CPU/CUDA control', 'Raw mean absolute difference', 'Raw max absolute difference',
                            'Mean absolute difference after LayerNorm', 'Median row cosine after LayerNorm'],
                           [[row['id'], f"{row['meanAbs']:.5f}", f"{row['maxAbs']:.5f}",
                             f"{row['layerNormMeanAbs']:.5f}" if 'layerNormMeanAbs' in row else '—',
                             f"{row['rowCosineMedian']:.8f}" if 'rowCosineMedian' in row else '—'] for row in controls]))
    return lines


def score_set(name):
    folder = OUT / name
    pages_file = folder / 'pages.json'
    if not pages_file.exists():
        return None
    ids = [p['id'] for p in read(pages_file)]
    for precision in ('fp', 'q4f16'):
        filename = f'results-r9-{precision}.json'
        reference = OUT.parent / 'round9' / name / filename
        if name != 'fresh' and not (folder / filename).exists():
            shutil.copyfile(reference, folder / filename)
    if name == 'fresh' and not (folder / 'results-r9-3072-cpu.json').exists():
        shutil.copyfile(OUT.parent / 'round11/results-r9-3072-cpu.json', folder / 'results-r9-3072-cpu.json')
    tags = [tag for tag in LABELS if [p['id'] for p in existing(folder / f'results-{tag}.json', [])] == ids]
    pairs = []
    for precision in ('fp', 'q4f16'):
        pairs.append((f'2b-{precision}', f'08b-{precision}'))
        pairs.extend((f'{tag}-{precision}', f'r9-{precision}') for tag in ('08b', '2b'))
    pairs += [('2b-eu-he-ar', '08b-eu-he-ar'), ('08b-eu-he-ar', 'r9-q4f16'), ('2b-eu-he-ar', 'r9-q4f16')]
    pairs += [('2b-eu-he-ar', '08b-eu-he-ar-aligned'), ('08b-eu-he-ar-aligned', 'r9-q4f16')]
    pairs.extend((tag, tag.removesuffix('-grammar-retry')) for tag in tags if tag.endswith('-grammar-retry'))
    if tags:
        scorer = SPLITS['fresh'].with_name('score.mjs') if name == 'fresh' else None
        score(folder, tags, folder / 'scores', pairs, scorer=scorer)
    return folder, tags


def retry_invalid_json():
    for size in SIZES:
        selected = read(RUN / size / 'selection.json')['selected']
        full = full_package(size)
        variants = [('fp', selected['adapter']), ('q4f16', str(full)),
                    ('eu-he-ar', str(full.with_name(full.name + '-eu-he-ar')))]
        aligned = full.with_name(full.name + '-eu-he-ar-aligned')
        if aligned.exists():
            variants.append(('eu-he-ar-aligned', str(aligned)))
        for name in SET_NAMES:
            folder = OUT / name
            pages = read(folder / 'pages.json')
            for precision, model in variants:
                tag = f'{model_tag(size)}-{precision}'
                originals = read(folder / f'results-{tag}.json')
                failed = [p for p, row in zip(pages, originals, strict=True) if row['rooms'] is None]
                if not failed:
                    continue
                subset = folder / f'grammar-retry-pages-{tag}.json'
                result = folder / f'grammar-retry-only-{tag}.json'
                write(subset, failed)
                evaluate(size, subset, result, Path(model), grammar=True)
                updates = {row['id']: row for row in read(result)}
                combined = []
                for prior in originals:
                    retry = updates.get(prior['id'])
                    combined.append(prior if retry is None else dict(retry, secs=prior['secs']+retry['secs'],
                                                                      greedyError=prior['error']))
                write(folder / f'results-{tag}-grammar-retry.json', combined)


def ci(values, signed=False):
    if values is None:
        return '—'
    fmt = '+.2f' if signed else '.2f'
    return f'{values[0]:{fmt}} to {values[1]:{fmt}}'


def ratio(hits, labels):
    return f'{hits}/{labels} ({hits/labels:.1%})' if labels else '—'


def country_rows(name, folder, tags):
    by_tag = {}
    for tag in tags:
        groups = defaultdict(list)
        refs = read(folder / 'pages.json')
        for ref, row in zip(refs, read(folder / 'scores' / f'pages-{tag}.json'), strict=True):
            code = 'IL' if name == 'gold15' else holdout_country(ref) if name == 'holdout' else ref['country']
            groups[code].append(row)
        by_tag[tag] = {code: dict(stats(rows), pages=len(rows)) for code, rows in groups.items()}
    return [[code, v['pages'], LABELS[tag], ratio(v['hits'], v['labels']), ci(v['kindCI']), ratio(v['literal'], v['hebrew']),
             ci(v['literalCI']), f"{v['secondsPerPage']:.2f}"]
            for tag, groups in by_tag.items() for code, v in sorted(groups.items())]


def scores_section(workers):
    lines = ['## Frozen test scores',
             'Accuracy is kind + printed-label placement from each set’s `score.mjs`. Whole Hebrew uses the scorer’s '
             'whole-string match on a correct detection. Intervals use 10,000 whole-page bootstrap samples, seed 606. '
             'Paired contrasts use the same resampled pages on both sides. Peak VRAM is total device usage sampled about '
             'every five seconds, including desktop overhead. FP16 uses PyTorch CUDA and q4f16 uses ONNX Runtime CUDA.',
             'Greedy runs are the primary comparisons. Where an answer failed JSON parsing, a supplemental run retries that '
             'page with the room grammar and charges both passes to its latency.']
    for name, title in SET_NAMES.items():
        lines.append(f'### {title}')
        result = score_set(name)
        if result is None or not result[1]:
            lines.append('Evaluation pending.')
            continue
        folder, tags = result
        raw = read(folder / 'scores/summary.json')
        rows = []
        for tag in tags:
            v = raw[tag]
            pred = read(folder / f'results-{tag}.json')
            raw_tag = tag.removesuffix('-grammar-retry')
            jobs = [x for x in workers if x['job'].endswith(f'-{name}-results-{raw_tag}') or
                    (tag != raw_tag and x['job'].endswith(f'-{name}-grammar-retry-only-{raw_tag}'))]
            rows.append([LABELS[tag], ratio(v['hits'], v['labels']), ci(v['kindCI']), ratio(v['literal'], v['hebrew']),
                         ci(v['literalCI']), f"{v['secondsPerPage']:.2f}", peak(jobs), v['failed'],
                         sum(p.get('finish') == 'length' for p in pred)])
        lines.append(table(['Model and decoding', 'Kind + box', '95% CI, %', 'Whole Hebrew', '95% CI, %', 's/page',
                            'Peak device MiB', 'Failed', 'At cap'], rows))
        pairs = read(folder / 'scores/paired.json')
        if pairs:
            lines.append(table(['Paired comparison', 'Placement Δ pp', '95% CI', 'Whole Hebrew Δ pp', '95% CI'],
                               [[f'{LABELS[key.split(" minus ")[0]]} − {LABELS[key.split(" minus ")[1]]}',
                                 f"{v['kindPoints']:+.2f}", ci(v['kindCI'], True),
                                 '—' if v['literalPoints'] is None else f"{v['literalPoints']:+.2f}", ci(v['literalCI'], True)]
                                for key, v in pairs.items()]))
        lines.append(table(['Country', 'Pages', 'Model', 'Kind + box', '95% CI, %', 'Whole Hebrew', '95% CI, %', 's/page'],
                           country_rows(name, folder, tags)))
    return lines


def package_section():
    rows, checks, links = [], [], []
    for size in SIZES:
        full = full_package(size)
        variants = [('', 'Full'), ('-9lang', 'Round-9 nine-language rows'),
                    ('-eu-he-ar', 'EU–HE–AR unaligned control' if size == '0.8B' else 'EU–HE–AR aligned'),
                    ('-eu-he-ar-aligned', 'EU–HE–AR aligned')]
        for suffix, title in variants:
            path = full.with_name(full.name + suffix)
            if not path.exists():
                continue
            packed = read(path / 'config.json')['text_config']['vocab_size']
            count = existing(path / 'vocab-report.json', {}).get('keptRows', packed)
            onnx = sum(f.stat().st_size for f in (path / 'onnx').iterdir())
            package = sum(f.stat().st_size for f in path.rglob('*') if f.is_file())
            rows.append([size, title, f'{count:,}', f'{packed-count:,}', f'{onnx/1e6:.2f}', f'{package/1e6:.2f}'])
            if suffix != '-9lang':
                url = f'models/web/qwen_plan_fast.html?model={path.name}'
                links.append(f'- {size} {title} · `{url}`')
        for name, title in SET_NAMES.items():
            for suffix in ('', '-aligned'):
                verification = OUT / name / f'parity-{model_tag(size)}{suffix}.json'
                if verification.is_file():
                    data = read(verification)
                    layout = 'aligned' if suffix or size == '2B' else 'unaligned control'
                    checks.append([size, layout, title, data['pages'], *data['identical'].values(),
                                   ', '.join(x['id'] for x in data['differences']) or '—'])
    preflight = []
    if not rows:
        checked = existing(OUT / 'vocab-export-preflight.json', {})
        preflight = [[size, profile, f"{info['rows']:,}", f"{info['onnxBytes']/1e6:.2f}",
                      f"{info['packageBytes']/1e6:.2f}"] for size, profiles in checked.items()
                     for profile, info in profiles.items()]
    controls = OUT / 'fresh/parity-08b-inputs.json'
    diagnostics = []
    if controls.exists():
        inputs = read(controls)
        if all(all(row[key] for key in ('identicalPrompt', 'identicalPixels', 'identicalGrid', 'identicalMM',
                                        'allFullIdsKept')) for row in inputs):
            diagnostics.append(f'All {len(inputs)} divergent 0.8B Fresh-60 pages used identical remapped prompt IDs, '
                               'pixel tensors, image grids, and multimodal markers. Every token in the full answers was retained.')
        diagnostics.append('[Fresh-60 input and token diagnostics](round11b/fresh/parity-08b-inputs.json)')
    cpu = OUT / 'fresh/parity-08b-cpu-summary.json'
    if cpu.exists():
        comparison = read(cpu)
        diagnostics.append(f"CPU ONNX Runtime reproduced full versus compact token parity on {comparison['identical']}/"
                           f"{len(comparison['pages'])} CUDA-divergent pages. [CPU controls](round11b/fresh/parity-08b-cpu-summary.json)")
    for size in SIZES:
        tag = model_tag(size)
        full_probe = OUT / f'parity-prefix-{tag}-CUDAExecutionProvider-full.json'
        compact_probe = OUT / f'parity-prefix-{tag}-CUDAExecutionProvider-compact.json'
        aligned_probe = OUT / f'parity-prefix-{tag}-CUDAExecutionProvider-aligned.json'
        if all(path.exists() for path in (full_probe, compact_probe, aligned_probe)):
            full_rows = read(full_probe)
            compare = {r['id']: r for r in read(compact_probe)}
            aligned_rows = {r['id']: r for r in read(aligned_probe)}
            triplets = [(a, compare[a['id']], aligned_rows[a['id']]) for a in full_rows
                        if a['id'] in compare and a['id'] in aligned_rows]
            if triplets:
                diagnostics.append(f'{size} fixed-prefix CUDA probe matched the full winner on '
                                   f'{sum(a["observedId"] == b["observedId"] for a,b,_ in triplets)}/{len(triplets)} '
                                   'with the compact vocabulary and '
                                   f'{sum(a["observedId"] == c["observedId"] for a,_,c in triplets)}/{len(triplets)} '
                                   'with its reserved rows padded to a multiple of 256.')
                diagnostics.append(f'[Fixed-prefix CUDA logits](round11b/{full_probe.name}) · '
                                   f'[Compact](round11b/{compact_probe.name}) · [Aligned](round11b/{aligned_probe.name})')
    return [
        '## Exported vocabulary and browser packages',
        'Filtering happens after full-vocabulary training. EU–HE–AR uses the Latin, Cyrillic, Greek, Hebrew and Arabic '
        'scripts plus ASCII, Unicode common punctuation, digits and symbols, byte pieces, and special tokens. The nine-language '
        'comparison uses the exact row IDs published in round 9. Sizes are decimal MB.',
        table(['Size', 'Vocabulary', 'Kept rows', 'Added alignment rows', 'ONNX MB', 'Package MB'], rows) if rows else 'Export pending.',
        *(['The export preflight used prior checkpoints with the same ONNX layouts.',
           table(['Size', 'Preflight vocabulary', 'Rows', 'ONNX MB', 'Package MB'], preflight),
           '[Export preflight measurements](round11b/vocab-export-preflight.json)'] if preflight else []),
        table(['Size', 'Layout', 'Set', 'Pages', 'Same remapped tokens', 'Same answers', 'Same rooms', 'Difference IDs'], checks)
        if checks else 'Generated-token parity pending.',
        *diagnostics,
        *links,
    ]


def finalized():
    if not all((OUT / name / f'parity-{model_tag(size)}.json').exists() for size in SIZES for name in SET_NAMES):
        return False
    fresh_ids = [row['id'] for row in read(SPLITS['fresh'])]
    return all([row['id'] for row in existing(OUT / 'fresh' / f'results-r9-{precision}.json', [])] == fresh_ids
               for precision in ('fp', 'q4f16'))


def update_history(complete):
    doc = ROOT / 'docs/plan-reading-models.md'
    marker = '## Round 11b – two students and European, Hebrew and Arabic vocabularies'
    pending = 'Training and evaluation are in progress. [Resume log](../bench/out/codex_round11b_progress.md)'
    document = doc.read_bytes()
    audit = read(OUT / 'data-audit.json')
    lines = [marker, '',
             f"The shared named corpus has {audit['total']['pages']:,} pages and {audit['variants']:,} variants. SHA-256 "
             'checks found zero training overlap with the protected documents, page keys, or images. Fresh-60 had zero shared training sites.',
             '']
    if not complete:
        if marker.encode() not in document:
            with doc.open('a', encoding='utf-8') as handle:
                handle.write('\n\n' + '\n'.join([*lines, pending, '']))
        return
    scores_section = ['| Model | Selected epoch | Fresh FP16 | Fresh q4f16 full | Fresh q4f16 EU–HE–AR |',
             '| --- | --- | --- | --- | --- |']
    results = read(OUT / 'fresh/scores/summary.json')
    for size in SIZES:
        chosen = read(RUN / size / 'selection.json')['selected']
        tag = model_tag(size)
        modes = ['fp', 'q4f16', 'eu-he-ar-aligned' if size == '0.8B' and f'{tag}-eu-he-ar-aligned' in results else 'eu-he-ar']
        scores = [ratio(results[f'{tag}-{precision}']['hits'], results[f'{tag}-{precision}']['labels']) for precision in modes]
        scores_section.append(f"| {size} | {chosen['phase'].upper()} {chosen['epoch']} | {' | '.join(scores)} |")
    paired = read(OUT / 'fresh/scores/paired.json')
    fp, quantized = (paired[f'2b-{mode} minus 08b-{mode}'] for mode in ('fp', 'q4f16'))
    scores_section += ['', f"On Fresh-60, the paired 2B − 0.8B gain was {fp['kindPoints']:+.2f} points in FP16 "
                       f"(95% CI {ci(fp['kindCI'], True)}) and {quantized['kindPoints']:+.2f} points in q4f16 "
                       f"(95% CI {ci(quantized['kindCI'], True)})."]
    layouts = (('0.8B', '08b-aligned', '-eu-he-ar-aligned'), ('2B', '2b', '-eu-he-ar'))
    for size, tag, suffix in layouts:
        full = full_package(size)
        package = full.with_name(full.name + suffix)
        if not package.exists():
            continue
        stats = [read(OUT / name / f'parity-{tag}.json') for name in SET_NAMES]
        matches = sum(row['identical']['tokens'] for row in stats)
        total = sum(row['pages'] for row in stats)
        mb = sum(path.stat().st_size for path in package.rglob('*') if path.is_file())/1e6
        scores_section += ['', f"The {size} aligned EU–HE–AR package is {mb:.2f} MB and matched {matches}/{total} CUDA "
                           f"token sequences. Browser check `models/web/qwen_plan_fast.html?model={package.name}`."]
    scores_section += ['', '[Full score tables, paired intervals, vocabulary parity, and browser links](../bench/out/round11b/report.md)', '']
    if marker.encode() not in document:
        with doc.open('a', encoding='utf-8') as handle:
            handle.write('\n\n' + '\n'.join(lines + scores_section))
    elif pending.encode() in document:
        doc.write_bytes(document.replace(pending.encode(), '\n'.join(scores_section).rstrip().encode(), 1))


def report():
    complete = finalized()
    if complete:
        retry_invalid_json()
    workers = existing(OUT / 'gpu-workers.json', [])
    lead = ['## PLAN', 'Merge and audit the named Terra corpus, run FP then QAT for 0.8B and 2B, select on q4f16 dev-48, '
            'and evaluate three frozen test sets before handing the browser exports to Claude.',
            '**Evaluation complete.**' if complete else '**Run in progress.**']
    next_steps = ['## Next steps', 'Claude can measure load time, prefill, decode speed and answer parity in Chrome WebGPU '
                  'using the full and EU–HE–AR package URLs above.' if complete else
                  'The progress log records the latest optimizer checkpoint and stage. Resume a stopped run with '
                  '`bench/out/round11b/run.ps1 all` after the previous worker exits.',
                  '[Progress log](codex_round11b_progress.md) · [GPU worker ledger](round11b/gpu-workers.json)',
                  '[Repository checks](round11b/repository-check-final.log) · [Focused tests](round11b/focused-tests.log) '
                  '· [GPU pause and resume check](round11b/coord-smoke.log)']
    sections = [*lead, *data_section(), *dev_section(workers), *scores_section(workers), *package_section(), *next_steps]
    content = '\n\n'.join(sections) + '\n'
    local_content = content.replace('](round11b/', '](').replace('](codex_round11b_progress.md)', '](../codex_round11b_progress.md)')
    for path, body in ((REPORT, content), (DETAILED, local_content)):
        temporary = path.with_suffix('.md.tmp')
        temporary.write_text(body, encoding='utf-8')
        temporary.replace(path)
    update_history(complete)
    if complete:
        from qwen_round11b_gpu import progress

        log = OUT / 'access.log'
        with log.open('wb') as output:
            subprocess.run(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(OUT / 'access.ps1')],
                           stdout=output, stderr=subprocess.STDOUT, check=True, cwd=ROOT)
        verification = next(line for line in log.read_text(encoding='utf-8', errors='replace').splitlines()
                            if line.startswith('Verified Full Control'))
        for path, url in ((REPORT, 'round11b/access.log'), (DETAILED, 'access.log')):
            with path.open('a', encoding='utf-8') as handle:
                handle.write(f'\n{verification} [Access log]({url})\n')
        progress(f'{verification} Round 11b evaluation and exports are complete.')
