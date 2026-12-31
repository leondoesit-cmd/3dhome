"""Train all-layer LoRA and the merger, with a strict 16-page overfit gate."""

import argparse
import hashlib
import json
import math
import os
import random
import time
from contextlib import ExitStack
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F
from torch.nn.utils.rnn import pad_sequence
from transformers.modeling_outputs import BaseModelOutputWithPooling

from qwen_plan_data import read, write
from qwen_plan_train import BASE, eos_ids, load_model, load_processor
from qwen_room_data import protected
from qwen_room_eval import eval_pages, pytorch_generator, scores
from qwen_room_model import image_inputs, install_adapters, restore_adapter, save_adapter, trainable_tensors


def compact_target(page):
    sizes = [page['width'],page['height']]*2
    labels = sorted(page['labels'],key=lambda label:(sum(label['box'][1::2]),sum(label['box'][::2]),label['kind']))
    rooms = []
    for label in labels:
        box = [min(1000,max(0,10*round(value*100/dim))) for value,dim in zip(label['box'],sizes,strict=True)]
        if box[0] < box[2] and box[1] < box[3]:
            entry = [label['kind'],*box]
            if page.get('readNames'):
                entry.append(label['name'])
            rooms.append(entry)
    return json.dumps({'rooms':rooms},ensure_ascii=False,separators=(',',':'))


def verify_train_pages(pages):
    gold, dev, sites = protected()
    ids = set()
    for original in pages:
        for p in [original,*original.get('variants',[])]:
            if (p['id'] in ids or p['split']!='train' or p['sha'] in gold|dev or p['site'] in sites or
                    p['sha']!=original['sha'] or p['site']!=original['site'] or p.get('parent',original['id'])!=original['id']):
                raise ValueError(f'Invalid or duplicated training page {p["id"]}')
            ids.add(p['id'])


class FrozenFeatures:
    def __init__(self,model,processor,memory=False,directory=None,quantized=None):
        self.model = model
        self.processor = processor
        self.memory = {} if memory else None
        self.directory = directory
        self.quantized = quantized
        if directory:
            directory.mkdir(parents=True,exist_ok=True)

    @torch.no_grad()
    def get(self,page):
        if self.memory is not None and page['id'] in self.memory:
            return self.memory[page['id']]
        path = None
        if self.directory:
            from qwen_room_data import ROOT
            image_path = ROOT / page['png']
            provenance = self.quantized.identity if self.quantized else self.model.dtype
            signature = f"{image_path}:{image_path.stat().st_mtime_ns}:{provenance}"
            if page.get('readNames'):
                from qwen_room_data import NAMED_PROMPT
                signature += NAMED_PROMPT
            tag = hashlib.sha256(signature.encode()).hexdigest()[:20]
            path = self.directory/f'{page["id"]}-{tag}.pt'
            shared = os.environ.get('QWEN_READONLY_FEATURE_CACHE')
            if shared and (Path(shared)/path.name).is_file():
                return torch.load(Path(shared)/path.name,weights_only=True)
            if path.is_file():
                return torch.load(path,weights_only=True)
        inputs,size = image_inputs(self.processor,page)
        if size != (page['width'],page['height']):
            raise ValueError(f'Mismatched rendered image size on {page["id"]}')
        if self.quantized:
            tower = self.quantized(inputs)
        else:
            pixels = inputs.pixel_values.to('cuda',dtype=self.model.model.visual.dtype)
            grid = inputs.image_grid_thw.to('cuda')
            tower = self.model.model.visual(pixels,grid_thw=grid).last_hidden_state.cpu()
        merge = self.model.config.vision_config.spatial_merge_size
        count = int((inputs.input_ids==self.model.config.image_token_id).sum())
        if len(tower)!=count*merge**2 or count!=int(inputs.mm_token_type_ids.ne(0).sum()):
            raise ValueError(f'Image placeholders do not match visual patches on {page["id"]}')
        item = (inputs.input_ids,inputs.mm_token_type_ids,inputs.image_grid_thw,tower)
        if self.memory is not None:
            self.memory[page['id']] = item
        if path:
            temporary = path.with_suffix('.tmp')
            torch.save(item,temporary)
            temporary.replace(path)
        return item


