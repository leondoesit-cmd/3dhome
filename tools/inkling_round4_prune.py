"""Slice Inkling expert blocks while preserving each GGUF tensor's raw quantization."""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory

from gguf import GGMLQuantizationType, GGML_QUANT_SIZES, GGUFReader, GGUFValueType, GGUFWriter
import numpy as np

EXPERTS = 128
LAYERS = 24
TOPK = 8
EXPERT_TENSOR = re.compile(r'^blk\.(\d+)\.(?:ffn_(?:gate_up|gate|up|down)_exps|ffn_gate_inp|(?:ffn_)?exp_probs_b)(?:\.|$)')


def field(reader, key):
    return reader.fields[key].contents()


def read_lines(path):
    with path.open(encoding='utf-8') as source:
        return [json.loads(line) for line in source if line.strip()]


def saliency(profile, manifest):
    expected = {r['id']: r['generate'] for r in read_lines(manifest)}
    seen = {}
    for row in read_lines(profile):
        if row['id'] not in expected or row['id'] in seen:
            raise ValueError(f'Unexpected or duplicate routing page {row["id"]}')
        seen[row['id']] = row
    if len(seen) != len(expected):
        raise ValueError(f'Routing observations cover {len(seen)} of {len(expected)} required training plans')
    phases_with_reap = [all('reap' in layer for layer in layers)
                        for row in seen.values() for layers in row['phases'].values()]
    metrics = ('mass', 'reap') if all(phases_with_reap) else ('mass',)
    accum = {name: np.zeros((LAYERS, EXPERTS), dtype=np.float64) for name in metrics}
    totals = Counter()
    for page, row in seen.items():
        phases = row['phases']
        required = {'context', 'answer', 'generated'} if expected[page] else {'context', 'answer'}
        if phases.keys() != required:
            raise ValueError(f'Missing routing phase for {page}: {phases.keys()}')
        for phase, layers in phases.items():
            if len(layers) != LAYERS:
                raise ValueError(f'Missing physical-layer observations for {page}')
            totals[phase] += layers[0]['tokens']
            for i, layer in enumerate(layers):
                count, mass = np.asarray(layer['count']), np.asarray(layer['mass'])
                tokens = layers[0]['tokens'] * (3 if 6 <= i <= 17 else 1)
                assert len(count) == len(mass) == EXPERTS and layer['tokens'] == tokens
                assert count.sum() == tokens * TOPK and np.isclose(mass.sum(), tokens, rtol=1e-3)
                for name, totals_by_expert in accum.items():
                    values = np.asarray(layer[name])
                    assert values.shape == (EXPERTS,) and np.isfinite(values).all() and (values >= 0).all()
                    totals_by_expert[i] += values
    assert all((values.sum(axis=1) > 0).all() for values in accum.values())
    return accum, dict(pages=len(seen), tokensByPhase=dict(totals))


def expert_axis(tensor):
    match = EXPERT_TENSOR.match(tensor.name)
    if not match:
        if any(name in tensor.name for name in ('_exps.', 'exp_probs_b.', 'expert_bias.')):
            raise ValueError(f'Unrecognized expert tensor: {tensor.name}')
        return None
    layer = int(match[1])
    logical = tuple(reversed(tensor.shape))
    axes = [axis for axis, size in enumerate(logical) if size == EXPERTS]
    if len(axes) != 1 or not 0 <= layer < LAYERS:
        raise ValueError(f'Cannot infer expert axis of {tensor.name}: {logical}')
    axis = axes[0]
    if tensor.data.shape[axis] != EXPERTS:
        raise ValueError(f'Expert axis crosses quantization blocks for {tensor.name}')
    return layer, axis


def metadata(source, writer, arch, keep):
    writer.data_alignment = source.alignment
    for name, entry in source.fields.items():
        if name.startswith('GGUF.') or name == 'general.architecture':
            continue
        value = keep if name == f'{arch}.expert_count' else entry.contents()
        subtype = entry.types[1] if entry.types[0] == GGUFValueType.ARRAY and len(entry.types) > 1 else None
        writer.add_key_value(name, value, entry.types[0], subtype)


def hash_array(data):
    return hashlib.sha256(memoryview(np.ascontiguousarray(data)).cast('B')).hexdigest()


def slice_model(source, arch, positions, destination):
    keep = positions.shape[1]
    writer = GGUFWriter(destination, arch, endianess=source.endianess)
    metadata(source, writer, arch, keep)
    tensors = [(tensor, expert_axis(tensor)) for tensor in source.tensors]
    physical = Counter(mapping[0] for _, mapping in tensors if mapping is not None)
    if set(physical) != set(range(LAYERS)) or min(physical.values()) < 3:
        raise ValueError('Expected a router and a routed gate/up and down tensor per layer')

    for tensor, mapping in tensors:
        shape = list(tensor.data.shape)
        if mapping is not None:
            shape[mapping[1]] = keep
        writer.add_tensor_info(tensor.name, shape, tensor.data.dtype,
                               int(np.prod(shape)) * tensor.data.itemsize, raw_dtype=tensor.tensor_type)
    writer.write_header_to_file()
    writer.write_kv_data_to_file()
    writer.write_ti_data_to_file()
    changed = {}
    try:
        for tensor, mapping in tensors:
            data = tensor.data
            if mapping is not None:
                layer, axis = mapping
                data = np.take(data, positions[layer], axis=axis)
                changed[tensor.name] = hash_array(data)
            writer.write_tensor_data(data, tensor_endianess=source.endianess)
    finally:
        writer.close()

    output = GGUFReader(destination)
    assert field(output, f'{arch}.expert_count') == keep
    assert field(output, f'{arch}.expert_used_count') == TOPK
    for (original, mapping), replacement in zip(tensors, output.tensors, strict=True):
        assert original.name == replacement.name and original.tensor_type == replacement.tensor_type
        logical = list(original.shape)
        if mapping is not None:
            logical[len(logical) - 1 - mapping[1]] = keep
            assert hash_array(replacement.data) == changed[replacement.name]
        else:
            assert original.n_bytes == replacement.n_bytes
            assert hash_array(original.data) == hash_array(replacement.data)
        assert list(replacement.shape) == logical
    return dict(bytes=destination.stat().st_size, tensorTypes=dict(Counter(t.tensor_type.name for t in output.tensors)),
                slicedTensors=len(changed))


