"""Train and benchmark frozen-vision Qwen3.5-0.8B on local floor plans."""

import argparse
import json
import math
import random
import re
import time
from pathlib import Path

import torch
from PIL import Image, ImageOps
from safetensors.torch import load_file, save_file
from torch import nn
from torch.nn.utils.rnn import pad_sequence
from torch.nn import functional as F
from transformers import AutoProcessor, Qwen3_5ForConditionalGeneration

from qwen_plan_data import BASE_SCHEMA, GOLD, KINDS, PROMPT, ROOM_OUTPUT_TOKENS, ROOT, WORK, baseline_prompt, compact_target, read, score_rooms, write

BASE = ROOT / "models/hf/Qwen/Qwen3.5-0.8B"


def load_processor(base):
    return AutoProcessor.from_pretrained(base, local_files_only=True)


def load_model(base, precision, device="cuda"):
    if device == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("This command requires a CUDA device")
    return Qwen3_5ForConditionalGeneration.from_pretrained(
        base, dtype=getattr(torch, precision), local_files_only=True, attn_implementation="sdpa"
    ).to(device).eval()


def image_inputs(processor, page, baseline=False):
    with Image.open(ROOT / page["png"]) as source:
        image = ImageOps.exif_transpose(source).convert("RGB")
    ratio = 1200 / max(image.size)
    size = tuple(max(1, round(side * ratio)) for side in image.size)
    if image.size != size:
        image = image.resize(size, Image.Resampling.BILINEAR)
    messages = [{"role": "user", "content": [{"type": "image", "image": image},
                                              {"type": "text", "text": baseline_prompt(*size) if baseline else PROMPT}]}]
    inputs = processor.apply_chat_template(messages, enable_thinking=False, add_generation_prompt=True,
                                          tokenize=True, return_dict=True, return_tensors="pt")
    return inputs, size


def decoder_linears(model):
    for name, module in model.named_modules():
        if isinstance(module, nn.Linear) and re.fullmatch(r"model\.language_model\.layers\.\d+\..+",name):
            yield name, module


def target_modules(model):
    # Six late decoder layers keep training memory and exact CPU quantization costs bounded.
    layer_count = model.config.text_config.num_hidden_layers
    suffixes = ("mlp.gate_proj", "mlp.up_proj", "mlp.down_proj", "self_attn.q_proj", "self_attn.v_proj",
                "linear_attn.in_proj_qkv", "linear_attn.in_proj_z")
    for name, module in decoder_linears(model):
        _, _, _, index, suffix = name.split(".",4)
        if int(index) >= layer_count-6 and suffix in suffixes:
            yield name, module


class PlanLinear(nn.Module):
    def __init__(self, base, rank, alpha, quantizer=None):
        super().__init__()
        self.base = base
        self.quantizer = quantizer
        self.scale = alpha / rank
        self.a = nn.Parameter(torch.empty(rank, base.in_features, device=base.weight.device, dtype=torch.float32))
        self.b = nn.Parameter(torch.zeros(base.out_features, rank, device=base.weight.device, dtype=torch.float32))
        nn.init.kaiming_uniform_(self.a, a=math.sqrt(5))

    def merged(self):
        return self.base.weight.float() + (self.b @ self.a) * self.scale

    def forward(self, inputs):
        if self.quantizer is not None:
            weights = self.merged()
            quantized = self.quantizer(weights.detach())
            weights = quantized + (weights - weights.detach())
            return F.linear(inputs, weights.to(inputs.dtype), self.base.bias)
        delta = F.linear(F.linear(inputs, self.a.to(inputs.dtype)), self.b.to(inputs.dtype))
        return self.base(inputs) + delta * self.scale


def insert_adapters(model, rank, alpha, quantizers, resume):
    adapters = {}
    for name, module in list(target_modules(model)):
        parent_name, attr = name.rsplit(".", 1)
        if quantizers and name not in quantizers:
            raise ValueError(f"Missing template quantization parameters for {name}")
        adapter = PlanLinear(module, rank, alpha, quantizers.get(name))
        setattr(model.get_submodule(parent_name), attr, adapter)
        adapters[name] = adapter
    if not adapters:
        raise ValueError("No decoder projections matched")
    if resume:
        weights = load_file(resume)
        with torch.no_grad():
            for name, adapter in adapters.items():
                adapter.a.copy_(weights[name+".a"])
                adapter.b.copy_(weights[name+".b"])
    return adapters


def checkpoint(path, adapters, alpha, rank):
    state = {name + "." + key: getattr(module,key).detach().cpu().contiguous()
             for name, module in adapters.items() for key in ("a", "b")}
    temp = path.with_suffix(".tmp")
    save_file(state, temp, metadata={"alpha":str(alpha),"rank":str(rank)})
    temp.replace(path)


