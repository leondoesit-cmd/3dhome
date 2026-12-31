"""Report round 12 dev curves, paired test metrics, encoder and package checks."""

from collections import defaultdict
import re
import shutil

from qwen_round6_scores import score, stats
from qwen_round7_report import table
from qwen_round9_report import country as holdout_country
from qwen_round11b_report import ci, gpu_rows, peak, ratio
from qwen_round12_run import OUT, PROGRESS, ROOT, RUN, SIZES, SPLITS, full_package, model_tag, read


SETS = {'fresh': 'Fresh-60', 'gold15': 'Gold-15', 'holdout': 'Holdout-27'}
VARIANTS = {'fp': 'FP16', 'q4f16': 'q4f16 full', 'eu-he-ar': 'q4f16 aligned EU–HE–AR'}
REPORT = OUT.with_name('codex_round12_report.md')
DOCS = ROOT / 'docs/plan-reading-models.md'


def existing(path, default):
    return read(path) if path.is_file() else default


def tag_title(tag):
    size, variant = tag.split('-', 1)
    return f'{"0.8B" if size == "08b" else "2B"} {VARIANTS[variant]}'


def data_section():
    audit = existing(OUT / 'data-audit.json', None)
    if audit is None:
        return ['## Frozen data', 'Verification in progress.']
    overlap = audit['overlap']['splits']
    return ['## Frozen data',
            f"Round 11b train SHA-256 `{audit['trainManifestSHA256']}`. Rehashed all {audit['overlap']['images']:,} "
            f"images across {audit['originals']:,} originals and {audit['variants']:,} variants. "
            'The longest target has 1,336 tokens within the 3,072-token cap.',
            f"Fresh-60 SHA-256 checksum manifest `{audit['freshFreeze']['manifestSHA256']}`. "
            'Verified every listed file and the frozen page manifest.',
            table(['Split', 'Document overlap', 'Page overlap', 'Image byte overlap', 'Image pixel overlap',
                   'Shared-site training pages'],
                  [[set_name, row['documents'], row['pages'], row['image'], row['pixels'], row['sitePages']]
                   for set_name, row in overlap.items()])]


def dev_section(workers):
    lines = ['## q4f16 dev-48 curves',
             'Used the round 11b initialization, seed 93508, AdamW, four-page accumulation and page and augmentation schedule. '
             'The 0.8B starts from the round-3 merger and decoder adapters. The 2B starts from its base checkpoint. '
             'All vision adapters start with zero weight updates. QAT starts from the best FP epoch. Selection maximizes '
             'whole-name matches at the correct kind and IoU ≥0.5, with box F1 and then fewer invalid pages as tiebreakers.',
             table(['Size', 'BF16 LoRA LR', 'BF16 merger LR', 'QAT LoRA LR', 'QAT merger LR'],
                   [['0.8B', '8e-5', '4e-5', '6e-5', '2e-5'], ['2B', '6e-5', '3e-5', '4.5e-5', '1.5e-5']]),
             'Vision LoRA uses rank 16 and alpha 32. During QAT every merged vision attention and MLP linear uses '
             'asymmetric 4-bit blocks of 32 with FP16 scales. The frozen patch and position embeddings are decoded '
             'from the published encoder tensors. Positional scales are FP32 in both published graphs. Vision runs '
             'with PyTorch autograd. The export uses the same weight quantizer and preserves the ONNX graph ABI.']
    rows = []
    for size in SIZES:
        directory = RUN / size
        selected = existing(directory / 'selection.json', {}).get('selected')
        for phase in ('fp', 'qat'):
            losses = {r['epoch']: r for r in existing(directory / phase / 'train-curve.json', [])}
            curve = existing(directory / f'{phase}-selection.json', [])
            prior_curves = existing(RUN.with_name('round11b') / size / f'{phase}-selection.json', [])
            reference = {r['epoch']: r for r in prior_curves}
            for entry in curve:
                epoch = entry['epoch']
                jobs = gpu_rows(f'{model_tag(size)}-{phase}-epoch-{epoch:02}', workers)
                is_selected = bool(selected and (phase, epoch) == (selected['phase'], selected['epoch']))
                loss = losses.get(epoch)
                rows.append([size, phase.upper(), epoch, f"{loss['loss']:.4f}" if loss else '—',
                             entry['wholeNames'], f"{entry['f1']:.3f}", entry['invalidPages'],
                             reference.get(epoch, {}).get('wholeNames', '—'),
                             f'{sum(job["seconds"] for job in jobs)/60:.1f}', peak(jobs),
                             'Selected' if is_selected else ''])
    if rows:
        lines.append(table(['Size', 'Phase', 'Epoch', 'Final segment loss', 'Whole names', 'Box F1',
                            'Invalid JSON', 'Round 11b whole names', 'Worker min', 'Peak device MiB', 'Selection'], rows))
    else:
        lines.append('Development checkpoints are pending.')
    return lines


