"""Exercise both encoder layouts and full q4f16 exports on CPU before training completes."""

import argparse

import numpy as np
import onnx
import torch

from qwen_plan_export import dequantize, pack, training_quantizers
from qwen_plan_train import load_model
from qwen_room_model import install_adapters, save_adapter, trainable_tensors
from qwen_round12_run import OUT, RUN, SIZES, base, export, inspect_template, read, write
from qwen_round12_vision import install, qat_plan
from qwen_round12_vision_onnx import encoder_layout, private_template, unpack


def preflight(size):
    torch.manual_seed(93508)
    torch.set_num_threads(4)
    template, plan_path = inspect_template(size)
    source = private_template(template) / 'onnx'
    vision = onnx.load(source / 'vision_encoder_q4f16.onnx', load_external_data=False)
    specs, patch, position, tensors = encoder_layout(vision)
    frozen = {name: unpack(spec, tensors, source).shape for name, spec in (('patch', patch), ('position', position))}
    model = load_model(base(size), 'float32', device='cpu').requires_grad_(False)
    layers = install_adapters(model, 32, 64)
    vision_layers = install(model, None)
    quantizers = training_quantizers({'layers': specs})
    probes = {}
    for name, layer in vision_layers.items():
        with torch.no_grad():
            layer.b.normal_(std=.002)
            weight = layer.merged()
            spec = specs[name]
            packed = pack(weight.numpy(), spec['block_size'], spec['symmetric'], spec['scale_type'])
            expected = dequantize(packed, weight.shape[1], spec['block_size'])
            actual = quantizers[name](weight).numpy()
        if not np.array_equal(expected, actual):
            raise ValueError(f'QAT and browser weight packing disagree for {name}')
        probes[name] = float(np.max(np.abs(actual - layer.base.weight.detach().numpy())))
    directory = RUN / 'preflight' / size
    directory.mkdir(parents=True, exist_ok=True)
    adapter = directory / 'test-adapter.safetensors'
    save_adapter(adapter, trainable_tensors(model, {**layers, **vision_layers}), 32, 64)
    del model, layers, vision_layers
    output = directory / 'test-package'
    export(size, adapter, output)
    report = read(output / 'export-report.json')
    if report['visionProjections'] != len(specs):
        raise ValueError('The export omitted a trained vision layer')
    write(OUT / f'packing-preflight-{size}.json', dict(visionProjections=len(specs),
          frozenShapes=frozen, fakeQuantMatchesPacking=len(probes), maximumWeightChanges=probes,
          leastBasePackingAgreement=min(min(row) for row in report['visionTargetPackingAgreement'].values()),
          onnxSHA256=report['onnxSHA256']))


@torch.inference_mode()
def activation_preflight(size):
    import onnxruntime as ort
    from qwen_round12_encoder_check import load_vision, metrics

    torch.manual_seed(93508)
    torch.set_num_threads(4)
    directory = RUN / 'preflight' / size
    plan = qat_plan(read(inspect_template(size)[1]))
    fp, quant = load_vision(base(size), directory / 'test-adapter.safetensors', plan, device='cpu')
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.log_severity_level = 3
    path = directory / 'test-package/onnx/vision_encoder_q4f16.onnx'
    model = ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])
    comparisons = []
    for h, w in ((8, 10), (32, 40), (52, 86)):
        grid = torch.tensor([[1, h, w]])
        pixels = torch.randn(h * w, 1536)
        actual, = model.run(['image_features'], dict(pixel_values=pixels.numpy(), image_grid_thw=grid.numpy()))
        comparisons.append(dict(grid=grid.tolist(), rawFP16=metrics(actual, fp(pixels.half(), grid).pooler_output.numpy()),
                                torchQ4f16=metrics(actual, quant(pixels.half(), grid).pooler_output.numpy())))
    write(OUT / f'activation-preflight-{size}.json', comparisons)


def qat_gradient_preflight(size):
    torch.manual_seed(93508)
    torch.set_num_threads(4)
    model = load_model(base(size), 'float16', device='cpu').requires_grad_(False)
    plan = qat_plan(read(inspect_template(size)[1]))
    adapters = install(model, plan)
    visual = model.model.visual
    pixels = torch.randn(16, 1536, dtype=torch.float16)
    grid = torch.tensor([[1, 4, 4]])
    tower = visual(pixels, grid_thw=grid).last_hidden_state
    (tower.float().square().mean()).backward()
    gradients = {name: float(layer.b.grad.norm()) for name, layer in adapters.items()}
    if any(not np.isfinite(value) or value <= 0 for value in gradients.values()):
        raise ValueError('One or more rank-16 vision targets did not receive a finite QAT gradient')
    write(OUT / f'gradient-preflight-{size}.json', dict(visionProjections=len(adapters), gradients=gradients))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('size', choices=SIZES)
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument('--activations-only', action='store_true')
    choice.add_argument('--qat-only', action='store_true')
    args = parser.parse_args()
    if args.qat_only:
        qat_gradient_preflight(args.size)
    else:
        if not args.activations_only:
            preflight(args.size)
        activation_preflight(args.size)