def layout(reader):
    arch = field(reader, 'general.architecture')
    assert arch == 'inkling2_loop' and field(reader, f'{arch}.expert_count') == EXPERTS
    assert field(reader, f'{arch}.expert_used_count') == TOPK and field(reader, f'{arch}.block_count') == LAYERS
    sliced = [(t, expert_axis(t)) for t in reader.tensors]
    routed = sum(t.n_bytes for t, axis in sliced if axis is not None)
    fixed = sum(t.n_bytes for t, axis in sliced if axis is None)
    return arch, dict(routedTensorBytes=routed, fixedTensorBytes=fixed,
                      expertTensors=sum(axis is not None for _, axis in sliced),
                      estimatedTensorBytes={n: fixed + routed * n // EXPERTS for n in (96, 64, 48)})


def estimate_q4(reader, budget):
    arch = field(reader, 'general.architecture')
    experts = field(reader, f'{arch}.expert_count')
    topk = field(reader, f'{arch}.expert_used_count')
    block, packed = GGML_QUANT_SIZES[GGMLQuantizationType.Q4_K]
    fixed = routed = 0
    for tensor in reader.tensors:
        quantized = tensor.tensor_type not in (GGMLQuantizationType.F32, GGMLQuantizationType.BF16, GGMLQuantizationType.F16)
        size = tensor.n_bytes
        if quantized and tensor.shape[0] % block == 0:
            size = int(np.prod(tensor.shape)) // block * packed
        if EXPERT_TENSOR.match(tensor.name) and experts in tensor.shape:
            routed += size
        else:
            fixed += size
    if not routed:
        raise ValueError(f'Could not identify routed experts in {arch}')
    keep = min(experts, (budget - fixed) * experts // routed)
    return dict(architecture=arch, experts=experts, active=topk, fullQ4Bytes=fixed + routed,
                fixedQ4Bytes=fixed, routedQ4Bytes=routed, budgetBytes=budget,
                expertsThatFit=int(keep) if keep >= topk else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--profile', type=Path)
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--out', type=Path)
    parser.add_argument('--keep', type=int, nargs='+', default=[96, 64, 48])
    parser.add_argument('--metric', choices=['mass', 'reap'], default='mass')
    parser.add_argument('--layout-only', action='store_true')
    parser.add_argument('--candidate-q4-budget', type=int, metavar='BYTES')
    args = parser.parse_args()
    source = GGUFReader(args.source)
    if args.candidate_q4_budget:
        print(json.dumps(estimate_q4(source, args.candidate_q4_budget), indent=2), flush=True)
        return
    arch, info = layout(source)
    if args.layout_only:
        print(json.dumps(info, indent=2), flush=True)
        return
    if not (args.profile and args.manifest and args.out) or any(not TOPK <= n < EXPERTS for n in args.keep):
        parser.error('Provide profile, manifest, an output folder, and a feasible expert count')
    metrics, provenance = saliency(args.profile, args.manifest)
    if args.metric not in metrics:
        raise ValueError(f'{args.metric} saliency requires observations for all calibration phases')
    scores = metrics[args.metric]
    order = np.argsort(-scores, axis=1, kind='stable')
    reap_order = np.argsort(-metrics['reap'], axis=1, kind='stable') if 'reap' in metrics else None
    args.out.mkdir(parents=True, exist_ok=True)
    for keep in args.keep:
        artifact = args.out / f'{args.source.stem}-e{keep}.gguf'
        report_path = artifact.with_suffix('.json')
        if artifact.exists():
            if not report_path.is_file():
                raise FileExistsError(artifact)
            continue
        positions = np.sort(order[:, :keep], axis=1)
        mass = metrics['mass']
        weights = np.take_along_axis(mass, positions, axis=1).sum(axis=1) / mass.sum(axis=1)
        with TemporaryDirectory(prefix='inkling-prune-', dir=args.out) as tmp:
            staged = Path(tmp) / artifact.name
            result = slice_model(source, arch, positions, staged)
            staged.replace(artifact)
        result.update(info, **provenance, score=args.metric, sourceBytes=args.source.stat().st_size,
                      retainedMassMean=float(weights.mean()), retainedMassMin=float(weights.min()),
                      retainedExperts=positions.tolist())
        if reap_order is not None:
            reap = metrics['reap']
            reap_fraction = np.take_along_axis(reap, positions, axis=1).sum(axis=1) / reap.sum(axis=1)
            overlap = [np.intersect1d(mass_ids, reap_ids).size / keep
                       for mass_ids, reap_ids in zip(positions, reap_order[:, :keep], strict=True)]
            result.update(retainedReapMean=float(reap_fraction.mean()), reapTopExpertsOverlapMean=float(np.mean(overlap)))
        report_path.write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
        print(artifact.name, {k: v for k, v in result.items() if k != 'retainedExperts'}, flush=True)


if __name__ == '__main__':
    main()
