"""Compare the exported vision encoder against merged PyTorch vision with the same ORT decoder."""

import argparse
from copy import deepcopy
from pathlib import Path
import sys

import numpy as np
import onnx
from safetensors import safe_open
import torch
from transformers import AutoConfig
from transformers.models.qwen3_5.modeling_qwen3_5 import Qwen3_5VisionModel

from qwen_plan_data import read, write
from qwen_plan_export import training_quantizers
from qwen_plan_ort import PlanORT
from qwen_room_export import VISION
from qwen_round12_vision import VISION as ADAPTER_TARGET, merged_vision_weight, qat_plan, set_eval_scratch
from qwen_round12_vision_onnx import encoder_layout, use_packed_embeddings


@torch.no_grad()
def load_vision(base, adapter_path, plan, device='cuda'):
    config = AutoConfig.from_pretrained(base, local_files_only=True).vision_config
    config._attn_implementation = 'sdpa'
    visual = Qwen3_5VisionModel(config).requires_grad_(False).eval()
    prefix = 'model.visual.'
    shards = read(base / 'model.safetensors.index.json')['weight_map']
    tensors = visual.state_dict()
    for filename in {shards[prefix + n] for n in tensors}:
        with safe_open(base / filename, framework='pt', device='cpu') as saved:
            for name, value in tensors.items():
                key = prefix + name
                if shards[key] == filename:
                    value.copy_(saved.get_tensor(key))
    source = Path(plan['decoder']['template']) / 'onnx' / VISION
    specs, patch, position, tensors = encoder_layout(onnx.load(source, load_external_data=False))
    with safe_open(adapter_path, framework='pt', device='cpu') as adapter:
        used = set()
        for name, layer in visual.named_modules():
            full_name = prefix + name
            if isinstance(layer, torch.nn.Linear) and ADAPTER_TARGET.fullmatch(full_name):
                layer.weight.copy_(merged_vision_weight(layer, adapter, full_name))
                used.add(full_name)
        if used != specs.keys():
            raise ValueError('Merged PyTorch vision layers differ from the audited ONNX layout')
        for name, weight in visual.merger.named_parameters():
            weight.copy_(adapter.get_tensor(prefix + 'merger.' + name))
    fp = deepcopy(visual).to(device=device, dtype=torch.float16)
    quantizers = training_quantizers({'layers': specs})
    merger_quantizers = training_quantizers({'layers': plan['vision']['linears']})
    for name, quantize in quantizers.items():
        layer = visual.get_submodule(name.removeprefix(prefix))
        layer.weight.copy_(quantize(layer.weight))
    for name, quantize in merger_quantizers.items():
        layer = visual.merger.get_submodule(name)
        layer.weight.copy_(quantize(layer.weight))
    visual.to(device=device, dtype=torch.float16)
    use_packed_embeddings(visual, patch, position, tensors, source.parent)
    return fp, visual


def metrics(reference, test):
    reference, test = reference.astype(np.float32), test.astype(np.float32)
    if reference.size != test.size or not np.isfinite(reference).all() or not np.isfinite(test).all():
        raise ValueError('Encoder output has incorrect dimensions or nonfinite values')
    test = test.reshape(reference.shape)
    difference = np.abs(reference - test)
    return dict(maxAbs=float(difference.max()), meanAbs=float(difference.mean()),
                rmse=float(np.sqrt(np.square(difference).mean())))


