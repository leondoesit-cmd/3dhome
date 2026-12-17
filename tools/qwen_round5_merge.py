"""Merge the round-5 Qwen language LoRA into original BF16 shards on CPU."""
import argparse
import json
from pathlib import Path
import shutil
import struct
from tempfile import TemporaryDirectory

from safetensors import safe_open
import torch


def projected_weights(config):
    text = config['text_config']
    kinds = text['layer_types']
    if len(kinds) != 32 or kinds.count('linear_attention') != 24 or kinds.count('full_attention') != 8:
        raise ValueError('Expected the 32-layer Qwen3.5-9B decoder')
    weights = set()
    for i, kind in enumerate(kinds):
        projections = ['mlp.' + p for p in ('gate_proj', 'up_proj', 'down_proj')]
        if kind == 'linear_attention':
            projections += ['linear_attn.' + p for p in ('in_proj_qkv', 'in_proj_z', 'in_proj_a',
                                                          'in_proj_b', 'out_proj')]
        else:
            projections += ['self_attn.' + p for p in ('q_proj', 'k_proj', 'v_proj', 'o_proj')]
        weights.update(f'model.language_model.layers.{i}.{p}.weight' for p in projections)
    return weights


def merge_scaling(config):
    if (config.get('peft_type') != 'LORA' or config.get('bias', 'none') != 'none'
            or any(config.get(k) for k in ('use_dora', 'use_rslora', 'fan_in_fan_out',
                                           'rank_pattern', 'alpha_pattern', 'modules_to_save',
                                           'lora_bias', 'use_qalora'))):
        raise ValueError('Expected the ordinary fixed-rank round-5 PEFT adapter')
    return config['lora_alpha'] / config['r']


def adapter_keys(key):
    module = 'base_model.model.' + key.removesuffix('.weight')
    return module + '.lora_A.weight', module + '.lora_B.weight'


def merge_shard(source, destination, patches, adapter, rank, scale):
    # Copy the original header and payload verbatim. Replace just the rows whose
    # parameters are adapted. This preserves original offsets and every vision byte.
    shutil.copyfile(source, destination)
    with destination.open('r+b') as fp:
        length, = struct.unpack('<Q', fp.read(8))
        header = json.loads(fp.read(length))
        for key in sorted(patches):
            meta = header[key]
            rows, cols = meta['shape']
            start, end = meta['data_offsets']
            if meta['dtype'] != 'BF16' or end - start != rows * cols * 2:
                raise ValueError(f'Expected contiguous BF16 decoder weight in {key}')
            ka, kb = adapter_keys(key)
            a = adapter.get_tensor(ka).float()
            b = adapter.get_tensor(kb).float()
            if a.shape != (rank, cols) or b.shape != (rows, rank):
                raise ValueError(f'Adapter shape mismatch for {key}')
            for first in range(0, rows, 256):
                n = min(256, rows - first)
                offset = 8 + length + start + 2 * first * cols
                fp.seek(offset)
                block = bytearray(fp.read(n * cols * 2))
                original = torch.frombuffer(block, dtype=torch.bfloat16).reshape(n, cols)
                updated = torch.addmm(original.float(), b[first:first+n], a, alpha=scale)
                if not torch.isfinite(updated).all():
                    raise ValueError(f'Non-finite merged weights in {key}')
                fp.seek(offset)
                fp.write(updated.bfloat16().view(torch.uint16).numpy().tobytes())


def merge(base, adapter_dir, destination):
    config = json.loads((base / 'config.json').read_bytes())
    expected = projected_weights(config)
    index_file = 'model.safetensors.index.json'
    index = json.loads((base / index_file).read_bytes())['weight_map']
    lora = json.loads((adapter_dir / 'adapter_config.json').read_bytes())
    scale = merge_scaling(lora)
    if destination.exists():
        raise FileExistsError(f'Merged output already exists: {destination}')
    if not expected <= index.keys():
        raise ValueError('Missing decoder target weights in HF shard index')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with safe_open(adapter_dir / 'adapter_model.safetensors', framework='pt', device='cpu') as adapter:
        wanted = {k for key in expected for k in adapter_keys(key)}
        actual = set(adapter.keys())
        if actual != wanted:
            raise ValueError(f'Adapter inventory mismatch: missing {len(wanted-actual)}, extra {len(actual-wanted)}')
        with TemporaryDirectory(dir=destination.parent, prefix='.qwen9-merge-') as temporary:
            staging = Path(temporary) / 'merged'
            staging.mkdir()
            for name in sorted(set(index.values())):
                if Path(name).name != name:
                    raise ValueError('Unexpected nonlocal shard name')
                selected = {key for key in expected if index[key] == name}
                merge_shard(base / name, staging / name, selected, adapter, lora['r'], scale)
                print(f'{name}: {len(selected)} language matrices merged', flush=True)
            for p in base.iterdir():
                if p.is_file() and p.suffix in ('.json', '.jinja', '.txt', '.model'):
                    shutil.copyfile(p, staging / p.name)
            staging.rename(destination)
    return len(expected)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path)
    parser.add_argument('adapter', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    torch.set_num_threads(2)
    count = merge(args.base, args.adapter, args.output)
    print(f'Wrote {count} merged decoder matrices to {args.output}')
