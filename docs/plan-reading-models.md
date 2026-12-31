# Plan-reading models: results and conclusions (2026-11-30 – 2026-12-04)

What we measured while choosing the vision model behind Import Blueprint "Automatic", and what is left to try.
All scores are on the same test unless stated otherwise.

## How we measure

- **Gold test**: 15 pages — 14 Israeli sales-sheet pages from the gold set (bench/plans/gold) plus the user's photo plan
  (models/test/user_plan.jpg) — with 129 printed room labels. Score = "right room kind with a box over the printed
  label". Kit: `bench/out/vlm_cmp/` (`pages.json`, `score.mjs`, `run.mjs`; gitignored).
- **Dev set**: 20–48 pages from three developers never trained on (dimri, azorim, tidhar). Its labels are Inkling's own
  answers corrected by PDF text, so it favours Inkling. `bench/out/vlm_cmp/score_dev.mjs`.
- 15 pages / 129 labels cannot separate models 1–2 points apart: one page can swing a score by 5–8 points.

## Results

| Model | Gold | Speed | Size | Notes |
|---|---|---|---|---|
| Inkling 2 Mini IQ3_S + worked example + Hebrew lexicon (app default) | **94%** | 24 s/page | 11.4 GB | reads Hebrew names (96 exact) |
| Inkling, plain prompt | 91% | 22 s/page | 11.4 GB | |
| Inkling 96 experts/layer, router fitted, `--reasoning-budget 2500` | 95% | 28 s/page | 9.04 GB | dev 95.5% vs full 98.8% |
| Inkling 96 experts, plain | 87% (95%-ish without its one runaway page) | 31–40 s/page | 9.04 GB | dev 96.3% with the limit |
| Inkling 64 / 48 experts | 0% | — | 6.7 / 5.5 GB | stops answering |
| Qwen3.5-0.8B fine-tuned (round 3), full precision | **93%** | **1.7 s/page** (GPU) | 1.75 GB + adapter | boxes + kinds only, no names |
| Qwen3.5-0.8B fine-tuned, 4-bit q4f16 (browser build) | 88% | 8.3 s/page (Python ORT) | 647 MB | |
| same, 9-language vocabulary | 88% | same | **553 MB** | identical answers on all 15 pages |
| Qwen3.5-0.8B untrained | 10% | | | |
| Qwen3.5-9B untrained | 40% | 10.6 s/page | 5.7 GB | invents rooms |
| Qwen3.6-35B-A3B + worked example | 66% | 4.7 s/page | 13.7 GB | |
| Gemma 4 26B-A4B | 50% | 3.1 s/page | 11.3 GB | |

## Findings

- **Inkling is the best reader** and the teacher for everything else. Its weak spot: on rare pages it thinks until the
  token cap and returns nothing. `--reasoning-budget 2500` (llama-server) removes most of these at no cost on gold.
- **Pruning Inkling's experts**: 96 of 128 per layer keeps quality (with the thinking limit); 64 or fewer breaks it.
  Saves 2.4 GB; worth it only when GPU memory is tight. Router fitting on the pruned model helps on gold, not on dev.
- **Training Inkling locally is not possible today** — for 128 or 96 experts alike: llama.cpp's trainer has no backward
  pass for `SSM_CONV` and takes no images; GGUF quantised weights are not trainable. A route would be: download the
  BF16 checkpoint (~53 GB), prune to the same 96 experts, QLoRA (~11 GB of weights — tight but maybe possible on 16 GB)
  with a framework that supports the looped `inkling2` architecture (NVIDIA NeMo AutoModel; probably needs WSL/Linux),
  then load the adapter onto the 96-expert GGUF with `--lora`. Cloud LoRA estimate: ~$2.90 (Tinker, 2 epochs) or
  $11–13 (4-GPU NeMo). Details: bench/out/inkling-rooms/fine-tuning.md. Not started.
- **Distillation into Qwen3.5-0.8B works**: 636 training pages labelled by Inkling (+ PDF text), LoRA rank 32 on all 24
  layers + the vision merger, then quantisation-aware training for 4-bit. Recipe and scripts: tools/qwen_room_*.py,
  bench/out/codex_qwen08_train_report3.md. First attempts failed (2.3%) from too little training and a wrong target.
- **Qwen3.5-9B QLoRA runs locally but slowly**: ~34 s per training page → ~6 h per epoch; a partial run (46 pages) is
  saved and resumable (bench/out/round5/, models/qwen-plan-runs/round5/).
- **Vocabulary pruning**: keeping only en/he/de/fr/es/pt/it/ru/ar drops 32% of Qwen's 248k tokens (−94 MB in the
  browser build) with identical answers. Keeping every language with 10M+ speakers saves ~nothing.
- **Bigger MoE models pruned to 16 GB** (Qwen3.6-35B, Gemma 4 26B) are not worth it: unpruned they already trail Inkling.

## Browser (WebGPU) status for the 0.8B

- Loads in ~4 s; answers correctly. Stock transformers.js 4.3.2 / ORT 1.31 takes ~200 s for a 1200 px plan because each
  of the 18 Gated-DeltaNet layers runs a `Scan` (per-token loop) when reading the prompt.
