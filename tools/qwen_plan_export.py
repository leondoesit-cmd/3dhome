"""Inspect and patch the published q4f16 decoder while preserving its cache ABI."""

import argparse
import hashlib
import shutil
from tempfile import TemporaryDirectory
from collections import Counter, defaultdict
from functools import partial
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper
from safetensors import safe_open

from qwen_plan_data import ROOT, WORK, read, write

TEMPLATE = ROOT / "models/hf/onnx-community/Qwen3.5-0.8B-ONNX"
DECODER = "decoder_model_merged_q4f16.onnx"


def pack(matrix, block_size, symmetric, scale_type):
    """Reproduce the template's affine K-block quantizer before casting scales to fp16."""
    if symmetric or matrix.shape[1] % block_size:
        raise ValueError("Expected asymmetric weights with complete input blocks")
    blocks = matrix.astype(np.float32, copy=False).reshape(matrix.shape[0], -1, block_size)
    low = np.minimum(blocks.min(axis=-1), 0)
    high = np.maximum(blocks.max(axis=-1), 0)
    scale = (high-low)/np.float32(15)
    divisor = np.where(scale == 0, 1, scale)
    zero = np.rint(-low/divisor).clip(0, 15).astype(np.uint8)
    codes = np.rint(blocks/divisor[..., None] + zero[..., None]).clip(0, 15).astype(np.uint8)
    if zero.shape[1] % 2:
        zero = np.pad(zero, ((0, 0), (0, 1)))
    return [codes[..., ::2] | (codes[..., 1::2] << 4), scale.astype(scale_type),
            zero[:, ::2] | (zero[:, 1::2] << 4)]