def phase_checkpoint(path, adapters, optimizer, scaler, epoch, page):
    temp = path.with_suffix(".tmp")
    torch.save({"adapters":{name: [m.a.detach().cpu(), m.b.detach().cpu()] for name,m in adapters.items()},
                "optimizer":optimizer.state_dict(),"scaler":scaler.state_dict(),"epoch":epoch,"page":page},temp)
    temp.replace(path)


def load_phase_checkpoint(path,adapters,optimizer,scaler):
    state = torch.load(path,map_location="cpu",weights_only=True)
    with torch.no_grad():
        for name,module in adapters.items():
            a,b = state["adapters"][name]
            module.a.copy_(a)
            module.b.copy_(b)
    optimizer.load_state_dict(state["optimizer"])
    scaler.load_state_dict(state["scaler"])
    return state["epoch"],state["page"]


def train_step(model, processor, pages):
    tokenizer = processor.tokenizer
    prompts = [image_inputs(processor,page)[0] for page in pages]
    answers = tokenizer([compact_target(page)+tokenizer.eos_token for page in pages],
                        add_special_tokens=False,truncation=False).input_ids
    suffixes = [torch.tensor(tokens,dtype=torch.long) for tokens in answers]
    ids = [torch.cat((prompt.input_ids[0],suffix)) for prompt,suffix in zip(prompts,suffixes,strict=True)]
    inputs = {"input_ids":pad_sequence(ids,batch_first=True,padding_value=tokenizer.pad_token_id),
              "attention_mask":pad_sequence([torch.ones_like(row) for row in ids],batch_first=True),
              "pixel_values":torch.cat([prompt.pixel_values for prompt in prompts]),
              "image_grid_thw":torch.cat([prompt.image_grid_thw for prompt in prompts]),
              "mm_token_type_ids":pad_sequence([F.pad(prompt.mm_token_type_ids[0],(0,len(suffix)))
                                                for prompt,suffix in zip(prompts,suffixes,strict=True)],batch_first=True)}
    hidden = model.model(**{key:value.to("cuda") for key,value in inputs.items()},use_cache=False).last_hidden_state
    lengths = [len(suffix) for suffix in suffixes]
    states = torch.cat([hidden[i,prompt.input_ids.shape[-1]-1:len(ids[i])-1] for i,prompt in enumerate(prompts)])
    logits = model.lm_head(states).float()
    losses = F.cross_entropy(logits,torch.cat(suffixes).to("cuda"),reduction="none")
    return torch.stack([part.mean() for part in losses.split(lengths)]).sum()