- Astra's fast reader (models/web/qwen_plan_fast.{html,js}) feeds the prompt one token at a time through the fast path:
  **1200 px 58–62 s, 1000 px 52–56 s, 600 px 22–25 s**; answers identical at 600 px. Every decoder step costs ~40 ms.
- Not tried yet: rewriting the `Scan` as a chunked computation inside the graph (largest potential), or a model trained
  on smaller images (600–800 px).
- Testing tip: the in-app browser pane hangs on this; use `tools/cdp_qwen.mjs` (Chrome over CDP) with a relay on 8790.

## Practical notes

- Files Codex creates in its sandbox may be unreadable to the user's account; every brief ends with an `icacls` grant.
- The GPU is shared with another project via C:\iron\lanes\coord-gpu.md (PAUSED / RESUME OK lines).

## Open choices (see the end of this file for the current recommendation)

1. Keep full Inkling as the app default, with `--reasoning-budget 2500` as a guard.
2. Inkling 96-expert QLoRA feasibility (planning only first).
3. Next student model size — see below.

## Which student to train next (recommendation, 2026-12-04)

- **Browser**: stay with 0.8B. A 2B is ~2.5× the download (~1.3 GB at 4-bit) and roughly 2× slower per step on top of
  the current 58 s. Better gains for less: close the 4-bit gap (93% → 88%), the chunked-graph rewrite, and a smaller
  input size.
- **Local GPU**: the 0.8B already gives 93% at 1.7 s/page. The one thing it lacks is reading the Hebrew names. Next
  step: retrain the 0.8B with names in its targets (~1–2 h). If it reads names poorly, try 2B (~25–40 min/epoch
  estimated) and then 4B (QLoRA, ~1–1.5 h/epoch estimated) before ever returning to 9B (~6 h/epoch).
- **Test set**: grow the gold set (more independent pages) before trusting differences of 1–3 points.

## Round 6 – independent plans and a 0.8B reader with names (2026-12-05)

The available local vector PDFs yielded **27 independent-source pages, eight sites, 230 printed labels**. Gold-100 still needs 73 pages. All 55 new Hebrew labels come from six pages of one PDF. Gold-15 stays separate. Whole-name counts below require the exact printed Hebrew string on a correct kind+box detection. The historical “exact” scorer matches a normalized six-character substring.

| Model | Gold-15 kind+box · whole Hebrew | Holdout-27 kind+box · whole Hebrew | s/page, old / new |
|---|---:|---:|---:|
| Inkling IQ3_S, example, budget 2500 | 121/129 · 68/117 | 195/230 · 37/55 | 24.31 / 22.02 |
| Round 3 FP16 | 120/129 · 0/117 | 150/230 · 0/55 | 1.69 / 1.52 |
| Round 3 q4f16 | 113/129 · 0/117 | 143/230 · 0/55 | 8.31 / 7.91 |
| Round 6 FP16 | 116/129 · 68/117 | 112/230 · 32/55 | 2.06 / 1.80 |
| Round 6 q4f16 | 120/129 · 72/117 | 142/230 · 27/55 | 9.77 / 8.95 |

Both Codex teacher CLIs failed locally before inference. Neither produced a score or a rate-limit response. The fallback recovered 6,080 names for 6,517 rooms on 636 Inkling-labeled training pages, including 1,949 PDF overrides. QAT epoch 2 led q4f16 dev with 236 exact name + kind + IoU ≥0.5 matches and 0.558 box F1.

QAT raised holdout q4f16 kind+box from 134 to 142 and lowered FP from 137 to 112. Malformed JSON cost the released FP five pages and q4f16 one. Released q4f16 scored 61.7% (95% page-bootstrap interval 52.7–70.0), versus 62.2% for round 3 and 84.8% for Inkling. Keep Inkling as the local default. The nine-language browser package is 559.89 MB versus 666.11 MB full and reproduced every token sequence on all 42 pages under ONNX Runtime CUDA. Claude's WebGPU check can use `models/web/qwen_plan_fast.html?model=qwen-plan-q4f16-r6-9lang`. The full report, intervals, and source audit are in `bench/out/codex_round6_report.md` and `bench/out/round6/`.

## Teacher test (2026-12-05, run by Claude from the user's shell — Codex cannot start inside the Codex sandbox)

Same app-style JSON prompt, one page per `codex exec -i <png>` call, reasoning medium. Scored with score.mjs.

| Teacher | Gold-15 kind+box | Gold-15 Hebrew (scorer) | Holdout-27 kind+box | Holdout-27 Hebrew | s/page |
|---|---|---|---|---|---|
| **GPT-6.1-Terra** | **98%** | **109** | **90%** | **51** | **12.5–13.9** |
| GPT-6.2-Sol | 97% | 109 | 90% | 51 | 20–27 |
| Inkling (worked example, budget 2500) | 94% | 96 | 85% | 44 | 22–24 |

Terra beats Inkling by ~4–5 points on both sets and reads more Hebrew names; Sol ties Terra but is slower.
Results: bench/out/vlm_cmp/results-gpt-6.*.json, bench/out/round6/holdout/results-gpt-6.*.json; probe script
bench/out/round6/probe.ps1 (tools/qwen_round6_teacher.py). Terra is a cloud teacher for labelling only — the app stays
local (Inkling). Relabelling 636 training pages ≈ 2.2 h of Terra calls on the user's Codex plan.

