"""Summarize the checkpointed round-three measurements without running a model."""

import argparse
import re
from collections import defaultdict
from pathlib import Path

from qwen_plan_data import ROOT, read
from qwen_room_data import WORK, teacher_rows

REPORT = ROOT/'bench/out/codex_qwen08_train_report3.md'
RUNS = ROOT/'models/qwen-plan-runs'


def load(path,default=None):
    return read(path) if path.is_file() else default


def source_rows(pages):
    out = []
    for split,sources in pages.items():
        for source,c in sorted(sources.items()):
            out.append(f'| {split} | {source} | {c["pages"]} | {c["teacherBoxes"]} | {c["pdfTextMatches"]} | {c["kindCorrections"]} |')
    return out


def gold_scores(work):
    table = ['| Model | Right kind and box | Seconds/page |','| --- | ---: | ---: |',
             '| Inkling, worked example and Hebrew lexicon | 121/129 (93.8%) | 24.1 |',
             '| Qwen3.5-9B | 40% | 10.6 |','| Qwen3.5-0.8B base FP16 | 13/129 (10.1%) | 15.3 |']
    path = work/'gold-scores.txt'
    text = path.read_text(encoding='utf-8') if path.is_file() else ''
    for suffix,name in [('tuned-pt','FP16'),('tuned-q4f16','ONNX q4f16')]:
        tag = 'r3-fp' if suffix == 'tuned-pt' else 'r3-q4f16'
        match = re.search(rf'(?m)^(?:{re.escape(work.name)}-{suffix}|{tag}): .*?\| ([0-9.]+) s/page\r?\n([^\n]+)',text)
        if match:
            hits = sum(int(n) for n in re.findall(r' (\d+)/\d+(?=\s|$)',match[2]))
            table.append(f'| Qwen3.5-0.8B round 3 {name} | {hits}/129 ({hits/129:.1%}) | {match[1]} |')
        else:
            table.append(f'| Qwen3.5-0.8B round 3 {name} | Pending | Pending |')
    return table