def dequantize(arrays, k, block_size):
    weights, scales, *zeros = arrays
    n = weights.shape[0]
    weights = weights.reshape(n,-1,block_size//2)
    codes = np.empty((*weights.shape[:2],block_size),dtype=np.float32)
    codes[:,:,::2] = weights & 15
    codes[:,:,1::2] = weights >> 4
    if zeros:
        zero = zeros[0].reshape(n,-1)
        unpacked = np.empty((n,2*zero.shape[1]),dtype=np.uint8)
        unpacked[:,::2],unpacked[:,1::2] = zero & 15,zero >> 4
        codes -= unpacked[:,:weights.shape[1],None]
    else:
        codes -= 8
    return (codes*scales.astype(np.float32).reshape(n,-1,1)).reshape(n,-1)[:,:k].copy()


def tensor_bytes(tensor, directory):
    copy = onnx.TensorProto()
    copy.CopyFrom(tensor)
    return numpy_helper.to_array(copy,base_dir=str(directory))


def graphs(graph):
    yield graph
    for node in graph.node:
        for attr in node.attribute:
            if attr.type==onnx.AttributeProto.GRAPH:
                yield from graphs(attr.g)
            if attr.type==onnx.AttributeProto.GRAPHS:
                for child in attr.graphs:
                    yield from graphs(child)


def candidates(model):
    initializers = {}
    for graph in graphs(model.graph):
        for value in graph.initializer:
            if value.name in initializers:
                raise ValueError(f"Ambiguous scoped initializer {value.name}")
            initializers[value.name] = value
    by_shape = defaultdict(dict)
    for graph in graphs(model.graph):
        for node in graph.node:
            if node.op_type!="MatMulNBits" or node.domain!="com.microsoft":
                continue
            attrs = {a.name:onnx.helper.get_attribute_value(a) for a in node.attribute}
            if attrs.get("bits")!=4:
                raise ValueError(f"Expected 4-bit weights in {node.name}")
            names = list(node.input[1:3])
            if len(node.input)>3 and node.input[3]:
                names.append(node.input[3])
            if len(node.input)>4 and node.input[4]:
                raise ValueError(f"Grouped-index bit packing needs separate handling in {node.name}")
            values = [initializers[name] for name in names]
            scale_type = str(onnx.helper.tensor_dtype_to_np_dtype(values[1].data_type))
            key = (attrs["N"],attrs["K"])
            by_shape[key][tuple(names)] = dict(node=node.name,names=names,block_size=attrs["block_size"],
                                               symmetric=len(names)==2,scale_type=scale_type)
    return initializers,by_shape


def signature(model):
    def ports(ports):
        return [{"name":p.name,"dtype":onnx.TensorProto.DataType.Name(p.type.tensor_type.elem_type),
                 "shape":[dim.dim_value if dim.HasField("dim_value") else dim.dim_param
                          for dim in p.type.tensor_type.shape.dim]} for p in ports]
    return {"inputs":ports(model.graph.input),"outputs":ports(model.graph.output)}


def projection_name(node):
    path = node.removeprefix("/model/").split("/")
    if len(path) != 4 or not path[0].startswith("layers."):
        return None
    family = {"attn":"self_attn", "gdn":"linear_attn", "mlp":"mlp"}[path[1]]
    return f"model.language_model.{path[0]}.{family}.{path[2]}"

def inspect(args):
    decoder = args.template / "onnx" / DECODER
    graph = onnx.load(decoder,load_external_data=False)
    initializers, by_shape = candidates(graph)
    records = [record for group in by_shape.values() for record in group.values()]
    layout, mismatches = {}, []
    index = read(args.base / "model.safetensors.index.json")["weight_map"]
    shards = sorted(set(index.values()))
    if len(shards) != 1:
        raise ValueError("Expected one base checkpoint shard")
    with safe_open(args.base / shards[0], framework="numpy") as base:
        for record in records:
            name = projection_name(record["node"])
            if name is None:
                continue
            if name in layout:
                raise ValueError(f"Duplicate template mapping for {name}")
            source = base.get_tensor(name+".weight")
            packed = pack(source,record["block_size"],record["symmetric"],record["scale_type"])
            expected = [tensor_bytes(initializers[key],decoder.parent).reshape(-1) for key in record["names"]]
            agreement = [float(np.mean(a.reshape(-1)==b)) for a,b in zip(packed,expected,strict=True)]
            if min(agreement) != 1:
                mismatches.append(dict(projection=name,agreement=agreement))
            layout[name] = record
    if not layout:
        raise ValueError("No decoder projections mapped")
    report = {"decoderSHA256":hashlib.sha256(decoder.read_bytes()).hexdigest(),"signature":signature(graph),
              "schemeCounts":[{"blockSize":b,"symmetric":s,"scaleType":t,"nodes":n} for (b,s,t),n in Counter(
                  (r["block_size"],r["symmetric"],r["scale_type"]) for r in records).items()],
              "template":str(args.template.resolve()),"layers":layout,"mismatches":mismatches}
    write(args.plan,report)
    print(f"{len(layout)} matched decoder projections, {len(mismatches)} packing differences; {args.plan}")
    if any(min(row["agreement"]) < .99 for row in mismatches):
        raise ValueError("Reference packing is inconsistent with the base checkpoint")


def fake_quantize(weight, block_size, symmetric, scale_type):
    import torch

    if symmetric or scale_type != "float16" or weight.shape[1] % block_size:
        raise ValueError("Expected complete blocks with asymmetric q4f16 weights")
    blocks = weight.reshape(weight.shape[0], -1, block_size)
    low = blocks.amin(dim=-1).clamp_max_(0)
    high = blocks.amax(dim=-1).clamp_min_(0)
    scale = torch.div(high-low, weight.new_tensor(15))
    divisor = torch.where(scale == 0, 1, scale)
    zero = (-low/divisor).round_().clamp_(0, 15)
    codes = (blocks/divisor[..., None] + zero[..., None]).round_().clamp_(0, 15)
    return ((codes-zero[..., None])*scale.half().float()[..., None]).reshape_as(weight)


def training_quantizers(plan):
    if not plan["layers"]:
        raise ValueError("QAT requires a verified template mapping for every adapter target")
    return {name:partial(fake_quantize,block_size=spec["block_size"],symmetric=spec["symmetric"],scale_type=spec["scale_type"])
            for name,spec in plan["layers"].items()}


def quantize_frozen_layers(model,plan,targets):
    import torch
    from torch import nn

    differences = {row["projection"] for row in plan["mismatches"]}
    if differences & targets:
        raise ValueError("Quantizer differs from the published template on an adapter target")
    directory = Path(plan["template"]) / "onnx"
    graph = onnx.load(directory / DECODER, load_external_data=False)
    initializers, groups = candidates(graph)
    with torch.no_grad():
        for name,spec in plan["layers"].items():
            if name in targets:
                continue
            weight = model.get_submodule(name).weight
            copy_dequantized(weight,spec,initializers,directory)
        weight = model.lm_head.weight
        head = next(r for r in groups[tuple(weight.shape)].values() if r["node"] == "/lm_head/MatMul_Quant")
        copy_dequantized(weight,head,initializers,directory)
        embed = onnx.load(directory / "embed_tokens_q4f16.onnx", load_external_data=False).graph
        gather = next(node for node in embed.node if node.op_type == "GatherBlockQuantized")
        spec = {"names":[gather.input[i] for i in (0, 2, 3)],"block_size":32}
        embedding = model.get_input_embeddings()
        embedding.weight = nn.Parameter(torch.empty_like(weight),requires_grad=False)
        copy_dequantized(embedding.weight,spec,{t.name:t for t in embed.initializer},directory)


def copy_dequantized(weight,spec,initializers,directory):
    import torch

    packed = [tensor_bytes(initializers[key],directory) for key in spec["names"]]
    for start in range(0,weight.shape[0],8192):
        stop = min(start+8192,weight.shape[0])
        chunk = [array[start:stop] for array in packed]
        values = dequantize(chunk,weight.shape[1],spec["block_size"])
        weight[start:stop].copy_(torch.from_numpy(values))


def patch_tensor(tensor, array, directory):
    if int(np.prod(tensor.dims))!=array.size:
        raise ValueError(f"Initializer size changed for {tensor.name}")
    array = np.ascontiguousarray(array.reshape(tensor.dims),dtype=onnx.helper.tensor_dtype_to_np_dtype(tensor.data_type))
    if tensor.data_location!=onnx.TensorProto.EXTERNAL:
        tensor.CopyFrom(numpy_helper.from_array(array,tensor.name))
        return
    info = {entry.key:entry.value for entry in tensor.external_data}
    location = directory / info["location"]
    if not location.resolve().is_relative_to(directory.resolve()):
        raise ValueError("Unexpected external data path")
    length = int(info.get("length",array.nbytes))
    offset = int(info.get("offset",0))
    if length!=array.nbytes or offset+length>location.stat().st_size or "checksum" in info:
        raise ValueError(f"Cannot safely replace external initializer {tensor.name}")
    with location.open("r+b") as stream:
        stream.seek(offset)
        stream.write(array.tobytes())


def export(args):
    from qwen_plan_train import load_model, merge_adapter, target_modules

    plan = read(args.plan)
    training_quantizers(plan)
    source = args.template / "onnx" / DECODER
    if hashlib.sha256(source.read_bytes()).hexdigest()!=plan["decoderSHA256"]:
        raise ValueError("The source decoder graph changed since inspection")
    graph = onnx.load(source,load_external_data=False)
    initializers,_ = candidates(graph)
    before = signature(graph)
    destination = args.out.resolve()
    if not destination.is_relative_to((ROOT / "models").resolve()):
        raise ValueError("Keep exported weights under models/")
    if destination.exists():
        raise FileExistsError(destination)
    model = load_model(args.base,"float32",device="cpu")
    merge_adapter(model,args.adapter)
    destination.parent.mkdir(parents=True,exist_ok=True)
    with TemporaryDirectory(prefix="qwen-export-",dir=destination.parent) as temp:
        stage = Path(temp) / "model"
        (stage / "onnx").mkdir(parents=True)
        copy_metadata(args.base,args.template,stage)
        for file in (args.template / "onnx").glob("*_q4f16.onnx*"):
            shutil.copy2(file,stage / "onnx" / file.name)
        for name,layer in target_modules(model):
            spec = plan["layers"][name]
            weights = pack(layer.weight.detach().numpy(),spec["block_size"],spec["symmetric"],spec["scale_type"])
            for key,value in zip(spec["names"],weights,strict=True):
                patch_tensor(initializers[key],value,stage / "onnx")
        patched = stage / "onnx" / DECODER
        patched.write_bytes(graph.SerializeToString())
        if signature(onnx.load(patched,load_external_data=False))!=before:
            raise ValueError("Decoder input or output signature changed")
        write(stage / "export-report.json",{"signature":before,"adapter":str(args.adapter),"schemes":plan["schemeCounts"],
                                            "modelBytes":sum(f.stat().st_size for f in (stage / "onnx").glob("*"))})
        stage.rename(destination)
    print(destination)


def copy_metadata(base,template,destination):
    for name in ("config.json","generation_config.json","tokenizer.json","tokenizer_config.json",
                 "processor_config.json","preprocessor_config.json","video_preprocessor_config.json",
                 "chat_template.jinja","special_tokens_map.json","added_tokens.json"):
        source = template / name
        if not source.is_file():
            source = base / name
        if source.is_file():
            shutil.copy2(source,destination / name)
    path = destination / "config.json"
    config = read(path)
    config.setdefault("transformers.js_config", {})["use_external_data_format"] = True
    write(path,config)
    generation_path = destination / "generation_config.json"
    if not generation_path.exists():
        tokenizer = read(destination / "tokenizer_config.json")
        stop = {int(i) for i,token in tokenizer["added_tokens_decoder"].items()
                if token["content"] in {"<|im_end|>","<|endoftext|>"}}
        write(generation_path,{"eos_token_id":sorted(stop),"do_sample":False})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--template",type=Path,default=TEMPLATE)
    parser.add_argument("--base",type=Path,default=ROOT / "models/hf/Qwen/Qwen3.5-0.8B")
    parser.add_argument("--plan",type=Path,default=WORK / "onnx-layout.json")
    commands = parser.add_subparsers(required=True)
    commands.add_parser("inspect").set_defaults(func=inspect)
    patch = commands.add_parser("export")
    patch.add_argument("--adapter",type=Path,required=True)
    patch.add_argument("--out",type=Path,required=True)
    patch.set_defaults(func=export)
    args = parser.parse_args()
    args.func(args)


if __name__=="__main__":
    main()