## Round 7 – Terra labels and JSON-constrained decoding

QAT epoch 1 led q4f16 dev with 259 whole-name, kind and box matches and 0.592 box F1. On holdout-27, greedy q4f16 scored 149/230 · 64.8% (58.4 to 71.4), a paired change of +3.0 points versus round 6 (95% interval -3.5 to 10.6). With the grammar it scored 149/230 · 64.8% (58.0 to 71.7).

The 636 training pages supplied 7,687 rooms and 6,288 nonempty names. Twelve Terra pages returned empty arrays, and none required fallback. Both releases reproduced every generated token after vocabulary remapping on gold-15 and holdout-27 in both decoding modes.

### Gold-15

| Model and decoding | Kind + box (95% CI) | Whole Hebrew (95% CI) | Scorer Hebrew | Failed pages | s/page |
| --- | --- | --- | --- | --- | --- |
| Round 7 FP16, greedy | 119/129 · 92.2% (85.4 to 98.3) | 71/117 (46.2 to 74.6%) | 102 | 0 | 2.12 |
| Round 7 FP16, grammar | 121/129 · 93.8% (86.7 to 99.2) | 71/117 (46.2 to 74.6%) | 102 | 0 | 2.06 |
| Round 7 q4f16, greedy | 120/129 · 93.0% (87.5 to 97.7) | 77/117 (50.0 to 80.3%) | 101 | 0 | 11.88 |
| Round 7 q4f16, grammar | 120/129 · 93.0% (87.5 to 97.7) | 77/117 (50.0 to 80.3%) | 101 | 0 | 11.44 |
| Round 6 FP16 | 116/129 · 89.9% (83.1 to 96.4) | 68/117 (43.4 to 70.8%) | 94 | 0 | 2.06 |
| Round 6 q4f16 | 120/129 · 93.0% (87.7 to 97.6) | 72/117 (48.2 to 72.7%) | 96 | 0 | 9.77 |
| Round 3 FP16 | 120/129 · 93.0% (88.0 to 97.8) | 0/117 (0.0 to 0.0%) | 0 | 0 | 1.69 |
| Round 3 q4f16 | 113/129 · 87.6% (82.2 to 92.9) | 0/117 (0.0 to 0.0%) | 0 | 0 | 8.31 |
| Inkling IQ3_S | 121/129 · 93.8% (89.3 to 97.7) | 68/117 (48.4 to 67.2%) | 96 | 0 | 24.31 |
| GPT-6.1-Terra | 126/129 · 97.7% (95.2 to 100.0) | 81/117 (56.6 to 80.7%) | 109 | 0 | 13.85 |

### Holdout-27

| Model and decoding | Kind + box (95% CI) | Whole Hebrew (95% CI) | Scorer Hebrew | Failed pages | s/page |
| --- | --- | --- | --- | --- | --- |
| Round 7 FP16, greedy | 154/230 · 67.0% (57.2 to 76.1) | 37/55 (53.5 to 78.3%) | 45 | 1 | 2.03 |
| Round 7 FP16, grammar | 159/230 · 69.1% (61.5 to 76.7) | 37/55 (53.5 to 78.3%) | 45 | 0 | 1.86 |
| Round 7 q4f16, greedy | 149/230 · 64.8% (58.4 to 71.4) | 35/55 (52.0 to 75.0%) | 41 | 0 | 9.77 |
| Round 7 q4f16, grammar | 149/230 · 64.8% (58.0 to 71.7) | 35/55 (52.0 to 75.0%) | 41 | 0 | 9.03 |
| Round 6 FP16 | 112/230 · 48.7% (35.6 to 61.6) | 32/55 (45.3 to 70.0%) | 40 | 5 | 1.80 |
| Round 6 q4f16 | 142/230 · 61.7% (52.7 to 70.0) | 27/55 (39.6 to 57.5%) | 33 | 1 | 8.95 |
| Round 3 FP16 | 150/230 · 65.2% (56.8 to 73.2) | 0/55 (0.0 to 0.0%) | 0 | 0 | 1.52 |
| Round 3 q4f16 | 143/230 · 62.2% (53.0 to 71.4) | 0/55 (0.0 to 0.0%) | 0 | 0 | 7.91 |
| Inkling IQ3_S | 195/230 · 84.8% (80.8 to 88.6) | 37/55 (43.1 to 88.9%) | 44 | 0 | 22.02 |
| GPT-6.1-Terra | 208/230 · 90.4% (87.3 to 93.5) | 41/55 (64.3 to 84.8%) | 51 | 0 | 12.52 |

| Package | Complete MB | ONNX MB |
| --- | --- | --- |
| qwen-plan-q4f16-r7 | 666.11 | 646.84 |
| qwen-plan-q4f16-r7-9lang | 559.89 | 552.61 |

The full dev curve, paired page-bootstrap intervals and failed page IDs are in `bench/out/codex_round7_report.md`. Claude’s WebGPU check can use `models/web/qwen_plan_fast.html?model=qwen-plan-q4f16-r7-9lang`.

