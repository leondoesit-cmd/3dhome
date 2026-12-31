"""Train round 11b in release order and resume from the saved phase or page."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

from qwen_round11b_data import CAP, OUT, ROOT, RUN, SIZES, SPLITS, base, read, verify_current, write


RATES = {'0.8B': {'fp': ('8e-5', '4e-5'), 'qat': ('6e-5', '2e-5')},
         '2B': {'fp': ('6e-5', '3e-5'), 'qat': ('4.5e-5', '1.5e-5')}}
PROVIDER = 'CUDAExecutionProvider'
INITIAL08 = RUN.parent / 'round3/qat/epoch-03.safetensors'


def tool(module, *args):
    return [sys.executable, '-B', '-u', str(ROOT / f'tools/{module}.py'), *map(str, args)]


def model_tag(size):
    return '08b' if size == '0.8B' else '2b'


def full_package(size):
    return ROOT / f'models/qwen-plan-q4f16-r11b-{model_tag(size)}'


def inspect_template(size):
    name = ROOT / f'models/hf/onnx-community/Qwen3.5-{size}-ONNX'
    layout = OUT.parent / ('qwen-room-round3/onnx-layout.json' if size == '0.8B' else 'size-test/onnx-layout-2b.json')
    return name, layout


def export(size, adapter, output):
    if output.is_dir():
        report = read(output / 'export-report.json')
        if Path(report['adapter']) != adapter.resolve():
            raise ValueError(f'Existing export uses a different adapter: {output}')
        return
    template, plan = inspect_template(size)
    subprocess.run(tool('qwen_room_export', '--template', template, '--base', base(size), 'export',
                        '--plan', plan, '--adapter', adapter, '--out', output),
                   env={**os.environ, 'CUDA_VISIBLE_DEVICES': '-1'}, check=True)


def evaluate(size, pages, result, model, summary=None, grammar=False):
    from qwen_round11b_gpu import gpu

    ids = [p['id'] for p in read(pages)]
    if result.exists() and [p['id'] for p in read(result)] == ids and (not summary or summary.exists()):
        return
    args = ['--pages', pages, '--out', result, '--base', base(size), '--read-names', '--max-tokens', CAP]
    if model.suffix == '.safetensors':
        args += ['--adapter', model]
    else:
        args += ['--onnx', model, '--provider', PROVIDER, '--specialize']
    if summary:
        args += ['--summary', summary]
    if grammar:
        args += ['--room-grammar']
    gpu(f'{model_tag(size)}-{result.parent.name}-{result.stem}', tool('qwen_room_eval', *args))
    if [p['id'] for p in read(result)] != ids:
        raise ValueError(f'Evaluation output is incomplete: {result}')


def selection_key(entry):
    return entry['wholeNames'], entry['f1'], -entry['invalidPages']


def fit(size, phase, initial):
    from qwen_plan_data import KINDS
    from qwen_room_eval import iou, matching
    from qwen_round11b_gpu import gpu, progress

    directory = RUN / size / phase
    dev = read(SPLITS['dev'])
    curves = []
    cached_qat = size == '2B' and phase == 'qat'
    features = RUN / size / ('qat-vision-cuda' if cached_qat else 'features')
    for epoch in range(1, 4):
        name = f'epoch-{epoch:02}'
        adapter = directory / f'{name}.safetensors'
        if not adapter.with_suffix('.complete.json').is_file():
            lr, merger_lr = RATES[size][phase]
            args = ['--base', base(size), '--pages', RUN / 'train.json', '--out', directory, '--epochs', epoch,
                    '--rank', 32, '--alpha', 64, '--seed', 93508, '--accumulate', 4, '--microbatch', 1,
                    '--lr', lr, '--merger-lr', merger_lr, '--feature-cache', features,
                    '--checkpoint-every-updates', 10, '--recycle-after-pages', 320,
                    '--cuda-cache-limit-mib', 6144 if size == '0.8B' else 11264]
            if initial:
                args += ['--resume', initial]
            if phase == 'qat':
                args += ['--qat-plan', inspect_template(size)[1], '--qat-vision-provider',
                         'CUDAExecutionProvider' if cached_qat else 'CPUExecutionProvider',
                         '--no-qat-cpu-arena']
            if cached_qat:
                args += ['--qat-cache-only']
            gpu(f'{model_tag(size)}-{phase}-{name}', tool('qwen_room_train', *args))
        model = directory / name / 'q4f16'
        results, summary = model.parent / 'dev.json', model.parent / 'dev-score.json'
        export(size, adapter, model)
        evaluate(size, SPLITS['dev'], results, model, summary)
        score = read(summary)
        whole = sum(matching([x for x in p['labels'] if x['name']], r['rooms'] or [],
                             lambda a, b: KINDS[a['kind']] == b['type'] and a['name'] == b['name'] and
                             iou(a['box'], b['box']) >= .5)
                    for p, r in zip(dev, read(results), strict=True))
        curves.append(dict(phase=phase, epoch=epoch, adapter=str(adapter), model=str(model),
                           wholeNames=whole, **score))
        write(RUN / size / f'{phase}-selection.json', curves)
        progress(f'{size} {phase} epoch {epoch} scored {whole} whole names and {score["f1"]:.3f} q4f16 dev F1.')
    return max(curves, key=selection_key)


def train(size):
    from qwen_round11b_gpu import gpu, progress

    selection = RUN / size / 'selection.json'
    if selection.is_file():
        return read(selection)['selected']
    start = INITIAL08 if size == '0.8B' else None
    fp = fit(size, 'fp', start)
    if size == '2B' and not (OUT / 'feature-prewarm-2B-cuda.json').exists():
        gpu('2b-qat-vision-cache', tool('qwen_round11b_features', size, '--cuda'))
    qat = fit(size, 'qat', Path(fp['adapter']))
    chosen = max((fp, qat), key=selection_key)
    write(selection, dict(fp=fp, qat=qat, selected=chosen, initialization=str(start or base(size)), rates=RATES[size]))
    progress(f'Selected {size} {chosen["phase"]} epoch {chosen["epoch"]} by q4f16 dev-48 whole names.')
    return chosen


def release(size, selected):
    from qwen_room_data import NAMED_PROMPT
    from qwen_room_run import publish
    from qwen_round11b_vocab import export_vocab, verify_parity
    from qwen_round11b_gpu import progress

    full = full_package(size)
    if not full.exists():
        publish(selected, full)
    cfg = read(full / 'config.json')
    cfg['room_reader'] = dict(prompt=NAMED_PROMPT, names=True)
    write(full / 'config.json', cfg)
    compact = export_vocab(full, RUN / 'train.json')
    export_vocab(full, RUN / 'train.json', legacy=True)
    tag = model_tag(size)
    for name in ('fresh', 'gold15', 'holdout'):
        folder = OUT / name
        folder.mkdir(exist_ok=True)
        pages = folder / 'pages.json'
        shutil.copyfile(SPLITS[name], pages)
        for precision, model in [('fp', Path(selected['adapter'])), ('q4f16', full), ('eu-he-ar', compact)]:
            evaluate(size, pages, folder / f'results-{tag}-{precision}.json', model)
        verify_parity(full, compact, folder, tag)
    progress(f'{size} completed all three test sets. Per-page vocabulary parity is recorded alongside predictions.')


def baseline_fresh():
    folder = OUT / 'fresh'
    for precision, model in [('fp', Path(read(RUN.parent / 'round9/selection.json')['selected']['adapter'])),
                             ('q4f16', ROOT / 'models/qwen-plan-q4f16-r9')]:
        evaluate('0.8B', folder / 'pages.json', folder / f'results-r9-{precision}.json', model)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('fit-08', 'all', 'report'))
    stage = parser.parse_args().stage
    os.environ['QWEN_PROGRESS_PATH'] = str(OUT.parent / 'codex_round11b_progress.md')
    os.environ['QWEN_PAUSE_PATH'] = str(OUT / 'gpu-pause.flag')
    verify_current()
    if stage == 'fit-08':
        train('0.8B')
    elif stage == 'all':
        from qwen_round11b_parity_probe import run_cuda_controls, validate_aligned_browser

        for size in SIZES:
            release(size, train(size))
            run_cuda_controls(size)
            if size == '0.8B':
                validate_aligned_browser()
        baseline_fresh()
        verify_current()
    if stage in ('all', 'report'):
        from qwen_round11b_report import report
        report()


if __name__ == '__main__':
    main()