class CachedQuantizedTower:
    def __init__(self, plan):
        self.identity = plan['vision']['graphSHA256'] + '-pre-merger'

    def __call__(self, _inputs):
        raise FileNotFoundError('The quantized vision cache is missing a scheduled training image')


def token_losses(head,states,targets,chunk_tokens=0):
    def cross_entropy(hidden,labels):
        return F.cross_entropy(head(hidden).float(),labels,reduction='none')

    if not chunk_tokens or len(states)<=chunk_tokens:
        return cross_entropy(states,targets)
    from torch.utils.checkpoint import checkpoint
    return torch.cat([checkpoint(cross_entropy,hidden,labels,use_reentrant=False,preserve_rng_state=False)
                      for hidden,labels in zip(states.split(chunk_tokens),targets.split(chunk_tokens),strict=True)])


def loss_step(model,tokenizer,prepared,pages,chunk_tokens=0):
    prompts,types,grids,towers = zip(*prepared,strict=True)
    encoded = tokenizer([compact_target(page)+tokenizer.eos_token for page in pages],
                        add_special_tokens=False,truncation=False).input_ids
    if any(not ids or ids[-1]!=tokenizer.eos_token_id for ids in encoded):
        raise ValueError('Expected each answer to end with the assistant EOS token')
    suffixes = [torch.tensor(ids) for ids in encoded]
    sequences = [torch.cat((prompt[0],suffix)) for prompt,suffix in zip(prompts,suffixes,strict=True)]
    ids = pad_sequence(sequences,batch_first=True,padding_value=tokenizer.pad_token_id).to('cuda')
    mask = pad_sequence([torch.ones_like(row) for row in sequences],batch_first=True).to('cuda')
    token_types = pad_sequence([F.pad(t[0],(0,len(s))) for t,s in zip(types,suffixes,strict=True)],batch_first=True).to('cuda')
    pool = model.model.visual.merger(torch.cat(towers).to('cuda'))
    visual = {'image':BaseModelOutputWithPooling(pooler_output=(pool,))}
    hidden = model.model(input_ids=ids,attention_mask=mask,image_grid_thw=torch.cat(grids).to('cuda'),
                         mm_token_type_ids=token_types,mm_encoder_outputs=visual,use_cache=False).last_hidden_state
    answer_states = torch.cat([hidden[i,prompt.shape[1]-1:len(seq)-1] for i,(prompt,seq) in enumerate(zip(prompts,sequences,strict=True))])
    losses = token_losses(model.lm_head,answer_states,torch.cat(suffixes).to('cuda'),chunk_tokens)
    return torch.stack([part.mean() for part in losses.split([len(s) for s in suffixes])]).sum()


def save_state(path,tensors,optimizer,scaler,identity,epoch,index):
    temp = path.with_suffix('.tmp')
    torch.save(dict(parameters={k:p.detach().cpu() for k,p in tensors.items()},optimizer=optimizer.state_dict(),
                    scaler=scaler.state_dict(),identity=identity,epoch=epoch,index=index),temp)
    temp.replace(path)
    if os.environ.get('ROUND6_GPU_FLAG') and index:
        from qwen_round6_gpu import PROGRESS, stamp
        with PROGRESS.open('a',encoding='utf-8') as log:
            log.write(f'\n- {stamp()} IST saved {path.parent.name} epoch {epoch}, page {index} in {path.name}.\n')


def training_identity_parts(identity):
    fixed, optional = identity[:9],identity[9:]
    microbatch = optional.pop(0) if optional and isinstance(optional[0],int) else 1
    tower, provider = optional if optional else (None,None)
    return fixed+[tower],microbatch,provider


def restore_state(path,tensors,optimizer,scaler,identity):
    state = torch.load(path,weights_only=True,map_location='cpu')
    previous,prior_micro,prior_provider = training_identity_parts(state['identity'])
    fixed,current_micro,provider = training_identity_parts(identity)
    if previous!=fixed:
        raise ValueError('Training manifest or optimizer settings changed since the checkpoint')
    if prior_micro!=current_micro:
        print(f'Resuming with microbatch {current_micro}, previously {prior_micro}',flush=True)
    if prior_provider!=provider:
        print(f'Resuming with the same frozen q4f16 graph on {provider}, previously {prior_provider}',flush=True)
    with torch.no_grad():
        for name,p in tensors.items():
            p.copy_(state['parameters'][name])
    optimizer.load_state_dict(state['optimizer'])
    scaler.load_state_dict(state['scaler'])
    return state['epoch'],state['index']