Round 7 q4f16 recovered eight additional whole Hebrew names on holdout (35/55 versus 27/55 in round 6). The paired placement interval still includes zero. FP recovered 42 placement hits before constraints. Its grammar closed the one truncated Dutch page and raised the total from 154 to 159; q4f16 already returned valid JSON on every page. The q4f16 grammar changed eight holdout answers with zero net change in hits.

Keep Inkling as the local accuracy reference and run the nine-language student through Claude’s WebGPU check. For the next training set, collect independent Dutch and German layouts. Rosa Spier Huis accounts for 25 of the 59 holdout hits separating Terra and greedy q4f16 (66/76 versus 41/76), and Volkswohnung accounts for another 16 (54/60 versus 38/60). Use separate developers for new Hebrew evaluation pages.

### Round 7 check by Claude (2026-12-05)

- Re-scored with score.mjs; numbers match Astra's report. Gold-15 kind+box: FP 92% (grammar 94%), q4f16 93%, 9-language
  93%; holdout-27: FP 67% (grammar 69%), q4f16 65%, 9-language 65% (round 6 q4f16 62%, Inkling 85%, Terra 90%).
- Chrome WebGPU (tools/cdp_qwen.mjs, qwen_plan_fast.html?model=qwen-plan-q4f16-r7-9lang): loads in ~4 s; 600 px 25 s
  (457 input tokens, prefill 16 s, decode 8 s), 1200 px 55 s (1,407 input tokens, prefill 47 s, decode 7 s). Same speed
  as round 6; sensible rooms with Hebrew names on the user's plan.
- Takeaway: Terra labels helped mostly full precision and Hebrew names; the browser 4-bit model is still ~20 points
  under Inkling on unseen layouts. Next levers: more varied training pages (Dutch/German, more Israeli developers),
  then a bigger student for the local GPU, and the chunked Scan rewrite for browser speed.

## Round 8 – harvest

Prepared a 409-page training queue from 56 sites in 10 countries. Of 1,999 candidates screened, 336 kept pages came from new downloads, 57 from unused round-3 pages, and 16 from the local Heinrich-Schütz brochure after removing its repeated language editions. The queue includes 105 Dutch pages from 11 sites and 77 German pages from 13 sites. Youvalim contributes 47 pages (11.5%), the largest share. The 25 Ashdar and three Israel Canada pages were legal or financial material.

All 409 PNGs have a 1,200-pixel long side. Of these, 191 carry 1,750 PDF-text anchors. The remaining 218 have empty label lists. New downloads exclude gold and holdout sites. Queued documents were checked against gold, dev and holdout hashes, and queued pages against prior training. The queue is ready for Claude's Terra pass, estimated at 89 minutes at 13 seconds per page. No teacher or training run was started.

[Teacher queue](../bench/out/round8/queue.json) · [Harvest report and site counts](../bench/out/round8/report.md) · [Review decisions](../bench/out/round8/decisions.json)


## Round 9 – more varied Terra-labelled layouts

On holdout-27, greedy q4f16 scored 193/230 · 83.9% (79.6 to 88.4), a change of +19.1 points versus round 7 (paired 95% CI 14.1 to 24.2). It read 36/55 whole Hebrew names.

The Dutch and German pages account for 37 of the 44 additional q4f16 holdout placement hits. The Netherlands gained 20 hits and Germany gained 17. On gold-15, q4f16 gained one placement hit and read one fewer whole Hebrew name. Greedy and grammar decoding have the same placement and whole-Hebrew scores on both test sets.

QAT epoch 2 led greedy q4f16 dev with 270 whole-name, kind and box matches, 0.601 box F1 and 0 invalid pages. Dev grammar scored 270 whole-name matches and 0.601 box F1.

The merged training set has 1,045 pages, including 319 foreign pages. It contains 12,578 rooms and 9,926 named rooms. Uniform page sampling gives the foreign pages 30.5% of each epoch.

The 53 round 8 carryover pages from gold-15 publishers use different documents and images. Round 8 shares no publishers with dev or holdout.

### Gold-15

