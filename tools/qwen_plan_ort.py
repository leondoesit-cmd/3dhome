"""Greedy inference through the three local Qwen ONNX sessions with hybrid caching."""

import argparse
import json
import os
import re
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import onnx
import onnxruntime as ort

from qwen_plan_data import GOLD, WORK, read, write
from qwen_plan_train import BASE, benchmark, eos_ids, load_processor

TYPES = {"tensor(float16)":np.float16,"tensor(float)":np.float32,"tensor(int64)":np.int64,
         "tensor(int32)":np.int32,"tensor(bool)":np.bool_}


def vision_positions(ids, grid, image_id, merge):
    """MRoPE positions for an unpadded text prompt containing one still image."""
    indices = np.flatnonzero(ids[0]==image_id)
    t,h,w = (int(n) for n in grid[0])
    h,w = h//merge,w//merge
    if t!=1 or not indices.size or indices.size!=h*w or indices[-1]-indices[0]+1!=indices.size:
        raise ValueError(f"Image tokens do not match a single still grid: {grid.tolist()}, {indices.size}")
    start, end = int(indices[0]), int(indices[-1])+1
    positions = np.broadcast_to(np.arange(ids.shape[1],dtype=np.int64),(3,1,ids.shape[1])).copy()
    row,col = np.indices((h,w))
    positions[:,0,start:end] = start + np.stack([np.zeros(h*w,dtype=np.int64),row.ravel(),col.ravel()])
    positions[:,:,end:] += max(h,w)-(end-start)
    return positions, int(positions.max())+1


def run(session, feeds):
    inputs = {}
    for port in session.get_inputs():
        if port.name not in feeds:
            raise ValueError(f"Unexpected ONNX input {port.name} ({port.type}, {port.shape})")
        inputs[port.name] = np.asarray(feeds[port.name],dtype=TYPES[port.type])
    outputs = session.get_outputs()
    return dict(zip((port.name for port in outputs),session.run(None,inputs),strict=True))


def cache_input(name):
    for prefix,target in [("present_conv.","past_conv."),("present_recurrent.","past_recurrent."),("present.","past_key_values.")]:
        if name.startswith(prefix):
            return target+name[len(prefix):]
    return None


def specialize_decoder(source, destination, decode):
    """Inline the known GDN branch and keep just the last prompt logit row in Python ORT."""
    model = onnx.load(source,load_external_data=False)
    graph = model.graph
    nodes = []
    branches = 0
    for node in graph.node:
        if node.op_type=="If" and node.name.endswith("/gdn/If"):
            attribute = "then_branch" if decode else "else_branch"
            branch = next(attr.g for attr in node.attribute if attr.name==attribute)
            if branch.initializer or list(node.output)!=[p.name for p in branch.output]:
                raise ValueError(f"Unexpected branch layout at {node.name}")
            nodes.extend(branch.node)
            branches += 1
        else:
            if not decode and "logits" in node.output:
                hidden = node.input[0]
                suffix = "python_last_hidden"
                for name,array in {"python_start":[-1],"python_end":[np.iinfo(np.int64).max],"python_axis":[1]}.items():
                    graph.initializer.append(onnx.numpy_helper.from_array(np.asarray(array,dtype=np.int64),name))
                nodes.append(onnx.helper.make_node("Slice",[hidden,"python_start","python_end","python_axis"],[suffix]))
                node.input[0] = suffix
            nodes.append(node)
    if not branches:
        raise ValueError("No GDN branches to specialize")
    graph.ClearField("node")
    graph.node.extend(nodes)
    if not decode:
        logits = next(p for p in graph.output if p.name=="logits")
        logits.type.tensor_type.shape.dim[1].dim_value = 1
    destination.write_bytes(model.SerializeToString())


def run_decoder_cuda(session,feeds,cache_names):
    binding = session.io_binding()
    for port in session.get_inputs():
        value = feeds[port.name]
        if isinstance(value,ort.OrtValue):
            binding.bind_ortvalue_input(port.name,value)
        else:
            binding.bind_cpu_input(port.name,np.asarray(value,dtype=TYPES[port.type]))
    for port in session.get_outputs():
        binding.bind_output(port.name,"cuda" if port.name in cache_names else "cpu")
    session.run_with_iobinding(binding)
    binding.synchronize_outputs()
    outputs = dict(zip((p.name for p in session.get_outputs()),binding.get_outputs(),strict=True))
    outputs["logits"] = outputs["logits"].numpy()
    return outputs


