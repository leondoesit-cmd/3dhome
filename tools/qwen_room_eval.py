"""Measure room-extent overlap and run the 15-page scorer on the browser-format model."""

import argparse
import json
import os
import time
from pathlib import Path

import torch

from qwen_plan_data import GOLD, KINDS, ROOM_OUTPUT_TOKENS, read, write
from qwen_plan_decode import decode_cuda_graph
from qwen_plan_train import BASE, eos_ids, image_inputs as old_inputs, load_model, load_processor, result_row
from qwen_room_model import image_inputs, merge_adapter


def iou(first,second):
    a,b,c,d = first
    e,f,g,h = second
    intersection = max(0,min(c,g)-max(a,e))*max(0,min(d,h)-max(b,f))
    return intersection/((c-a)*(d-b)+(g-e)*(h-f)-intersection)


def matching(references,predictions,eligible):
    edges = [[i for i,prediction in enumerate(predictions) if eligible(reference,prediction)]
             for reference in references]
    owners = {}

    def claim(ref,seen):
        for index in edges[ref]:
            if index in seen:
                continue
            seen.add(index)
            if index not in owners or claim(owners[index],seen):
                owners[index] = ref
                return True
        return False

    return sum(claim(ref,set()) for ref in range(len(references)))


def scores(rows,pages):
    matched = labels = predictions = anchor_hits = anchors = 0
    for row,page in zip(rows,pages,strict=True):
        assert row['id']==page['id']
        rooms = row['rooms'] or []
        labels += len(page['labels'])
        predictions += len(rooms)
        matched += matching(page['labels'],rooms,lambda l,r: KINDS[l['kind']]==r['type'] and iou(l['box'],r['box'])>=.5)
        page_anchors = [l for l in page.get('anchors',[]) if l['kind']!='x']
        anchors += len(page_anchors)
        dx,dy = .03*page['width'],.03*page['height']

        def covers(l,r):
            a,b,c,d = r['box']
            return KINDS[l['kind']]==r['type'] and a-dx<=l['x']<=c+dx and b-dy<=l['y']<=d+dy

        anchor_hits += matching(page_anchors,rooms,covers)
    return dict(matched=matched,labels=labels,predictions=predictions,recall=matched/max(1,labels),
                precision=matched/max(1,predictions),f1=2*matched/max(1,labels+predictions),
                pdfAnchorHits=anchor_hits,pdfAnchors=anchors,pdfAnchorRecall=anchor_hits/max(1,anchors),
                invalidPages=sum(row['rooms'] is None for row in rows),
                secondsPerPage=sum(row['secs'] for row in rows)/len(rows),
                imageTokensPerPage=sum(row['imageTokens'] for row in rows)/len(rows),
                promptTokensPerPage=sum(row['prompt'] for row in rows)/len(rows),
                generatedTokensPerPage=sum(row['completion'] for row in rows)/len(rows))


def eval_pages(processor,pages,generate,image_id,out=None,batch=1,blank=False,old_prompt=False,max_tokens=ROOM_OUTPUT_TOKENS,timings=None,grammar=None):
    rows = read(out) if out and out.exists() else []
    if [r['id'] for r in rows]!=[p['id'] for p in pages[:len(rows)]]:
        raise ValueError('Existing result IDs differ from the evaluation manifest')
    options = dict(max_new_tokens=max_tokens,do_sample=False)
    check_coord = None
    if os.environ.get('QWEN_ROUND4_GPU_COORD'):
        from qwen_room_round4 import check_coord
    for start in range(len(rows),len(pages),batch):
        if grammar is not None:
            grammar.reset()
            options['prefix_allowed_tokens_fn'] = grammar
        flag = os.environ.get('ROUND6_GPU_FLAG')
        if flag and Path(flag).exists():
            raise SystemExit(75)
        if check_coord:
            check_coord()
        group = pages[start:start+batch]
        began = time.perf_counter()
        prepared = [(old_inputs if old_prompt else image_inputs)(processor,p) for p in group]
        if blank:
            for inputs,_ in prepared:
                inputs.pixel_values.zero_()
        suffixes = generate([i for i,_ in prepared],options)
        seconds = (time.perf_counter()-began)/len(group)
        for page,(inputs,size),tokens in zip(group,prepared,suffixes,strict=True):
            row = result_row(processor,page,inputs,size,tokens,seconds,options,False,image_id)
            if timings is not None:
                row['decodeSeconds'] = timings()/len(group)
            rows.append(row)
        if out:
            write(out,rows)
    return rows


def pytorch_generator(model):
    decode = [0.]

    def record(seconds):
        decode[0] += seconds

    def generate(inputs,options):
        decode[0] = 0.
        return [decode_cuda_graph(model,prompt,options,record_decode=record) for prompt in inputs]
    generate.last_decode_seconds = lambda: decode[0]
    return generate


def main(merge=merge_adapter, onnx_factory=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pages',type=Path,default=GOLD/'pages.json')
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--summary',type=Path)
    parser.add_argument('--base',type=Path,default=BASE)
    models = parser.add_mutually_exclusive_group(required=True)
    models.add_argument('--adapter',type=Path)
    models.add_argument('--old-adapter',type=Path)
    models.add_argument('--onnx',type=Path)
    models.add_argument('--merged',action='store_true')
    parser.add_argument('--blank',action='store_true')
    parser.add_argument('--batch',type=int,default=1)
    parser.add_argument('--provider',default='CUDAExecutionProvider')
    parser.add_argument('--specialize',action='store_true')
    parser.add_argument('--max-tokens',type=int,default=ROOM_OUTPUT_TOKENS)
    parser.add_argument('--read-names',action='store_true')
    parser.add_argument('--room-grammar',action='store_true')
    args = parser.parse_args()
    if os.environ.get('QWEN_ROUND4_GPU_COORD'):
        from qwen_room_round4 import check_coord
        check_coord()
    pages = read(args.pages)
    if args.read_names:
        pages = [dict(page,readNames=True) for page in pages]
    processor = load_processor(args.onnx if args.onnx and (args.onnx/'tokenizer.json').is_file() else args.base)
    if args.onnx:
        from qwen_plan_ort import PlanORT
        config = read(args.onnx/'config.json')
        generation_config = read(args.onnx/'generation_config.json')
        factory = onnx_factory or PlanORT
        model = factory(args.onnx,args.provider,'q4f16',eos_ids(processor,generation_config),args.base,args.specialize)
        generate = model.generate_batch
        timings = lambda: model.last_decode_seconds
        image_id = config['image_token_id']
    else:
        model = load_model(args.base,'float16')
        model.generation_config.eos_token_id = eos_ids(processor,model.generation_config.to_dict())
        if args.old_adapter:
            from qwen_plan_train import merge_adapter as merge_old_adapter
            merge_old_adapter(model,args.old_adapter)
        elif args.adapter:
            merge(model,args.adapter)
        generate = pytorch_generator(model)
        timings = generate.last_decode_seconds
        image_id = model.config.image_token_id
    grammar = None
    if args.room_grammar:
        if not args.read_names or args.batch != 1:
            parser.error('--room-grammar requires named, single-page decoding')
        from qwen_room_grammar import RoomGrammar
        grammar = RoomGrammar(processor.tokenizer, args.max_tokens)
    rows = eval_pages(processor,pages,generate,image_id,args.out,args.batch,args.blank,bool(args.old_adapter),args.max_tokens,timings,grammar)
    if args.summary:
        summary = scores(rows,pages)
        write(args.summary,summary)
        print(json.dumps(summary,indent=2),flush=True)


if __name__=='__main__':
    main()