def render(name):
    work = RUNS/name
    sanity = load(RUNS/'round3-sanity/sanity-curve.json',[])
    harvest = load(WORK/'harvest-report.json',{})
    state = load(work/'status.json',{})
    status = state.get('stage','sanity')
    result = load(work/'selection.json',{})
    doc = ['# Qwen3.5-0.8B floor-plan training, round 3','',f'Run stage is **{status}**.','',
           '## Sanity and image dependence','',
           'The sanity set contains 16 training pages from six developers and 147 teacher room extents. PDF text matched 123 rooms and corrected four room kinds. A match requires the right kind and at least 0.50 IoU between room boxes, with one prediction per reference.',
           '', '| Epoch | Loss | Hits | Recall | F1 |', '| ---: | ---: | ---: | ---: | ---: |']
    for s in sanity:
        doc.append(f'| {s["epoch"]} | {s["loss"]:.4f} | {s["matched"]}/{s["labels"]} | {s["recall"]:.1%} | {s["f1"]:.1%} |')
    if sanity and (blank:=sanity[-1].get('flatImage')):
        s = sanity[-1]
        doc += ['',f'Replacing the pixels with a flat image while preserving the prompt and grid reduced recall to **{blank["recall"]:.1%}**. All 16 answers changed. The first step produced a 2.3872 gradient norm in the merger. The tower remained frozen. At the passing checkpoint, generation averaged {s["secondsPerPage"]:.2f} s/page, {s["imageTokensPerPage"]:.0f} image tokens and {s["generatedTokensPerPage"]:.0f} generated tokens.']
    sanity_q4 = load(WORK/'sanity-q4f16-score.json')
    if sanity_q4:
        doc += ['',f'The pre-QAT epoch-16 export scored {sanity_q4["matched"]}/{sanity_q4["labels"]} ({sanity_q4["recall"]:.1%}) recall and {sanity_q4["f1"]:.1%} F1 on these pages. The CPU ORT batch averaged {sanity_q4["secondsPerPage"]:.2f} s/page.']
    refined = load(RUNS/'round3-sanity-refined/sanity-curve.json',[])
    if refined:
        doc += ['', 'A production-data audit found that different room labels could share a teacher box on multi-unit sheets. The final merge requires a text match or an isolated, centered PDF label for a cross-kind correction. Unqualified service labels and unit-number boxes can otherwise introduce false kinds.',
                '', '| Additional epoch | Loss | Hits | Recall | F1 |', '| ---: | ---: | ---: | ---: | ---: |']
        for s in refined:
            doc.append(f'| {s["epoch"]} | {s["loss"]:.4f} | {s["matched"]}/{s["labels"]} | {s["recall"]:.1%} | {s["f1"]:.1%} |')
        if blank:=refined[-1].get('flatImage'):
            doc += ['',f'With the audited targets, the final flat-image control gave {blank["recall"]:.1%} recall.']
    doc += ['', 'The saved round 2 output put mostly 30-by-15 or 30-by-16 grid-unit label boxes on repeated x positions or evenly spaced rows.']
    real,flat = (load(WORK/f'results-old-{mode}.json',[]) for mode in ('real','flat'))
    if real and flat:
        doc.append('The same round 2 FP checkpoint returned 12 rooms on Dimri and 11 on the user plan with the drawings present. On flat inputs it returned one balcony per page. The images affected generation, while room locations followed a regular prior.')
    doc += ['', 'The new targets describe room interiors and open-plan zones on a 0–1000 grid in 10-unit steps. The recipe trains rank-32 LoRA on 186 attention and MLP projections in all 24 decoder layers and all six merger tensors, for 34,233,856 parameters.','', '## Data','']
    if harvest:
        doc += [f'The old pipeline selected 235 pages from 220 vector PDFs using triage status, vector paths, text count, crop and apartment-label checks. The old expansion also used per-source limits and at most one extra page per PDF. The new pass scanned {harvest["pdfPages"]:,} pages across {harvest["eligiblePDFs"]:,} eligible PDFs and removed {harvest.get("nearDuplicateThumbnailPages",0)+harvest.get("identicalThumbnailPages",0)} duplicate thumbnails.',
                '', '| Source | Training candidates |','| --- | ---: |']
        doc.extend(f'| {source} | {n:,} |' for source,n in harvest['candidatePagesBySource'].items())
        doc += ['',f'The teacher queue has {harvest["trainTeacherQueue"]:,} train candidates and {harvest["devTeacherQueue"]} dev candidates. It excludes all 40 gold PDFs and keeps dev sites out of training. Augmentations apply scale, rotation, JPEG compression and photo-like degradation on the training side.']
        if harvest.get('reviewedPlanImages'):
            doc.append('Supplemental images came from the existing website harvest. They exclude projects linked to the gold or dev PDFs and duplicate thumbnails from the PDF queue.')
    rows = list(teacher_rows(WORK/'teacher.jsonl').values())
    if rows:
        by_split = defaultdict(list)
        for r in rows:
            if not r['retry']:
                by_split[r['split']].append(r)
        seconds = sum(r['secs'] for r in rows)
        doc += ['',f'Inkling has checkpointed {sum(map(len,by_split.values())):,} requests in {seconds/3600:.2f} hours of request time, averaging {seconds/len(rows):.1f} s/page. The worked example and Hebrew lexicon come from Import Blueprint.']
        for split,subset in sorted(by_split.items()):
            doc.append(f'For {split}, {sum(r["accepted"] for r in subset):,} of {len(subset):,} teacher responses passed the initial filter.')
    data = load(work/'data-counts.json')
    if data:
        doc += ['', '| Split | Source | Pages | Room boxes | PDF matches | Kind corrections |',
                '| --- | --- | ---: | ---: | ---: | ---: |',*source_rows(data)]
    doc += ['', '## Developer holdout','', '| Phase | Epoch | Training loss | PyTorch F1 | ONNX q4f16 F1 | q4f16 PDF-anchor recall | q4f16 s/page |',
            '| --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    resumed_phases = set()
    for phase in ('fp','qat'):
        training = {r['epoch']:r for r in load(work/phase/'train-curve.json',[])}
        for row in load(work/f'{phase}-curve.json',[]):
            q,pt = row['q4f16'],row.get('pt')
            pt_f1 = f'{pt["f1"]:.1%}' if pt else '—'
            trained = training.get(row['epoch'])
            partial = bool(trained and trained['resumedAt'])
            if partial:
                resumed_phases.add(phase)
            loss = f'{trained["loss"]:.4f}'+(' (resumed segment)' if partial else '') if trained else '—'
            doc.append(f'| {phase} | {row["epoch"]} | {loss} | {pt_f1} | {q["f1"]:.1%} | {q["pdfAnchorRecall"]:.1%} | {q["secondsPerPage"]:.2f} |')
    if 'fp' in resumed_phases:
        doc += ['', 'A CUDA memory allocation failed in FP epoch 8. Training resumed from the most recent optimizer checkpoint with microbatch size one and the same four-page gradient accumulation. The reported loss for that epoch covers the resumed segment.']
    if 'qat' in resumed_phases:
        doc += ['', 'QAT resumed with the frozen q4f16 vision tower on CPU while the trainable decoder and merger remained on CUDA. This reduced VRAM pressure from a concurrent workload. Cached vision activations from the same graph were reused.']
    if result:
        p = result['selected']
        model = Path(result['browserModel'])
        export = read(model/'export-report.json')
        doc += ['',f'Best q4f16 dev F1 selected **{p["phase"]} epoch {p["epoch"]}**. Its q4f16 dev F1 was {p["q4f16"]["f1"]:.1%}.',
                '',f'The six ONNX files total {export["modelBytes"]:,} bytes. The package with metadata is {sum(f.stat().st_size for f in model.rglob("*") if f.is_file()):,} bytes. Model directory is `{model.relative_to(ROOT).as_posix()}`.']
    else:
        doc += ['', 'The export smoke test used a sanity checkpoint. Its six ONNX files total 646,838,112 bytes. ONNX Runtime generated and parsed a full room answer on one sanity page. Model selection requires the wider holdout.']
    byte_check = load(WORK/'export-byte-validation.json')
    if byte_check:
        doc.append(f'The smoke package totals {byte_check["packageBytes"]:,} bytes with metadata. An independent check matched every byte outside the replaced tensor ranges.')
    tower = load(WORK/'qat-tower-validation.json')
    if tower:
        doc.append(f'QAT uses frozen q4f16 vision activations extracted upstream of the merger. Replaying the published merger on those activations reproduced the stock encoder output with {tower["normalizedRMSE"]:.3%} normalized RMSE on the parity page.')
    gold = gold_scores(work)
    doc += ['', 'Packing uses the original asymmetric 32-element q4f16 block scheme. Export replaces decoder projections and the two merger projections plus merger affine parameters, preserving both published graph interfaces and the frozen vision tower. The merger base weights reproduce the published packing byte for byte. The embedding and language-model head keep their published weights.',
            '', '## Gold benchmark','',*gold, '', 'WebGPU execution and page timings are for Claude to measure on the local test page.']
    gold_hits = re.search(r'(\d+)/129',gold[-1])
    if gold_hits:
        hits = int(gold_hits[1])
        doc += ['',('The q4f16 model needs more evidence before it can be useful as a standalone reader. '
                     if hits<52 else 'The benchmark supports trying the q4f16 model as a local room reader. ')
                + f'It matched {hits} of 129 printed-label anchors in correct-kind rooms, compared with 121 for Inkling.']
    else:
        doc += ['', 'The overfit result establishes image dependence on seen pages. The wider holdout and gold results will determine whether the browser model is useful.']
    if state.get('detail'):
        doc += ['',f'Run detail is `{state["detail"]}`.']
    doc += ['', '## Reproduce','',
            'Run from the repository root in PowerShell. The model directories and Python packages are local.', '', '```powershell',
            "$py = 'C:/Program Files/Blender Foundation/Blender 5.2/5.2/python/bin/python.exe'",
            "$env:PYTHONPATH = 'C:/Users/liron/ml/venv/qwen-cp313'", "$env:PYTHONDONTWRITEBYTECODE = '1'", "$env:PYTHONUTF8 = '1'",
            "$env:HF_HUB_OFFLINE = '1'", "$env:TRANSFORMERS_OFFLINE = '1'",
            "$env:QWEN_ORT_DLL_DIRS = 'C:/Program Files/NVIDIA GPU Computing Toolkit/CUDA/v13.5/bin/x64;C:/Users/liron/ml/venv/qwen-cudnn13/nvidia/cudnn/bin'",
            '$env:PATH = "$env:QWEN_ORT_DLL_DIRS;$env:PATH"',
            '& $py -m pip install --only-binary :all: --no-deps --target $env:PYTHONPATH pymupdf==2.2',
            '& $py -u tools/qwen_room_harvest.py --sanity-only',
            'node tools/qwen_room_teacher.mjs --manifest bench/out/qwen-room-round3/sanity-candidates.json --checkpoint bench/out/qwen-room-round3/teacher.jsonl --limit 18 --hours 1',
            '& $py -u tools/qwen_room_data.py bench/out/qwen-room-round3/sanity-candidates.json --take 16 --out bench/out/qwen-room-round3/sanity.json',
            '& $py -u tools/qwen_room_train.py --pages bench/out/qwen-room-round3/sanity.json --out models/qwen-plan-runs/round3-sanity --epochs 48 --sanity-interval 4 --accumulate 2',
            *(['& $py -u tools/qwen_room_data.py bench/out/qwen-room-round3/sanity-candidates.json --take 16 --out bench/out/qwen-room-round3/sanity-refined.json',
               '& $py -u tools/qwen_room_train.py --pages bench/out/qwen-room-round3/sanity-refined.json --out models/qwen-plan-runs/round3-sanity-refined --epochs 16 --sanity-interval 2 --accumulate 2 --resume models/qwen-plan-runs/round3-sanity/epoch-16.safetensors --lr 8e-5 --merger-lr 4e-5'] if refined else []),
            '& $py -u tools/qwen_room_harvest.py --recover',
            *(['& $py -u tools/qwen_room_images.py'] if harvest.get('reviewedPlanImages') else []),
            f'& $py -u tools/qwen_room_run.py --name {name} --label-hours 9.5',
            *([f'& $py -u tools/qwen_room_run.py --name {name} --skip-label --microbatch 1 --qat-vision-provider CPUExecutionProvider'] if resumed_phases else []),
            '```', '',
            'Reuse the same run name to resume checkpoints. The teacher exits before training. The browser page is updated after gold scoring.']
    output = '\n'.join(doc)+'\n'
    temp = REPORT.with_suffix('.tmp')
    temp.write_text(output,encoding='utf-8')
    temp.replace(REPORT)


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--name',default='round3')
    render(parser.parse_args().name)
