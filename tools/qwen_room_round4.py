"""Finish the existing round-three QAT run and benchmark its compact vocabulary."""

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
from types import SimpleNamespace

from qwen_room_run import GOLD, MODELS, ROOT, key, measure, point_browser, publish, python, read, render, write

RUN = MODELS / 'qwen-plan-runs/round3'
PROGRESS = ROOT / 'bench/out/codex_round4_progress.md'
BROWSER = MODELS / 'qwen-plan-q4f16-r3'
COMPACT = MODELS / 'qwen-plan-q4f16-r3-9lang'
COMPACT_FP = MODELS / 'qwen-plan-fp-r3-9lang'
COORD = Path('C:/iron/lanes/coord-gpu.md')
TRAIN_PID = ROOT / 'bench/out/qwen-room-round3/round3-qat-resume2.pid'


def note(message):
    with PROGRESS.open('a', encoding='utf-8') as output:
        output.write(f'\n- {datetime.now():%Y-%m-%d %H:%M} · {message}\n')
    print(message, flush=True)


def check_coord():
    lines = COORD.read_text(encoding='utf-8', errors='replace').splitlines()
    updates = [line for line in lines if re.match(
        r'^(?:\s*[-*]\s*)?(?:RESUME OK|(?:STATUS:\s*)?PAUS(?:E|ING|ED)\b)', line, re.I)]
    if updates and not re.match(r'^(?:\s*[-*]\s*)?RESUME OK\b', updates[-1], re.I):
        raise RuntimeError('GPU hold at page checkpoint. ' + updates[-1])


def require_free_gpu():
    check_coord()
    ids = [21840]
    if TRAIN_PID.is_file():
        ids.append(int(TRAIN_PID.read_text(encoding='utf-8-sig').strip()))
    command = f"Get-Process -Id {','.join(map(str, ids))} -ErrorAction SilentlyContinue | Where-Object ProcessName -eq 'python' | Select-Object -ExpandProperty Id"
    output = subprocess.check_output(['powershell.exe', '-NoProfile', '-Command', command + '; exit 0'], text=True)
    if output.strip() or not (RUN / 'qat/epoch-03.complete.json').is_file():
        raise RuntimeError('Wait for the resumed QAT process to exit and epoch-03.complete.json to exist')
    command = 'Get-Process llama-server,llama-mtmd-cli -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id'
    output = subprocess.check_output(['powershell.exe', '-NoProfile', '-Command', command + '; exit 0'], text=True)
    if output.strip():
        raise RuntimeError('A llama engine is active: ' + output.strip())


def select_checkpoint(provider, batch):
    qat_curve = RUN / 'qat-curve.json'
    qat = read(qat_curve)
    result = RUN / 'qat/epoch-03'
    adapter = result.with_suffix('.safetensors')
    score = measure(result, adapter, RUN / 'dev.json',
                    SimpleNamespace(provider=provider, dev_batch=batch), 'q4f16')
    if not any(row['epoch'] == 3 for row in qat):
        qat.append(dict(phase='qat', epoch=3, adapter=str(adapter), model=str(result / 'q4f16'), q4f16=score))
        write(qat_curve, qat)
    fp = max(read(RUN / 'fp-curve.json'), key=key)
    best_qat = max(qat, key=key)
    selected = max((fp, best_qat), key=key)
    publish(selected, BROWSER)
    point_browser(BROWSER)
    write(RUN / 'selection.json', dict(fp=fp, qat=best_qat, selected=selected, browserModel=str(BROWSER)))
    note(f'A · QAT epoch 3 dev q4f16 F1 {score["f1"]:.2%}, {score["secondsPerPage"]:.2f} s/page. '
         f'Selected {selected["phase"]} epoch {selected["epoch"]} ({selected["q4f16"]["f1"]:.2%} F1).')
    render('round3')
    return selected


def gold_eval(tag, *options):
    check_coord()
    path = GOLD / f'results-{tag}.json'
    python('eval', '--out', path, *options)
    return read(path)


def score(*tags):
    return subprocess.check_output(['node', str(GOLD / 'score.mjs'), *tags], cwd=ROOT, encoding='utf-8')


