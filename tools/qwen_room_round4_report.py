"""Render the round-four report from completed manifests and benchmark results."""

from collections import Counter
import json
import re

from qwen_room_round4 import BROWSER, COMPACT, COMPACT_FP, GOLD, ROOT, RUN, score, timings
from qwen_plan_data import read

WORK = ROOT / 'bench/out/inkling-round4'
REPORT = ROOT / 'bench/out/codex_round4_report.md'
INK = 'Inkling-2-Mini-GSQ-RCO-IQ3_S'
REFERENCE = '121/129 (93.8%)'


def maybe(path, default=None):
    return read(path) if path.is_file() else default


def mb(size):
    return f'{size / 1e6:,.1f} MB'


def total(folder):
    return sum(p.stat().st_size for p in folder.rglob('*') if p.is_file())


def gold_results():
    options = ['r3-fp', 'r3-q4f16', 'r3-fp-9lang', 'r3-q4f16-9lang', 'ink', 'ink-e96', 'ink-e64', 'ink-e48']
    options += [f'{m}-{p}-{t}' for m in ('q36', 'g4') for p in ('plain', 'worked') for t in ('off', 'on')]
    required = [r['id'] for r in read(GOLD / 'pages.json')]
    rows = {}
    for tag in options:
        measured = maybe(GOLD / f'results-{tag}.json', [])
        if [r['id'] for r in measured] == required:
            rows[tag] = measured
    result = {}
    if rows:
        output = score(*rows)
        for tag, measured in rows.items():
            match = re.search(rf'(?m)^{tag}: (\d+) labels.*?\n([^\n]+)', output)
            labels = int(match[1])
            hits = sum(int(n) for n in re.findall(r' (\d+)/\d+(?=\s|$)', match[2]))
            result[tag] = dict(hits=hits, labels=labels, **timings(measured),
                               failedPages=sum(r.get('rooms') is None for r in measured),
                               cappedWithoutRooms=[r['id'] for r in measured if r.get('finish') == 'length' and not r.get('rooms')],
                               thinkingPages=sum(r.get('reasoningChars', 0) > 0 for r in measured))
    return result


def label(result):
    return f'{result["hits"]}/{result["labels"]} ({result["hits"]/result["labels"]:.1%})'


def gold_cells(results, tag):
    if tag not in results:
        return 'Pending | Pending'
    r = results[tag]
    return f'{label(r)} | {r["secondsPerPage"]:.2f}'


def a_report(lines, results):
    lines += ['## A. Round 3 checkpoint and gold results', '']
    picked = maybe(RUN / 'selection.json')
    if picked:
        p = picked['selected']
        train = read(RUN / 'qat/train-curve.json')[-1]
        lines += [
            f'QAT epoch 3 finished at {train["pages"]} training pages and resumed from page {train["resumedAt"]}.',
            f'**{p["phase"].upper()} epoch {p["epoch"]}** won on dev q4f16 F1 at {p["q4f16"]["f1"]:.2%}.',
            f'The test page uses the selected package at `{BROWSER.relative_to(ROOT).as_posix()}`.',
            '',
            '| Candidate | q4f16 dev F1 | PDF anchor recall | Seconds/page |',
            '| --- | ---: | ---: | ---: |',
        ]
        for row in read(RUN / 'qat-curve.json'):
            q = row['q4f16']
            lines.append(f'| QAT epoch {row["epoch"]} | {q["f1"]:.2%} | {q["pdfAnchorRecall"]:.2%} | {q["secondsPerPage"]:.2f} |')
        lines.append('')
    else:
        lines += ['Checkpoint selection is pending epoch-3 completion and dev evaluation.', '']
    lines += [
        '| Model | Gold right kind and box | Seconds/page |', '| --- | ---: | ---: |',
        f'| Inkling, worked example and lexicon | {REFERENCE} | 24.10 |',
        '| Qwen3.5-0.8B base FP16 | 13/129 (10.1%) | 15.30 |',
        f'| Round 3 FP16 | {gold_cells(results, "r3-fp")} |',
        f'| Round 3 q4f16 | {gold_cells(results, "r3-q4f16")} |',
        '', 'See the [round 3 report](codex_qwen08_train_report3.md) for training and holdout details.', '',
    ]


