"""Run the local fp/qat experiment and choose checkpoints on quantized dev results."""

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from qwen_plan_data import GOLD, ROOT, WORK, read, write
from qwen_plan_train import dev_score


def invoke(script, *args):
    command = [sys.executable,str(ROOT/"tools"/f"qwen_plan_{script}.py"),*(str(a) for a in args)]
    print(subprocess.list2cmdline(command),flush=True)
    env = dict(os.environ,HF_HUB_OFFLINE="1",TRANSFORMERS_OFFLINE="1",PYTHONDONTWRITEBYTECODE="1")
    subprocess.run(command,check=True,cwd=ROOT,env=env)


def train_phase(work, phase, epochs, *extra):
    path = work/phase
    checkpoints = [path/f"epoch-{epoch:02}.safetensors" for epoch in range(1,epochs+1)]
    if not all(p.is_file() for p in checkpoints):
        invoke("train","train","--epochs",epochs,"--out",path,*extra)
    if not all(p.is_file() for p in checkpoints):
        raise FileNotFoundError(f"Incomplete checkpoints for {phase}")
    return checkpoints


def measured(directory,tag,pages):
    path = directory / f"results-{tag}.json"
    return path.is_file() and [r["id"] for r in read(path)]==[p["id"] for p in pages]


def eval_pt(tag,pages,split,*extra):
    if not measured(GOLD if split=="gold" else WORK,tag,pages):
        invoke("train","eval","--split",split,"--tag",tag,"--resume-results",*extra)


def eval_ort(tag,pages,split,model,provider,*extra):
    if not measured(GOLD if split=="gold" else WORK,tag,pages):
        invoke("ort","--model",model,"--split",split,"--tag",tag,"--provider",provider,"--resume-results",*extra)


def measure(run_name, phase, checkpoints, work, layout, pages, provider, ort_options):
    rows = []
    for checkpoint in checkpoints:
        tag = f"{run_name}-{phase}-{checkpoint.stem}"
        model = work / (tag+"-q4f16")
        if not (model / "export-report.json").is_file():
            invoke("export","--plan",layout,"export","--adapter",checkpoint,"--out",model)
        eval_ort(tag+"-q4f16",pages,"dev",model,provider,*ort_options)
        result = read(WORK / f"results-{tag}-q4f16.json")
        rows.append(dict(checkpoint=str(checkpoint),model=str(model),epoch=checkpoint.stem,tag=tag,
                         q4f16=dev_score(result,pages)))
        write(work / f"{phase}-dev.json",rows)
    return max(rows,key=lambda row:(row["q4f16"]["hits"],-row["q4f16"]["failedPages"]))


def measure_drop(best,pages,decode):
    tag = best["tag"]+"-pt"
    eval_pt(tag,pages,"dev","--adapter",best["checkpoint"],*decode)
    best["pt"] = dev_score(read(WORK / f"results-{tag}.json"),pages)
    best["dropPoints"] = 100*(best["pt"]["score"]-best["q4f16"]["score"])


def save_gold_scores(name,tags):
    score = subprocess.run(["node",str(GOLD/"score.mjs"),"after-automatic","inkling","qwen",*tags],
                           check=True,cwd=ROOT,capture_output=True,encoding="utf-8")
    (WORK / f"{name}-gold-scores.txt").write_text(score.stdout,encoding="utf-8")
    print(score.stdout,flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--name",required=True,help="Run directory name, reused to resume an interrupted run")
    parser.add_argument("--fp-epochs",type=int,default=4)
    parser.add_argument("--qat-epochs",type=int,default=2)
    parser.add_argument("--provider",choices=["CPUExecutionProvider","CUDAExecutionProvider"],default="CPUExecutionProvider")
    parser.add_argument("--cuda-graph",action="store_true")
    parser.add_argument("--ort-specialize",action="store_true")
    parser.add_argument("--ort-dev-batch",type=int,default=1)
    parser.add_argument("--microbatch",type=int,default=2)
    parser.add_argument("--browser-model",type=Path,default=ROOT/"models/qwen-plan-q4f16")
    args = parser.parse_args()
    if not args.name or not args.name.isascii() or not args.name.replace("-", "").replace("_", "").isalnum():
        parser.error("Expected a simple run name")
    if min(args.fp_epochs,args.qat_epochs,args.ort_dev_batch)<1:
        parser.error("Epoch and batch counts must be positive")
    browser_model = args.browser_model.resolve()
    if not browser_model.is_relative_to((ROOT / "models").resolve()):
        parser.error("Keep browser weights under models/")
    work = ROOT/"models/qwen-plan-runs"/args.name
    work.mkdir(parents=True,exist_ok=True)
    layout = work/"onnx-layout.json"
    if not layout.exists():
        invoke("export","--plan",layout,"inspect")
    pages = read(WORK/"dev.json")
    gold = read(GOLD/"pages.json")
    baseline_tag = "qwen08-base-pt"
    fp_tag = f"{args.name}-tuned-pt"
    q4_tag = f"{args.name}-tuned-q4f16"
    decode = ["--cuda-graph"] if args.cuda_graph else []
    ort_options = ["--specialize"] if args.ort_specialize else []
    ort_dev = [*ort_options,"--batch-size",args.ort_dev_batch]
    eval_pt(baseline_tag,gold,"gold","--baseline",*decode)
    fp = train_phase(work,"fp",args.fp_epochs,"--microbatch",args.microbatch)
    before = measure(args.name,"fp",fp,work,layout,pages,args.provider,ort_dev) if len(fp)>1 else None
    warmup = before["checkpoint"] if before else fp[0]
    qat = train_phase(work,"qat",args.qat_epochs,"--resume",warmup,"--qat-plan",layout,"--lr",5e-5,
                      "--microbatch",args.microbatch)
    after = measure(args.name,"qat",qat,work,layout,pages,args.provider,ort_dev)
    browser_model.parent.mkdir(parents=True,exist_ok=True)
    if browser_model.exists():
        if read(browser_model/"export-report.json")["adapter"] != after["checkpoint"]:
            raise FileExistsError(browser_model)
    else:
        with TemporaryDirectory(prefix="qwen-publish-",dir=browser_model.parent) as temp:
            stage = Path(temp) / "model"
            shutil.copytree(after["model"],stage)
            stage.rename(browser_model)
    print(f"Selected by q4f16 dev hits: {after['checkpoint']}",flush=True)
    write(work/"selection.json",dict(before=before,after=after,browserModel=str(browser_model)))
    eval_pt(fp_tag,gold,"gold","--adapter",after["checkpoint"],*decode)
    eval_ort(q4_tag,gold,"gold",browser_model,args.provider,*ort_options)
    invoke("ort","--split","gold","--tag",q4_tag,"--compare",fp_tag)
    save_gold_scores(args.name,[baseline_tag,fp_tag,q4_tag])
    if before is None:
        before = measure(args.name,"fp",fp,work,layout,pages,args.provider,ort_dev)
    for checkpoint in before,after:
        measure_drop(checkpoint,pages,decode)
    write(work/"selection.json",dict(before=before,after=after,browserModel=str(browser_model)))


if __name__=="__main__":
    main()
