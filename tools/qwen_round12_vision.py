"""Round 12 vision LoRA over the published Qwen encoder's four linears per block."""

from functools import partial
import os
from pathlib import Path
import re

import torch
from safetensors import safe_open
from torch import nn
from torch.utils.checkpoint import checkpoint

from qwen_plan_data import ROOT
from qwen_room_model import RoomLinear, image_inputs, merge_adapter, restore_adapter


RANK = 16
ALPHA = 32
VISION = re.compile(r'model\.visual\.blocks\.\d+\.(?:attn|mlp)\..+')
INITIAL08 = Path('models/qwen-plan-runs/round3/qat/epoch-03.safetensors').resolve()


def vision_linears(model):
    targets = {name: layer for name, layer in model.named_modules()
               if isinstance(layer, nn.Linear) and VISION.fullmatch(name)}
    if len(targets) != 4 * len(model.model.visual.blocks):
        raise ValueError('Expected four vision LoRA targets per block')
    return targets


def install(model, plan):
    layers = vision_linears(model)
    quantizers = {}
    if plan is not None:
        from qwen_round12_vision_onnx import prepare_vision_qat
        quantizers = prepare_vision_qat(model, plan, layers)
    adapters = {}
    for name, layer in layers.items():
        parent, attr = name.rsplit('.', 1)
        adapter = RoomLinear(layer, RANK, ALPHA, quantizers.get(name))
        setattr(model.get_submodule(parent), attr, adapter)
        adapters[name] = adapter
    # The reference trainer leaves vision in eval mode, which disables HF's checkpointing.
    for block in model.model.visual.blocks:
        block.forward = partial(checkpoint, block.forward, use_reentrant=False, preserve_rng_state=False)
    print(f'Vision LoRA: {len(adapters)} projections, rank {RANK}, alpha {ALPHA}, '
          f'{sum(a.a.numel() + a.b.numel() for a in adapters.values()):,} parameters; '
          f'{len(quantizers)} use q4f16 fake quantization', flush=True)
    return adapters


def gradient_targets(adapters):
    return [layer.b for name, layer in adapters.items() if VISION.fullmatch(name)]


def restore(path, tensors, plan):
    if plan is None and path.resolve() == INITIAL08:
        restore_adapter(path, {name: value for name, value in tensors.items() if not VISION.match(name)})
    else:
        restore_adapter(path, tensors)


def checkpoint_identity(plan):
    source = plan['vision']['graphSHA256'] if plan else 'fp'
    return f'round12-vision-v1-r{RANK}-a{ALPHA}-{source}'


def qat_plan(plan):
    from qwen_round12_vision_onnx import private_template
    template = private_template(Path(plan['decoder']['template']))
    return dict(plan, decoder=dict(plan['decoder'], template=str(template)))


def set_eval_scratch():
    scratch = ROOT / '.local/round12/ort-scratch'
    scratch.mkdir(parents=True, exist_ok=True)
    os.environ['QWEN_ORT_SCRATCH'] = str(scratch)


class TrainableFeatures:
    def __init__(self, model, processor):
        self.model = model
        self.processor = processor

    def get(self, page):
        inputs, size = image_inputs(self.processor, page)
        if size != (page['width'], page['height']):
            raise ValueError(f'Mismatched rendered image size on {page["id"]}')
        visual = self.model.model.visual
        pixels = inputs.pixel_values.to(visual.device, dtype=visual.dtype)
        grid = inputs.image_grid_thw.to(visual.device)
        tower = visual(pixels, grid_thw=grid).last_hidden_state
        count = int((inputs.input_ids == self.model.config.image_token_id).sum())
        if len(tower) != count * visual.spatial_merge_unit or count != int(inputs.mm_token_type_ids.ne(0).sum()):
            raise ValueError(f'Image placeholders do not match visual patches on {page["id"]}')
        return inputs.input_ids, inputs.mm_token_type_ids, inputs.image_grid_thw, tower


@torch.no_grad()
def merged_vision_weight(layer, adapter, name):
    a = adapter.get_tensor(name + '.a').to(layer.weight.device)
    b = adapter.get_tensor(name + '.b').to(layer.weight.device)
    if (a.shape, b.shape) != ((RANK, layer.in_features), (layer.out_features, RANK)):
        raise ValueError(f'Unexpected vision LoRA dimensions for {name}')
    return layer.weight.float() + (b @ a) * (ALPHA / RANK)


@torch.no_grad()
def merge(model, path):
    merge_adapter(model, path)
    with safe_open(path, framework='pt', device='cpu') as adapter:
        for name, layer in vision_linears(model).items():
            layer.weight.copy_(merged_vision_weight(layer, adapter, name))


if __name__ == '__main__':
    import sys
    import qwen_round12_vision as recipe

    command = sys.argv.pop(1)
    if command == 'train':
        import qwen_room_train
        qwen_room_train.main(recipe)
    elif command == 'eval':
        import qwen_room_eval
        recipe.set_eval_scratch()
        qwen_room_eval.main(recipe.merge)
    else:
        raise ValueError(f'Unknown round 12 vision command: {command}')