def compare(original, compact, rows):
    before = read(GOLD / f'results-{original}.json')
    after = read(GOLD / f'results-{compact}.json')
    pairs = list(zip(before, after, strict=True))
    assert all(a['id'] == b['id'] for a, b in pairs)
    return dict(pages=len(pairs), identicalAnswers=sum(a['answer'] == b['answer'] for a, b in pairs),
                identicalRooms=sum(a['rooms'] == b['rooms'] for a, b in pairs),
                identicalRemappedIds=sum(a['tokenIds'] == [rows[i] for i in b['tokenIds']] for a, b in pairs),
                changedPages=[a['id'] for a, b in pairs if a['answer'] != b['answer']],
                timings={tag: timings(group) for tag, group in [(original, before), (compact, after)]})


def timings(rows):
    elapsed = sum(r['secs'] for r in rows)
    decode = sum(r.get('decodeSeconds', 0) for r in rows)
    return dict(secondsPerPage=elapsed / len(rows),
                decodeTokensPerSecond=sum(r['completion'] - 1 for r in rows) / decode if decode else None)


def compact_run(selected, provider, full_fp):
    from qwen_plan_train import BASE

    if not COMPACT.exists():
        args = ['--base', BASE, '--adapter', selected['adapter'], '--fp-out', COMPACT_FP]
        python('vocab', '--source', BROWSER, '--train', RUN / 'train.json', '--out', COMPACT, *args,
               '--prompts', ROOT / 'tools/qwen_plan_train.py', ROOT / 'bench/out/vlm_cmp/run.mjs')
    elif not COMPACT_FP.is_dir():
        from tempfile import TemporaryDirectory
        from qwen_room_vocab import save_fp

        with TemporaryDirectory(prefix='qwen-vocab-fp-', dir=MODELS) as tmp:
            staged = Path(tmp) / 'model'
            save_fp(BASE, Path(selected['adapter']), COMPACT, staged, read(COMPACT / 'retained-token-ids.json'))
            staged.rename(COMPACT_FP)
    report = read(COMPACT / 'vocab-report.json')
    note(f'B · {report["rowsBefore"]:,} → {report["rowsKept"]:,} vocabulary rows. '
         f'ONNX files {report["q4f16BytesBefore"]:,} → {report["q4f16BytesAfter"]:,} bytes.')
    gold_eval('r3-q4f16-9lang', '--onnx', COMPACT, '--specialize', '--provider', provider)
    rows = read(COMPACT / 'retained-token-ids.json')
    comparisons = {'q4f16': compare('r3-q4f16', 'r3-q4f16-9lang', rows)}
    tags = ['r3-q4f16', 'r3-q4f16-9lang']
    if full_fp:
        gold_eval('r3-fp-9lang', '--merged', '--base', COMPACT_FP)
        comparisons['fp'] = compare('r3-fp', 'r3-fp-9lang', rows)
        tags += ['r3-fp', 'r3-fp-9lang']
    write(RUN / 'vocab-gold-parity.json', comparisons)
    output = score(*tags)
    (RUN / 'vocab-gold-scores.txt').write_text(output, encoding='utf-8')
    note('B · ' + json.dumps(comparisons, ensure_ascii=False))
    print(output, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--provider', default='CUDAExecutionProvider')
    parser.add_argument('--dev-batch', type=int, default=8)
    parser.add_argument('--skip-vocab', action='store_true')
    parser.add_argument('--fp-vocab-gold', action='store_true')
    args = parser.parse_args()

    require_free_gpu()
    os.environ['QWEN_ROUND4_GPU_COORD'] = '1'
    write(RUN / 'status.json', dict(stage='QAT epoch 3 dev evaluation'))
    selected = select_checkpoint(args.provider, args.dev_batch)
    write(RUN / 'status.json', dict(stage='gold evaluation'))
    gold_eval('r3-fp', '--adapter', selected['adapter'])
    gold_eval('r3-q4f16', '--onnx', BROWSER, '--specialize', '--provider', args.provider)
    output = score('after-automatic', 'qwen', 'qwen08-base-pt', 'r3-fp', 'r3-q4f16')
    (RUN / 'gold-scores.txt').write_text(output, encoding='utf-8')
    note('A · ' + ' / '.join(re.findall(r'(?m)^r3-.*$', output)))
    write(RUN / 'status.json', dict(stage='complete'))
    render('round3')
    if not args.skip_vocab:
        compact_run(selected, args.provider, args.fp_vocab_gold)


if __name__ == '__main__':
    main()
