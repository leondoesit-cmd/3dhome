"""Build planned QAT vision features on the CPU while round 9 trains in FP."""
import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import torch
import psutil
from transformers import AutoConfig

from qwen_plan_data import ROOT, read, write
from qwen_plan_train import BASE, load_processor
from qwen_room_data import NAMED_PROMPT
from qwen_room_train import FrozenFeatures, compact_target, epoch_pages
from qwen_room_vision import QuantizedTower
from qwen_round9_targets import OUT, RUN


def feature_path(page, tower, directory):
    image = ROOT / page['png']
    signature = f'{image}:{image.stat().st_mtime_ns}:{tower.identity}' + NAMED_PROMPT
    return directory / f'{page["id"]}-{hashlib.sha256(signature.encode()).hexdigest()[:20]}.pt'


def corpus_audit(originals):
    import json
    from collections import Counter

    audited = {}
    for kind, pages in [('original', originals), ('augmented', [v for p in originals for v in p['variants']])]:
        counts = Counter()
        for page in pages:
            rooms = json.loads(compact_target(page))['rooms']
            assert all(len(r) == 6 and isinstance(r[5], str) and 0 <= min(r[1:5]) <= max(r[1:5]) <= 1000
                       for r in rooms), page['id']
            counts.update(pages=1, empty=not rooms, rooms=len(rooms),
                          named=sum(bool(r[5]) for r in rooms), labels=len(page['labels']))
        audited[kind] = counts
    write(OUT / 'compact-audit.json', audited)


def prepare():
    torch.set_num_threads(2)
    originals = read(RUN / 'train.json')
    corpus_audit(originals)
    directory = RUN / 'features'
    directory.mkdir(exist_ok=True)
    shared = Path(os.environ['QWEN_READONLY_FEATURE_CACHE'])
    plan = read(ROOT / 'bench/out/qwen-room-round3/onnx-layout.json')
    pages = {}
    for epoch in range(1, 4):
        for p in epoch_pages(originals, 93508, epoch, False):
            pages.setdefault(p['id'], p)
    config = AutoConfig.from_pretrained(BASE, local_files_only=True)
    processor = load_processor(BASE)
    made = 0
    with TemporaryDirectory(prefix='cpu-features-', dir=RUN) as scratch, QuantizedTower(
            plan, 'CPUExecutionProvider', cpu_arena=False) as tower:
        staging = Path(scratch)
        features = FrozenFeatures(SimpleNamespace(config=config), processor, directory=staging, quantized=tower)
        controls = [p for p in pages.values() if feature_path(p, tower, shared).exists()][:3]
        if len(controls) != 3:
            raise ValueError('Expected three shared CPU tower controls')
        for page in controls:
            saved = torch.load(feature_path(page, tower, shared), weights_only=True)
            actual = features.get(page)
            if not all(torch.equal(a, b) for a, b in zip(saved, actual, strict=True)):
                raise ValueError(f'Quantized CPU tower did not reproduce the shared cache on {page["id"]}')
            feature_path(page, tower, staging).unlink(missing_ok=True)
        print('Three quantized CPU tower controls matched exactly.', flush=True)
        for page in pages.values():
            if (OUT / 'stop-features.flag').exists():
                print(f'Stopped CPU prewarm safely after {made} newly prepared images.', flush=True)
                return
            target = feature_path(page, tower, directory)
            if target.is_file() or (shared / target.name).is_file():
                continue
            if psutil.virtual_memory().available < 3 * 1024**3:
                print(f'Stopped CPU prewarm at low available RAM after {made} new images.', flush=True)
                return
            features.get(page)
            source = staging / target.name
            try:
                os.link(source, target)
                made += 1
            except FileExistsError:
                pass
            source.unlink()
            if made and made % 50 == 0:
                print(f'Prepared {made} QAT vision features on CPU.', flush=True)
    print(f'Quantized CPU features ready for all {len(pages)} scheduled images. Created {made}.', flush=True)


if __name__ == '__main__':
    prepare()