| Model | Kind + box (95% CI) | Whole Hebrew (95% CI) | Scorer Hebrew | Failed | s/page |
| --- | --- | --- | --- | --- | --- |
| Round 9 FP16 greedy | 121/129 · 93.8% (88.3 to 98.4) | 77/117 (50.0 to 79.6%) | 105 | 0 | 2.07 |
| Round 9 FP16 grammar | 121/129 · 93.8% (88.3 to 98.4) | 77/117 (50.0 to 79.6%) | 105 | 0 | 2.10 |
| Round 9 q4f16 greedy | 121/129 · 93.8% (89.4 to 97.8) | 76/117 (50.0 to 77.9%) | 101 | 0 | 12.50 |
| Round 9 q4f16 grammar | 121/129 · 93.8% (89.4 to 97.8) | 76/117 (50.0 to 77.9%) | 101 | 0 | 12.06 |
| Round 7 FP16 greedy | 119/129 · 92.2% (85.4 to 98.3) | 71/117 (46.2 to 74.6%) | 102 | 0 | 2.12 |
| Round 7 FP16 grammar | 121/129 · 93.8% (86.7 to 99.2) | 71/117 (46.2 to 74.6%) | 102 | 0 | 2.06 |
| Round 7 q4f16 greedy | 120/129 · 93.0% (87.5 to 97.7) | 77/117 (50.0 to 80.3%) | 101 | 0 | 11.88 |
| Round 7 q4f16 grammar | 120/129 · 93.0% (87.5 to 97.7) | 77/117 (50.0 to 80.3%) | 101 | 0 | 11.44 |
| Round 6 FP16 greedy | 116/129 · 89.9% (83.1 to 96.4) | 68/117 (43.4 to 70.8%) | 94 | 0 | 2.06 |
| Round 6 q4f16 greedy | 120/129 · 93.0% (87.7 to 97.6) | 72/117 (48.2 to 72.7%) | 96 | 0 | 9.77 |
| Inkling IQ3_S | 121/129 · 93.8% (89.3 to 97.7) | 68/117 (48.4 to 67.2%) | 96 | 0 | 24.31 |
| GPT-6.1-Terra | 126/129 · 97.7% (95.2 to 100.0) | 81/117 (56.6 to 80.7%) | 109 | 0 | 13.85 |

### Holdout-27

| Model | Kind + box (95% CI) | Whole Hebrew (95% CI) | Scorer Hebrew | Failed | s/page |
| --- | --- | --- | --- | --- | --- |
| Round 9 FP16 greedy | 202/230 · 87.8% (83.6 to 91.7) | 40/55 (66.7 to 78.6%) | 49 | 0 | 1.79 |
| Round 9 FP16 grammar | 202/230 · 87.8% (83.6 to 91.7) | 40/55 (66.7 to 78.6%) | 49 | 0 | 1.84 |
| Round 9 q4f16 greedy | 193/230 · 83.9% (79.6 to 88.4) | 36/55 (52.3 to 76.7%) | 46 | 0 | 11.11 |
| Round 9 q4f16 grammar | 193/230 · 83.9% (79.6 to 88.4) | 36/55 (52.3 to 76.7%) | 46 | 0 | 10.93 |
| Round 7 FP16 greedy | 154/230 · 67.0% (57.2 to 76.1) | 37/55 (53.5 to 78.3%) | 45 | 1 | 2.03 |
| Round 7 FP16 grammar | 159/230 · 69.1% (61.5 to 76.7) | 37/55 (53.5 to 78.3%) | 45 | 0 | 1.86 |
| Round 7 q4f16 greedy | 149/230 · 64.8% (58.4 to 71.4) | 35/55 (52.0 to 75.0%) | 41 | 0 | 9.77 |
| Round 7 q4f16 grammar | 149/230 · 64.8% (58.0 to 71.7) | 35/55 (52.0 to 75.0%) | 41 | 0 | 9.03 |
| Round 6 FP16 greedy | 112/230 · 48.7% (35.6 to 61.6) | 32/55 (45.3 to 70.0%) | 40 | 5 | 1.80 |
| Round 6 q4f16 greedy | 142/230 · 61.7% (52.7 to 70.0) | 27/55 (39.6 to 57.5%) | 33 | 1 | 8.95 |
| Inkling IQ3_S | 195/230 · 84.8% (80.8 to 88.6) | 37/55 (43.1 to 88.9%) | 44 | 0 | 22.02 |
| GPT-6.1-Terra | 208/230 · 90.4% (87.3 to 93.5) | 41/55 (64.3 to 84.8%) | 51 | 0 | 12.52 |

### Holdout placement by country

| Country | Pages | Labels | R9 FP | R9 FP G | R9 Q4 | R9 Q4 G | R7 FP | R7 FP G | R7 Q4 | R7 Q4 G | R6 FP | R6 Q4 | Inkling | Terra |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| IL | 6 | 55 | 52 | 52 | 51 | 51 | 48 | 48 | 46 | 46 | 46 | 44 | 51 | 53 |
| NL | 10 | 85 | 69 | 69 | 64 | 64 | 40 | 43 | 44 | 44 | 22 | 42 | 68 | 75 |
| DE | 7 | 60 | 56 | 56 | 55 | 55 | 43 | 45 | 38 | 38 | 24 | 36 | 50 | 54 |
| FR | 2 | 16 | 12 | 12 | 11 | 11 | 11 | 11 | 10 | 10 | 10 | 11 | 13 | 13 |
| UK | 1 | 7 | 7 | 7 | 6 | 6 | 6 | 6 | 5 | 5 | 5 | 5 | 7 | 7 |
| US | 1 | 7 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 5 | 4 | 6 | 6 |

### Packages

| Package | Complete MB | ONNX MB |
| --- | --- | --- |
| qwen-plan-q4f16-r9 | 666.11 | 646.84 |
| qwen-plan-q4f16-r9-9lang | 559.89 | 552.61 |

- Greedy · 42/42 identical remapped token sequences. Answers and rooms also matched on all 42.
- Grammar · 42/42 identical remapped token sequences. Answers and rooms also matched on all 42.