def measure_sanity(model,processor,pages,path,curve,epoch,loss=None):
    model.eval()
    gen = pytorch_generator(model)
    rows = eval_pages(processor,pages,gen,model.config.image_token_id,path/f'sanity-{epoch:02}.json')
    entry = dict(epoch=epoch,loss=loss,**scores(rows,pages))
    if entry['recall']>.90 and entry['f1']>.90:
        blank = eval_pages(processor,pages,gen,model.config.image_token_id,path/'sanity-blank.json',blank=True)
        entry['flatImage'] = scores(blank,pages)
        entry['flatImage']['identicalAnswers'] = sum(a['answer']==b['answer'] for a,b in zip(rows,blank,strict=True))
    model.train()
    model.model.visual.eval()
    curve[:] = [r for r in curve if r['epoch']!=epoch]+[entry]
    write(path/'sanity-curve.json',curve)
    print(json.dumps(entry),flush=True)
    return entry['recall']>.90 and entry['f1']>.90


def epoch_pages(originals,seed,epoch,sanity):
    rng = random.Random(seed+epoch)
    pages = []
    for original in originals:
        choices = original.get('variants',[])
        pages.append(rng.choice(choices) if choices and not sanity and rng.random()<.5 else original)
    rng.shuffle(pages)
    return pages


def train(args, vision_recipe=None):
    with ExitStack() as resources:
        train_with_resources(args,resources,vision_recipe)


