"""Reuse byte-identical 0.8B features and precompute quantized vision on CPU."""

import argparse
from collections import Counter
import hashlib
import os
from pathlib import Path
from types import SimpleNamespace

import psutil
import torch
from transformers import AutoConfig

from qwen_plan_train import load_processor
from qwen_room_data import NAMED_PROMPT
from qwen_room_train import FrozenFeatures, epoch_pages
from qwen_round11b_data import OUT, ROOT, RUN, SIZES, base, read, sha256, write
from qwen_round11b_run import inspect_template


def cache_path(page, identity, folder):
    image = ROOT / page['png']
    raw = f'{image}:{image.stat().st_mtime_ns}:{identity}' + NAMED_PROMPT
    return folder / f'{page["id"]}-{hashlib.sha256(raw.encode()).hexdigest()[:20]}.pt'


def scheduled():
    train = read(RUN / 'train.json')
    return {p['id']: p for epoch in range(1, 4) for p in epoch_pages(train, 93508, epoch, False)}


def reuse_08(pages, target, qat_id):
    history = read(RUN.parent / 'round9/train.json')
    before = {p['id']: p for original in history for p in [original, *original['variants']]}
    counts = Counter()
    for page in pages.values():
        original = before.get(page['id'])
        if not original:
            continue
        if page['png'] != original['png'] and sha256(ROOT / page['png']) != sha256(ROOT / original['png']):
            counts['differentVariantBytes'] += 1
            continue
        counts['identicalImageBytes'] += 1
        for stage, identity in [('fp', torch.bfloat16), ('qat', qat_id)]:
            new = cache_path(page, identity, target)
            if new.exists():
                continue
            for round_name in ('round9', 'round6'):
                old = cache_path(original, identity, RUN.parent / round_name / 'features')
                if old.exists():
                    try:
                        os.link(old, new)
                        counts[f'{stage}Reused'] += 1
                    except FileExistsError:
                        pass
                    break
    return counts


def prepare(size, reuse_only=False, cuda=False):
    from qwen_room_vision import QuantizedTower

    torch.set_num_threads(2)
    pages = scheduled()
    plan = read(inspect_template(size)[1])
    target = RUN / size / ('qat-vision-cuda' if cuda else 'features')
    target.mkdir(parents=True, exist_ok=True)
    counts = reuse_08(pages, target, plan['vision']['graphSHA256'] + '-pre-merger') if size == '0.8B' else Counter()
    if reuse_only:
        write(OUT / 'feature-reuse-08.json', counts)
        print(f'0.8B reused verified feature files: {dict(counts)}', flush=True)
        return
    stage = ROOT / '.local/round11b' / size / ('cuda-features' if cuda else 'cpu-features')
    config = AutoConfig.from_pretrained(base(size), local_files_only=True)
    processor = load_processor(base(size))
    provider = 'CUDAExecutionProvider' if cuda else 'CPUExecutionProvider'
    seen = 0
    flag = os.environ.get('ROUND6_GPU_FLAG')
    with QuantizedTower(plan, provider, cpu_arena=False) as tower:
        features = FrozenFeatures(SimpleNamespace(config=config), processor, directory=stage, quantized=tower)
        for page in pages.values():
            dest = cache_path(page, tower.identity, target)
            if dest.exists():
                counts['cachedQAT'] += 1
                continue
            if cuda and flag and Path(flag).exists():
                raise SystemExit(75)
            if cuda and seen >= 320:
                raise SystemExit(76)
            if not cuda and ((OUT / 'stop-cpu-features.flag').exists() or
                             (RUN / size / 'qat/optimizer.pt').exists() or
                             psutil.virtual_memory().available < 5 * 1024**3):
                counts['stoppedEarly'] = 1
                break
            features.get(page)
            temporary = cache_path(page, tower.identity, stage)
            try:
                os.link(temporary, dest)
            except FileExistsError:
                pass
            temporary.unlink()
            counts['createdQAT'] += 1
            seen += 1
            if counts['createdQAT'] % 50 == 0:
                print(f'{size} prepared {counts["createdQAT"]} quantized vision tensors', flush=True)
    if cuda:
        compare_cpu_controls(size, pages, plan, target, counts)
    write(OUT / f'feature-prewarm-{size}{"-cuda" if cuda else ""}.json', counts)
    print(dict(counts), flush=True)


def compare_cpu_controls(size, pages, plan, target, counts):
    identity = plan['vision']['graphSHA256'] + '-pre-merger'
    cpu_folder = RUN / size / 'features'
    controls = []
    for page in pages.values():
        cpu_path = cache_path(page, identity, cpu_folder)
        if not cpu_path.exists():
            continue
        cpu = torch.load(cpu_path, weights_only=True)
        cuda = torch.load(cache_path(page, identity, target), weights_only=True)
        if not all(torch.equal(a, b) for a, b in zip(cpu[:3], cuda[:3], strict=True)):
            raise ValueError(f'CPU and CUDA vision input mismatch on {page["id"]}')
        if cpu[3].shape != cuda[3].shape:
            raise ValueError(f'CUDA quantized vision shape changed on {page["id"]}')
        difference = (cpu[3].float() - cuda[3].float()).abs()
        if not torch.isfinite(difference).all():
            raise ValueError(f'Invalid CUDA quantized vision features on {page["id"]}')
        controls.append(dict(id=page['id'], maxAbs=float(difference.max()), meanAbs=float(difference.mean())))
        if len(controls) == 5:
            break
    write(OUT / f'feature-provider-controls-{size}.json', dict(scheduled=len(pages), counts=counts, controls=controls))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('size', choices=SIZES)
    parser.add_argument('--reuse-only', action='store_true')
    parser.add_argument('--cuda', action='store_true', help='Populate the dedicated CUDA QAT cache')
    args = parser.parse_args()
    if not args.cuda:
        os.environ['CUDA_VISIBLE_DEVICES'] = '-1'
    if args.cuda and (args.size != '2B' or args.reuse_only):
        parser.error('--cuda is for the 2B QAT cache')
    prepare(args.size, args.reuse_only, args.cuda)
