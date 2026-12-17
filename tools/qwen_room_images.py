"""Add reviewed floor-plan images from the existing local developer harvest."""

import argparse
import hashlib
from collections import Counter, defaultdict, deque
from pathlib import Path
from urllib.parse import unquote, urlsplit

from PIL import Image, ImageOps

from qwen_plan_data import ROOT, read, write
from qwen_room_data import WORK, protected
from qwen_room_harvest import HARVEST, deduplicate, jsonl


def project(url):
    parts = urlsplit(url)
    return (parts.hostname or '').removeprefix('www.'),unquote(parts.path).casefold().rstrip('/')


def collect(review):
    gold,dev,held = protected()
    projects = {project(row['page']) for row in jsonl(HARVEST/'manifest.jsonl')
                if row.get('sha256') in gold|dev and row.get('page')}
    owners,origin_projects = defaultdict(set),defaultdict(set)
    for row in jsonl(HARVEST/'images.jsonl'):
        if row.get('sha256') and row.get('site'):
            owners[row['sha256']].add(row['site'].removeprefix('www.'))
            if row.get('page'):
                origin_projects[row['sha256']].add(project(row['page']))
    verified = []
    for item in read(review):
        source = (ROOT/item['file']).resolve()
        sha = source.stem
        site = item['site'].removeprefix('www.')
        if (not source.is_relative_to((HARVEST/'images').resolve()) or owners[sha]!={site} or sha in gold|dev or site in held):
            raise ValueError(f'Image is outside the eligible local harvest: {source}')
        if not origin_projects[sha] or origin_projects[sha]&projects:
            continue
        with source.open('rb') as stream:
            if hashlib.file_digest(stream,'sha256').hexdigest()!=sha:
                raise ValueError(f'Image hash does not match the harvest manifest: {source}')
        id = sha[:16]+'-image'
        path = WORK/'images'/f'{id}.png'
        with Image.open(source) as original:
            rgba = ImageOps.exif_transpose(original).convert('RGBA')
            image = Image.new('RGB',rgba.size,'white')
            image.paste(rgba,mask=rgba.getchannel('A'))
        scale = 1200/max(image.size)
        width,height = (round(d*scale) for d in image.size)
        if min(width,height)<320:
            continue
        path.parent.mkdir(parents=True,exist_ok=True)
        image.resize((width,height),Image.Resampling.LANCZOS).save(path)
        verified.append(dict(id=id,sha=sha,page=1,site=site,split='train',source='harvested-plan-image',
                             path=source.relative_to(ROOT).as_posix(),png=path.relative_to(ROOT).as_posix(),
                             width=width,height=height,labels=[]))
    return verified


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--review',type=Path,default=WORK/'reviewed-plan-images.json')
    args = parser.parse_args()
    pdf_queue = WORK/'queue-pdf-only.json'
    queue_path = WORK/'queue.json'
    if not pdf_queue.is_file():
        write(pdf_queue,read(queue_path))
    queue = read(pdf_queue)
    supplement = collect(args.review)
    kept,_ = deduplicate([p for p in queue if p['split']=='train']+supplement)
    unique = {p['id'] for p in kept if p['source']=='harvested-plan-image'}
    additions = deque(p for p in supplement if p['id'] in unique)
    summary = read(WORK/'harvest-report.json')
    by_source = Counter(p['source'] for p in queue if p['split']=='train')
    by_source['harvested-plan-image'] = len(additions)
    summary.update(reviewedPlanImages=len(supplement),candidatePagesBySource=dict(by_source),
                   trainTeacherQueue=sum(by_source.values()))
    print(f'{len(additions)} distinct local plan images from {len(supplement)} reviewed and eligible',flush=True)
    summary['candidatesBySite'] = Counter(p['site'] for p in list(additions)+queue if p['split']=='train')
    combined = []
    for index,p in enumerate(queue):
        if additions and index%3==0:
            combined.append(additions.popleft())
        combined.append(p)
    write(queue_path,combined+list(additions))
    write(WORK/'harvest-report.json',summary)


if __name__=='__main__':
    main()