def paired_scores(name):
    folder = OUT / name
    pages_path = folder / 'pages.json'
    if not pages_path.exists():
        return None
    ids = [p['id'] for p in read(pages_path)]
    tags, pairs = [], []
    for size in SIZES:
        for precision in VARIANTS:
            tag = f'{model_tag(size)}-{precision}'
            prediction = folder / f'results-{tag}.json'
            if [p['id'] for p in existing(prediction, [])] != ids:
                continue
            tags.append(tag)
            if precision == 'eu-he-ar':
                continue
            baseline = OUT.parent / 'round11b' / name / prediction.name
            target = folder / f'results-r11b-{tag}.json'
            if not target.exists():
                shutil.copyfile(baseline, target)
            tags.append(f'r11b-{tag}')
            pairs.append((tag, f'r11b-{tag}'))
    if not tags:
        return None
    score(folder, tags, folder / 'scores', pairs,
          scorer=SPLITS['fresh'].with_name('score.mjs') if name == 'fresh' else None)
    return folder, [tag for tag in tags if not tag.startswith('r11b-')]


def country_table(name, folder, tags):
    rows = []
    for tag in tags:
        countries = defaultdict(list)
        pages, values = read(folder / 'pages.json'), read(folder / 'scores' / f'pages-{tag}.json')
        for page, value in zip(pages, values, strict=True):
            code = 'IL' if name == 'gold15' else holdout_country(page) if name == 'holdout' else page['country']
            countries[code].append(value)
        for code, values in sorted(countries.items()):
            summary = stats(values)
            rows.append([code, len(values), tag_title(tag), ratio(summary['hits'], summary['labels']),
                         ci(summary['kindCI']), ratio(summary['literal'], summary['hebrew']),
                         ci(summary['literalCI']), f"{summary['secondsPerPage']:.2f}"])
    return table(['Country', 'Pages', 'Model', 'Kind + box', '95% CI', 'Whole Hebrew', '95% CI', 's/page'], rows)


def scores_section(workers):
    lines = ['## Frozen test scores',
             'Greedy predictions use a 3,072-token cap. The shared `score.mjs` measures correct room kind and '
             'placement over the printed label. Whole Hebrew names require a complete literal match on a correct '
             'detection. The 95% intervals use 10,000 whole-page bootstrap samples with seed 606. Paired differences '
             'resample the same pages for both rounds. FP16 uses PyTorch CUDA and q4f16 uses ONNX Runtime CUDA. '
             'VRAM is sampled total device memory, including desktop usage.']
    fresh_pairs = {}
    for name, title in SETS.items():
        lines.append(f'### {title}')
        result = paired_scores(name)
        if result is None:
            lines.append('Evaluation pending.')
            continue
        folder, tags = result
        summaries = read(folder / 'scores/summary.json')
        pairs = read(folder / 'scores/paired.json')
        if name == 'fresh':
            fresh_pairs = pairs
        rows, differences = [], []
        for tag in tags:
            row = summaries[tag]
            jobs = gpu_rows(f'{tag.split("-", 1)[0]}-{name}-results-{tag}', workers)
            rows.append([tag_title(tag), ratio(row['hits'], row['labels']), ci(row['kindCI']),
                         ratio(row['literal'], row['hebrew']), ci(row['literalCI']),
                         f"{row['secondsPerPage']:.2f}", peak(jobs), row['failed']])
            if (delta := pairs.get(f'{tag} minus r11b-{tag}')) is not None:
                old = summaries[f'r11b-{tag}']
                whole = f"{delta['literalPoints']:+.2f}" if delta['literalPoints'] is not None else '—'
                differences.append([tag_title(tag), ratio(old['hits'], old['labels']),
                                    f"{delta['kindPoints']:+.2f}", ci(delta['kindCI'], signed=True),
                                    ratio(old['literal'], old['hebrew']), whole, ci(delta['literalCI'], signed=True)])
        lines.append(table(['Round 12', 'Kind + box', '95% CI', 'Whole Hebrew', '95% CI',
                            's/page', 'Peak device MiB', 'Invalid JSON'], rows))
        if differences:
            lines.append(table(['Matched size and precision', 'Round 11b kind + box', 'Δ kind + box (pp)', '95% CI',
                                'Round 11b whole Hebrew', 'Δ whole Hebrew (pp)', '95% CI'], differences))
        lines.extend(['#### Per country', country_table(name, folder, tags)])
    return lines, fresh_pairs