def train_with_resources(args,resources,vision_recipe=None):
    torch.manual_seed(args.seed)
    torch.set_num_threads(4)
    torch.set_float32_matmul_precision('highest' if args.qat_plan else 'high')
    originals = read(args.pages)
    verify_train_pages(originals)
    if args.sanity_interval and (len(originals)!=16 or args.qat_plan):
        raise ValueError('The sanity gate requires exactly 16 original pages and FP training')
    if args.microbatch < 1 or args.accumulate % args.microbatch:
        raise ValueError('Gradient accumulation must be divisible by the positive microbatch size')
    mib = 1024**2
    cache_limit = args.cuda_cache_limit_mib * mib
    args.out.mkdir(parents=True,exist_ok=True)
    curve_path = args.out/'sanity-curve.json'
    curve = read(curve_path) if curve_path.exists() else []
    if curve and curve[-1]['recall']>.90 and curve[-1]['f1']>.90:
        return
    processor = load_processor(args.base)
    model = load_model(args.base,'float16' if args.qat_plan else 'bfloat16').requires_grad_(False)
    model.generation_config.eos_token_id = eos_ids(processor,model.generation_config.to_dict())
    decoder_q = merger_q = quantized_tower = None
    plan = None
    if args.qat_plan:
        from qwen_room_export import prepare_qat
        from qwen_room_vision import QuantizedTower
        plan = read(args.qat_plan)
        if vision_recipe is not None:
            plan = vision_recipe.qat_plan(plan)
        decoder_q,merger_q = prepare_qat(model,plan)
        if vision_recipe is None:
            if args.qat_cache_only:
                quantized_tower = CachedQuantizedTower(plan)
            else:
                quantized_tower = resources.enter_context(QuantizedTower(
                    plan,args.qat_vision_provider,cpu_arena=not args.no_qat_cpu_arena))
    adapters = install_adapters(model,args.rank,args.alpha,decoder_q,merger_q)
    if vision_recipe is not None:
        adapters.update(vision_recipe.install(model,plan))
    tensors = trainable_tensors(model,adapters)
    if args.resume:
        if vision_recipe is None:
            restore_adapter(args.resume,tensors)
        else:
            vision_recipe.restore(args.resume,tensors,plan)
    params = list(tensors.values())
    optimizer = torch.optim.AdamW([{'params':list(model.model.visual.merger.parameters()),'lr':args.merger_lr},
                                  {'params':[p for a in adapters.values() for p in (a.a,a.b)],'lr':args.lr}])
    scaler = torch.amp.GradScaler('cuda',enabled=bool(args.qat_plan),init_scale=256)
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={'use_reentrant':False})
    model.train()
    model.model.visual.eval()
    if vision_recipe is None:
        features = FrozenFeatures(model,processor,bool(args.sanity_interval),args.feature_cache,quantized_tower)
    else:
        features = vision_recipe.TrainableFeatures(model,processor)
    identity = [hashlib.sha256(args.pages.read_bytes()).hexdigest(),args.rank,args.alpha,args.seed,args.accumulate,
                args.lr,args.merger_lr,str(args.qat_plan),str(args.resume)]
    if args.microbatch!=1:
        identity.append(args.microbatch)
    if quantized_tower:
        identity.extend((quantized_tower.identity,args.qat_vision_provider))
    if vision_recipe is not None:
        identity.extend((vision_recipe.checkpoint_identity(plan),'PyTorch'))
    state = args.out/'optimizer.pt'
    start,index = restore_state(state,tensors,optimizer,scaler,identity) if state.exists() else (1,0)
    if not args.sanity_interval and start>1:
        previous = args.out/f'epoch-{start-1:02}.safetensors'
        if not previous.is_file():
            raise FileNotFoundError(f'Optimizer advanced without an exportable checkpoint: {previous}')
        completed = previous.with_suffix('.complete.json')
        if not completed.is_file():
            write(completed,{'epoch':start-1})
    print(f'{len(adapters)} projections, {sum(p.numel() for p in params):,} trainable parameters, {len(originals)} pages',flush=True)
    for epoch in range(start,args.epochs+1):
        pages = epoch_pages(originals,args.seed,epoch,args.sanity_interval)
        offset = index if epoch==start else 0
        started, total = time.perf_counter(), 0.
        optimizer.zero_grad(set_to_none=True)
        for j in range(offset,len(pages),args.microbatch):
            micro = pages[j:j+args.microbatch]
            end = j+len(micro)
            group = min(args.accumulate,len(pages)-(j//args.accumulate)*args.accumulate)
            loss = loss_step(model,processor.tokenizer,[features.get(p) for p in micro],micro,args.loss_chunk_tokens)
            value = float(loss.detach())
            if not math.isfinite(value):
                raise ValueError(f'Nonfinite loss on {[p["id"] for p in micro]}')
            try:
                scaler.scale(loss/group).backward()
            except RuntimeError as error:
                error.add_note(f'Training epoch {epoch}, page {end}, IDs {[p["id"] for p in micro]}')
                raise
            total += value
            if end%args.accumulate==0 or end==len(pages):
                first = epoch==1 and end==group
                if first:
                    merger = model.model.visual.merger.linear_fc2.weight
                    norm = float(merger.grad.detach().norm()) if merger.grad is not None else 0.
                    required_gradients = [merger, next(iter(adapters.values())).b]
                    if vision_recipe is not None:
                        required_gradients.extend(vision_recipe.gradient_targets(adapters))
                    for required in required_gradients:
                        if required.grad is None or not bool(required.grad.detach().ne(0).any()):
                            raise RuntimeError('Expected gradients through the merger and the enabled adapters')
                    print(f'First-step vision merger gradient norm {norm:.5g}',flush=True)
                scaler.unscale_(optimizer)
                nn.utils.clip_grad_norm_(params,1)
                scaler.step(optimizer)
                scaler.update()
                optimizer.zero_grad(set_to_none=True)
                if cache_limit and torch.cuda.memory_reserved() > cache_limit:
                    torch.cuda.empty_cache()
                flag = os.environ.get('ROUND6_GPU_FLAG')
                if flag and Path(flag).exists() and end < len(pages):
                    save_state(state,tensors,optimizer,scaler,identity,epoch,end)
                    raise SystemExit(75)
                if args.recycle_after_pages and end-offset >= args.recycle_after_pages and end < len(pages):
                    save_state(state,tensors,optimizer,scaler,identity,epoch,end)
                    raise SystemExit(76)
                if end%(args.checkpoint_every_updates*args.accumulate)==0:
                    save_state(state,tensors,optimizer,scaler,identity,epoch,end)
            if end//25!=j//25:
                print(f'epoch {epoch} page {end}/{len(pages)} loss {total/(end-offset):.4f}',flush=True)
                if cache_limit:
                    print(f'CUDA peak allocated {torch.cuda.max_memory_allocated()/mib:.0f} MiB, '
                          f'peak reserved {torch.cuda.max_memory_reserved()/mib:.0f} MiB', flush=True)
                    torch.cuda.reset_peak_memory_stats()
        mean = total/max(1,len(pages)-offset)
        elapsed = time.perf_counter()-started
        evaluate = args.sanity_interval and (epoch%args.sanity_interval==0 or epoch==args.epochs)
        if evaluate or not args.sanity_interval:
            save_adapter(args.out/f'epoch-{epoch:02}.safetensors',tensors,args.rank,args.alpha)
        history_path = args.out/'train-curve.json'
        history = read(history_path) if history_path.is_file() else []
        history = [r for r in history if r['epoch']!=epoch]
        history.append(dict(epoch=epoch,loss=mean,seconds=elapsed,pages=len(pages),resumedAt=offset))
        write(history_path,history)
        print(f'epoch {epoch}: loss {mean:.4f}, {elapsed:.1f}s',flush=True)
        if evaluate and measure_sanity(model,processor,originals,args.out,curve,epoch,mean):
            save_state(state,tensors,optimizer,scaler,identity,epoch+1,0)
            return
        save_state(state,tensors,optimizer,scaler,identity,epoch+1,0)
        if not args.sanity_interval:
            write(args.out/f'epoch-{epoch:02}.complete.json',{'epoch':epoch})
    if args.sanity_interval:
        raise RuntimeError('Sanity threshold has not been reached')


def main(vision_recipe=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pages',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--base',type=Path,default=BASE)
    parser.add_argument('--epochs',type=int,default=6)
    parser.add_argument('--rank',type=int,default=32)
    parser.add_argument('--alpha',type=float,default=64)
    parser.add_argument('--lr',type=float,default=3e-4)
    parser.add_argument('--merger-lr',type=float,default=1e-4)
    parser.add_argument('--accumulate',type=int,default=4)
    parser.add_argument('--microbatch',type=int,default=1)
    parser.add_argument('--checkpoint-every-updates',type=int,default=25)
    parser.add_argument('--cuda-cache-limit-mib',type=int,default=0,
                        help='Release unused CUDA blocks above this threshold after optimizer updates')
    parser.add_argument('--recycle-after-pages',type=int,default=0,
                        help='Checkpoint and exit 76 at an optimizer boundary after this many pages')
    parser.add_argument('--seed',type=int,default=93508)
    parser.add_argument('--sanity-interval',type=int,default=0)
    parser.add_argument('--feature-cache',type=Path)
    parser.add_argument('--qat-plan',type=Path)
    parser.add_argument('--qat-vision-provider',default='CUDAExecutionProvider',
                        choices=['CUDAExecutionProvider','CPUExecutionProvider'])
    parser.add_argument('--no-qat-cpu-arena',action='store_true')
    parser.add_argument('--loss-chunk-tokens',type=int,
                        help='Bound dense vocabulary activation memory by recomputing the loss in token chunks')
    parser.add_argument('--qat-cache-only',action='store_true',
                        help='Require precomputed quantized vision features instead of loading the tower')
    parser.add_argument('--resume',type=Path)
    args = parser.parse_args()
    if args.checkpoint_every_updates < 1:
        parser.error('--checkpoint-every-updates must be positive')
    if args.cuda_cache_limit_mib < 0:
        parser.error('--cuda-cache-limit-mib cannot be negative')
    if args.recycle_after_pages < 0:
        parser.error('--recycle-after-pages cannot be negative')
    if args.qat_cache_only and not (args.qat_plan and args.feature_cache):
        parser.error('--qat-cache-only requires --qat-plan and --feature-cache')
    if args.loss_chunk_tokens is None:
        args.loss_chunk_tokens = 512 if args.base.name == 'Qwen3.5-2B' else 0
    if args.loss_chunk_tokens < 0:
        parser.error('--loss-chunk-tokens cannot be negative')
    if vision_recipe is not None and (args.feature_cache or args.qat_cache_only or args.sanity_interval):
        parser.error('Trainable vision requires live encoder features and a full training schedule')
    train(args,vision_recipe)


if __name__=='__main__':
    main()
