"""Round-5 local NF4 language adaptation on printed room names and extents."""
import argparse
from collections import defaultdict
from datetime import datetime
import hashlib
import json
from pathlib import Path
import random
import re
import time

import torch
from PIL import Image, ImageOps
from torch.nn import functional as F
from transformers import AutoProcessor, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration
from peft import LoraConfig, get_peft_model

from qwen_plan_data import ROOT, read, write

BASE = ROOT / 'models/hf/Qwen/Qwen3.5-9B'
RUN = ROOT / 'models/qwen-plan-runs/round5'
PROGRESS = ROOT / 'bench/out/codex_round5_progress.md'
COORD = Path('C:/iron/lanes/coord-gpu.md')
PROMPT = ('Read this apartment floor plan. Return only JSON {"rooms":[[kind,x0,y0,x1,y1,name]]}. '
          'Box each room interior or open-plan zone on a 0-1000 grid from the top left. '
          'Copy the printed name exactly, including Hebrew. Use an empty string when unreadable. '
          'Kinds: b bedroom or safe room, w bathroom, k kitchen, l living, d dining, a balcony, '
          'e entrance, u laundry, s storage, o office, x other. Skip common stairs, legends and voids.')


def require_gpu():
    events = [s for s in COORD.read_text(encoding='utf-8-sig').splitlines()
              if re.match(r'^(RESUME OK\b|PAUSED\b|(?:STATUS:\s*)?PAUSE(?:\s+REQUESTED)?\b)', s)]
    if not events or not events[-1].startswith('RESUME OK'):
        raise RuntimeError('GPU hold: ' + (events[-1] if events else 'missing coordination marker'))


def note(message):
    print(message, flush=True)
    with PROGRESS.open('a', encoding='utf-8') as handle:
        handle.write(f'\n- {datetime.now():%Y-%m-%d %H:%M} IST · {message}\n')


def prepare(processor, page):
    with Image.open(ROOT / page['png']) as src:
        image = ImageOps.exif_transpose(src).convert('RGB')
    size = tuple(max(1, round(x * 1200 / max(image.size))) for x in image.size)
    if size != image.size:
        image = image.resize(size, Image.Resampling.BILINEAR)
    content = [{'type':'image','image':image}, {'type':'text','text':PROMPT}]
    return processor.apply_chat_template([{'role':'user','content':content}], tokenize=True,
        add_generation_prompt=True, enable_thinking=False, return_dict=True, return_tensors='pt')


def target(page):
    rooms = []
    for room in sorted(page['labels'], key=lambda r:(sum(r['box'][1::2]), sum(r['box'][::2]), r['kind'])):
        box = [max(0,min(1000,10*round(100*v/d))) for v,d in zip(
            room['box'], [page['width'],page['height']]*2, strict=True)]
        if box[2]>box[0] and box[3]>box[1]:
            rooms.append([room['kind'],*box,room['name'] or ''])
    return json.dumps({'rooms':rooms}, ensure_ascii=False, separators=(',',':'))


class HostEmbedding(torch.nn.Embedding):
    """Gather frozen vocabulary rows on the host, preserving the input device."""

    def forward(self, input_ids):
        return super().forward(input_ids.to('cpu')).to(input_ids.device)


def use_host_embedding(model):
    old = model.get_input_embeddings()
    if old.weight.requires_grad or old.weight is model.get_output_embeddings().weight:
        raise ValueError('Host placement needs a frozen, untied input embedding')
    embedding = HostEmbedding.from_pretrained(old.weight.detach().to('cpu'), freeze=True,
        padding_idx=old.padding_idx, max_norm=old.max_norm, norm_type=old.norm_type,
        scale_grad_by_freq=old.scale_grad_by_freq, sparse=old.sparse)
    model.set_input_embeddings(embedding)
    return embedding.weight.numel() * embedding.weight.element_size()


def make_model(rank,device='cuda:0',host_embedding=False):
    import bitsandbytes as bnb
    dtype=torch.float32 if device=='cpu' else torch.bfloat16
    quant = BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_use_double_quant=True,
                               bnb_4bit_compute_dtype=dtype,llm_int8_skip_modules=['model.visual','lm_head'])
    model = Qwen3_5ForConditionalGeneration.from_pretrained(BASE, quantization_config=quant,
        dtype=dtype,device_map={'':device},attn_implementation='sdpa',local_files_only=True)
    model.requires_grad_(False)
    if host_embedding:
        moved = use_host_embedding(model)
        if torch.device(device).type == 'cuda':
            torch.cuda.empty_cache()
        note(f'Frozen input embedding on CPU: {moved:,} bytes; gathered rows return to {device}.')
    named = {key for key,module in model.named_modules()
             if re.fullmatch(r'model\.language_model\.layers\.\d+\.(self_attn|linear_attn|mlp)\.\w+',key)
             and isinstance(module, bnb.nn.Linear4bit)}
    if len(named)!=248 or any(isinstance(m,bnb.nn.Linear4bit) for m in model.model.visual.modules()):
        raise RuntimeError(f'Unexpected decoder/vision quantization layout: {len(named)} decoder targets')
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={'use_reentrant':False})
    model.config.use_cache = False
    model = get_peft_model(model,LoraConfig(r=rank,lora_alpha=2*rank,lora_dropout=0.0,bias='none',
                                           target_modules=sorted(named)))
    trainable = [(n,p) for n,p in model.named_parameters() if p.requires_grad]
    assert len(trainable)==2*len(named) and all('language_model.layers.' in n for n,_ in trainable)
    note(f'NF4 loaded on {device}; {len(named)} projections in 32 layers, {sum(p.numel() for _,p in trainable):,} adapter parameters. Vision and merger frozen for existing mmproj.')
    return model


