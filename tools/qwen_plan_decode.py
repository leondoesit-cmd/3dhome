"""Run greedy PyTorch decoding with a fixed hybrid cache and CUDA graph replay."""

import time

import torch
from transformers.cache_utils import StaticCache


def greedy_token(logits, constrain, prefix):
    if constrain is None:
        return int(logits.argmax().item())
    allowed = constrain(0,prefix)
    indices = torch.tensor(allowed,device=logits.device,dtype=torch.long)
    return int(allowed[logits.index_select(-1,indices).argmax().item()])


@torch.inference_mode()
def decode_cuda_graph(model,inputs,options,*,record_decode=None):
    max_new_tokens = options["max_new_tokens"]
    prefix = inputs.input_ids[0].tolist()
    stop = model.generation_config.eos_token_id
    eos = {stop} if isinstance(stop,int) else set(stop)
    constrain = options.get("prefix_allowed_tokens_fn")
    inputs = inputs.to("cuda")
    length = len(prefix)
    capacity = length + max_new_tokens
    cache = StaticCache(config=model.config,max_cache_len=capacity)
    prefill = model(**inputs,cache=cache,use_cache=True,logits_to_keep=1)
    text = [greedy_token(prefill.logits[0,-1],constrain,prefix)]
    if text[-1] in eos or max_new_tokens==1:
        return text
    started = time.perf_counter()
    index = torch.tensor(length,device="cuda")
    positions = torch.arange(capacity,device="cuda").view(1,1,1,-1)
    delta = model.model.rope_deltas.view(1,1,1)
    token = torch.empty((1,1),device="cuda",dtype=torch.long)

    def step():
        mask = {"full_attention":positions<=index,"linear_attention":None}
        rope_positions = (index+delta).expand(3,1,1)
        hidden = model.model.language_model(input_ids=token,attention_mask=mask,
                                            position_ids=rope_positions,cache=cache,use_cache=True).last_hidden_state
        index.add_(1)
        return model.lm_head(hidden)[0,-1]

    token.fill_(text[-1])
    text.append(greedy_token(step(),constrain,prefix+text))
    if text[-1] in eos or max_new_tokens==2:
        if record_decode:
            record_decode(time.perf_counter()-started)
        return text
    graph = torch.cuda.CUDAGraph()
    with torch.cuda.graph(graph):
        logits = step()
    for _ in range(max_new_tokens-2):
        token.fill_(text[-1])
        graph.replay()
        text.append(greedy_token(logits,constrain,prefix+text))
        if text[-1] in eos:
            break
    if record_decode:
        record_decode(time.perf_counter()-started)
    return text