class TorchVisionControl(PlanORT):
    def __init__(self, package, provider, variant, eos, base, specialize, *, adapter, plan, pages, results):
        super().__init__(package, provider, variant, eos, base, specialize)
        self.raw_vision, self.quant_vision = load_vision(base, adapter, qat_plan(read(plan)))
        self.audit = results.with_name(results.stem.replace('results-', 'activations-') + '.json')
        completed = [p['id'] for p in read(results)] if results.exists() else []
        self.metrics = read(self.audit)[:len(completed)] if self.audit.exists() else []
        if [row['id'] for row in self.metrics] != completed:
            raise ValueError('Missing activation diagnostics for saved PyTorch encoder generations')
        self.page_ids = [p['id'] for p in read(pages)]

    @torch.inference_mode()
    def encode_vision(self, inputs):
        ort = super().encode_vision(inputs)
        pixels = inputs.pixel_values.to(device='cuda', dtype=torch.float16)
        grid = inputs.image_grid_thw.to('cuda')
        fp = self.raw_vision(pixels, grid_thw=grid).pooler_output.cpu().numpy()
        quant = self.quant_vision(pixels, grid_thw=grid).pooler_output.cpu().numpy()
        self.metrics.append(dict(id=self.page_ids[len(self.metrics)], rawFP16=metrics(ort, fp),
                                 torchQ4f16=metrics(ort, quant)))
        write(self.audit, self.metrics)
        return quant.reshape(ort.shape)


def compare_tokens(folder, tag):
    full = read(folder / f'results-{tag}-q4f16.json')
    control = read(folder / f'results-{tag}-torch-encoder.json')
    activations = read(folder / f'activations-{tag}-torch-encoder.json')
    seq_matches, aligned_hits, aligned_total, first = 0, 0, 0, []
    for a, b, row in zip(full, control, activations, strict=True):
        if not a['id'] == b['id'] == row['id']:
            raise ValueError('Encoder comparison IDs differ')
        left, right = a['tokenIds'], b['tokenIds']
        seq_matches += left == right
        aligned_total += max(len(left), len(right))
        aligned_hits += sum(x == y for x, y in zip(left, right))
        if left != right:
            offset = next((i for i, (x, y) in enumerate(zip(left, right)) if x != y), min(len(left), len(right)))
            first.append(dict(id=a['id'], firstDifference=offset))
    report = dict(pages=len(full), identicalSequences=seq_matches, positionwiseTokens=[aligned_hits, aligned_total],
                  mismatches=first)
    for comparison in ('rawFP16', 'torchQ4f16'):
        values = [row[comparison] for row in activations]
        report[comparison] = dict(maxAbs=max(row['maxAbs'] for row in values),
                                  meanPageAbs=float(np.mean([row['meanAbs'] for row in values])))
    write(folder / f'encoder-parity-{tag}.json', report)
    return report


def encoder_audit(size, package, adapter):
    # Aggregate the per-split checks after a release, including resuming older launchers.
    from qwen_round12_run import OUT, model_tag

    tag = model_tag(size)
    write(OUT / f'encoder-parity-{tag}.json', dict(package=str(package), adapter=str(adapter),
          splits={name: read(OUT / name / f'encoder-parity-{tag}.json') for name in ('fresh', 'gold15', 'holdout')}))


def main():
    from qwen_room_eval import main as evaluate
    from qwen_round11b_run import inspect_template

    parser = argparse.ArgumentParser(description=__doc__, add_help=False)
    parser.add_argument('stage', choices=('eval',))
    parser.add_argument('--torch-vision', action='store_true')
    parser.add_argument('--vision-adapter', type=Path)
    parser.add_argument('--vision-plan', type=Path)
    args, remaining = parser.parse_known_args()
    common = argparse.ArgumentParser(add_help=False)
    for name in ('pages', 'out', 'onnx', 'base'):
        common.add_argument('--' + name, type=Path, required=True)
    paths, _ = common.parse_known_args(remaining)
    adapter = args.vision_adapter or Path(read(paths.onnx / 'export-report.json')['adapter'])
    plan = args.vision_plan or inspect_template(paths.base.name.removeprefix('Qwen3.5-'))[1]

    def factory(*model_args):
        return TorchVisionControl(*model_args, adapter=adapter, plan=plan, pages=paths.pages, results=paths.out)

    sys.argv[1:] = remaining
    set_eval_scratch()
    evaluate(onnx_factory=factory)


if __name__ == '__main__':
    main()
