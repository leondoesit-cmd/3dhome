"""Map Qwen vision LoRA targets to the browser q4f16 ONNX encoder."""

import argparse
from collections import defaultdict
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory

import numpy as np
import onnx
from safetensors import safe_open
import torch

from qwen_plan_export import dequantize, pack, tensor_bytes, training_quantizers
from qwen_plan_data import ROOT, read
from qwen_room_export import VISION, checksum, export, patch_linear
from qwen_round12_vision import ALPHA, RANK, merged_vision_weight, vision_linears


PROJECTION = re.compile(r'/model/layers\.(\d+)/(attn|mlp)/([^/]+)/MatMul_Quant')
PATCH = '/model/embeddings/patch_embed/MatMul_Quant'
POSITION = '/model/pos_embed/emb_'


def private_template(source):
    """Stage validated inputs without inheriting legacy export scratch hard links."""
    dest = ROOT / '.local/round12/templates' / source.name
    if dest.is_dir():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest.parent, prefix='template-') as scratch:
        stage = Path(scratch) / source.name
        folder = stage / 'onnx'
        folder.mkdir(parents=True)
        for file in source.iterdir():
            if file.is_file():
                shutil.copy2(file, stage / file.name)
        for file in (source / 'onnx').glob('*_q4f16.onnx*'):
            copy = folder / file.name
            shutil.copy2(file, copy)
            if checksum(file) != checksum(copy):
                raise ValueError(f'Copied ONNX input did not match its source: {file}')
        stage.rename(dest)
    return dest


def encoder_layout(graph):
    initializers = defaultdict(list)
    for tensor in graph.graph.initializer:
        initializers[tensor.name].append(tensor)
    linears = {}
    patch = position = None
    position_uses = 0
    for node in graph.graph.node:
        match = PROJECTION.fullmatch(node.name)
        if not (match or node.name == PATCH or node.name.startswith(POSITION) and node.op_type == 'GatherBlockQuantized'):
            continue
        attrs = {attr.name: onnx.helper.get_attribute_value(attr) for attr in node.attribute}
        if node.domain != 'com.microsoft' or attrs['bits'] != 4 or len(node.input) != 4:
            raise ValueError(f'Unexpected vision quantizer in {node.name}')
        if node.op_type == 'GatherBlockQuantized':
            if (attrs['gather_axis'], attrs['quantize_axis']) != (0, 1):
                raise ValueError('Unexpected axes on quantized vision positional embedding')
            names = [node.input[i] for i in (0, 2, 3)]
            weight = initializers[names[0]][0]
            shape = [weight.dims[0], weight.dims[1] * 2]
        elif node.op_type == 'MatMulNBits':
            names, shape = list(node.input[1:]), [attrs['N'], attrs['K']]
        else:
            raise ValueError(f'Unexpected operation for {node.name}')
        scale = initializers[names[1]][0]
        scale_type = 'float32' if node.op_type == 'GatherBlockQuantized' else 'float16'
        if (str(onnx.helper.tensor_dtype_to_np_dtype(scale.data_type)) != scale_type
                or attrs['block_size'] != 32 or shape[1] % 32):
            raise ValueError(f'Expected asymmetric K32 blocks with {scale_type} scales in {node.name}')
        spec = dict(names=names, shape=shape, block_size=32, symmetric=False, scale_type=scale_type)
        if match:
            block, group, projection = match.groups()
            name = f'model.visual.blocks.{block}.{group}.{projection}'
            if name in linears:
                raise ValueError(f'Duplicate vision ONNX projection {name}')
            linears[name] = spec
        elif node.name == PATCH:
            patch = spec
        else:
            if position is not None and position != spec:
                raise ValueError('Position lookup nodes use different quantization layouts')
            position, position_uses = spec, position_uses + 1
    if patch is None or position is None or position_uses != 4:
        raise ValueError('The published graph is missing quantized vision embeddings')
    names = {name for spec in [*linears.values(), patch] for name in spec['names']}
    if any(len(initializers[name]) != 1 for name in names):
        raise ValueError('Vision MatMul initializer names are ambiguous')
    return linears, patch, position, initializers


def check_targets(specs, layers):
    if specs.keys() != layers.keys() or any(list(layers[name].weight.shape) != spec['shape']
                                            for name, spec in specs.items()):
        raise ValueError('Browser vision projection layout differs from PyTorch')


def unpack(spec, initializers, folder):
    arrays = []
    for name in spec['names']:
        first, *duplicates = initializers[name]
        value = tensor_bytes(first, folder)
        if any(not np.array_equal(value, tensor_bytes(t, folder)) for t in duplicates):
            raise ValueError(f'Shared vision initializer has different values: {name}')
        arrays.append(value)
    n, k = spec['shape']
    arrays[0] = arrays[0].reshape(n, -1)
    return dequantize(arrays, k, spec['block_size'])


@torch.no_grad()
def use_packed_embeddings(visual, patch, position, initializers, folder):
    patch_weight = visual.patch_embed.proj.weight
    patch_weight.copy_(torch.from_numpy(unpack(patch, initializers, folder)).reshape_as(patch_weight))
    position_weight = visual.pos_embed.weight
    values = torch.from_numpy(unpack(position, initializers, folder)).to(position_weight.device)
    visual.pos_embed.weight = torch.nn.Parameter(values.reshape_as(position_weight), requires_grad=False)


def prepare_vision_qat(model, plan, layers):
    source = Path(plan['decoder']['template']) / 'onnx' / VISION
    if checksum(source) != plan['vision']['graphSHA256']:
        raise ValueError('The template vision graph changed after round 11b inspection')
    graph = onnx.load(source, load_external_data=False)
    specs, patch, position, tensors = encoder_layout(graph)
    check_targets(specs, layers)
    use_packed_embeddings(model.model.visual, patch, position, tensors, source.parent)
    return training_quantizers({'layers': specs})


@torch.no_grad()
def patch_vision(model, adapter_path, graph, source, output):
    specs, _, _, tensors = encoder_layout(graph)
    layers = vision_linears(model)
    check_targets(specs, layers)
    touched, baseline = set(), {}
    with safe_open(adapter_path, framework='pt', device='cpu') as adapter:
        for name, layer in layers.items():
            spec = specs[name]
            names = spec['names']
            packed = pack(layer.weight.detach().numpy(), spec['block_size'], spec['symmetric'], spec['scale_type'])
            baseline[name] = [float(np.mean(a.reshape(-1) == tensor_bytes(tensors[k][0], source).reshape(-1)))
                              for a, k in zip(packed, names, strict=True)]
            if min(baseline[name]) < .99:
                raise ValueError(f'Browser base weight packing differs for {name}: {baseline[name]}')
            merged = merged_vision_weight(layer, adapter, name)
            patch_linear(merged.numpy(), spec, {key: tensors[key][0] for key in names}, output)
            touched.update(names)
    report = dict(visionProjections=len(layers), visionRank=RANK, visionAlpha=ALPHA,
                  visionTargetPackingAgreement=baseline, visionPackedInitializers=len(touched),
                  frozenQuantizedVision=['patch_embed.proj.weight', 'pos_embed.weight'],
                  embeddings='Original q4f16 embedding graph reissued byte for byte; embedding weights are frozen.')
    return touched, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=('export',))
    for name in ('template', 'base', 'plan', 'adapter', 'out'):
        parser.add_argument('--' + name, type=Path, required=True)
    args = parser.parse_args()
    args.template = private_template(args.template)
    export(args, vision_recipe=__import__('qwen_round12_vision_onnx'))


if __name__ == '__main__':
    main()
