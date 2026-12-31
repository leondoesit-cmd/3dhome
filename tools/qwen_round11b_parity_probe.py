"""Check whether vocabulary alignment changes the CUDA winner on fixed answer prefixes."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess

import numpy as np
from tokenizers import Tokenizer

from qwen_plan_data import ROOT, read, write
from qwen_round11b_data import OUT, base
from qwen_round11b_run import SPLITS, evaluate, full_package, model_tag
from qwen_room_vocab import slice_onnx
from qwen_round11b_vocab import aligned_rows, verify_parity


def aligned_model(size):
    return ROOT / '.local/round11b' / f'{model_tag(size)}-aligned-vocab-probe'


def prepare(size):
    full = full_package(size)
    compact = full.with_name(full.name + '-eu-he-ar')
    output = aligned_model(size)
    if (output / 'alignment-report.json').exists():
        return
    config = read(compact / 'config.json')
    retained = read(compact / 'retained-token-ids.json')
    tokenizer = Tokenizer.from_file(str(full / 'tokenizer.json'))
    old_rows = read(full / 'config.json')['text_config']['vocab_size']
    vocab_report = read(compact / 'vocab-report.json')
    semantic = vocab_report['keptRows']
    rows = aligned_rows(tokenizer, retained[:semantic], old_rows)
    padding = len(rows) - semantic
    output.mkdir(parents=True, exist_ok=True)
    for file in compact.iterdir():
        if file.is_file() and file.name not in ('retained-token-ids.json', 'config.json', 'vocab-report.json'):
            shutil.copyfile(file, output / file.name)
    config['text_config']['vocab_size'] = len(rows)
    write(output / 'config.json', config)
    write(output / 'retained-token-ids.json', rows)
    hashes = slice_onnx(full / 'onnx', output / 'onnx', rows, old_rows)
    write(output / 'alignment-report.json', dict(kept=semantic, reservedPadding=padding,
                                                  packedRows=len(rows), q4f16TensorSHA256=hashes))


def probe(size, profile, provider):
    import qwen_plan_ort as ort
    from qwen_plan_train import eos_ids, load_processor
    from qwen_room_model import image_inputs

    full = full_package(size)
    export = {'full': full, 'compact': full.with_name(full.name + '-eu-he-ar'), 'aligned': aligned_model(size)}[profile]
    tag = model_tag(size)
    folder = OUT / 'fresh'
    results = {r['id']: r for r in read(folder / f'results-{tag}-q4f16.json')}
    compact = {r['id']: r for r in read(folder / f'results-{tag}-eu-he-ar.json')}
    compact_rows = read(full.with_name(full.name + '-eu-he-ar') / 'retained-token-ids.json')
    current_rows = read(export / 'retained-token-ids.json') if profile != 'full' else list(range(248320))
    remap = {old: new for new, old in enumerate(current_rows)}
    mismatches = {r['id']: r for r in read(folder / f'parity-{tag}.json')['differences']}
    controls = []
    path = OUT / f'parity-prefix-{tag}-{provider}-{profile}.json'
    if path.exists():
        controls = read(path)
    done = {row['id'] for row in controls}
    processor = load_processor(export)
    generation = read(export / 'generation_config.json')
    runtime = ort.PlanORT(export, provider, 'q4f16', eos_ids(processor, generation), base(size), specialize=True)
    entrypoint = 'run_decoder_cuda' if runtime.cuda else 'run'
    original_run = getattr(ort, entrypoint)
    remaining = [0]
    last_logits = []

    def capture(*args, **kwargs):
        outputs = original_run(*args, **kwargs)
        if 'logits' in outputs:
            remaining[0] -= 1
            if not remaining[0]:
                last_logits.append(outputs['logits'][0, -1].astype(np.float32))
        return outputs

    setattr(ort, entrypoint, capture)
    try:
        for ref in read(folder / 'pages.json'):
            page_id = ref['id']
            if page_id in done or page_id not in mismatches:
                continue
            flag = os.environ.get('ROUND6_GPU_FLAG')
            if flag and Path(flag).exists():
                raise SystemExit(75)
            mismatch = mismatches[page_id]
            step = mismatch['firstDifference']
            full_ids = results[page_id]['tokenIds']
            compact_ids = compact[page_id]['tokenIds']
            required = full_ids[:step+1]
            if len(required) != step+1 or len(compact_ids) <= step or not all(i in remap for i in required):
                continue
            inputs, _ = image_inputs(processor, dict(ref, readNames=True))
            fixed = [remap[i] for i in required[:-1]]
            candidates = np.arange(len(current_rows), dtype=np.int64)
            prompt = inputs.input_ids.shape[1]

            def constrain(_, prefix):
                index = len(prefix) - prompt
                return np.array([fixed[index]]) if index < step else candidates

            remaining[0] = step + 1
            last_logits.clear()
            generated = runtime.generate(inputs, dict(max_new_tokens=step+1, prefix_allowed_tokens_fn=constrain))
            if len(generated) != step+1 or generated[:-1] != fixed or len(last_logits) != 1:
                raise ValueError(f'Fixed prefix did not replay on {page_id}')
            logits = last_logits[0]
            a, b = remap[full_ids[step]], remap[compact_rows[compact_ids[step]]]
            row = dict(id=page_id, step=step, fullId=full_ids[step], compactId=compact_rows[compact_ids[step]],
                       observedId=current_rows[generated[-1]], fullChoiceLogit=float(logits[a]),
                       compactChoiceLogit=float(logits[b]))
            controls.append(row)
            write(path, controls)
            print(row, flush=True)
    finally:
        setattr(ort, entrypoint, original_run)
        runtime.close()


def run_cuda_controls(size):
    from qwen_round11b_gpu import gpu, progress
    from qwen_round11b_run import tool

    tag = model_tag(size)
    mismatch = read(OUT / 'fresh' / f'parity-{tag}.json')['differences']
    if not any(row['firstFullIdRetained'] for row in mismatch):
        return
    if all((OUT / f'parity-prefix-{tag}-CUDAExecutionProvider-{p}.json').exists()
           for p in ('full', 'compact', 'aligned')):
        return
    progress(f'Checking {size} CUDA parity on fixed prefixes with the original and aligned vocabularies.')
    env = {**os.environ, 'CUDA_VISIBLE_DEVICES': '-1'}
    try:
        subprocess.run(tool('qwen_round11b_parity_probe', size, 'prepare'), env=env, check=True)
        for profile in ('full', 'compact', 'aligned'):
            gpu(f'{tag}-parity-prefix-{profile}', tool('qwen_round11b_parity_probe', size, profile))
    except subprocess.CalledProcessError as error:
        progress(f'{size} CUDA parity control exited with status {error.returncode}. Preserving the measured package outputs.')


def validate_aligned_browser():
    from qwen_round11b_gpu import progress
    from tempfile import TemporaryDirectory

    tag, size = '08b', '0.8B'
    probe_path = OUT / f'parity-prefix-{tag}-CUDAExecutionProvider-aligned.json'
    if not probe_path.exists():
        return
    controls = read(probe_path)
    if not controls or any(row['observedId'] != row['fullId'] for row in controls):
        return
    full, candidate = full_package(size), aligned_model(size)
    output = full.with_name(full.name + '-eu-he-ar-aligned')
    if (output / 'vocab-report.json').exists():
        return
    counts = {}
    for name in ('fresh', 'gold15', 'holdout'):
        folder = OUT / name
        evaluate(size, SPLITS[name], folder / 'results-08b-eu-he-ar-aligned.json', candidate)
        result = verify_parity(full, candidate, folder, tag, aligned=True)
        counts[name] = dict(matched=result['identical']['tokens'], pages=result['pages'])
    write(OUT / '08b-aligned-browser-validation.json', counts)
    if any(row['matched'] != row['pages'] for row in counts.values()):
        progress(f'0.8B aligned browser package had residual CUDA token differences: {counts}.')
        return
    report = read(full.with_name(full.name + '-eu-he-ar') / 'vocab-report.json')
    alignment = read(candidate / 'alignment-report.json')
    report.update(alignment, droppedRows=report['rowsBefore']-alignment['packedRows'])
    with TemporaryDirectory(prefix='qwen-round11b-aligned-', dir=output.parent) as temp:
        staging = Path(temp) / 'model'
        shutil.copytree(candidate, staging)
        write(staging / 'vocab-report.json', report)
        staging.rename(output)
    progress(f'0.8B aligned EU–HE–AR package matched all 102 CUDA sequences. Browser model {output.name}.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('size', choices=('0.8B', '2B'))
    parser.add_argument('profile', choices=('prepare', 'full', 'compact', 'aligned'))
    parser.add_argument('--provider', default='CUDAExecutionProvider')
    args = parser.parse_args()
    if args.profile == 'prepare':
        prepare(args.size)
    else:
        probe(args.size, args.profile, args.provider)