def loss_for(model, processor, page, device='cuda'):
    x = prepare(processor,page).to(device)
    suffix = processor.tokenizer(target(page)+processor.tokenizer.eos_token,
                                 add_special_tokens=False,truncation=False,return_tensors='pt').input_ids.to(device)
    assert suffix[0,-1].item()==processor.tokenizer.eos_token_id
    x['input_ids'] = torch.cat((x.input_ids,suffix),dim=1)
    x['attention_mask'] = F.pad(x.attention_mask,(0,suffix.shape[1]),value=1)
    x['mm_token_type_ids'] = F.pad(x.mm_token_type_ids,(0,suffix.shape[1]))
    raw = model.get_base_model()
    h = raw.model(**x,use_cache=False).last_hidden_state[:, -suffix.shape[1]-1:-1]
    logits = raw.lm_head(h)
    return F.cross_entropy(logits.flatten(0,1).float(),suffix.flatten()),int(x.input_ids.numel())


def epoch_pages(rows, epoch):
    groups = defaultdict(list)
    for row in rows:
        groups[re.sub(r'-aug[12]$','',row['id'])].append(row)
    rng = random.Random(5509+epoch)
    pages = [rng.choice(items[1:]) if len(items)>1 and rng.random()<.5 else items[0] for items in groups.values()]
    rng.shuffle(pages)
    return pages


def merger_probe(model,processor,page):
    """Measure the memory and projector impact of one real merger update."""
    params = list(model.get_base_model().model.visual.merger.parameters())
    for p in params:
        p.requires_grad_(True)
    trainable=[p for p in model.parameters() if p.requires_grad]
    original={id(p):p.detach().cpu().clone() for p in trainable}
    optimizer = torch.optim.AdamW(trainable,lr=1e-4)
    torch.cuda.reset_peak_memory_stats()
    try:
        loss,_ = loss_for(model,processor,page)
        loss.backward()
        norm=torch.nn.utils.clip_grad_norm_(params,1.,error_if_nonfinite=True)
        optimizer.step()
        changed=sum(torch.count_nonzero(p.detach().cpu()!=original[id(p)]).item() for p in params)
        result=dict(fit=True,gradNorm=float(norm),changedElements=changed,
                    peakMiB=torch.cuda.max_memory_allocated()/2**20)
    except torch.OutOfMemoryError:
        result=dict(fit=False,peakMiB=torch.cuda.max_memory_allocated()/2**20)
    finally:
        with torch.no_grad():
            for p in trainable:
                p.copy_(original[id(p)])
            for p in params:
                p.requires_grad_(False)
        model.zero_grad(set_to_none=True)
    return result


def time_host_update(pilot, elapsed, page_count, epoch_pages, target_pages):
    if not pilot.get('warmupPages'):
        pilot.update(warmupPages=page_count, warmupSeconds=elapsed, timedPages=0, timedSeconds=0., updates=[])
        return
    pilot['updates'].append(dict(pages=page_count, seconds=elapsed))
    pilot['timedPages'] += page_count
    pilot['timedSeconds'] += elapsed
    hours = pilot['timedSeconds'] / pilot['timedPages'] * epoch_pages / 3600
    # Two consecutive post-warmup updates each projecting over five hours
    # suffice for an early stop. Near the four-hour boundary use the whole pilot.
    last_two = pilot['updates'][-2:]
    clearly_slow = len(last_two)==2 and all(u['seconds'] / u['pages'] * epoch_pages > 5*3600 for u in last_two)
    done = pilot['timedPages'] >= target_pages or (clearly_slow and hours > 4)
    pilot.update(trainHours=hours, complete=done, timeboxStop=done and hours>4)


