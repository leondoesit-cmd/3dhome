"""Resume local labeling, train to q4f16 dev convergence, and score the selected export."""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime

from qwen_plan_data import GOLD, ROOT, read, write
from qwen_room_data import WORK, counts, teacher_attempts, teacher_rows
from qwen_room_report import render

MODELS = ROOT/'models'
LAYOUT = WORK/'onnx-layout.json'
TEACHER = WORK/'teacher.jsonl'
QUEUE = WORK/'queue.json'
SANITY = MODELS/'qwen-plan-runs/round3-sanity/sanity-curve.json'
REFINED_SANITY = MODELS/'qwen-plan-runs/round3-sanity-refined/sanity-curve.json'
TOOLS = ROOT/'tools'


def invoke(command):
    command = [str(arg) for arg in command]
    print(subprocess.list2cmdline(command),flush=True)
    subprocess.run(command,check=True,cwd=ROOT,env=dict(os.environ,HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',
                                                        PYTHONDONTWRITEBYTECODE='1',PYTHONUTF8='1'))


def python(tool,*args):
    invoke([sys.executable,'-u',TOOLS/f'qwen_room_{tool}.py',*args])


def label(hours):
    if not QUEUE.is_file():
        python('harvest','--recover')
    for attempt in range(3):
        remaining = hours-sum(r['secs'] for r in teacher_attempts(TEACHER))/3600
        if remaining<=0:
            break
        try:
            invoke(['node',TOOLS/'qwen_room_teacher.mjs','--manifest',QUEUE,'--checkpoint',TEACHER,'--hours',remaining])
            break
        except subprocess.CalledProcessError:
            if attempt==2:
                raise
            print('Teacher exited with an error. Resuming from completed requests in 15 seconds.',flush=True)
            time.sleep(15)
    rows = list(teacher_rows(TEACHER).values())
    seconds = sum(r['secs'] for r in rows)
    write(WORK/'teacher-summary.json',dict(checkpointed=len(rows),accepted=sum(r['accepted'] for r in rows),seconds=seconds,
                                           secondsPerPage=seconds/max(1,len(rows))))


def reject_running_teacher():
    if os.name=='nt':
        command = "Get-Process | Where-Object ProcessName -eq 'llama-server' | Select-Object -ExpandProperty Id"
        processes = subprocess.check_output(['powershell.exe','-NoProfile','-Command',command],text=True).strip()
        if processes:
            raise RuntimeError('A llama-server process is running. Release the shared GPU before training.')


def measure(path,adapter,pages,args,variant):
    tag = 'q4f16' if variant=='q4f16' else 'pt'
    summary = path/f'dev-{tag}-score.json'
    if summary.is_file():
        return read(summary)
    options = ['--pages',pages,'--out',path/f'dev-{tag}.json','--summary',summary]
    if variant=='q4f16':
        model = path/'q4f16'
        if not (model/'export-report.json').is_file():
            python('export','export','--adapter',adapter,'--out',model)
        options += ['--onnx',model,'--specialize','--batch',args.dev_batch,'--provider',args.provider]
    else:
        options += ['--adapter',adapter]
    python('eval',*options)
    return read(summary)


def key(row):
    score = row['q4f16']
    return score['f1'],score['pdfAnchorRecall'],-score['invalidPages']


def fit(work,phase,train,dev,args,start=None):
    directory = work/phase
    curve_path = work/f'{phase}-curve.json'
    curve = read(curve_path) if curve_path.exists() else []
    patience = 0
    for i,row in enumerate(curve):
        patience = 0 if i==0 or key(row)>max(map(key,curve[:i])) else patience+1
    maximum = args.qat_epochs if start else args.fp_epochs
    minimum = 2 if start else 3
    for epoch in range(len(curve)+1,maximum+1):
        if len(curve)>=minimum and patience>=args.patience:
            break
        adapter = directory/f'epoch-{epoch:02}.safetensors'
        if not adapter.is_file() or not adapter.with_suffix('.complete.json').is_file():
            training = ['--pages',train,'--out',directory,'--epochs',epoch,'--rank',32,'--alpha',64,
                        '--microbatch',args.microbatch,'--feature-cache',work/'features']
            if start:
                training += ['--resume',start,'--qat-plan',LAYOUT,'--lr','6e-5','--merger-lr','2e-5',
                             '--qat-vision-provider',args.qat_vision_provider]
            python('train',*training)
        if not adapter.is_file() or not adapter.with_suffix('.complete.json').is_file():
            raise RuntimeError(f'Epoch {epoch} did not finish writing both checkpoints')
        result = directory/f'epoch-{epoch:02}'
        q4f16 = measure(result,adapter,dev,args,'q4f16')
        row = dict(phase=phase,epoch=epoch,adapter=str(adapter),model=str(result/'q4f16'),q4f16=q4f16)
        patience = 0 if not curve or key(row)>max(map(key,curve)) else patience+1
        curve.append(row)
        write(curve_path,curve)
        render(work.name)
    best = max(curve,key=key)
    best['pt'] = measure(Path(best['model']).parent,Path(best['adapter']),dev,args,'pt')
    best['dropPoints'] = 100*(best['pt']['f1']-best['q4f16']['f1'])
    write(curve_path,curve)
    return best


