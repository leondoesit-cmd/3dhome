"""Run the frozen round 11b schedule with a trainable vision tower."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess

import qwen_round11b_data as baseline
from qwen_round11b_data import CAP, ROOT, SIZES, SPLITS, base, read, sha256, write
from qwen_round11b_run import INITIAL08, PROVIDER, RATES, inspect_template, model_tag, selection_key, tool


OUT = ROOT / 'bench/out/round12'
RUN = baseline.RUN.with_name('round12')
TRAIN = baseline.RUN / 'train.json'
PROGRESS = OUT.with_name('codex_round12_progress.md')


def verify_data():
    from qwen_round11b_gpu import progress

    refs = baseline.protected_fingerprints()
    if refs != read(baseline.OUT / 'protected-fingerprints.json'):
        raise ValueError('Protected fingerprints differ from round 11b')
    frozen = read(baseline.OUT / 'training-fingerprints.json')
    digest = sha256(TRAIN)
    if digest != frozen['manifest']:
        raise ValueError('Training manifest differs from round 11b')
    pages = read(TRAIN)
    baseline.verify_train_pages(pages)
    overlap, images = baseline.audit_overlap(pages, refs)
    if images != frozen['images'] or overlap != read(baseline.OUT / 'data-audit.json')['overlap']:
        raise ValueError('Training fingerprints or overlap audit differ from round 11b')
    write(OUT / 'data-audit.json', dict(trainManifestSHA256=digest, originals=len(pages),
          variants=sum(len(p['variants']) for p in pages), targets=baseline.targets(pages),
          freshFreeze=read(SPLITS['fresh'].with_name('freeze.json')), overlap=overlap,
          splitSHA256={k: v['manifest'] for k, v in refs.items()}))
    progress(f'Verified the round 11b manifest, {len(images):,} frozen images, '
             'fresh-60 SHA-256 manifest, and zero protected document, page, or image overlap.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('audit', 'all', 'report'))
    stage = parser.parse_args().stage
    OUT.mkdir(exist_ok=True)
    os.environ.update(QWEN_PROGRESS_PATH=str(PROGRESS), QWEN_PAUSE_PATH=str(OUT / 'gpu-pause.flag'),
                      QWEN_GPU_ROUND='round 12')
    if stage in ('audit', 'all'):
        verify_data()
    if stage == 'all':
        for size in SIZES:
            release(size, train(size))
        baseline.verify_current()
    if stage in ('all', 'report'):
        from qwen_round12_report import report
        report()


def train_epoch(size, phase, epoch, initial, directory):
    from qwen_round11b_gpu import gpu

    name = f'epoch-{epoch:02}'
    adapter = directory / f'{name}.safetensors'
    if not adapter.with_suffix('.complete.json').is_file():
        lr, merger_lr = RATES[size][phase]
        args = ['train', '--base', base(size), '--pages', TRAIN, '--out', directory, '--epochs', epoch,
                '--rank', 32, '--alpha', 64, '--seed', 93508, '--accumulate', 4, '--microbatch', 1,
                '--lr', lr, '--merger-lr', merger_lr, '--checkpoint-every-updates', 10,
                '--recycle-after-pages', 320, '--cuda-cache-limit-mib', 6144 if size == '0.8B' else 11264]
        if initial:
            args += ['--resume', initial]
        if phase == 'qat':
            args += ['--qat-plan', inspect_template(size)[1]]
        gpu(f'{model_tag(size)}-{phase}-{name}', tool('qwen_round12_vision', *args))
    return adapter


def export(size, adapter, output):
    if (output / 'export-report.json').exists():
        if Path(read(output / 'export-report.json')['adapter']) != adapter.resolve():
            raise ValueError(f'Existing package uses a different adapter: {output}')
        return
    template, plan = inspect_template(size)
    subprocess.run(tool('qwen_round12_vision_onnx', 'export', '--template', template, '--base', base(size),
                        '--plan', plan, '--adapter', adapter, '--out', output),
                   env={**os.environ, 'CUDA_VISIBLE_DEVICES': '-1'}, check=True)


def evaluate(size, pages, result, model, summary=None, encoder_control=None):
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
    if encoder_control:
        args += ['--vision-adapter', encoder_control, '--vision-plan', inspect_template(size)[1]]
    worker = 'qwen_round12_encoder_check' if encoder_control else 'qwen_round12_vision'
    gpu(f'{model_tag(size)}-{result.parent.name}-{result.stem}', tool(worker, 'eval', *args))
    if [p['id'] for p in read(result)] != ids:
        raise ValueError(f'Evaluation output is incomplete: {result}')


def fit(size, phase, initial):
    from qwen_plan_data import KINDS
    from qwen_room_eval import iou, matching
    from qwen_round11b_gpu import progress

    directory = RUN / size / phase
    selection_path = RUN / size / f'{phase}-selection.json'
    dev, curve = read(SPLITS['dev']), []
    for epoch in range(1, 4):
        adapter = train_epoch(size, phase, epoch, initial, directory)
        model = directory / adapter.stem / 'q4f16'
        results, summary = model.parent / 'dev.json', model.parent / 'dev-score.json'
        if not (results.is_file() and summary.is_file()):
            export(size, adapter, model)
            evaluate(size, SPLITS['dev'], results, model, summary)
        predictions = read(results)
        if [p['id'] for p in dev] != [p['id'] for p in predictions]:
            raise ValueError(f'Incomplete dev predictions: {results}')
        whole = sum(matching([x for x in p['labels'] if x['name']], r['rooms'] or [],
                             lambda a, b: KINDS[a['kind']] == b['type'] and a['name'] == b['name']
                             and iou(a['box'], b['box']) >= .5)
                    for p, r in zip(dev, predictions, strict=True))
        score = read(summary)
        curve.append(dict(phase=phase, epoch=epoch, adapter=str(adapter), wholeNames=whole, **score))
        write(selection_path, curve)
        progress(f'{size} {phase} epoch {epoch} scored {whole} whole names and {score["f1"]:.3f} q4f16 dev F1.')
        if model.exists():
            # The development export is reproducible from this checkpoint. Retain its audit and free disk.
            write(model.parent / 'export-report.json', read(model / 'export-report.json'))
            if model.resolve() != directory.resolve() / adapter.stem / 'q4f16':
                raise ValueError(f'Unexpected development export directory: {model}')
            shutil.rmtree(model)
    return max(curve, key=selection_key)


def train(size):
    from qwen_round11b_gpu import progress

    selection = RUN / size / 'selection.json'
    if selection.is_file():
        return read(selection)['selected']
    start = INITIAL08 if size == '0.8B' else None
    fp = fit(size, 'fp', start)
    qat = fit(size, 'qat', Path(fp['adapter']))
    chosen = max((fp, qat), key=selection_key)
    write(selection, dict(fp=fp, qat=qat, selected=chosen, initialization=str(start or base(size)), rates=RATES[size]))
    progress(f'Selected {size} {chosen["phase"]} epoch {chosen["epoch"]} by q4f16 dev-48 whole names.')
    return chosen


def full_package(size):
    return ROOT / f'models/qwen-plan-q4f16-r12-{model_tag(size)}'


def release(size, selected):
    from qwen_room_data import NAMED_PROMPT
    from qwen_round11b_gpu import progress
    from qwen_round11b_vocab import export_vocab, verify_parity
    from qwen_round12_encoder_check import compare_tokens, encoder_audit

    adapter, full = Path(selected['adapter']), full_package(size)
    export(size, adapter, full)
    config = read(full / 'config.json')
    config['room_reader'] = dict(prompt=NAMED_PROMPT, names=True)
    write(full / 'config.json', config)
    compact = export_vocab(full, TRAIN)
    tag = model_tag(size)
    for name in ('fresh', 'gold15', 'holdout'):
        folder = OUT / name
        folder.mkdir(exist_ok=True)
        pages = folder / 'pages.json'
        shutil.copyfile(SPLITS[name], pages)
        for precision, model in [('fp', adapter), ('q4f16', full), ('eu-he-ar', compact)]:
            evaluate(size, pages, folder / f'results-{tag}-{precision}.json', model)
        verify_parity(full, compact, folder, tag)
        evaluate(size, pages, folder / f'results-{tag}-torch-encoder.json', full, encoder_control=adapter)
        compare_tokens(folder, tag)
    encoder_audit(size, full, adapter)
    progress(f'{size} completed all three evaluation sets. Vocabulary and encoder parity results are saved.')


if __name__ == '__main__':
    main()
