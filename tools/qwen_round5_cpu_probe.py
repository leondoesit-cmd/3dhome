"""Measure a real CPU-only NF4 update while the shared CUDA device is held."""
import os
if os.environ.get('CUDA_VISIBLE_DEVICES')!='-1':
    raise RuntimeError('Run with CUDA_VISIBLE_DEVICES=-1 to enforce the CPU benchmark')

import json
import time
import psutil
import torch
from transformers import AutoProcessor
from qwen_round5_train import BASE, RUN, epoch_pages, loss_for, make_model, note, read, require_gpu, write

out=RUN/'cpu-probe'
out.mkdir(exist_ok=True)

def gpu_released():
    try:
        require_gpu()
    except RuntimeError:
        return False
    return True

def probe():
    if gpu_released():
        print('GPU handoff received before CPU probe',flush=True)
        return
    if (out/'measurements.json').is_file():
        raise RuntimeError('CPU probe has existing measurements; keep the original timed run')
    torch.set_num_threads(4)
    torch.manual_seed(5509)
    processor=AutoProcessor.from_pretrained(BASE,local_files_only=True)
    pages=epoch_pages(read(RUN/'train.json'),0)
    t0=time.perf_counter()
    model=make_model(16,device='cpu')
    model.train()
    model.get_base_model().model.visual.eval()
    optimizer=torch.optim.AdamW([p for p in model.parameters() if p.requires_grad],lr=1e-4)
    proc=psutil.Process()
    result=dict(device='CPU only',threads=4,baseLoadSeconds=time.perf_counter()-t0,steps=[])
    for page in pages[:2]:
        if gpu_released():
            break
        print('Forward',page['id'],flush=True)
        start=time.perf_counter()
        optimizer.zero_grad(set_to_none=True)
        loss,n=loss_for(model,processor,page,'cpu')
        forward=time.perf_counter()
        print('Backward',page['id'],float(loss.detach()),round(forward-start,2),flush=True)
        loss.backward()
        backward=time.perf_counter()
        norm=torch.nn.utils.clip_grad_norm_(model.parameters(),1.,error_if_nonfinite=True)
        optimizer.step()
        secs=time.perf_counter()-start
        stats=dict(id=page['id'],loss=loss.item(),tokens=n,forwardSeconds=forward-start,
                   backwardSeconds=backward-forward,totalSeconds=secs,gradNorm=float(norm),
                   peakWorkingSetMiB=proc.memory_info().peak_wset/2**20,projectedHoursPer636=secs*636/3600)
        result['steps'].append(stats)
        write(out/'measurements.json',result)
        model.save_pretrained(out/'adapter')
        note(f'Full Qwen 9B CPU NF4 update {len(result["steps"])} on {n} tokens: {secs:.2f} s/page, {stats["projectedHoursPer636"]:.2f} CPU h/636 pages, peak working set {stats["peakWorkingSetMiB"]:.0f} MiB. CUDA rate pending separately.')
    print(json.dumps(result),flush=True)

if __name__=='__main__':
    process=psutil.Process()
    marker=out/'active.json'
    write(marker,dict(pid=process.pid,started=process.create_time()))
    try:
        probe()
    finally:
        marker.unlink(missing_ok=True)