def b_report(lines, results):
    lines += ['## B. Nine-language vocabulary', '']
    final = COMPACT / 'vocab-report.json'
    smoke = ROOT / 'bench/out/qwen-room-round3/vocab-qat2-smoke/vocab-report.json'
    report = maybe(final) or maybe(smoke)
    if not report:
        lines += ['Vocabulary package validation is pending.', '']
        return
    old, new = report['rowsBefore'], report['rowsKept']
    before, after = report['q4f16BytesBefore'], report['q4f16BytesAfter']
    lines += [
        f'{old:,} → {new:,} rows ({1-new/old:.1%} removed). ONNX files went from {mb(before)} to {mb(after)}, saving {mb(before-after)}.',
        f'Token ID sequences match after remapping on all nine languages and {report["trainingPromptAndAnswerTexts"]:,} training and prompt texts. The nine languages and their JSON examples round-trip exactly.',
        'The retained rows in the tied packed embedding and head matched byte for byte. Added tokens, vision IDs and the complete BPE dependency closure were remapped and kept.',
    ]
    if final.is_file():
        lines.append(f'The complete q4f16 package at `{COMPACT.relative_to(ROOT).as_posix()}` is '
                     f'{mb(total(COMPACT))}, down from {mb(total(BROWSER))}.')
        if COMPACT_FP.is_dir():
            lines.append(f'The merged package at `{COMPACT_FP.relative_to(ROOT).as_posix()}` is {mb(total(COMPACT_FP))}. '
                         f'The tied FP16 table shrank by {mb((old-new)*1024*2)}.')
        lines.append('The Node Transformers.js loader checks the processor and vision IDs. WebGPU execution in the dev page remains for Claude to check.')
        lines.append('Gold timing uses ONNX Runtime CUDA for q4f16 and PyTorch CUDA graphs for FP16.')
    else:
        lines.append('These preliminary results use a QAT epoch-2 smoke export. The final package awaits checkpoint selection.')
    lines += ['', '| Model | Gold right kind and box | Seconds/page | Decode tokens/s |',
              '| --- | ---: | ---: | ---: |']
    for tag in ('r3-q4f16', 'r3-q4f16-9lang', 'r3-fp', 'r3-fp-9lang'):
        decode = results.get(tag, {}).get('decodeTokensPerSecond')
        lines.append(f'| {tag} | {gold_cells(results, tag)} | {f"{decode:.2f}" if decode else "Pending"} |')
    parity = maybe(RUN / 'vocab-gold-parity.json', {})
    for name, p in parity.items():
        lines.append(f'\n{name} had {p["identicalAnswers"]}/{p["pages"]} text-identical answers, '
                     f'{p["identicalRooms"]}/{p["pages"]} identical parsed room arrays and '
                     f'{p["identicalRemappedIds"]}/{p["pages"]} identical remapped generated sequences.')
    estimates = report['asciiRemovalScenarios']
    lines += ['', 'Using the local task text as a frequency proxy, ASCII caps of 64,000 and 32,000 rows '
              f'would save a further {mb(estimates["64000"]["q4f16Bytes"])} and {mb(estimates["32000"]["q4f16Bytes"])} '
              'after taking BPE closure. Broad-corpus frequency and accuracy were unmeasured.', '']


def offload_text(run):
    return ' / '.join(line.split(':', 1)[-1].strip() for line in run.get('offload', [])
                      if 'offloaded' in line or 'model buffer size' in line)


def dev_result(tag):
    result = WORK / f'{tag}-dev-score.json'
    if result.is_file():
        return read(result)
    pages = read(WORK / 'dev20.json')
    rows = maybe(WORK / f'results-{tag}-dev.json', [])
    if [r['id'] for r in rows] != [p['id'] for p in pages]:
        return None
    from qwen_room_eval import scores

    prepared = [dict(r, imageTokens=0, prompt=r.get('prompt') or 0, completion=r.get('completion') or 0) for r in rows]
    dev = scores(prepared, pages)
    dev.pop('imageTokensPerPage')
    result.write_text(json.dumps(dev, indent=2) + '\n', encoding='utf-8')
    return dev