class PlanORT:
    def __init__(self, model, provider, variant, eos, base=BASE, specialize=False):
        config = model / "config.json"
        self.config = read(config if config.exists() else base / "config.json")
        self.eos = set(eos)
        self.cuda = provider=="CUDAExecutionProvider"
        if provider not in ort.get_available_providers():
            raise EnvironmentError(f"{provider} unavailable. Installed providers: {ort.get_available_providers()}")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 8
        options.log_severity_level = 3
        providers = [provider] + (["CPUExecutionProvider"] if provider!="CPUExecutionProvider" else [])
        directory = model / "onnx"
        def session(path,session_options=options):
            active = ort.InferenceSession(str(path),session_options,providers=providers)
            if active.get_providers()[0]!=provider:
                raise RuntimeError(f"{path.name} fell back to {active.get_providers()} from {provider}")
            return active
        self.embed = session(directory / f"embed_tokens_{variant}.onnx")
        self.vision = session(directory / f"vision_encoder_{variant}.onnx")
        source = directory / f"decoder_model_merged_{variant}.onnx"
        scratch = os.environ.get("QWEN_ORT_SCRATCH",model.parent)
        self.temporary = TemporaryDirectory(prefix="qwen-ort-",dir=scratch) if specialize else None
        if self.temporary:
            staged = Path(self.temporary.name)
            for file in directory.glob(source.name+"_data*"):
                os.link(file,staged / file.name)
            specialize_decoder(source,staged / "prefill.onnx",False)
            specialize_decoder(source,staged / "decode.onnx",True)
            self.prefill = session(staged / "prefill.onnx")
            decode_options = ort.SessionOptions()
            decode_options.intra_op_num_threads = options.intra_op_num_threads
            decode_options.log_severity_level = options.log_severity_level
            decode_options.add_free_dimension_override_by_name("sequence_length",1)
            self.decoder = session(staged / "decode.onnx",decode_options)
        else:
            self.prefill = self.decoder = session(source)
        self.ports = {p.name: p for p in self.decoder.get_inputs()}
        self.cache_pairs = {name:cache_input(name) for name in (p.name for p in self.decoder.get_outputs()) if cache_input(name)}
        cache_names = {name for name in self.ports if name.startswith(("past_key_values.","past_conv.","past_recurrent."))}
        if cache_names != set(self.cache_pairs.values()):
            raise ValueError("The cache outputs do not match decoder inputs")
        for prefix in ("past_key_values.","past_conv.","past_recurrent."):
            if not any(name.startswith(prefix) for name in cache_names):
                raise ValueError(f"Decoder is missing {prefix} inputs")

    def encode_vision(self, inputs):
        return run(self.vision, {"pixel_values":inputs.pixel_values.numpy(),
                                 "image_grid_thw":inputs.image_grid_thw.numpy()})["image_features"]

    def prepare(self, inputs):
        ids = inputs.input_ids.numpy()
        grid = inputs.image_grid_thw.numpy()
        image_id = self.config["image_token_id"]
        positions, next_position = vision_positions(ids,grid,image_id,self.config["vision_config"]["spatial_merge_size"])
        features = self.encode_vision(inputs)
        embeds, = run(self.embed,{"input_ids":ids}).values()
        embeds = embeds.copy()
        flat_features = features.reshape(-1,embeds.shape[-1])
        if flat_features.shape[0]!=np.count_nonzero(ids==image_id):
            raise ValueError("Image feature count differs from the number of image tokens")
        embeds[ids==image_id] = flat_features
        return ids, embeds, positions, next_position

    def generate(self, inputs, options):
        return self.generate_batch([inputs],options)[0]

    def generate_batch(self, prompts, options):
        prepared = [self.prepare(inputs) for inputs in prompts]
        batch = len(prepared)
        length = max(row[0].shape[1] for row in prepared)
        positions = np.zeros((3,batch,length),dtype=np.int64)
        mask = np.zeros((batch,length),dtype=np.int64)
        sample = prepared[0][1]
        embeds = np.zeros((batch,length,sample.shape[-1]),dtype=sample.dtype)
        next_positions = np.empty(batch,dtype=np.int64)
        for i,(ids,image,rope,next_position) in enumerate(prepared):
            start = length - ids.shape[1]
            embeds[i,start:] = image[0]
            positions[:,i,start:] = rope[:,0]
            mask[i,start:] = 1
            next_positions[i] = next_position
        cache = {}
        for name in self.cache_pairs.values():
            port = self.ports[name]
            shape = tuple(dim if isinstance(dim,int) else (batch if dim=="batch_size" or i==0 else 0)
                          for i,dim in enumerate(port.shape))
            cache[name] = np.zeros(shape,dtype=TYPES[port.type])
        text = [[] for _ in prompts]
        finished = np.zeros(batch,dtype=np.bool_)
        constrain = options.get("prefix_allowed_tokens_fn")
        if constrain and batch!=1:
            raise ValueError("Schema-constrained inference requires one page at a time")
        token_ids = np.empty((batch,1),dtype=np.int64)
        decode_started = None
        for step in range(options["max_new_tokens"]):
            if step == 1:
                decode_started = time.perf_counter()
            if step:
                embeds, = run(self.embed,{"input_ids":token_ids}).values()
            feeds = dict(cache,inputs_embeds=embeds,attention_mask=mask,position_ids=positions)
            if "use_cache_branch" in self.ports:
                shape = tuple(1 for _ in self.ports["use_cache_branch"].shape)
                feeds["use_cache_branch"] = np.full(shape,step>0,dtype=np.bool_)
            if "num_logits_to_keep" in self.ports:
                shape = tuple(1 for _ in self.ports["num_logits_to_keep"].shape)
                feeds["num_logits_to_keep"] = np.ones(shape,dtype=np.int64)
            active = self.prefill if step==0 else self.decoder
            out = run_decoder_cuda(active,feeds,self.cache_pairs) if self.cuda else run(active,feeds)
            logits = out["logits"][:,-1]
            if constrain is None:
                token_ids[:,0] = np.argmax(logits,axis=-1)
            else:
                ids = prepared[0][0][0]
                allowed = constrain(0,np.concatenate((ids,np.asarray(text[0],dtype=np.int64))))
                token_ids[0,0] = allowed[int(np.argmax(logits[0,allowed]))]
            for i,token in enumerate(token_ids[:,0].tolist()):
                if not finished[i]:
                    text[i].append(token)
                    finished[i] = token in self.eos
            if finished.all():
                break
            cache = {name:out[output] for output,name in self.cache_pairs.items()}
            positions = np.broadcast_to((next_positions+step)[None,:,None],(3,batch,1))
            mask = np.pad(mask,((0,0),(0,1)),constant_values=1)
        self.last_decode_seconds = time.perf_counter() - decode_started if decode_started is not None else 0.0
        return text

    def close(self):
        self.embed = self.vision = self.prefill = self.decoder = None
        if self.temporary:
            self.temporary.cleanup()


