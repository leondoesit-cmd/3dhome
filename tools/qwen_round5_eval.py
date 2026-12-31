"""Evaluate a selected round-5 Qwen checkpoint on the site holdout or frozen gold set."""

import argparse
import base64
from contextlib import contextmanager
import gc
import hashlib
import io
import ipaddress
import json
from pathlib import Path
import re
import subprocess
import threading
import time
import urllib.parse
import urllib.request

from PIL import Image, ImageOps

from qwen_plan_data import GOLD, KINDS, ROOM_OUTPUT_TOKENS, ROOT, read, write

RUN = ROOT / "models/qwen-plan-runs/round5"
WORK = ROOT / "bench/out/round5"
HEBREW = re.compile(r"[\u0590-\u05ff]")


def parse_answer(text, page):
    """Return benchmark rooms, retaining the predicted spelling and source-pixel boxes."""
    rooms = json.loads(text)["rooms"]
    if not isinstance(rooms, list):
        raise ValueError("rooms must be an array")
    predictions = []
    for entry in rooms:
        if not isinstance(entry, list) or len(entry) != 6:
            continue
        code, *coords, name = entry
        if not isinstance(code, str) or code not in KINDS or not isinstance(name, str):
            continue
        if not all(type(v) is int and 0 <= v <= 1000 for v in coords):
            continue
        sizes = (page["width"], page["height"]) * 2
        box = [round(v * size / 1000) for v, size in zip(coords, sizes, strict=True)]
        if box[0] < box[2] and box[1] < box[3]:
            predictions.append(dict(type=KINDS[code], name=name, box=box))
    return predictions


def dev_metrics(rows, pages):
    def matching(refs, rooms, predicate):
        edges = [[i for i, room in enumerate(rooms) if predicate(ref, room)] for ref in refs]
        owners = {}

        def assign(ref, seen):
            for i in edges[ref]:
                if i not in seen:
                    seen.add(i)
                    if i not in owners or assign(owners[i], seen):
                        owners[i] = ref
                        return True
            return False

        return sum(assign(i, set()) for i in range(len(refs)))

    labels = predictions = detected = hebrew = transcribed = 0
    for page, row in zip(pages, rows, strict=True):
        if page["id"] != row["id"]:
            raise ValueError("Mismatched result page")
        refs = page["labels"]
        rooms = row["rooms"] or []
        labels += len(refs)
        predictions += len(rooms)

        def overlaps(ref, room):
            a, b, c, d = ref["box"]
            e, f, g, h = room["box"]
            intersection = max(0, min(c, g) - max(a, e)) * max(0, min(d, h) - max(b, f))
            union = (c-a)*(d-b) + (g-e)*(h-f) - intersection
            return KINDS[ref["kind"]] == room["type"] and union > 0 and 2 * intersection >= union

        detected += matching(refs, rooms, overlaps)
        hebrew_refs = [ref for ref in refs if HEBREW.search(ref["name"])]
        hebrew += len(hebrew_refs)
        transcribed += matching(hebrew_refs, rooms, lambda l, r: l["name"] == r["name"] and overlaps(l, r))
    return dict(labels=labels, predictions=predictions, kindAndBox=detected,
                f1=2 * detected / max(1, labels + predictions), recall=detected / max(1, labels),
                precision=detected / max(1, predictions), hebrewReferenceRooms=hebrew,
                kindBoxAndLiteralHebrew=transcribed)