Checked 87 unique nonempty training names from Dutch pages. 0 tokenizations changed and 0 failed the round trip. The compact greedy package emitted 76 nonempty names across 10 Dutch holdout pages. Per-page names and differences are in the verification JSON. Examples include terras, woonkamer, gang, slaapkamer 2, toilet, berging techniek.

Open `models/web/qwen_plan_fast.html?model=qwen-plan-q4f16-r9-9lang` or `models/web/qwen_plan_fast.html?model=qwen-plan-q4f16-r9`.

[Full report, paired intervals and label audit](../bench/out/codex_round9_report.md)

### Round 9 check by Claude (2026-12-06)

- Re-scored with score.mjs; matches Sol's report. Gold-15 kind+box: FP 94%, q4f16 94%, 9-language 94% (Inkling 94%).
  Holdout-27: **FP 88%, q4f16 84%, 9-language 84%** (round 7 q4f16 65%, Inkling 85%, Terra 90%). No failed pages.
- Chrome WebGPU, qwen-plan-q4f16-r9-9lang (560 MB): loads ~4 s; 600 px 25 s, 1200 px 55 s; correct Hebrew names on
  the user's plan.
- What did it: +406 Terra-labelled pages from 56 new sites in 10 countries (round 8 harvest). Caveat: the decision to
  harvest NL/DE came from looking at holdout-27 errors; the sites differ, but the country mix was chosen with the test
  in view, so confirm on a fresh test set before trusting the last few points.


## Round 10 – fresh test (2026-12-06)

Froze 60 independently harvested vector PDF pages from 28 hosts with 685 embedded-text labels, including 374 Hebrew labels, before inference. Pages by country were IL 28, DE 9, NL 7, UK 6, US 6 and FR 4. The largest host contributed six pages. The set uses 1,200-pixel PDF renders and a 15-page overlay audit.

Round 9’s nine-language package placed 495/685 (72.3%) against 535/685 (78.1%) for Inkling, a paired difference of -5.84 points (95% CI -10.57 to -0.95). The point estimate missed the three-point margin. Round 9 improved +13.58 points over Round 7 q4f16 (95% CI +4.89 to +22.31).

| Model | Kind + box | 95% page-bootstrap CI | Whole Hebrew | Failed | s/page |
| --- | --- | --- | --- | --- | --- |
| Round 9 q4f16, 9 languages | 495/685 (72.3%) | 60.6 to 81.2% | 96/374 (25.7%) | 1 | 13.78 |
| Inkling IQ3_S, worked example, budget 2500 | 535/685 (78.1%) | 69.5 to 85.8% | 97/374 (25.9%) | 0 | 22.14 |
| Round 9 FP16 | 508/685 (74.2%) | 62.0 to 83.0% | 101/374 (27.0%) | 1 | 2.22 |
| Round 7 q4f16 | 402/685 (58.7%) | 49.8 to 67.7% | 88/374 (23.5%) | 1 | 13.99 |
| Round 3 q4f16 | 369/685 (53.9%) | 45.9 to 62.5% | 0/374 (0.0%) | 0 | 11.21 |

Both Round 9 variants hit the fixed 1,050-token cap on a 52-label multi-apartment floor sheet. The nine-language package trailed by 3.95 points across the 59 pages with valid responses from both it and Inkling. The overall score includes all 60 pages. The q4f16 timings are from ONNX Runtime CUDA.

Frozen file-manifest SHA-256 · `0fefcd574c922c15a98f2a0386bfbac83d7bc4d21faf02b51bb053d9a0020d29`

[Report, host audit and country and room-kind breakdown](../bench/out/codex_round10_report.md) · [Terra handoff](../bench/out/round10/terra-handoff.md)

### Fresh blind test – Claude's check and Terra (2026-12-06)

Frozen set bench/out/round10/fresh (60 pages, 685 PDF-text labels, 28 never-used sites, 47% Israeli; manifest SHA-256
0fefcd57…0d29). Re-scored with score.mjs — matches Sol. Terra run from the user's shell (same teacher prompt as before).

| Model | Kind+box | Whole Hebrew (scorer) | Failed | s/page |
|---|---:|---:|---:|---:|
| GPT-6.1-Terra | **91%** | 327 | 0 | 15.4 |
| Inkling IQ3_S, budget 2500 | 78% | 211 | 0 | 22.1 |
| Round 9 FP16 | 74% | 228 | 1 | 2.2 |
| Round 9 q4f16 9-language (browser) | 72% | 208 | 1 | 13.8 |
| Round 7 q4f16 | 59% | 177 | 1 | 14.0 |
| Round 3 q4f16 | 54% | 0 | 0 | 11.2 |

- Round 9 is a real step (+14 over round 7) but ~6 points under Inkling on a blind set; holdout-27's 84% was flattered.
- One whole-floor sheet (zamarot-harova, 52 labels) hit the student's 1,050-token output cap → 0/52; without that page
  round 9 browser is 78% vs Inkling 82%. Raising the cap is a free fix.
- Remaining gap is mostly Israeli sheets (multi-apartment floors) and bedroom/kitchen/dining kinds. Terra still leads
  by 13 points, so more Terra-labelled Israeli floor sheets is the next lever.

### Qwen4-35B-A3B (Basalt NVFP4, server on 8081) – Claude, 2026-12-06