def c_report(lines, results):
    lines += ['## C. Inkling expert pruning', '']
    profile = WORK / 'router-mass.jsonl'
    if profile.is_file():
        with profile.open(encoding='utf-8') as source:
            measured = [json.loads(line) for line in source if line.endswith('\n') and line.strip()]
        count = Counter(phase for row in measured for phase in row['phases'])
        reasoned = sum(row.get('reasoningBytes', 0) > 0 for row in measured)
        lines.append(f'Recorded {len(measured)}/300 training plans, including {count["generated"]}/50 decode traces. '
                     f'Explicit reasoning blocks appeared on {reasoned} regenerated pages.')
        if len(measured) == 300:
            lines.append('Ranking uses router-weight mass across worked-example prompts, stored answers and the regenerated decode traces. '
                         'The profiler folds all three core visits into each physical layer. '
                         'Each sliced GGUF preserves the original tensor quantization types and top-8 routing.')
    lines += ['Gold uses the app worked example and lexicon. Dev box F1 requires the correct room kind and IoU ≥ 0.50.',
              'Peak VRAM is whole-device use, sampled during the run. GGUF sizes exclude the shared 641.8 MB projector.',
              'All 49 offloadable layers on CUDA still leave the input embedding on the host by design in llama.cpp.',
              '', '| Experts/layer | Gold score | Gold s/page | Dev box F1 | Dev anchor recall | Dev s/page | GGUF | Peak VRAM | Offload |',
              '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |']
    saliency = []
    for experts in (128, 96, 64, 48):
        tag = 'ink' if experts == 128 else f'ink-e{experts}'
        run = maybe(WORK / f'{tag}-run.json', {})
        pruned = maybe(ROOT / f'.local/blueprint-vision/round4/{INK}-e{experts}.json', {})
        dev = dev_result(tag)
        dev_cells = f'{dev["f1"]:.2%} | {dev["pdfAnchorRecall"]:.2%} | {dev["secondsPerPage"]:.2f}' if dev else 'Pending | Pending | Pending'
        size = run.get('modelBytes') or pruned.get('bytes')
        if experts == 128 and not size:
            size = (ROOT / f'.local/blueprint-vision/{INK}.gguf').stat().st_size
        peak = f'{run["peakMiB"]:,} MiB' if 'peakMiB' in run else ('Historical' if experts == 128 else 'Pending')
        gold = gold_cells(results, tag) if experts != 128 or tag in results else f'{REFERENCE} | 24.10'
        if experts == 128 and not run:
            dev_cells = '— | — | —'
        lines.append(f'| {experts} | {gold} | {dev_cells} | {mb(size) if size else "Pending"} | '
                     f'{peak} | {offload_text(run) or ("Historical" if experts == 128 else "Pending")} |')
        if pruned:
            summary = (f'{experts} experts retained {pruned["retainedMassMean"]:.1%} of routing mass on average '
                       f'({pruned["retainedMassMin"]:.1%} in the lowest layer)')
            if 'retainedReapMean' in pruned:
                summary += (f' and {pruned["retainedReapMean"]:.1%} of weighted output norm, with '
                            f'{pruned["reapTopExpertsOverlapMean"]:.1%} overlap with the REAP ranking')
            saliency.append(summary)
    lines += ['']
    if saliency:
        lines += ['. '.join(saliency) + '.', '']
    capped = [(tag, results[tag]['cappedWithoutRooms']) for tag in ('ink-e96', 'ink-e64', 'ink-e48') if tag in results]
    for tag, pages in capped:
        if len(pages) == 15:
            lines += [f'{tag} reached the app’s 6,000-token cap and returned zero rooms on all 15 gold pages.', '']
        elif pages:
            lines += [f'{tag} reached the app’s 6,000-token cap and returned zero rooms on '
                      + ', '.join(pages) + '.', '']


