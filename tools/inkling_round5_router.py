"""Fit an e96 router correction from aligned, teacher-forced CPU traces of plan images.

The capture and fitting commands never start CUDA. The control contains the unchanged
per-layer expert slices selected in round 4. Fit only kept linear gate projections.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import time

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "bench/out/round5/router"
MODELS = ROOT / ".local/blueprint-vision"
FULL = MODELS / "Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf"
PROJECTOR = MODELS / "mmproj-Inkling-2-Mini-BF16.gguf"
CONTROL = OUT / "e96-control.gguf"
META = MODELS / "round4/Inkling-2-Mini-GSQ-RCO-IQ3_S-e96.json"
PROFILES = ROOT / "bench/out/inkling-round4"
LLAMA = Path("C:/Users/liron/ai/llama-src")
BUILD = LLAMA / "build-win120"
EXE = OUT / "capture.exe"

CAPTURE = r"""
struct inkling_routing_profile {
    std::ofstream stream;
    static bool callback(ggml_tensor * tensor, bool ask, void * data) {
        if (std::getenv("INKLING_ROUND5_NLL")) return false;
        const std::string name = ggml_get_name(tensor);
        const std::string prefix = "ffn_moe_logits-";
        if (name.compare(0, prefix.size(), prefix) != 0 ||
            name.find_first_not_of("0123456789", prefix.size()) != std::string::npos) return false;
        if (ask) return true;
        const int32_t slot = std::stoi(name.substr(prefix.size()));
        const int32_t experts = static_cast<int32_t>(tensor->ne[0]);
        const int32_t tokens = static_cast<int32_t>(tensor->ne[1]);
        if (tensor->type != GGML_TYPE_F32 || !ggml_is_contiguous(tensor) ||
            (experts != 96 && experts != 128) || ggml_nelements(tensor) != int64_t(tokens) * experts) {
            throw std::runtime_error("Unexpected router tensor layout");
        }
        auto & out = static_cast<inkling_routing_profile *>(data)->stream;
        if (!out.is_open()) return true;
        const int32_t header[3] = {slot, tokens, experts};
        std::vector<float> values(tokens * experts);
        ggml_backend_tensor_get(tensor, values.data(), 0, ggml_nbytes(tensor));
        out.write(reinterpret_cast<const char *>(header), sizeof(header));
        out.write(reinterpret_cast<const char *>(values.data()), ggml_nbytes(tensor));
        if (!out) throw std::runtime_error("Router capture write failed");
        return true;
    }
};
"""


def rebuild():
    from gguf import GGUFReader
    from inkling_round4_prune import slice_model
    if CONTROL.exists():
        raise FileExistsError(f"Control exists at {CONTROL}")
    positions=np.array(json.loads(META.read_text())["retainedExperts"])
    tmp=OUT/"e96-control.partial"
    stats=slice_model(GGUFReader(str(FULL)),"inkling2_loop",positions,tmp)
    if stats["bytes"]!=json.loads(META.read_text())["bytes"]:
        raise ValueError("Rebuilt file length disagrees with the recorded checkpoint")
    tmp.replace(CONTROL)
    print(stats,flush=True)

NEXT_TOKEN = r"""
        if (std::getenv("INKLING_ROUND5_NLL")) {
            auto ids=common_tokenize(ctx.lctx,target,false,true);
            if (ids.empty()) throw std::runtime_error("Empty answer tokens");
            const int n=llama_vocab_n_tokens(ctx.vocab);
            auto score=[&](const float * scores, int token) {
                if (!scores || token<0 || token>=n) throw std::runtime_error("Missing logits");
                const int top=std::max_element(scores,scores+n)-scores;
                double total=0;
                for (int j=0;j<n;++j) total+=std::exp(double(scores[j])-scores[top]);
                profile.stream << token << ' ' << top << ' ' << double(scores[top])-scores[token]+std::log(total) << '\n';
            };
            score(llama_get_logits_ith(ctx.lctx,-1),ids[0]);
            for (size_t begin=0; begin+1<ids.size(); ) {
                const size_t count=std::min<size_t>(32,ids.size()-begin-1);
                ctx.batch.clear();
                for (size_t j=0;j<count;++j) ctx.batch.add(ids[begin+j],ctx.n_past++,0,true);
                if (llama_process(ctx.lctx,LLAMA_PROCESS_TYPE_DECODE,ctx.batch.get()))
                    throw std::runtime_error("Teacher-forced language decode failed");
                for (size_t j=0;j<count;++j) score(llama_get_logits_ith(ctx.lctx,j),ids[begin+j+1]);
                begin+=count;
            }
        } else