Plain app-style JSON prompt, thinking off, schema maxItems 80. **Qwen4 returns boxes on a 0–1000 grid, not pixels**;
rescaled (x·W/1000, y·H/1000):

| Set | Qwen4 (0–1000 rescaled) | Inkling | Round 9 browser | Terra |
|---|---:|---:|---:|---:|
| Gold-15 | 91% | 94% | 94% | 98% |
| Holdout-27 | 87% | 85% | 84% | 90% |
| Fresh-60 (blind) | **77%** | 78% | 72% | 91% |
| s/page | **2.3** | 22 | 11–14 | 13–15 |

Raw pixel reading of its boxes scores only 47–53%. Thinking on (low) did not help: fresh 74%, 4.8 s/page. Hebrew names
slightly fewer than Inkling (193 vs 211 on fresh). Results: results-q4-35b(-n1000|-low-n1000).json in each set's folder.
Takeaway: ties Inkling on the blind set at ~10× the speed — a candidate local default (the app would need the 0–1000
conversion) and a possible local teacher.

**Qwen4 with the app prompt (2026-12-06):** the Inkling app prompt (Hebrew lexicon, skip rules) asking for a 0–1000
grid, thinking off, plus the one worked example (bench/out/blueprint-room-example.json, boxes converted to 0–1000):

| Set | Qwen4 plain | + app prompt | + app prompt + example | Inkling (app setup) |
|---|---:|---:|---:|---:|
| Gold-15 | 91% | 94% | **96%** | 94% |
| Holdout-27 | 87% | 88% | 83% | 85% |
| Fresh-60 (blind) | 77% | 79% | **82%** | 78% |
| Hebrew exact, fresh | 193 | 220 | **245** | 211 |
| s/page | 2.3 | 2.1 | 2.6 | 22 |

Memory (measured with the model loaded): Basalt Qwen4-35B-A3B NVFP4 file 32 GB; ~15.3 of 16 GB VRAM + ~19 GB private
RAM (experts split GPU/CPU, `--resident-experts`). Inkling IQ3_S: 10.6 GB gguf + 0.6 GB mmproj, all on the GPU, little
RAM. Qwen4 is ~3× heavier in total memory but ~10× faster per page (3B active).


## Round 11a – output cap and Israeli floor-sheet queue (2026-12-06)

The student generation cap is 3,072 tokens. The longest round-9 training target was 1,204 tokens for 48 rooms. Representative 50- and 80-room answers used 1,266 and 2,001 tokens including EOS. Training uses the entire target.

On frozen fresh-60, the unchanged nine-language round-9 package scored 528/685 (77.1%, 0 failed pages) in a full CPU rerun. With Basalt resident, CUDA did not have enough free memory for the rerun. A cap-only estimate reused the 59 completed CUDA predictions and continued the clipped answer on CPU after reproducing all 1,050 original tokens. The estimate rose from 495/685 to 526/685 (+4.53 points), with 31/52 recovered matches on the clipped sheet.

The teacher queue contains 379 1,200-pixel pages, including 173 whole-floor sheets (45.6%). It includes 371 new Israeli pages and 8 eligible carryover floors. The largest source family supplies 30 pages. Terra labeling is estimated at 95 minutes at 15 seconds per page. This round ended at queue preparation.

[Round 11a report](../bench/out/round11/report.md) · [Terra queue](../bench/out/round11/queue.json)

**Inkling 2 Mini on Basalt (2026-12-06):** downloaded jesdga Inkling-2-Mini-NVFP4-MX8 (hash ok) and the r/LocalLLaMA
guide's Inkling-2-Mini-Uncensored-NVFP4-MX8-DFlash2 into %USERPROFILE%\basalt\models. The installed Basalt build
was qwen4exp-only; rebuilt bin/ with BASALT_MODELS="qwen4exp;inkling2" (build-ink; old exe kept as
bin/basalt.qwen4only.exe). Text works (both packs), but **any image returns only "!" tokens** (in-engine `dynamic`
encoder; `cpu` is refused for Inkling; spec 8 or 0 alike). Not usable until that is fixed — the Inkling GGUF on
llama.cpp stays the Inkling path. Qwen4 on the new build: gold-15 96% (unchanged). Config with all three:
%USERPROFILE%\basalt\basalt_config.planbench.json.

## 2B vs 0.8B (2026-12-06)

Train the 2B next for local GPU. In one BF16 epoch from their published checkpoints, both models saw the same seeded 300-page Round 9 sample. On frozen fresh-60, FP16 kind + box scored **61.2% for 2B versus 47.3% for 0.8B**, a paired gain of **+13.87 points** (95% CI +7.12 to +20.83) against the five-point threshold. Gold-15 scored 82.9% versus 58.9%. Training took 2.14 versus 2.11 s/page. Fresh FP16 evaluation took 3.60 versus 2.40 s/page.

The 2B q4f16 package is 1.60 GB versus 666 MB for full 0.8B and 560 MB for its nine-language package. CUDA ORT measured 22.7, 24.9, and 22.7 ms per decoder step, respectively. Keep 0.8B for the browser pending the larger model's 4-bit accuracy and Chrome measurements. [Full comparison](../bench/out/codex_size_test_report.md)