def train(args):
    require_gpu()
    cpu_marker=RUN/'cpu-probe/active.json'
    if cpu_marker.exists():
        import psutil
        info=read(cpu_marker)
        while cpu_marker.exists() and psutil.pid_exists(info['pid']):
            try:
                same=abs(psutil.Process(info['pid']).create_time()-info['started']) < 0.01
            except psutil.NoSuchProcess:
                break
            if not same:
                break
            require_gpu()
            time.sleep(3)
    torch.manual_seed(5509)
    torch.set_num_threads(3)
    rows,dev = read(RUN/'train.json'),read(RUN/'dev.json')
    processor = AutoProcessor.from_pretrained(BASE,local_files_only=True)
    model = make_model(args.rank,host_embedding=args.host_embedding)
    raw = model.get_base_model()
    optimizer = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=args.lr)
    run = RUN / f'r{args.rank}'
    run.mkdir(exist_ok=True)
    probe = run/'merger-probe.json'
    if not probe.exists():
        require_gpu()
        result=merger_probe(model,processor,epoch_pages(rows,0)[0])
        write(probe,result)
        note(f'Merger update fit/impact probe: {result}. Original merger restored for the requested projector.')
        torch.cuda.empty_cache()
    torch.cuda.reset_peak_memory_stats()
    state = run/'resume.pt'
    identity = (hashlib.sha256((RUN/'train.json').read_bytes()).hexdigest(),args.rank,args.lr,args.accumulate,PROMPT)
    epoch,index,measured,seconds = 0,0,0,0.
    host_pilot = {}
    if state.exists():
        saved = torch.load(state,weights_only=True,map_location='cpu')
        if saved['identity']!=identity:
            raise ValueError('Training settings differ from saved checkpoint')
        with torch.no_grad():
            for name,p in model.named_parameters():
                if p.requires_grad:
                    p.copy_(saved['adapters'][name])
        optimizer.load_state_dict(saved['optimizer'])
        epoch,index,measured,seconds = saved['position']
        if args.host_embedding:
            host_pilot = saved.get('hostPilot',{})
        del saved
    def checkpoint():
        path = state.with_suffix('.tmp')
        torch.save(dict(identity=identity,position=(epoch,index,measured,seconds),
                        adapters={n:p.detach().cpu() for n,p in model.named_parameters() if p.requires_grad},
                        optimizer=optimizer.state_dict(), **({'hostPilot':host_pilot} if args.host_embedding else {})),path)
        path.replace(state)
    def evaluate_checkpoint():
        mark=f'epoch{epoch+1}-p{index}'
        scorefile=run/(mark+'.json')
        if scorefile.exists():
            return
        model.save_pretrained(run/mark,save_embedding_layers=False)
        validation=[]
        started=time.perf_counter()
        with torch.no_grad():
            model.eval()
            for page in dev:
                require_gpu()
                validation.append(loss_for(model,processor,page)[0].item())
        val=sum(validation)/len(validation)
        write(scorefile,dict(checkpoint=mark,devLoss=val,pages=len(dev),seconds=time.perf_counter()-started))
        note(f'{mark}: full 48-page dev mean answer-token loss/page {val:.4f}.')
        model.train()
        raw.model.visual.eval()

    pilot_file=run/'pilot.json'
    policy=read(pilot_file) if pilot_file.is_file() else {}
    validation_indices=policy.get('validationIndices',[160,320,480,636])
    host_file = run/'host-placement-pilot.json'
    if args.host_embedding:
        if not host_pilot:
            host_pilot.update(startEpoch=epoch+1,startIndex=index,complete=False,timeboxStop=False)
            note(f'Host placement pilot starts at epoch {epoch+1}, page {index}; one warm-up update and {args.pilot} timed pages.')
        write(host_file,host_pilot)
        if host_pilot['timeboxStop']:
            model.save_pretrained(run/'host-rate-probe-adapter',save_embedding_layers=False)
            note(f'Saved host placement time-box stop: {host_pilot["trainHours"]:.2f} h/epoch.')
            return
    if policy.get('timeboxStop') and (not args.host_embedding or policy.get('placement')=='host'):
        note(f"Saved time-box estimate: {policy}.")
        return
    while epoch<args.epochs:
        pages = epoch_pages(rows,epoch)
        assert len(pages)==636
        if index in validation_indices:
            evaluate_checkpoint()
        model.train()
        raw.model.visual.eval()
        while index<len(pages):
            try:
                require_gpu()
            except RuntimeError:
                checkpoint()
                raise
            if measured>=args.pilot and not policy and (not args.host_embedding or host_pilot['complete']):
                hours=seconds/measured*len(pages)/3600
                note(f'{measured} timed training pages after one warm-up update: {seconds/measured:.2f} s/page, projected {hours:.2f} h/636 pages, peak {torch.cuda.max_memory_allocated()/2**20:.0f} MiB allocated.')
                policy=dict(timedPages=measured,trainingSeconds=seconds,trainHours=hours,
                            trainSecondsPerPage=seconds/measured,timeboxStop=hours>4)
                if hours<=4:
                    require_gpu()
                    model.eval()
                    start=time.perf_counter()
                    with torch.no_grad():
                        for page in dev[:4]:
                            require_gpu()
                            loss_for(model,processor,page)[0].item()
                    per_dev=(time.perf_counter()-start)/4
                    model.train()
                    raw.model.visual.eval()
                    if hours+4*len(dev)*per_dev/3600>4:
                        validation_indices=[320,636]
                    with_dev=hours+len(validation_indices)*len(dev)*per_dev/3600
                    policy.update(devSecondsPerPage=per_dev,validationIndices=validation_indices,
                                  estimatedHoursIncludingDev=with_dev,timeboxStop=with_dev>4)
                write(pilot_file,policy)
                note(f'Four-hour decision: {policy}.')
                if policy['timeboxStop']:
                    model.save_pretrained(run/'rate-probe-adapter',save_embedding_layers=False)
                    return
            start = time.perf_counter()
            group = pages[index:index+args.accumulate]
            optimizer.zero_grad(set_to_none=True)
            losses, lengths = [], []
            for page in group:
                loss,length = loss_for(model,processor,page)
                (loss/len(group)).backward()
                losses.append(loss.detach().item())
                lengths.append(length)
            norm = torch.nn.utils.clip_grad_norm_(model.parameters(),1.,error_if_nonfinite=True)
            optimizer.step()
            torch.cuda.synchronize()
            elapsed = time.perf_counter()-start
            if index>=args.accumulate or epoch:
                measured += len(group)
                seconds += elapsed
            index += len(group)
            record = dict(epoch=epoch+1,end=index,loss=sum(losses)/len(group),tokens=lengths,
                          secs=elapsed,gradNorm=float(norm),peakMiB=torch.cuda.max_memory_allocated()/2**20,
                          reservedMiB=torch.cuda.max_memory_reserved()/2**20)
            if args.host_embedding:
                record['inputEmbedding']='cpu'
            with (run/'steps.jsonl').open('a') as log:
                log.write(json.dumps(record)+'\n')
            print(json.dumps(record),flush=True)
            if args.host_embedding and not host_pilot['complete']:
                time_host_update(host_pilot,elapsed,len(group),len(pages),args.pilot)
                if not host_pilot['timedPages']:
                    host_pilot.update(baselineMeasured=measured,baselineSeconds=seconds)
                host_pilot.update(lastEpoch=epoch+1,lastIndex=index)
                checkpoint()
                write(host_file,host_pilot)
                note(f'Host placement at page {index}: {host_pilot["timedPages"]} timed pages, '
                     f'{host_pilot["timedSeconds"]:.2f} s; projected hours {host_pilot.get("trainHours")}.')
                if host_pilot['timeboxStop']:
                    model.save_pretrained(run/'host-rate-probe-adapter',save_embedding_layers=False)
                    return
            if index%32==0 or (measured>=args.pilot and not policy) or index==len(pages):
                checkpoint()
            if policy and index%32==0 and (not args.host_embedding or host_pilot['complete']):
                recent_seconds=seconds-host_pilot.get('baselineSeconds',0)
                recent_pages=measured-host_pilot.get('baselineMeasured',0)
                active_hours=(recent_seconds/max(1,recent_pages)*len(pages)
                              +len(validation_indices)*len(dev)*policy.get('devSecondsPerPage',0))/3600
                if active_hours>4:
                    policy.update(timeboxStop=True,revisedHours=active_hours,revisedAt=index)
                    if args.host_embedding:
                        policy['placement']='host'
                    write(pilot_file,policy)
                    model.save_pretrained(run/'rate-probe-adapter',save_embedding_layers=False)
                    note(f'Sustained rate now projects {active_hours:.2f} h including dev; stopped at page {index}.')
                    return
            if index in validation_indices:
                checkpoint()
                evaluate_checkpoint()
        epoch += 1
        index=0
        checkpoint()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rank',type=int,default=16)
    parser.add_argument('--lr',type=float,default=1e-4)
    parser.add_argument('--epochs',type=int,default=1)
    parser.add_argument('--accumulate',type=int,default=2)
    parser.add_argument('--pilot',type=int,default=12)
    parser.add_argument('--host-embedding',action='store_true',help='Keep the frozen decoder input table on CPU.')
    args=parser.parse_args()
    require_gpu()
    from qwen_round5_eval import gpu_usage
    with gpu_usage() as samples:
        try:
            train(args)
        finally:
            if samples:
                memdir=RUN/f'r{args.rank}'
                memdir.mkdir(exist_ok=True)
                write(memdir/'gpu-memory.json',dict(idleMiB=samples[0],peakMiB=max(samples),
                      lastMiB=samples[-1],samples=len(samples),scope='whole device, 1 s sampling'))