def server_backend(args, prompt):
    url = urllib.parse.urlparse(args.server)
    if url.scheme != "http" or url.path not in ("", "/") or url.query or url.fragment or url.username:
        raise ValueError("Expected a local HTTP server origin")
    if url.hostname != "localhost" and not ipaddress.ip_address(url.hostname).is_loopback:
        raise ValueError("Server must be on loopback")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    headers = {"Content-Type": "application/json"}
    if args.key_file and args.key_file.exists():
        headers["Authorization"] = "Bearer " + args.key_file.read_text(encoding="utf-8-sig").strip()

    def request(path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(args.server.rstrip("/") + path, data=data, headers=headers)
        with opener.open(req, timeout=600) as response:
            return json.load(response)

    available = {m["id"] for m in request("/v1/models")["data"]}
    if args.model_id not in available:
        raise ValueError(f"Server did not advertise {args.model_id!r}; available {sorted(available)}")

    def generate(page):
        with Image.open(ROOT / page["png"]) as file:
            image = ImageOps.exif_transpose(file).convert("RGB")
        scale = 1200 / max(image.size)
        size = tuple(max(1, round(side * scale)) for side in image.size)
        if size != image.size:
            image = image.resize(size, Image.Resampling.BILINEAR)
        buf = io.BytesIO()
        image.save(buf, "PNG")
        image_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        body = dict(model=args.model_id, temperature=0, max_tokens=args.max_tokens,
                    chat_template_kwargs={"enable_thinking": False},
                    messages=[dict(role="user", content=[{"type": "image_url", "image_url": {"url": image_url}},
                                                         {"type": "text", "text": prompt}])])
        response = request("/v1/chat/completions", body)
        choice, usage = response["choices"][0], response["usage"]
        return dict(answer=choice["message"]["content"], finish=choice["finish_reason"],
                    prompt=usage["prompt_tokens"], completion=usage["completion_tokens"])
    return generate


def install_nf4_checkpoint(net, adapter):
    """Validate PEFT metadata and all saved adapter values against the live model."""
    import torch
    from peft import get_peft_model_state_dict, set_peft_model_state_dict
    from safetensors.torch import load_file

    cfg = read(adapter / "adapter_config.json")
    active = net.peft_config["default"]
    for field in ("r", "lora_alpha", "use_rslora", "use_dora", "bias", "rank_pattern", "alpha_pattern"):
        if cfg.get(field) != getattr(active, field):
            raise ValueError(f"Saved LoRA setting diverges from the training recipe: {field}")
    if set(cfg["target_modules"]) != set(active.target_modules):
        raise ValueError("Different adapter target projections")
    saved = load_file(str(adapter / "adapter_model.safetensors"), device="cpu")
    adapter_params = {n: p.detach() for n, p in net.named_parameters() if p.requires_grad}
    expected = get_peft_model_state_dict(net, state_dict=adapter_params, save_embedding_layers=False)
    if not expected or saved.keys() != expected.keys():
        raise ValueError(f"Adapter key mismatch: missing {sorted(expected.keys()-saved.keys())[:4]}, "
                         f"extra {sorted(saved.keys()-expected.keys())[:4]}")
    for key, value in expected.items():
        if saved[key].shape != value.shape:
            raise ValueError(f"Adapter tensor shape mismatch for {key}")
    loaded = set_peft_model_state_dict(net, saved, adapter_name="default")
    missing_adapter = [k for k in loaded.missing_keys if k in adapter_params]
    if missing_adapter or loaded.unexpected_keys:
        raise ValueError(f"PEFT rejected adapter keys: {missing_adapter[:4]}, {loaded.unexpected_keys[:4]}")
    # named_parameters() views still reference the loaded live weights.
    for key, value in expected.items():
        if not torch.equal(value.detach().cpu(), saved[key].to(dtype=value.dtype)):
            raise ValueError(f"PEFT did not restore the saved value for {key}")
    return len(saved)


@contextmanager
def backend(args, prompt):
    if args.server:
        yield server_backend(args, prompt)
        return
    import torch
    from transformers import AutoModelForImageTextToText, AutoProcessor
    from qwen_round5_train import prepare

    processor = AutoProcessor.from_pretrained(args.hf, local_files_only=True)
    if args.nf4:
        from qwen_round5_train import make_model

        cfg = read(args.adapter / "adapter_config.json")
        net = make_model(cfg["r"])
        count = install_nf4_checkpoint(net, args.adapter)
        print(f"Restored {count} saved adapter tensors at rank {cfg['r']}", flush=True)
        net.gradient_checkpointing_disable()
        net.config.use_cache = True
    else:
        net = AutoModelForImageTextToText.from_pretrained(
            args.hf, local_files_only=True, dtype=torch.bfloat16, device_map="auto",
            max_memory={0: args.gpu_memory, "cpu": args.cpu_memory}, attn_implementation="sdpa",
        )
        if args.adapter:
            from peft import PeftModel
            net = PeftModel.from_pretrained(net, args.adapter, is_trainable=False, local_files_only=True)
    net.eval()
    torch.cuda.reset_peak_memory_stats()

    @torch.inference_mode()
    def generate(page):
        inputs = {k: t.to("cuda:0") for k, t in prepare(processor, page).items()}
        prefix = inputs["input_ids"].shape[-1]
        sequence = net.generate(**inputs, do_sample=False, max_new_tokens=args.max_tokens, use_cache=True)
        ids = sequence[0, prefix:].tolist()
        raw = processor.tokenizer.decode(ids, skip_special_tokens=True, clean_up_tokenization_spaces=False)
        return dict(answer=raw, prompt=prefix, completion=len(ids),
                    finish="length" if len(ids) == args.max_tokens else "stop",
                    torchPeakAllocatedMiB=round(torch.cuda.max_memory_allocated() / (1024 ** 2)))
    try:
        yield generate
    finally:
        del net
        gc.collect()
        torch.cuda.empty_cache()


@contextmanager
def gpu_usage():
    """Sample whole-device used VRAM during this invocation, including model load."""
    stop = threading.Event()
    samples = []

    def poll():
        while not stop.is_set():
            try:
                data = subprocess.run(
                    ["nvidia-smi", "-i", "0", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                    capture_output=True, text=True, timeout=3, check=True,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                samples.append(int(data.stdout.strip()))
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
            stop.wait(1)

    worker = threading.Thread(target=poll)
    worker.start()
    try:
        yield samples
    finally:
        stop.set()
        worker.join()


def model_stamp(args, prompt):
    base = {"model": args.model_id, "maxTokens": args.max_tokens, "prompt": prompt,
            "method": "nf4-dev" if args.nf4 else ("server" if args.server else "bf16-hf"), "evalVersion": 1}
    for field in ("hf", "adapter"):
        path = getattr(args, field)
        if path:
            files = sorted(path.glob("*.safetensors")) + sorted(path.glob("*.json"))
            base[field] = [str(path.resolve()), [(p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in files]]
    return hashlib.sha256(json.dumps(base, sort_keys=True).encode()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", required=True, choices=("dev", "gold"))
    parser.add_argument("--tag", required=True)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--hf", type=Path)
    source.add_argument("--server")
    source.add_argument("--nf4", action="store_true", help="Evaluate a training-format NF4 adapter on dev")
    parser.add_argument("--adapter", type=Path)
    parser.add_argument("--model-id", help="Exact /v1/models ID for the running GGUF checkpoint")
    parser.add_argument("--key-file", type=Path, default=ROOT / ".local/blueprint-vision/api-key")
    parser.add_argument("--gpu-memory", default="12GiB")
    parser.add_argument("--cpu-memory", default="19GiB")
    parser.add_argument("--max-tokens", type=int, default=ROOM_OUTPUT_TOKENS)
    args = parser.parse_args()
    if not re.fullmatch(r"q9-ft-[\w-]+", args.tag) or args.max_tokens < 1:
        parser.error("Use a q9-ft-* tag and a positive token cap")
    if args.server and (not args.model_id or args.adapter):
        parser.error("The server requires --model-id and serves its own weights")
    if args.nf4 and (args.split != "dev" or not args.adapter):
        parser.error("--nf4 requires --split dev and --adapter CHECKPOINT")
    from qwen_round5_train import BASE, PROMPT, require_gpu
    if args.nf4:
        args.hf = BASE

    is_gold = args.split == "gold"
    manifest = GOLD / "pages.json" if is_gold else RUN / "dev.json"
    pages = read(manifest)
    if len(pages) != (15 if is_gold else 48):
        raise ValueError(f"Unexpected manifest size {len(pages)}")
    path = GOLD / f"results-{args.tag}.json" if is_gold else WORK / f"eval-{args.tag}-dev.json"
    rows = read(path) if path.exists() else []
    stamp = model_stamp(args, PROMPT)
    if [r["id"] for r in rows] != [p["id"] for p in pages[:len(rows)]] or any(r["stamp"] != stamp for r in rows):
        raise ValueError(f"Result file belongs to another model, manifest or generation configuration: {path}")
    if len(rows) < len(pages):
        require_gpu()
        with gpu_usage() as memory, backend(args, PROMPT) as generate:
            for page in pages[len(rows):]:
                require_gpu()
                started = time.perf_counter()
                row = generate(page)
                row["secs"] = time.perf_counter() - started
                try:
                    row["rooms"] = parse_answer(row["answer"], page)
                except (ValueError, TypeError, KeyError) as exc:
                    row.update(rooms=None, error=str(exc))
                row.update(id=page["id"], stamp=stamp, sampledDevicePeakMiB=max(memory, default=None))
                rows.append(row)
                write(path, rows)
                print(f"{len(rows)}/{len(pages)} {page['id']} {row['secs']:.2f}s", flush=True)
    summary = dict(pages=len(rows), invalidPages=sum(r["rooms"] is None for r in rows),
                   secondsPerPage=sum(r["secs"] for r in rows) / len(rows),
                   sampledDevicePeakMiB=max((r["sampledDevicePeakMiB"] for r in rows
                                             if r["sampledDevicePeakMiB"] is not None), default=None))
    if is_gold:
        summary["score"] = subprocess.check_output(["node", str(GOLD / "score.mjs"), args.tag], encoding="utf8")
        strict = subprocess.check_output(["node", str(WORK / "strict-gold.mjs"), args.tag], encoding="utf8")
        summary["hebrew"] = json.loads(strict)[args.tag]
    else:
        summary.update(dev_metrics(rows, pages))
    write(WORK / f"eval-{args.tag}-{args.split}-summary.json", summary)
    print(json.dumps(summary, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