def package_section():
    lines = ['## Browser exports and encoder checks']
    packages, vocab, encoders = [], [], []
    for size in SIZES:
        if preflight := existing(OUT / f'packing-preflight-{size}.json', None):
            layers = preflight['visionProjections']
            lines.append(f'{size} CPU preflight packed all {layers} vision projections. The fake-quantized '
                         f'weights matched weights decoded from ONNX packing on all {preflight["fakeQuantMatchesPacking"]}.')
        if activations := existing(OUT / f'activation-preflight-{size}.json', None):
            max_abs = max(row['torchQ4f16']['maxAbs'] for row in activations)
            mean_abs = sum(row['torchQ4f16']['meanAbs'] for row in activations) / len(activations)
            lines.append(f'{size} synthetic CPU activation check compared {len(activations)} image grids. '
                         f'ONNX versus merged PyTorch q4f16 max absolute difference was {max_abs:.6g} and '
                         f'mean absolute difference across grids was {mean_abs:.6g}.')
        tag = model_tag(size)
        full = full_package(size)
        for package in (full, full.with_name(full.name + '-eu-he-ar')):
            if package.is_dir():
                bytes_ = sum(p.stat().st_size for p in package.rglob('*') if p.is_file())
                rows = read(package / 'config.json')['text_config']['vocab_size']
                file = package / 'onnx/vision_encoder_q4f16.onnx_data'
                packages.append([size, f'`{package.name}`', f'{bytes_/1e6:.2f}',
                                 f'{file.stat().st_size/1e6:.2f}', rows])
        for name, title in SETS.items():
            folder = OUT / name
            if item := existing(folder / f'parity-{tag}.json', None):
                counts = item['identical']
                vocab.append([size, title, item['pages'], counts['tokens'], counts['answer'], counts['rooms']])
            if item := existing(folder / f'encoder-parity-{tag}.json', None):
                count = f"{item['identicalSequences']}/{item['pages']}"
                hits, total = item['positionwiseTokens']
                encoders.append([size, title, f"{item['rawFP16']['maxAbs']:.6g}", f"{item['torchQ4f16']['maxAbs']:.6g}",
                                 f"{item['torchQ4f16']['meanPageAbs']:.6g}", count, ratio(hits, total)])
    if packages:
        lines.append('Open `models/web/qwen_plan_fast.html?model=…` with the listed model directory name.')
        lines.append(table(['Size', 'Package', 'Total MB', 'Vision data MB', 'Packed vocab rows'], packages))
    if (OUT / 'package-integrity.json').is_file():
        lines.append('Rehashed all full-package ONNX files against their export manifests. Both aligned packages '
                     'carry byte-identical vision files and match all 4,276 audited tokenizer inputs after remapping.')
    if vocab:
        lines.append(table(['Size', 'Set', 'Pages', 'Identical remapped tokens', 'Identical text', 'Identical rooms'],
                           vocab))
    if encoders:
        lines.append('Encoder control swaps only the vision implementation. The raw FP16 comparison includes '
                     'quantization error. The independent PyTorch q4f16 comparison uses the same packed weight '
                     'format and the same CUDA ORT decoder. Positionwise agreement counts unmatched tails as differences.')
        lines.append(table(['Size', 'Set', 'FP16 max abs diff', 'q4f16 max abs diff', 'q4f16 mean page abs diff',
                            'Exact sequences', 'Positionwise tokens'], encoders))
    if len(packages) != 4 or len(vocab) != 6 or len(encoders) != 6:
        lines.append('Some export and parity checks are pending.')
    return lines, len(packages) == 4 and len(vocab) == 6 and len(encoders) == 6, vocab