def compare(directory, reference, variant):
    first = {row["id"]:row for row in read(directory/f"results-{reference}.json")}
    second = {row["id"]:row for row in read(directory/f"results-{variant}.json")}
    if set(first)!=set(second):
        raise ValueError("Results contain different page IDs")
    report = []
    for page,a in first.items():
        b = second[page]
        a_tokens,b_tokens = a["tokenIds"],b["tokenIds"]
        prefix = next((i for i,(p,q) in enumerate(zip(a_tokens,b_tokens)) if p!=q),min(len(a_tokens),len(b_tokens)))
        report.append(dict(id=page,identical=a_tokens==b_tokens,sharedPrefixTokens=prefix,
                           referenceTokens=len(a_tokens),variantTokens=len(b_tokens)))
    summary = {"reference":reference,"variant":variant,
               "matchingPages":sum(p["identical"] for p in report),"pages":report}
    write(directory / f"token-parity-{reference}-vs-{variant}.json",summary)
    print(json.dumps(summary,indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base",type=Path,default=BASE)
    parser.add_argument("--split",choices=["dev","gold"],default="dev")
    parser.add_argument("--tag",required=True)
    parser.add_argument("--model",type=Path)
    parser.add_argument("--compare",metavar="REFERENCE_TAG")
    parser.add_argument("--baseline",action="store_true")
    parser.add_argument("--resume-results",action="store_true")
    parser.add_argument("--limit",type=int,help="Evaluate only the first N dev pages for a smoke test")
    parser.add_argument("--max-new-tokens",type=int,help="Limit decoder steps for a dev smoke test")
    parser.add_argument("--batch-size",type=int,default=1,help="Dev pages per decoder batch")
    parser.add_argument("--provider",choices=["CPUExecutionProvider","CUDAExecutionProvider"],default="CPUExecutionProvider")
    parser.add_argument("--variant",choices=["q4f16","fp16"],default="q4f16")
    parser.add_argument("--specialize",action="store_true",help="Inline prefill and one-token branches in scratch graphs")
    args = parser.parse_args()
    if any(value is not None and (value < 1 or args.split!="dev") for value in (args.limit,args.max_new_tokens)):
        parser.error("Evaluation limits require a positive number and the dev split")
    if args.batch_size<1 or (args.batch_size!=1 and (args.split!="dev" or args.baseline)):
        parser.error("Multi-page batches are available for compact dev inference")
    for tag in (args.tag,args.compare):
        if tag and not re.fullmatch(r"[a-zA-Z0-9_-]+",tag):
            parser.error("Use letters, numbers, hyphens or underscores in the tag")
    if args.model:
        processor = load_processor(args.base)
        config_path = args.model / "generation_config.json"
        config = read(config_path) if config_path.exists() else read(args.base / "config.json")["text_config"]
        eos = eos_ids(processor,config)
        dll_dirs = [os.add_dll_directory(directory) for directory in os.getenv("QWEN_ORT_DLL_DIRS", "").split(os.pathsep)
                    if directory] if os.name=="nt" and args.provider=="CUDAExecutionProvider" else []
        model = None
        try:
            model = PlanORT(args.model,args.provider,args.variant,eos,args.base,args.specialize)
            print(f"{args.variant} sessions using {model.decoder.get_providers()}",flush=True)
            benchmark(args,model.generate,processor,model.config["image_token_id"],model.generate_batch)
        finally:
            if model is not None:
                model.close()
            for directory in dll_dirs:
                directory.close()
    if args.compare:
        compare(GOLD if args.split=="gold" else WORK,args.compare,args.tag)
    elif not args.model:
        parser.error("Provide --model or --compare")


if __name__ == "__main__":
    main()
