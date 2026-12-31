"""Qwen room-extent image preparation, decoder adapters and trainable vision merger."""

from pathlib import Path

import torch
from PIL import Image, ImageOps
from safetensors import safe_open
from safetensors.torch import save_file
from torch import nn
from torch.nn import functional as F

from qwen_plan_train import PlanLinear, decoder_linears
from qwen_room_data import NAMED_PROMPT, PROMPT, ROOT

MERGER = 'model.visual.merger'


def image_inputs(processor,page):
    with Image.open(ROOT / page['png']) as source:
        image = ImageOps.exif_transpose(source).convert('RGB')
    ratio = 1200 / max(image.size)
    size = tuple(max(1,round(side*ratio)) for side in image.size)
    if image.size != size:
        image = image.resize(size,Image.Resampling.BILINEAR)
    prompt = NAMED_PROMPT if page.get('readNames') else PROMPT
    messages = [{'role':'user','content':[{'type':'image','image':image},{'type':'text','text':prompt}]}]
    inputs = processor.apply_chat_template(messages,enable_thinking=False,add_generation_prompt=True,
                                          tokenize=True,return_dict=True,return_tensors='pt')
    return inputs,size


class MergerLinear(nn.Module):
    def __init__(self,source,quantizer):
        super().__init__()
        self.weight = nn.Parameter(source.weight.detach().float())
        self.bias = nn.Parameter(source.bias.detach().float())
        self.quantizer = quantizer

    def forward(self,x):
        weight = self.weight
        if self.quantizer is not None:
            weight = self.quantizer(weight.detach()) + (weight-weight.detach())
        return F.linear(x,weight.to(x.dtype),self.bias.to(x.dtype))


class RoomLinear(PlanLinear):
    def __init__(self,base,rank,alpha,quantizer):
        super().__init__(base,rank,alpha,quantizer)
        self.cached_version = None
        self.cached_weight = None

    def forward(self,inputs):
        if self.quantizer is None:
            return super().forward(inputs)
        version = self.a._version,self.b._version
        if version!=self.cached_version:
            with torch.no_grad():
                self.cached_weight = self.quantizer(self.merged()).to(inputs.dtype)
            self.cached_version = version
        quantized = F.linear(inputs,self.cached_weight,self.base.bias)
        # The 4-bit weight supplies the activation gradient. This low-rank path supplies
        # only the straight-through weight gradient, without allocating a dense gradient.
        update = F.linear(F.linear(inputs.detach(),self.a.to(inputs.dtype)),self.b.to(inputs.dtype))*self.scale
        return quantized+(update-update.detach())


class TrainableMerger(nn.Module):
    def __init__(self,source,quantizers):
        super().__init__()
        self.hidden_size = source.hidden_size
        if source.use_postshuffle_norm:
            raise ValueError('Expected the 0.8B merger to normalize before spatial merge')
        self.norm = source.norm.float().requires_grad_(True)
        self.linear_fc1 = MergerLinear(source.linear_fc1,quantizers.get('linear_fc1'))
        self.linear_fc2 = MergerLinear(source.linear_fc2,quantizers.get('linear_fc2'))
        self.act_fn = source.act_fn

    def forward(self,x):
        x = self.norm(x.float()).to(x.dtype).view(-1,self.hidden_size)
        return self.linear_fc2(self.act_fn(self.linear_fc1(x)))


def install_adapters(model,rank,alpha,quantizers=None,merger_quantizers=None):
    adapters = {}
    for name,module in list(decoder_linears(model)):
        parent,attr = name.rsplit('.',1)
        adapter = RoomLinear(module,rank,alpha,quantizers[name] if quantizers is not None else None)
        setattr(model.get_submodule(parent),attr,adapter)
        adapters[name] = adapter
    model.model.visual.merger = TrainableMerger(model.model.visual.merger,merger_quantizers or {})
    return adapters


def trainable_tensors(model,adapters):
    return {**{name+'.'+key:getattr(adapter,key) for name,adapter in adapters.items() for key in ('a','b')},
            **{MERGER+'.'+name:p for name,p in model.model.visual.merger.named_parameters()}}


def save_adapter(path,tensors,rank,alpha):
    temporary = path.with_suffix('.tmp')
    save_file({key:value.detach().cpu().contiguous() for key,value in tensors.items()},temporary,
              metadata={'rank':str(rank),'alpha':str(alpha),'recipe':'room-extent-v3'})
    temporary.replace(path)


@torch.no_grad()
def restore_adapter(path,tensors):
    with safe_open(path,framework='pt',device='cpu') as checkpoint:
        if set(checkpoint.keys()) != set(tensors):
            raise ValueError(f'Adapter parameters changed: {path}')
        for name,target in tensors.items():
            target.copy_(checkpoint.get_tensor(name))


@torch.no_grad()
def merge_adapter(model,path):
    with safe_open(Path(path),framework='pt',device='cpu') as checkpoint:
        meta = checkpoint.metadata()
        scale = float(meta['alpha'])/int(meta['rank'])
        for name,layer in decoder_linears(model):
            a = checkpoint.get_tensor(name+'.a').to(layer.weight.device)
            b = checkpoint.get_tensor(name+'.b').to(layer.weight.device)
            layer.weight.copy_(layer.weight.float()+(b@a)*scale)
        for name,weight in model.model.visual.merger.named_parameters():
            weight.copy_(checkpoint.get_tensor(MERGER+'.'+name))