def train(args):
    torch.manual_seed(args.seed)
    torch.set_num_threads(4)
    torch.set_float32_matmul_precision("high")
    originals = read(WORK / "train.json")
    augmentation = read(WORK / "augmented.json") if (WORK / "augmented.json").is_file() else []
    parents = {p["id"]: p for p in originals}
    if any(p["parent"] not in parents or p["sha"] != parents[p["parent"]]["sha"] for p in augmentation):
        raise ValueError("Augmentations do not match the training manifest")
    gold = {p["sha"] for p in read(ROOT / "bench/harvest/il/gold.json")}
    dev = read(WORK / "dev.json")
    held_pdfs = gold | {p["sha"] for p in dev}
    held_sites = {p["site"] for p in dev}
    if any(p["sha"] in held_pdfs or p["site"] in held_sites for p in originals + augmentation):
        raise ValueError("Training manifest overlaps a held-out PDF or dev site")
    processor = load_processor(args.base)
    model = load_model(args.base, "float16" if args.qat_plan else "bfloat16").requires_grad_(False)
    quantizers = {}
    if args.qat_plan:
        from qwen_plan_export import quantize_frozen_layers, training_quantizers
        plan = read(args.qat_plan)
        quantizers = training_quantizers(plan)
        quantize_frozen_layers(model,plan,{name for name,_ in target_modules(model)})
    adapters = insert_adapters(model, args.rank, args.alpha, quantizers, args.resume)
    trainable = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(trainable, lr=args.lr)
    grad_scaler = torch.amp.GradScaler("cuda",enabled=bool(args.qat_plan),init_scale=256)
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant":False})
    model.train()
    model.model.visual.eval()
    args.out.mkdir(parents=True, exist_ok=True)
    state = args.out / "training-state.pt"
    start_epoch, start_page = load_phase_checkpoint(state,adapters,optimizer,grad_scaler) if state.exists() else (1, 0)
    for epoch in range(start_epoch, args.epochs+1):
        pages = originals + augmentation
        random.Random(args.seed+epoch-1).shuffle(pages)
        offset = start_page if epoch==start_epoch else 0
        total, started = 0, time.perf_counter()
        optimizer.zero_grad(set_to_none=True)
        for index in range(offset,len(pages),args.microbatch):
            group = pages[index:index+args.microbatch]
            end = index+len(group)
            batch = min(args.accumulate, len(pages) - (index // args.accumulate)*args.accumulate)
            loss = train_step(model, processor, group)
            loss_value = loss.detach().item()
            if not math.isfinite(loss_value):
                raise ValueError(f"Nonfinite loss on {[page['id'] for page in group]}")
            grad_scaler.scale(loss/batch).backward()
            total += loss_value
            if end % args.accumulate == 0 or end == len(pages):
                grad_scaler.unscale_(optimizer)
                nn.utils.clip_grad_norm_(trainable, 1)
                grad_scaler.step(optimizer)
                grad_scaler.update()
                optimizer.zero_grad(set_to_none=True)
                if end % (25*args.accumulate) == 0:
                    phase_checkpoint(state,adapters,optimizer,grad_scaler,epoch,end)
            if end//25 != index//25:
                print(f"epoch {epoch} / page {end}/{len(pages)} loss {total/(end-offset):.4f}",flush=True)
        path = args.out / f"epoch-{epoch:02}.safetensors"
        checkpoint(path, adapters, args.alpha, args.rank)
        phase_checkpoint(state,adapters,optimizer,grad_scaler,epoch+1,0)
        print(f"{path} loss {total/max(1,len(pages)-offset):.4f} time {time.perf_counter()-started:.1f}s",flush=True)


def merge_adapter(model, path):
    from safetensors import safe_open
    with safe_open(path, framework="pt", device="cpu") as checkpoint_file:
        meta = checkpoint_file.metadata()
        scale = float(meta["alpha"]) / int(meta["rank"])
        with torch.no_grad():
            for name, module in target_modules(model):
                a = checkpoint_file.get_tensor(name+".a").to(module.weight.device)
                b = checkpoint_file.get_tensor(name+".b").to(module.weight.device)
                module.weight.copy_(module.weight.float() + (b @ a) * scale)


def baseline_constraints(tokenizer):
    from lmformatenforcer import JsonSchemaParser, TokenEnforcer, TokenEnforcerTokenizerData

    special = set(tokenizer.all_special_ids)
    zero = tokenizer.encode("0",add_special_tokens=False)[-1]
    ids = [i for i in range(len(tokenizer)) if i not in special]
    backend = tokenizer.backend_tokenizer
    single = backend.decode_batch([[i] for i in ids],skip_special_tokens=False)
    paired = backend.decode_batch([[zero,i] for i in ids],skip_special_tokens=False)
    regular = [(i, after[1:], len(after)-1 > len(alone)) for i,after,alone in zip(ids,paired,single,strict=True)]

    def decode(tokens):
        return tokenizer.decode(tokens,clean_up_tokenization_spaces=False).rstrip("\ufffd")

    data = TokenEnforcerTokenizerData(regular,decode,tokenizer.eos_token_id,False,len(tokenizer))
    enforcer = TokenEnforcer(data,JsonSchemaParser(BASE_SCHEMA))
    return lambda _batch, tokens: enforcer.get_allowed_tokens(list(tokens) if isinstance(tokens,list) else tokens.tolist()).allowed_tokens


def eos_ids(processor,config):
    ends = config.get("eos_token_id")
    if not isinstance(ends,list):
        ends = [ends] if ends is not None else []
    return sorted(set(ends + [processor.tokenizer.eos_token_id]))


def benchmark(args, generate, processor, image_token_id, generate_batch=None):
    baseline = args.baseline
    directory = GOLD if args.split=="gold" else WORK
    pages = read(directory / ("pages.json" if args.split=="gold" else "dev.json"))
    options = {"max_new_tokens": args.max_new_tokens or ROOM_OUTPUT_TOKENS, "do_sample": False}
    if baseline:
        options["prefix_allowed_tokens_fn"] = baseline_constraints(processor.tokenizer)
    target = pages[:getattr(args,"limit",None)]
    path = directory / f"results-{args.tag}.json"
    results = read(path) if args.resume_results and path.exists() else []
    if [r["id"] for r in results]!=[p["id"] for p in target[:len(results)]]:
        raise ValueError("Existing result IDs are inconsistent with the page manifest")
    batch_size = args.batch_size if generate_batch else 1
    for index in range(len(results),len(target),batch_size):
        group = target[index:index+batch_size]
        started = time.perf_counter()
        prepared = [image_inputs(processor,page,baseline) for page in group]
        suffixes = generate_batch([inputs for inputs,_ in prepared],options) if len(group)>1 else [generate(prepared[0][0],options)]
        seconds = (time.perf_counter()-started)/len(group)
        for page,(inputs,size),suffix in zip(group,prepared,suffixes,strict=True):
            row = result_row(processor,page,inputs,size,suffix,seconds,options,baseline,image_token_id)
            results.append(row)
            rooms = row["rooms"]
            print(page["id"],round(seconds,2),f"{row['prompt']} in ({row['imageTokens']} image)",f"{len(suffix)} out",
                  "invalid JSON" if rooms is None else f"{len(rooms)} rooms",flush=True)
        write(path,results)
    if args.split=="dev" and len(results)==len(pages):
        print(json.dumps(dev_score(results,pages),indent=2),flush=True)


def result_row(processor,page,inputs,size,suffix,seconds,options,baseline,image_token_id):
    answer = processor.tokenizer.decode(suffix,skip_special_tokens=True,clean_up_tokenization_spaces=False).strip()
    error = None
    try:
        rooms = score_rooms(answer,page,size,baseline)
    except (ValueError, KeyError, TypeError) as exc:
        error, rooms = str(exc), None
    return dict(id=page["id"],secs=seconds,prompt=inputs.input_ids.shape[-1],
                imageTokens=int((inputs.input_ids==image_token_id).sum()),completion=len(suffix),
                finish="length" if len(suffix)==options["max_new_tokens"] else "stop",
                rooms=rooms,error=error,answer=answer,tokenIds=suffix)


def dev_score(results, pages):
    hits = labels = room_count = failures = 0
    time_total = 0
    for result, page in zip(results,pages,strict=True):
        rooms = result["rooms"] or []
        failures += result["rooms"] is None
        room_count += len(rooms)
        time_total += result["secs"]
        for label in page["labels"]:
            if label["kind"]=="x":
                continue
            labels += 1
            dx, dy = page["width"]*.03, page["height"]*.03
            for i, room in enumerate(rooms):
                a,b,c,d = room["box"]
                if room["type"]==KINDS[label["kind"]] and a-dx<=label["x"]<=c+dx and b-dy<=label["y"]<=d+dy:
                    hits += 1
                    rooms = rooms[:i]+rooms[i+1:]
                    break
    return dict(hits=hits,labels=labels,score=hits/labels,rooms=room_count,failedPages=failures,secondsPerPage=time_total/len(pages))


def eval_pytorch(args):
    processor = load_processor(args.base)
    model = load_model(args.base,args.precision)
    model.generation_config.eos_token_id = eos_ids(processor,model.generation_config.to_dict())
    if args.adapter:
        merge_adapter(model,args.adapter)

    @torch.inference_mode()
    def generate(inputs, options):
        if args.cuda_graph:
            from qwen_plan_decode import decode_cuda_graph
            return decode_cuda_graph(model,inputs,options)
        out = model.generate(**inputs.to("cuda"), **options)
        torch.cuda.synchronize()
        return out[0,inputs.input_ids.shape[-1]:].tolist()

    benchmark(args,generate,processor,model.config.image_token_id)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base",type=Path,default=BASE)
    commands = parser.add_subparsers(required=True)
    training = commands.add_parser("train")
    training.add_argument("--out",type=Path,required=True)
    training.add_argument("--epochs",type=int,default=4)
    training.add_argument("--rank",type=int,default=16)
    training.add_argument("--alpha",type=float,default=32)
    training.add_argument("--lr",type=float,default=1.5e-4)
    training.add_argument("--accumulate",type=int,default=4)
    training.add_argument("--microbatch",type=int,default=2)
    training.add_argument("--seed",type=int,default=93508)
    training.add_argument("--resume",type=Path)
    training.add_argument("--qat-plan",type=Path)
    training.set_defaults(func=train)
    evaluation = commands.add_parser("eval")
    evaluation.add_argument("--tag",required=True)
    evaluation.add_argument("--split",choices=["dev","gold"],default="dev")
    evaluation.add_argument("--adapter",type=Path)
    evaluation.add_argument("--baseline",action="store_true")
    evaluation.add_argument("--resume-results",action="store_true")
    evaluation.add_argument("--cuda-graph",action="store_true")
    evaluation.add_argument("--limit",type=int)
    evaluation.add_argument("--max-new-tokens",type=int)
    evaluation.add_argument("--precision",choices=["float16","bfloat16","float32"],default="float16")
    evaluation.set_defaults(func=eval_pytorch)
    args = parser.parse_args()
    if args.func==train and (min(args.epochs,args.rank,args.alpha,args.lr,args.accumulate,args.microbatch)<=0
                             or args.accumulate % args.microbatch):
        parser.error("Training parameters must be positive and microbatch must divide accumulation")
    if hasattr(args,"tag") and not re.fullmatch(r"[a-zA-Z0-9_-]+",args.tag):
        parser.error("Use letters, numbers, hyphens or underscores in the tag")
    if args.func==eval_pytorch and any(value is not None and (value < 1 or args.split!="dev")
                                     for value in (args.limit,args.max_new_tokens)):
        parser.error("Evaluation limits require a positive number and the dev split")
    args.func(args)


if __name__ == "__main__":
    main()