"""

def build():
    """Compile the round-4 CLI with an independent logit callback against installed b12859."""
    original = (LLAMA / "tools/mtmd/mtmd-cli.cpp").read_text()
    header = (ROOT / "tools/inkling_round4_profile.h").read_text()
    helper = header[header.index("static common_chat_templates_inputs"):header.index("static size_t reasoning_bytes")]
    run = header[header.index("static int round4_calibrate"):header.index("        size_t decoded_reasoning_bytes")]
    run = run.replace("std::ofstream result(filename, std::ios::app);", "")
    run = run.replace("!rows || !result", "!rows")
    run = run.replace('    profile.reap = std::getenv("INKLING_ROUTING_REAP") != nullptr;', "")
    run = run.replace("profile.stats = {};",
                      'auto dest = std::filesystem::path(filename) / (row.at("id").get<std::string>() + ".bin");\n'
                      '        if (std::filesystem::exists(dest)) continue;\n'
                      '        auto partial = dest; partial += ".partial";\n'
                      '        profile.stream.open(partial, std::ios::binary);')
    run = run.replace("profile.reads = 0;", "")
    run = run.replace("profile.active = inkling_routing_profile::context;", "")
    run = run.replace("profile.active = inkling_routing_profile::answer;", "")
    run = run.replace("        if (eval_formatted(ctx, with_answer.substr(body), false))", NEXT_TOKEN + "        if (eval_formatted(ctx, with_answer.substr(body), false))")
    run += '        profile.stream.close(); std::filesystem::rename(partial,dest);\n'
    run += '        LOG_INF("captured %s\\n", dest.string().c_str());\n    }\n    return 0;\n}\n'
    headers = header[:header.index("struct inkling_routing_profile")]
    (OUT / "router_capture.h").write_text(headers + CAPTURE + helper + run, encoding="utf8")
    (OUT / "mtmd-cli.cpp").write_text(original.replace('"inkling_round4_profile.h"', '"router_capture.h"'), encoding="utf8")
    vc = Path("C:/Program Files/Microsoft Visual Studio/2022/Community/VC/Tools/MSVC/14.44.35207")
    sdk = Path("C:/Program Files (x86)/Windows Kits/10")
    version = "10.0.26100.0"
    env = os.environ.copy()
    env["INCLUDE"] = ";".join(map(str,[vc/"include"]+[sdk/"Include"/version/k for k in ("um","ucrt","shared","winrt")]))
    env["LIB"] = ";".join(map(str,[vc/"lib/x64"]+[sdk/"Lib"/version/k/"x64" for k in ("um","ucrt")]))
    env["PATH"] = str(vc/"bin/Hostx64/x64") + ";" + env["PATH"]
    args = [str(vc/"bin/Hostx64/x64/cl.exe"), "/nologo", "/EHsc", "/O2", "/MD", "/utf-8", "/std:c++17",
            "/DNDEBUG", "/DGGML_BACKEND_SHARED", "/DGGML_SHARED", "/DGGML_USE_CPU", "/DLLAMA_SHARED",
            "/DLLAMA_SUBPROCESS", "/D_CRT_SECURE_NO_WARNINGS"]
    args += ["/I"+str(LLAMA/p) for p in ["common","vendor","include","ggml/include","tools/mtmd"]]
    args += ["mtmd-cli.cpp","/Fecapture.exe","/link","/INCREMENTAL:NO"]
    args += [str(BUILD/p) for p in ["common/llama-common.lib","common/llama-common-base.lib","tools/mtmd/mtmd.lib",
                                      "src/llama.lib","ggml/src/ggml.lib","ggml/src/ggml-base.lib","ggml/src/ggml-cpu.lib"]]
    args += ["kernel32.lib","user32.lib","shell32.lib","advapi32.lib","ole32.lib"]
    subprocess.run(args,env=env,cwd=OUT,check=True)


def prepare():
    from PIL import Image
    rows = [json.loads(line) for line in (PROFILES/"train-calibration.jsonl").read_text(encoding="utf8").splitlines()]
    # Seven independent PDF/image sources. Keep the worked example out of these short diagnostic traces.
    seen, selected = set(), []
    for row in rows:
        if row["sha"] in seen:
            continue
        seen.add(row["sha"])
        image = [p["path"] for m in row["messages"] if isinstance(m["content"],list)
                 for p in m["content"] if p["type"]=="image"][-1]
        dest = OUT / (row["id"]+".png")
        with Image.open(image) as src:
            src = src.convert("RGB")
            src.thumbnail((512,512))
            src.save(dest)
        row["messages"] = [{"role":"user","content":[{"type":"image","path":str(dest)},
                              {"type":"text","text":"Read the Hebrew room names and boxes on this floor plan as JSON."}]}]
        row["answer"] = json.dumps({"rooms":json.loads(row["answer"])["rooms"][:4]},ensure_ascii=False,separators=(",",":"))
        row["generate"] = False
        selected.append(row)
        if len(selected)==7:
            break
    assert len(selected)==7
    (OUT/"pages.jsonl").write_text("".join(json.dumps(r,ensure_ascii=False)+"\n" for r in selected),encoding="utf8")


def capture(tag, threads):
    dest = OUT / tag
    manifest = OUT / "pages.jsonl"
    if tag in ("fit","fit-select","tail","tail-select") or tag.startswith("score-"):
        rows=manifest.read_text(encoding="utf8").splitlines()
        manifest=OUT/(tag+"-pages.jsonl")
        selected_rows=rows[3:5] if tag.endswith("select") else rows[5:]
        manifest.write_text("\n".join(selected_rows)+"\n",encoding="utf8")
    dest.mkdir(exist_ok=True)
    env = dict(os.environ, CUDA_VISIBLE_DEVICES="-1", GGML_VK_VISIBLE_DEVICES="-1",
               INKLING_ROUTING_MANIFEST=str(manifest), INKLING_ROUTING_OUTPUT=str(dest))
    env["PATH"] = str(BUILD/"bin")+";"+env["PATH"]
    if tag.startswith("score-"):
        env["INKLING_ROUND5_NLL"]="1"
        tag=tag[6:]
    model = FULL if tag=="full" else CONTROL if tag=="control" else OUT/("e96-tail.gguf" if tag.startswith("tail") else "e96-fit.gguf")
    cmd = [str(EXE),"-m",str(model),"--mmproj",str(PROJECTOR),"-ngl","0","--device","none",
           "--no-mmproj-offload","--no-op-offload","--fit","off","--jinja","-c","2048","-b","128","-ub","128",
           "--threads",str(threads),"--threads-batch",str(threads)]
    start=time.monotonic()
    with (dest/"capture.log").open("ab") as stream:
        subprocess.run(cmd,env=env,cwd=ROOT,check=True,stdout=stream,stderr=subprocess.STDOUT)
    print(tag,"elapsed",time.monotonic()-start,flush=True)


def load_trace(path):
    """Map graph visits to physical layers; concatenate chunks in the recorded order."""
    slots = [[] for _ in range(48)]
    with path.open("rb") as stream:
        while header := stream.read(12):
            slot,tokens,experts=struct.unpack("<iii",header)
            if slot not in range(48) or tokens<=0 or experts not in (96,128):
                raise ValueError(f"Unexpected trace record at {path}")
            raw=stream.read(tokens*experts*4)
            slots[slot].append(np.frombuffer(raw,dtype="<f4").reshape(tokens,experts))
    slots=[np.concatenate(pieces) for pieces in slots]
    return [np.concatenate([slots[i]] + ([slots[24+i-6],slots[36+i-6]] if 6<=i<18 else []))
            for i in range(24)]


def aggregate_mass(indices):
    mass=np.zeros((24,128),dtype="float64")
    ids=set()
    with (PROFILES/"router-mass.jsonl").open(encoding="utf8") as stream:
        for line in stream:
            row=json.loads(line)
            assert row["id"] not in ids
            ids.add(row["id"])
            for phase in row["phases"].values():
                mass += np.stack([p["mass"] for p in phase])
    assert len(ids)==300
    retained=np.take_along_axis(mass,indices,axis=1).sum(axis=1)/mass.sum(axis=1)
    return retained,ids


def routed(logits,bias):
    weights=1/(1+np.exp(-np.clip(logits,-70,70)))
    ids=np.argpartition(weights+bias,-8,axis=1)[:,-8:]
    selected=np.take_along_axis(weights,ids,axis=1)
    sparse=np.zeros_like(weights)
    np.put_along_axis(sparse,ids,selected/selected.sum(axis=1,keepdims=True),axis=1)
    return sparse


def router_metrics(teacher,student,indices,bias,transforms=None,alpha=0):
    totals=np.zeros(4)
    for full,e96 in zip(teacher,student,strict=True):
        for i,(f,x,keep,b) in enumerate(zip(full,e96,indices,bias,strict=True)):
            assert f.shape==(len(x),128) and x.shape[1]==96
            if transforms is not None:
                x=x+alpha*(x@transforms[i])
            p=routed(f,b)
            q=routed(x,b[keep])
            lift=np.zeros_like(p)
            lift[:,keep]=q
            totals += [np.abs(p-lift).sum()/2, ((p>0)&(lift>0)).sum()/8,
                       ((f[:,keep]-x)**2).sum()/96,len(x)]
    tv,overlap,mse=totals[:3]/totals[3]
    return dict(totalVariation=float(tv),top8Overlap=float(overlap),keptLogitRMSE=float(np.sqrt(mse)),
                tokenLayerVisits=int(totals[3]))


def fit(verify=False,validation=False,tail=False):
    from gguf import GGUFReader
    manifest=[json.loads(line) for line in (OUT/"pages.jsonl").read_text(encoding="utf8").splitlines()]
    indices=np.array(json.loads(META.read_text())["retainedExperts"])
    full=GGUFReader(str(FULL))
    gates={t.name:t for t in full.tensors}
    bias=[gates[f"blk.{i}.exp_probs_b.bias"].data.copy() for i in range(24)]
    ids=[r["id"] for r in manifest]
    def read(tag,pages):
        return [load_trace(OUT/tag/(p+".bin")) for p in pages]
    if verify:
        pages=ids[3:5] if validation else ids[5:]
        tag=("tail" if tail else "fit") + ("-select" if validation else "")
        metrics=router_metrics(read("full",pages),read(tag,pages),indices,bias)
        result_path=OUT/"fit.json"
        result=json.loads(result_path.read_text())
        if tail:
            result.setdefault("terminalSix",{})["actualForwardSelection" if validation else "actualForwardHoldout"]=metrics
        if not tail:
            result["actualForwardSelection" if validation else "actualForwardHoldout"]=metrics
        result_path.write_text(json.dumps(result,indent=2),encoding="utf8")
        print(metrics,flush=True)
        return
    if tail:
        # A second candidate applies the same update only after the loop's third pass.
        delta=np.load(OUT/"e96-router-delta.npz")["studentLogitTransform"]
        control=GGUFReader(str(CONTROL))
        temp=OUT/"e96-tail.partial"
        shutil.copyfile(CONTROL,temp)
        tensors={t.name:t for t in control.tensors}
        with temp.open("r+b") as stream:
            for i in range(18,24):
                tensor=tensors[f"blk.{i}.ffn_gate_inp.weight"]
                stream.seek(tensor.data_offset)
                stream.write((tensor.data+delta[i].T@tensor.data).astype("<f4").tobytes())
        temp.replace(OUT/"e96-tail.gguf")
        return
    fullset=read("full",ids)
    subset=read("control",ids)
    retained,prior_ids=aggregate_mass(indices)
    assert set(ids)<=prior_ids and len(set(r["sha"] for r in manifest))==len(ids)
    ctrl=GGUFReader(str(CONTROL))
    egates={t.name:t for t in ctrl.tensors}
    for i,keep in enumerate(indices):
        name=f"blk.{i}.ffn_gate_inp.weight"
        assert np.array_equal(gates[name].data[keep],egates[name].data)
    # Ridge on student logits x=W*h gives a correction delta*x that can be folded
    # into W once. Regularize relative to the observed uncentred feature energy.
    ridge=.02
    transforms=[]
    for i,keep in enumerate(indices):
        x=np.concatenate([s[i] for s in subset[:3]]).astype("float64")
        y=np.concatenate([f[i][:,keep] for f in fullset[:3]]).astype("float64")
        gram=x.T@x
        reg=ridge*np.trace(gram)/len(gram)
        transforms.append(np.linalg.solve(gram+reg*np.eye(len(gram)),x.T@(y-x)).astype("float32"))
    valid={str(a):router_metrics(fullset[3:5],subset[3:5],indices,bias,transforms,a)
           for a in (0,.1,.25,.5,1)}
    alpha=float(min(valid,key=lambda key:valid[key]["totalVariation"]))
    held_control=router_metrics(fullset[5:],subset[5:],indices,bias)
    teacher_kept=[[arr[:,keep] for arr,keep in zip(layers,indices)] for layers in fullset[5:]]
    same_state=router_metrics(fullset[5:],teacher_kept,indices,bias)
    held_pred=router_metrics(fullset[5:],subset[5:],indices,bias,transforms,alpha)
    result=dict(retainedMassMean300=float(retained.mean()),retainedMassMin300=float(retained.min()),
                mode="teacher-forced plan-image gate-logit distillation",fitPDF=ids[:3],selectPDF=ids[3:5],holdoutPDF=ids[5:],
                ridge=ridge,alpha=alpha,validationFixedHidden=valid,holdoutControl=held_control,holdoutTeacherKept=same_state,holdoutFixedHidden=held_pred)
    if alpha:
        temp=OUT/"e96-fit.partial"
        if not temp.exists() or temp.stat().st_size!=CONTROL.stat().st_size:
            shutil.copyfile(CONTROL,temp)
        relative=[]
        with temp.open("r+b") as stream:
            for i,trans in enumerate(transforms):
                name=f"blk.{i}.ffn_gate_inp.weight"
                tensor=egates[name]
                base=tensor.data
                delta=alpha*(trans.T@base)
                relative.append(float(np.linalg.norm(delta)/np.linalg.norm(base)))
                stream.seek(tensor.data_offset)
                stream.write((base+delta).astype("<f4").tobytes())
        temp.replace(OUT/"e96-fit.gguf")
        result["meanRelativeGateFrobeniusUpdate"]=float(np.mean(relative))
        # A compact independently reusable delta in the original 96-dimensional router basis.
        np.savez_compressed(OUT/"e96-router-delta.npz",studentLogitTransform=np.stack(transforms)*alpha,
                            retainedExperts=indices)
    (OUT/"fit.json").write_text(json.dumps(result,indent=2),encoding="utf8")
    print(json.dumps(result,indent=2),flush=True)

def language_metrics():
    pages=json.loads((OUT/"fit.json").read_text())["holdoutPDF"]
    arrays={tag:[np.loadtxt(OUT/("score-"+tag)/(p+".bin")) for p in pages] for tag in ("full","control","tail")}
    names={"full":"full128","control":"unmodified96","tail":"selected96"}
    metrics={}
    for tag,rows in arrays.items():
        ref=np.concatenate(arrays["full"])
        actual=np.concatenate(rows)
        if not np.array_equal(actual[:,0],ref[:,0]) or not np.isfinite(actual).all():
            raise ValueError("Teacher-forced token alignment/score failure")
        metrics[names[tag]]=dict(tokens=len(actual),perPageTokens=[len(row) for row in rows],
                  annotatedNextTokenCorrect=int((actual[:,1]==actual[:,0]).sum()),
                  matchesFullGreedyToken=int((actual[:,1]==ref[:,1]).sum()),
                  meanAnswerNLL=float(actual[:,2].mean()),answerPerplexity=float(np.exp(actual[:,2].mean())),
                  perPageNLL=[float(row[:,2].mean()) for row in rows])
    (OUT/"next-token.json").write_text(json.dumps(metrics,indent=2),encoding="utf8")
    print(json.dumps(metrics,indent=2))

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=["build","rebuild","prepare","capture","fit","verify","verify-select","tail","verify-tail","verify-tail-select","language-metrics"])
    parser.add_argument("--tag",choices=["full","control","fit","fit-select","tail","tail-select","score-full","score-control","score-tail"],default="full")
    parser.add_argument("--threads",type=int,default=6)
    args=parser.parse_args()
    OUT.mkdir(parents=True,exist_ok=True)
    if args.action=="capture":
        capture(args.tag,args.threads)
    elif args.action=="rebuild":
        rebuild()
    elif args.action=="build":
        build()
    elif args.action=="language-metrics":
        language_metrics()
    elif args.action=="prepare":
        prepare()
    else:
        fit(verify=args.action.startswith("verify"),validation=args.action.endswith("select"),tail="tail" in args.action)


if __name__=="__main__":
    main()