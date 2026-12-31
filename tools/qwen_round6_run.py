"""Resume round-six evaluation, named FP/QAT training, dev selection, and browser exports."""
import os
import subprocess
import sys
from pathlib import Path

from qwen_plan_data import KINDS, ROOT, read, write
from qwen_round6_gpu import PROGRESS, run as gpu, stamp
from qwen_round6_scores import score

RUN = ROOT/'models/qwen-plan-runs/round6'
R3 = RUN.parent/'round3/qat/epoch-03.safetensors'
OUT = ROOT/'bench/out/round6'
HELD = OUT/'holdout'
GOLD = ROOT/'bench/out/vlm_cmp'
TEMPLATE = ROOT/'bench/out/qwen-room-round3/onnx-layout.json'
PROVIDER = os.environ.get('ROUND6_ORT_PROVIDER','CUDAExecutionProvider')


def note(message):
    print(message,flush=True)
    with PROGRESS.open('a',encoding='utf-8') as log:
        log.write(f'\n- {stamp()} IST {message}\n')


def command(tool, *args):
    return [sys.executable,'-B','-u',str(ROOT/'tools'/f'qwen_room_{tool}.py'),*map(str,args)]


def evaluate(pages, out, model, named, summary=None):
    if out.exists() and len(read(out))==len(read(pages)) and (not summary or summary.exists()):
        return
    args = ['--pages',pages,'--out',out]
    if named:
        args += ['--read-names']
    if summary:
        args += ['--summary',summary]
    fp = model.suffix == '.safetensors'
    args += ['--adapter',model] if fp else ['--onnx',model,'--specialize','--provider',PROVIDER]
    cmd = command('eval',*args)
    if fp or PROVIDER=='CUDAExecutionProvider':
        gpu(f'{out.stem} evaluation, ~{max(2,len(read(pages))//5)} min',cmd)
    else:
        subprocess.run(cmd,check=True)


def fit(phase, initial, epochs):
    directory = RUN/phase
    curves = []
    for epoch in range(1,epochs+1):
        adapter = directory/f'epoch-{epoch:02}.safetensors'
        if not adapter.with_suffix('.complete.json').exists():
            args = ['--pages',RUN/'train.json','--out',directory,'--epochs',epoch,'--rank',32,'--alpha',64,
                    '--accumulate',4,'--microbatch',1,'--resume',initial,'--feature-cache',RUN/'features']
            if phase=='qat':
                args += ['--qat-plan',TEMPLATE,'--lr','6e-5','--merger-lr','2e-5','--qat-vision-provider','CPUExecutionProvider']
            else:
                args += ['--lr','8e-5','--merger-lr','4e-5']
            estimate = '45–95 min' if phase=='qat' else '20 min'
            gpu(f'named {phase} epoch {epoch}, 636 pages, ~{estimate}',command('train',*args))
        model = directory/f'epoch-{epoch:02}'/'q4f16'
        if not model.exists():
            subprocess.run(command('export','export','--adapter',adapter,'--out',model),check=True)
        rows = model.parent/'dev.json'
        summary = model.parent/'dev-score.json'
        evaluate(RUN/'dev.json',rows,model,True,summary)
        from qwen_room_eval import matching, iou
        data = read(summary)
        refs = read(RUN/'dev.json')
        both = sum(matching([x for x in p['labels'] if x['name']],r['rooms'] or [],
                            lambda x,y: KINDS[x['kind']]==y['type'] and x['name']==y['name'] and iou(x['box'],y['box'])>=.5)
                   for p,r in zip(refs,read(rows),strict=True))
        entry = dict(adapter=str(adapter),model=str(model),epoch=epoch,phase=phase,exactKindIoU=both,**data)
        curves.append(entry)
        write(RUN/f'{phase}-selection.json',curves)
        note(f'{phase} epoch {epoch} q4f16 dev F1 {data["f1"]:.3f}, {both} whole names with correct kind and IoU ≥0.5.')
        if epoch>=3 and max(curves,key=selection_key) not in curves[-2:]:
            break
    return max(curves,key=selection_key)


def selection_key(row):
    return row['exactKindIoU'],row['f1'],-row['invalidPages']


def main():
    from qwen_room_run import publish
    from qwen_room_data import NAMED_PROMPT
    evaluate(HELD/'pages.json',HELD/'results-r3-fp.json',R3,False)
    evaluate(HELD/'pages.json',HELD/'results-r3-q4f16.json',RUN/'baseline-q4f16',False)
    score(HELD,['r3-fp','r3-q4f16','ink-b2500'],OUT/'baseline-holdout')
    score(GOLD,['r3-fp','r3-q4f16','ink-b2500'],OUT/'baseline-gold15')
    fp = fit('fp',R3,3)
    qat = fit('qat',Path(fp['adapter']),3)
    best = max((fp,qat),key=selection_key)
    write(RUN/'selection.json',dict(fp=fp,qat=qat,selected=best,provider=PROVIDER))
    package = ROOT/'models/qwen-plan-q4f16-r6'
    compact = package.with_name(package.name+'-9lang')
    publish(best,package)
    prompt_path = RUN/'prompt.txt'
    prompt_path.write_text(NAMED_PROMPT,encoding='utf-8')
    config = read(package/'config.json')
    config['room_reader'] = dict(prompt=NAMED_PROMPT,names=True)
    write(package/'config.json',config)
    if not compact.exists():
        subprocess.run(command('vocab','--source',package,'--train',RUN/'train.json','--out',compact,'--prompts',prompt_path),check=True)
    for folder in (GOLD,HELD):
        for tag,model in [('r6-fp',Path(best['adapter'])),('r6-q4f16',package),('r6-9lang',compact)]:
            evaluate(folder/'pages.json',folder/f'results-{tag}.json',model,True)
        score(folder,['ink-b2500','r3-fp','r3-q4f16','r6-fp','r6-q4f16','r6-9lang'],
              OUT/('final-gold15' if folder==GOLD else 'final-holdout'))
    from qwen_round6_verify import main as verify_packages
    verify_packages()
    note('Final evaluations and nine-language package complete.')


if __name__ == '__main__':
    main()
