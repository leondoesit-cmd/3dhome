"""Patch all decoder projections and just the merger in the published q4f16 graphs."""

import argparse
import hashlib
import shutil
from collections import defaultdict
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import numpy as np
import onnx
from safetensors import safe_open

from qwen_plan_export import (DECODER, TEMPLATE, candidates, copy_metadata, fake_quantize, graphs, inspect as inspect_decoder,
                              pack, patch_tensor, quantize_frozen_layers, signature, tensor_bytes, training_quantizers)
from qwen_plan_train import BASE, decoder_linears, load_model
from qwen_room_data import ROOT, WORK, read, write
from qwen_room_model import MERGER, merge_adapter

VISION = 'vision_encoder_q4f16.onnx'
MERGER_LINEARS = {'linear_fc1':'linear1','linear_fc2':'linear2'}
MERGER_AFFINE = {'norm.weight':'model.layers.merger.merger_norm_layernorm.weight',
                 'norm.bias':'model.layers.merger.merger_norm_layernorm.bias',
                 **{f'{pt}.bias':f'model.merger.{ort}.Add.bias' for pt,ort in MERGER_LINEARS.items()}}


def checksum(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()


def merger_initializers(graph,names):
    result = defaultdict(list)
    for tensor in graph.graph.initializer:
        if tensor.name in names:
            result[tensor.name].append(tensor)
    if set(result)!=set(names) or any(len(tensors)!=1 for tensors in result.values()):
        raise ValueError('Merger initializers have changed or are ambiguous')
    return {name:tensors[0] for name,tensors in result.items()}


def inspect_vision(template,base):
    source = template/'onnx'/VISION
    vision = onnx.load(source,load_external_data=False)
    nodes = {n.name:n for n in vision.graph.node}
    lines = {}
    for layer,key in MERGER_LINEARS.items():
        node = nodes[f'/model/merger/{key}/MatMul_Quant']
        attrs = {a.name:onnx.helper.get_attribute_value(a) for a in node.attribute}
        if node.op_type!='MatMulNBits' or node.domain!='com.microsoft' or attrs.get('bits')!=4 or len(node.input)!=4:
            raise ValueError(f'Unexpected merger quantization in {node.name}')
        lines[layer] = dict(node=node.name,names=list(node.input[1:]),symmetric=False,block_size=attrs['block_size'],
                            shape=[attrs['N'],attrs['K']])
    names = {*MERGER_AFFINE.values(),*(n for spec in lines.values() for n in spec['names'])}
    tensors = merger_initializers(vision,names)
    index = read(base/'model.safetensors.index.json')['weight_map']
    for layer,spec in lines.items():
        spec['scale_type'] = str(onnx.helper.tensor_dtype_to_np_dtype(tensors[spec['names'][1]].data_type))
        name = f'{MERGER}.{layer}.weight'
        with safe_open(base/index[name],framework='numpy') as checkpoint:
            value = checkpoint.get_tensor(name)
        if list(value.shape)!=spec['shape']:
            raise ValueError(f'Merger weight is transposed or has a different shape: {name}')
        expected = [tensor_bytes(tensors[n],source.parent).reshape(-1) for n in spec['names']]
        packed = pack(value,spec['block_size'],spec['symmetric'],spec['scale_type'])
        spec['baseAgreement'] = [float(np.mean(a.reshape(-1)==b)) for a,b in zip(packed,expected,strict=True)]
        if min(spec['baseAgreement'])<.99:
            raise ValueError(f'Merger quantization differs for {name}: {spec["baseAgreement"]}')
    return dict(graphSHA256=checksum(source),signature=signature(vision),linears=lines,affine=MERGER_AFFINE)


def inspect(args):
    decoder_plan = args.out.with_name(args.out.stem+'-decoder.json')
    inspect_decoder(SimpleNamespace(template=args.template,base=args.base,plan=decoder_plan))
    write(args.out,dict(decoder=read(decoder_plan),vision=inspect_vision(args.template,args.base)))
    print(f'Verified decoder and merger q4f16 mappings: {args.out}',flush=True)


def prepare_qat(model,plan):
    decoder = plan['decoder']
    targets = {name for name,_ in decoder_linears(model)}
    if targets!=set(decoder['layers']):
        raise ValueError('Round 3 trains every published decoder projection')
    # Every projection will be repacked by this same quantizer. Stock packed bytes are only
    # carried through for embeddings/head, so a stock projection discrepancy is irrelevant here.
    quantize_frozen_layers(model,dict(decoder,mismatches=[]),targets)
    merger = {name:partial(fake_quantize,block_size=spec['block_size'],symmetric=spec['symmetric'],scale_type=spec['scale_type'])
              for name,spec in plan['vision']['linears'].items()}
    return training_quantizers(decoder),merger


def patch_linear(weight,spec,tensors,folder):
    packed = pack(weight,spec['block_size'],spec['symmetric'],spec['scale_type'])
    for name,array in zip(spec['names'],packed,strict=True):
        patch_tensor(tensors[name],array,folder)
        if not np.array_equal(tensor_bytes(tensors[name],folder).reshape(-1),array.reshape(-1)):
            raise ValueError(f'Packed initializer did not round-trip: {name}')


def verify_graph(source,output,expected,touched):
    before = onnx.load(source,load_external_data=False)
    after = onnx.load(output,load_external_data=False)
    if signature(after)!=expected:
        raise ValueError(f'Export changed the graph ABI: {source.name}')
    inline = []
    for previous,current in zip(graphs(before.graph),graphs(after.graph),strict=True):
        for old,new in zip(previous.initializer,current.initializer,strict=True):
            if old.name in touched and old.data_location!=onnx.TensorProto.EXTERNAL:
                inline.append(old.name)
                if (old.name,tuple(old.dims),old.data_type)!=(new.name,tuple(new.dims),new.data_type):
                    raise ValueError(f'Inline initializer type or shape changed: {old.name}')
                new.CopyFrom(old)
    if after.SerializeToString()!=before.SerializeToString():
        raise ValueError(f'Export changed operators or unexpected initializers: {source.name}')
    return inline


def export(args, vision_recipe=None):
    import torch
    torch.set_num_threads(6)
    plan = read(args.plan)
    destination = args.out.resolve()
    if not destination.is_relative_to((ROOT/'models').resolve()) or destination.exists():
        raise ValueError(f'Expected a new export directory under models: {destination}')
    source = args.template/'onnx'
    if checksum(source/DECODER)!=plan['decoder']['decoderSHA256'] or checksum(source/VISION)!=plan['vision']['graphSHA256']:
        raise ValueError('Template graphs changed since layout inspection')
    decoder = onnx.load(source/DECODER,load_external_data=False)
    vision = onnx.load(source/VISION,load_external_data=False)
    decoder_initializers,_ = candidates(decoder)
    specs = plan['vision']['linears']
    affinities = plan['vision']['affine']
    vision_initializers = merger_initializers(vision,{*affinities.values(),*(n for s in specs.values() for n in s['names'])})
    model = load_model(args.base,'float32',device='cpu')
    merge_adapter(model,args.adapter)
    destination.parent.mkdir(parents=True,exist_ok=True)
    with TemporaryDirectory(prefix='qwen-room-export-',dir=destination.parent) as temp:
        stage = Path(temp)/'model'
        folder = stage/'onnx'
        folder.mkdir(parents=True)
        copy_metadata(args.base,args.template,stage)
        for file in source.glob('*_q4f16.onnx*'):
            shutil.copy2(file,folder/file.name)
        layers = plan['decoder']['layers']
        for name,layer in decoder_linears(model):
            patch_linear(layer.weight.detach().numpy(),layers[name],decoder_initializers,folder)
        params = dict(model.model.visual.merger.named_parameters())
        for name,spec in specs.items():
            patch_linear(params[name+'.weight'].detach().numpy(),spec,vision_initializers,folder)
        for name,key in affinities.items():
            patch_tensor(vision_initializers[key],params[name].detach().numpy(),folder)
        vision_report = {}
        extra_vision_names = set()
        if vision_recipe is not None:
            extra_vision_names,vision_report = vision_recipe.patch_vision(model,args.adapter,vision,source,folder)
        inline = {}
        decoder_names = {n for spec in layers.values() for n in spec['names']}
        for name,graph,expected,touched in ((DECODER,decoder,plan['decoder']['signature'],decoder_names),
                                           (VISION,vision,plan['vision']['signature'],set(vision_initializers)|extra_vision_names)):
            output = folder/name
            output.write_bytes(graph.SerializeToString())
            inline[name] = verify_graph(source/name,output,expected,touched)
        write(stage/'export-report.json',dict(adapter=str(args.adapter.resolve()),decoderSignature=plan['decoder']['signature'],
              visionSignature=plan['vision']['signature'],decoderProjections=len(layers),mergerProjections=len(specs),
              decoderStockPackingDifferences=plan['decoder']['mismatches'],mergerStockPackingAgreement=specs,
              inlinePatchedInitializers=inline,**vision_report,
              modelBytes=sum(p.stat().st_size for p in folder.iterdir()),
              onnxSHA256={p.name:checksum(p) for p in folder.iterdir()}))
        stage.rename(destination)
    print(destination,flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--template',type=Path,default=TEMPLATE)
    parser.add_argument('--base',type=Path,default=BASE)
    commands = parser.add_subparsers(required=True)
    layout = commands.add_parser('inspect')
    layout.add_argument('--out',type=Path,default=WORK/'onnx-layout.json')
    layout.set_defaults(run=inspect)
    output = commands.add_parser('export')
    output.add_argument('--plan',type=Path,default=WORK/'onnx-layout.json')
    output.add_argument('--adapter',type=Path,required=True)
    output.add_argument('--out',type=Path,required=True)
    output.set_defaults(run=export)
    args = parser.parse_args()
    args.run(args)


if __name__=='__main__':
    main()