## Round 11b – two students and European, Hebrew and Arabic vocabularies

The shared named corpus has 1,419 pages and 2,838 variants. SHA-256 checks found zero training overlap with the protected documents, page keys, or images. Fresh-60 had zero shared training sites.

| Model | Selected epoch | Fresh FP16 | Fresh q4f16 full | Fresh q4f16 EU–HE–AR |
| --- | --- | --- | --- | --- |
| 0.8B | QAT 2 | 550/685 (80.3%) | 546/685 (79.7%) | 546/685 (79.7%) |
| 2B | QAT 1 | 566/685 (82.6%) | 548/685 (80.0%) | 548/685 (80.0%) |

On Fresh-60, the paired 2B − 0.8B gain was +2.34 points in FP16 (95% CI -1.31 to +6.05) and +0.29 points in q4f16 (95% CI -4.45 to +5.04).

The 0.8B aligned EU–HE–AR package is 566.34 MB and matched 102/102 CUDA token sequences. Browser check `models/web/qwen_plan_fast.html?model=qwen-plan-q4f16-r11b-08b-eu-he-ar-aligned`.

The 2B aligned EU–HE–AR package is 1413.17 MB and matched 102/102 CUDA token sequences. Browser check `models/web/qwen_plan_fast.html?model=qwen-plan-q4f16-r11b-2b-eu-he-ar`.

[Full score tables, paired intervals, vocabulary parity, and browser links](../bench/out/round11b/report.md)


## Alternative VLMs and Qwen vision LoRA (2026-12-07)

Keep Qwen3.5-2B for the local-GPU full recipe and Qwen3.5-0.8B for the current browser path. The 2B has the highest trained fresh-60 score under the shared budget. Both alternatives trail Qwen3.5-0.8B on fresh-60 across their paired 95% intervals.

- InternVL3.5-1B after the shared 300-page epoch scored 237/685 (34.6%) on fresh-60 and 40/129 (31.0%) on gold-15.
- LFM2.5-VL-1.6B after the shared 300-page epoch scored 165/685 (24.1%) on fresh-60 and 36/129 (27.9%) on gold-15.

Qwen3.5-0.8B vision LoRA moved the paired score by +3.65 [-2.95, +10.53] points on fresh-60 and +11.63 [-5.60, +30.15] on gold-15 (95% CIs in brackets). Both intervals cross zero, leaving the follow-up threshold unmet.

[Full comparison and browser package details](../bench/out/codex_alt_vlm_report.md)


## Round 12 – vision LoRA at 0.8B and 2B

Reused the round 11b corpus of 1,419 pages and 2,838 augmentations, adding rank-16 vision LoRA at both sizes. Protected document, page, and image overlap is zero.

- 0.8B FP16 on fresh-60 changed by +3.94 percentage points (95% CI +0.58 to +7.36).

- 0.8B q4f16 full on fresh-60 changed by +1.61 percentage points (95% CI -5.23 to +6.58).

- 2B FP16 on fresh-60 changed by +2.77 percentage points (95% CI -0.34 to +5.87).

- 2B q4f16 full on fresh-60 changed by +3.21 percentage points (95% CI -2.81 to +8.58).

Both aligned browser packages passed all test-page token checks.

[Round 12 report](../bench/out/round12/report.md) · [Resumption log](../bench/out/codex_round12_progress.md)

## Chunked prefill

The Round 11b 0.8B aligned and 2B EU–HE–AR packages have experimental
`-chunk` siblings from `tools/gdn_chunk_onnx.py`. They use a 64-token WY/UT
recurrence with FP32 state and the same FP16 cache interface. On the
1,407-token user plan, CPU merged decoder prefill went from 13.78 s to
8.71 s for 0.8B and from 24.26 s to 18.66 s for 2B. In the pinned ORT Web
runtime, Scan and Loop use CPU control flow and If has a WebGPU registration.
CPU ORT matched all greedy tokens on 92 of 102 pages. On Fresh-60,
kind and box went from 541/685 to 542/685. Browser timing is pending the
Round 12 GPU handoff.

[Chunked prefill report](../bench/out/codex_gdn_chunk_report.md)

## Older municipal plans (2026-12-08)

Reviewed 873 archival pages and retained 106 floor-plan sheets from Jerusalem requests dated 1952–1998. Old-blind contains 51 pages from 39 building groups, including seven private-house sheets. The preliminary Terra queue contains 55 pages from 37 separate building groups. Both splits use 1,200-pixel renders.

Holon’s address search requires reCAPTCHA. Keren Kayemet 23 remains reserved without a scan, and the queue has 100% Jerusalem coverage. Old-blind has zero embedded-text room labels, so the Round 12 0.8B FP16 comparison is pending reviewed references. Estimated Terra time is 12 minutes 45 seconds for old-blind and 13 minutes 45 seconds for the queue. Training and Terra jobs run in this harvest numbered zero.

[Harvest report](../bench/out/codex_harvest_old_report.md) · [Frozen pages](../bench/out/harvest_old/old-blind/pages.json) · [Queue](../bench/out/harvest_old/queue.json)