def publish(selected,browser_model):
    if browser_model.exists():
        if read(browser_model/'export-report.json')['adapter']!=selected['adapter']:
            raise FileExistsError(f'{browser_model} belongs to a different checkpoint')
        return
    with TemporaryDirectory(prefix='qwen-room-publish-',dir=MODELS) as staging:
        stage = Path(staging)/'model'
        shutil.copytree(selected['model'],stage)
        stage.rename(browser_model)


def point_browser(browser_model):
    from qwen_room_data import PROMPT
    page = MODELS/'web/qwen_plan_test.html'
    source = page.read_text(encoding='utf-8')
    prompt = f'const prompt = {json.dumps(PROMPT,ensure_ascii=False)};\nconst kinds ='
    source,count = re.subn(r'const prompt = .*?;\s*const kinds =',lambda _:prompt,source,flags=re.S)
    if count!=1:
        raise ValueError('Expected one browser test prompt')
    source,count = re.subn(r"const modelId = '[^']+';",f"const modelId = '{browser_model.name}';",source)
    if count!=1:
        raise ValueError('Expected one browser test model ID')
    source = source.replace('max_new_tokens:640','max_new_tokens:750')
    temporary = page.with_suffix('.tmp')
    temporary.write_text(source,encoding='utf-8')
    temporary.replace(page)


def score_gold(selected,browser_model,work,args):
    fp_tag, q4_tag = f'{args.name}-tuned-pt',f'{args.name}-tuned-q4f16'
    python('eval','--adapter',selected['adapter'],'--out',GOLD/f'results-{fp_tag}.json')
    python('eval','--onnx',browser_model,'--out',GOLD/f'results-{q4_tag}.json','--specialize','--provider',args.provider)
    tags = ['after-automatic','qwen','qwen08-base-pt',fp_tag,q4_tag]
    output = subprocess.run(['node',str(GOLD/'score.mjs'),*tags],check=True,capture_output=True,
                            encoding='utf-8',cwd=ROOT).stdout
    (work/'gold-scores.txt').write_text(output,encoding='utf-8')
    print(output,flush=True)
    point_browser(browser_model)


def stage(work,name,detail=None):
    write(work/'status.json',dict(stage=name,updated=datetime.now().astimezone().isoformat(),detail=detail))
    render(work.name)


def run(args,work):
    if not args.skip_label:
        stage(work,'teacher labeling')
        label(args.label_hours)
    if args.label_only:
        stage(work,'teacher labeling complete')
        return
    reject_running_teacher()
    stage(work,'dataset assembly')
    train, dev = work/'train.json',work/'dev.json'
    for split,path in [('train',train),('dev',dev)]:
        if not path.is_file():
            extra = ['--augment',2] if split=='train' else []
            python('data',QUEUE,'--split',split,'--out',path,*extra)
    write(work/'data-counts.json',dict(train=counts(read(train)),dev=counts(read(dev))))
    if not LAYOUT.is_file():
        python('export','inspect')
    stage(work,'FP training and q4f16 dev evaluation')
    fp = fit(work,'fp',train,dev,args)
    stage(work,'QAT and q4f16 dev evaluation')
    qat = fit(work,'qat',train,dev,args,Path(fp['adapter']))
    selected = max((fp,qat),key=key)
    browser_model = MODELS/f'qwen-plan-q4f16-{args.name}'
    publish(selected,browser_model)
    write(work/'selection.json',dict(fp=fp,qat=qat,selected=selected,browserModel=str(browser_model)))
    stage(work,'gold evaluation')
    score_gold(selected,browser_model,work,args)
    stage(work,'complete')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--name',default='round3')
    parser.add_argument('--label-hours',type=float,default=9.5)
    parser.add_argument('--label-only',action='store_true')
    parser.add_argument('--skip-label',action='store_true')
    parser.add_argument('--fp-epochs',type=int,default=8)
    parser.add_argument('--qat-epochs',type=int,default=4)
    parser.add_argument('--patience',type=int,default=2)
    parser.add_argument('--dev-batch',type=int,default=8)
    parser.add_argument('--microbatch',type=int,default=2)
    parser.add_argument('--qat-vision-provider',choices=['CUDAExecutionProvider','CPUExecutionProvider'],
                        default='CUDAExecutionProvider')
    parser.add_argument('--provider',choices=['CUDAExecutionProvider','CPUExecutionProvider'],default='CUDAExecutionProvider')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-zA-Z0-9_-]+',args.name) or min(args.fp_epochs,args.qat_epochs,args.patience,args.dev_batch)<1:
        parser.error('Use a simple name and positive epoch and batch counts')
    gate = REFINED_SANITY if (WORK/'sanity-refined.json').is_file() else SANITY
    curve = read(gate) if gate.is_file() else []
    if not curve or min(curve[-1]['recall'],curve[-1]['f1'])<=.9 or curve[-1]['labels']<16:
        raise RuntimeError('The 16-page sanity test must cross 90% room-kind-and-IoU recall and F1')
    work = MODELS/'qwen-plan-runs'/args.name
    work.mkdir(parents=True,exist_ok=True)
    try:
        run(args,work)
    except (Exception,KeyboardInterrupt) as error:
        stage(work,'interrupted',str(error))
        raise


if __name__=='__main__':
    main()