def d_report(lines, results):
    lines += ['## D. Bigger MoEs', '', '| Model | Prompt | Thinking | Gold score | Seconds/page | Pages with reasoning |',
              '| --- | --- | --- | ---: | ---: | ---: |',
              f'| Inkling reference | Worked | Low | {REFERENCE} | 24.10 | — |']
    decisions = maybe(WORK / 'candidate-thinking-decisions.json', {})
    for tag, title in [('q36', 'Qwen3.6-35B-A3B'), ('g4', 'Gemma 4-26B-A4B')]:
        for thinking in ('off', 'on'):
            for mode in ('plain', 'worked'):
                key = f'{tag}-{mode}-{thinking}'
                count = results.get(key, {}).get('thinkingPages', 'Pending')
                if thinking == 'on' and decisions.get(tag) is False:
                    lines.append(f'| {title} | {mode.title()} | {thinking} | Skipped | — | — |')
                    continue
                lines.append(f'| {title} | {mode.title()} | {thinking} | {gold_cells(results, key)} | {count} |')
    lines.append('')
    for tag, title in [('q36', 'Qwen3.6-35B-A3B'), ('g4', 'Gemma 4-26B-A4B')]:
        if decisions.get(tag) is not False:
            continue
        probe = [r for p in ('plain', 'worked') for r in maybe(GOLD / f'results-{tag}-{p}-on.json', [])]
        if probe:
            times = ', '.join(f'{r["secs"]:.1f} s' for r in probe)
            capped = sum(r.get('finish') == 'length' and not r.get('rooms') for r in probe)
            count = len(probe)
            noun = 'probe' if count == 1 else 'probes'
            outcome = 'Each reached' if capped == count and count > 1 else 'The probe reached' if capped == count else f'{capped} reached'
            lines += [f'{title} thinking-on stopped after {count} {noun} at {times}. '
                      f'{outcome} the 6,000-token cap with zero rooms.', '']
        else:
            lines += [f'{title} thinking-on was skipped because the thinking-off run exceeded 12 s/page or had a failed request.', '']
    for tag, title in [('q36', 'Qwen3.6-35B-A3B'), ('g4', 'Gemma 4-26B-A4B')]:
        if not any(r['hits'] > 121 for key, r in results.items() if key.startswith(tag + '-')):
            continue
        estimate = maybe(WORK / f'{tag}-q4-estimate.json')
        run = maybe(WORK / f'{tag}-off-run.json')
        if estimate and run:
            budget = estimate['budgetBytes'] - run['projectorBytes'] - 1536 * 2**20
            keep = min(estimate['experts'], (budget - estimate['fixedQ4Bytes']) * estimate['experts']
                       // estimate['routedQ4Bytes'])
            lines += [f'{title} estimates to {mb(estimate["fullQ4Bytes"])} in Q4_K. '
                      f'A 16 GB weight-only budget retains up to {estimate["expertsThatFit"]}/{estimate["experts"]} experts per layer. '
                      f'Allowing for the measured projector size and 1.5 GiB for runtime reduces the estimate to {keep}. '
                      'These are size estimates. Accuracy after pruning remains unmeasured.', '']


def recommendation(lines, results):
    lines += ['## Recommendation', '']
    compact = results.get('r3-fp-9lang')
    if compact:
        lines.append(f'Use the nine-language PyTorch FP16 export for CUDA room-kind and box detection. '
                     f'It scored {label(compact)} at {compact["secondsPerPage"]:.2f} s/page. '
                     'Qwen returns room kinds and boxes. Inkling also returns printed labels and dimensions.')
        lines.append('')
    if any(r['hits'] > 121 for tag, r in results.items() if tag.startswith(('q36-', 'g4-'))):
        best = max((tag for tag in results if tag.startswith(('q36-', 'g4-'))),
                   key=lambda tag: (results[tag]['hits'], -results[tag]['secondsPerPage']))
        lines.append(f'{best} led the gold benchmark at {label(results[best])}. Compare its runtime and GPU fit before replacing Inkling.')
    elif all(tag in results for tag in ('ink-e96', 'ink-e64', 'ink-e48', 'q36-plain-off', 'g4-worked-off')):
        viable = [tag for tag in ('ink-e96', 'ink-e64', 'ink-e48') if results[tag]['hits'] >= 119]
        if viable:
            lines.append(f'Use {viable[-1]} for local inference if the measured CPU/GPU placement is acceptable. '
                         'It is the smallest measured Inkling variant within two gold labels of the worked-example reference.')
        else:
            lines.append('Keep full Inkling for label and dimension extraction. '
                         'Use the nine-language q4f16 package for a smaller browser download after WebGPU validation.')
    else:
        lines.append('Keep the worked-example Inkling configuration as the reference while the remaining benchmarks run.')


def main():
    results = gold_results()
    lines = ['# Round 4 floor-plan VLM benchmark', '',
             'The gold benchmark contains 15 pages and 129 printed labels. A hit requires the correct room kind and a box over the label.', '']
    a_report(lines, results)
    b_report(lines, results)
    c_report(lines, results)
    d_report(lines, results)
    recommendation(lines, results)
    temp = REPORT.with_suffix('.tmp')
    temp.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    temp.replace(REPORT)


if __name__ == '__main__':
    main()
