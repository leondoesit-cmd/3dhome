"""Check exported browser metadata, measured package sizes, and nine-language parity."""
from qwen_plan_data import ROOT, read, write
from qwen_room_data import NAMED_PROMPT


def verify(runs, full, tag, folders):
    compact = full.with_name(full.name+'-9lang')
    report = {}
    for folder in (full,compact):
        assert read(folder/'config.json')['room_reader']==dict(prompt=NAMED_PROMPT,names=True)
        files = list((folder/'onnx').glob('*'))
        expected = {stem+'.onnx'+suffix for stem in ('decoder_model_merged_q4f16','embed_tokens_q4f16',
                                                    'vision_encoder_q4f16') for suffix in ('','_data')}
        assert {f.name for f in files} == expected
        report[folder.name] = dict(onnxBytes=sum(p.stat().st_size for p in files),
                packageBytes=sum(p.stat().st_size for p in folder.rglob('*') if p.is_file()))
    remap = read(compact/'retained-token-ids.json')
    for name,folder in folders:
        original = read(folder/f'results-{tag}-q4f16.json')
        small = read(folder/f'results-{tag}-9lang.json')
        pages = read(folder/'pages.json')
        identical = dict(answer=0,rooms=0,remappedTokens=0)
        for page,a,b in zip(pages,original,small,strict=True):
            assert page['id']==a['id']==b['id']
            identical['answer'] += a['answer'] == b['answer']
            identical['rooms'] += a['rooms'] == b['rooms']
            identical['remappedTokens'] += a['tokenIds'] == [remap[t] for t in b['tokenIds']]
        report[name] = dict(pages=len(pages),identical=identical)
    write(runs/'browser-verification.json',report)
    print(report)
    return report


def main():
    verify(ROOT/'models/qwen-plan-runs/round6', ROOT/'models/qwen-plan-q4f16-r6', 'r6',
           [('gold15',ROOT/'bench/out/vlm_cmp'),('holdout',ROOT/'bench/out/round6/holdout')])


if __name__ == '__main__':
    main()