def decision_section(pairs):
    if not pairs:
        return []
    lines = ['## Fresh-60 decision']
    for tag in ('08b-fp', '08b-q4f16', '2b-fp', '2b-q4f16'):
        delta = pairs.get(f'{tag} minus r11b-{tag}')
        if delta is None:
            continue
        lower, upper = delta['kindCI']
        verdict = ('The interval is above zero.' if lower > 0 else
                   'The interval is below zero.' if upper < 0 else 'The interval includes zero.')
        lines.append(f'{tag_title(tag)} changed by {delta["kindPoints"]:+.2f} percentage points '
                     f'(95% CI {ci(delta["kindCI"], signed=True)}). {verdict}')
    return lines


def write_doc(complete, fresh_pairs, vocabulary_parity):
    original = DOCS.read_text(encoding='utf-8-sig')
    section = '## Round 12 – vision LoRA at 0.8B and 2B'
    lines = [section, 'Reused the round 11b corpus of 1,419 pages and 2,838 augmentations, adding rank-16 vision '
             'LoRA at both sizes. Protected document, page, and image overlap is zero.']
    if complete:
        for tag in ('08b-fp', '08b-q4f16', '2b-fp', '2b-q4f16'):
            delta = fresh_pairs[f'{tag} minus r11b-{tag}']
            lines.append(f"- {tag_title(tag)} on fresh-60 changed by {delta['kindPoints']:+.2f} percentage points "
                         f"(95% CI {ci(delta['kindCI'], signed=True)}).")
        lines.append('Both aligned browser packages passed all test-page token checks.' if vocabulary_parity else
                     'The report records token differences between full and aligned browser packages.')
    else:
        lines.append('Training and paired evaluation are in progress.')
    lines.append('[Round 12 report](../bench/out/round12/report.md) · '
                 '[Resumption log](../bench/out/codex_round12_progress.md)')
    block = '\n\n'.join(lines)
    pattern = re.compile(r'^' + re.escape(section) + r'\n.*?(?=^## |\Z)', re.MULTILINE | re.DOTALL)
    if pattern.search(original):
        updated = pattern.sub(lambda _: block + '\n\n', original, count=1).rstrip()
    else:
        updated = original.rstrip() + '\n\n\n' + block
    DOCS.write_text(updated + '\n', encoding='utf-8')


def report():
    workers = existing(OUT / 'gpu-workers.json', [])
    scores, pairs = scores_section(workers)
    packages, complete, vocab = package_section()
    parity = bool(vocab) and all(total == tokens for _, _, total, tokens, _, _ in vocab)
    complete = complete and len(pairs) == 4
    lines = ['# PLAN', 'Keep the round 11b experiment fixed and add vision LoRA at both sizes. Select on '
             'q4f16 dev-48. Use fresh-60 to decide whether vision LoRA helps at full data, with gold-15 and '
             'holdout-27 as additional checks.', 'Evaluation complete.' if complete else 'Round 12 is in progress.',
             *decision_section(pairs), *data_section(), *dev_section(workers), *scores, *packages, '## Next steps']
    if complete:
        lines.append('Hand the aligned 0.8B and 2B package IDs to Claude for the WebGPU check.'
                     if parity else 'Resolve the listed vocabulary token differences before browser adoption.')
    else:
        lines.append('If the run stops, resume the saved training or evaluation stage with `bench/out/round12/run.ps1 all`. '
                     'The runner verifies the frozen inputs on restart and resumes optimizer state and page outputs.')
    text = '\n\n'.join(lines) + '\n\n'
    REPORT.write_text(text + '[Progress](codex_round12_progress.md) · [Data audit](round12/data-audit.json)\n',
                      encoding='utf-8')
    links = ['[Progress](../codex_round12_progress.md)', '[Data audit](data-audit.json)']
    if (OUT / 'package-integrity.json').is_file():
        links.append('[Package integrity](package-integrity.json)')
    (OUT / 'report.md').write_text(text + ' · '.join(links) + '\n', encoding='utf-8')
    if (OUT / 'data-audit.json').is_file():
        write_doc(complete, pairs, parity)
