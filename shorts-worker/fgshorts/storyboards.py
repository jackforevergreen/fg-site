"""Outbound-only Studio bridge. Invoke separately from the long-form worker."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

from .studio import Studio


def read(path):
    return json.loads(path.read_text())


def dump(path, data):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False))
    tmp.replace(path)


def board(folder):
    plan = read(folder/'plan.json')
    captions = read(folder/'captions.json')
    audio = read(folder/'job.json')['audio']
    if plan['audio_sha256'] != captions['audio_sha256'] or plan['audio_sha256'] != audio['sha256']:
        raise ValueError('Different recordings detected')
    if plan['duration'] != audio['duration'] or plan['version'] != 1 or captions['version'] != 1:
        raise ValueError('Unsupported plan or duration')
    shots = [dict(start=s['start'], end=s['end'], visual=s['ideal_visual'],
                  framing=s['composition'], motion=s['motion'], narration=s['narration'],
                  kind=s['asset_type']) for s in plan['shots']]
    cues = [dict(start=c['a'], end=c['e'], text=c['t']) for c in captions['captions']]
    return dict(duration=plan['duration'], audioHash=plan['audio_sha256'], shots=shots, captions=cues)


def attach_previews(result, movie):
    """Only for a verified, time-aligned local draft supplied by the editor."""
    duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries',
        'format=duration','-of','csv=p=0',str(movie)]))
    if abs(duration-result['duration']) > 0.05:
        raise ValueError('Draft duration differs from storyboard')
    for shot in result['shots']:
        at=(shot['start']+shot['end'])/2
        frame=subprocess.check_output(['ffmpeg','-nostdin','-v','error','-ss',str(at),'-i',
            str(movie),'-frames:v','1','-an','-vf','scale=180:-2','-q:v','6','-f','image2pipe','-c:v','mjpeg','-'])
        if not frame.startswith(b'\xff\xd8\xff'):
            raise ValueError('Missing draft frame')
        shot['preview']=base64.b64encode(frame).decode()
    if len(json.dumps(result).encode()) >= 650000:
        raise ValueError('Preview data exceeds Studio limit')


def process(client, engine):
    claim = str(uuid.uuid4())
    job = client.post('board-claim', {'claim':claim}, retries=0)['job']
    if not job:
        return False
    ident = str(uuid.UUID(job['id']))
    keys = dict(id=ident,claim=claim)
    name = 'studio-'+ident+'-'+claim
    work = engine/'work/phase3/studio'/ident
    work.mkdir(parents=True,exist_ok=True)
    stage = 'audio transfer'
    try:
        ext = job['ext']
        if ext not in ('mp3','wav','m4a') or not 1 <= job['parts'] <= 8:
            raise ValueError('Unsupported audio')
        voice = work/(claim+'.'+ext)
        with voice.open('xb') as out:
            for i in range(job['parts']):
                chunk = client.post('board-audio',dict(**keys,i=i))['data']
                out.write(base64.b64decode(chunk,validate=True))
        if hashlib.sha256(voice.read_bytes()).hexdigest()!=job['audioHash']:
            raise ValueError('Audio checksum mismatch')
        folder = engine/'work/phase3/jobs'/name
        dump(work/'job-location.json',dict(name=name))
        python = engine/'.venv-planning/bin/python'
        for stage,detail in [('ingest','Checking recording'),('transcribe','Transcribing locally'),
                             ('normalize','Checking word timing'),('captions','Preparing captions'),
                             ('plan','Planning visuals')]:
            client.post('board-update',dict(**keys,progress=detail))
            cmd = [str(python),'-m','prep',stage,name]
            if stage=='ingest':
                cmd.append(str(voice))
            with (work/(claim+'.log')).open('a') as log:
                with subprocess.Popen(cmd,cwd=engine,stdout=log,stderr=log) as child:
                    try:
                        while True:
                            try:
                                if child.wait(timeout=45):
                                    raise RuntimeError(stage)
                                break
                            except subprocess.TimeoutExpired:
                                client.post('board-update',dict(**keys,progress=detail))
                    except BaseException:
                        child.terminate()
                        raise
            if stage=='ingest':
                voice.unlink()
        stage='storyboard delivery'
        result=board(folder)
        dump(work/'v1.json',result)
        client.post('board-update',dict(**keys,progress='Ready for review',board=result))
    except Exception:
        client.post('board-update',dict(**keys,failed=True,progress=f'Failed during {stage}. Check the private Mac log.'))
        raise
    return True


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode',choices=['once','listen','feedback','return'])
    parser.add_argument('id',nargs='?',type=uuid.UUID)
    parser.add_argument('--preview',type=Path,help='Attach frames from a matching local draft on return')
    args=parser.parse_args()
    engine=Path(os.environ['FG_ENGINE_ROOT']).expanduser().resolve()
    url=os.environ['STUDIO_URL'].rstrip('/')
    if not url.startswith('https://'):
        parser.error('Use a trusted HTTPS Studio URL')
    client=Studio(url,os.environ['STUDIO_SHORTS_WORKER_TOKEN'])
    if args.mode in ('feedback','return'):
        if not args.id:
            parser.error('Pass the storyboard UUID')
        ident=str(args.id)
        work=engine/'work/phase3/studio'/ident
        work.mkdir(exist_ok=True,parents=True)
        if args.mode=='feedback':
            job=client.post('board-feedback',dict(id=ident))
            dump(work/'feedback.json',job)
            draft=work/f"revision-{job['version']+1}.json"
            if not draft.exists():
                dump(draft,job['board'])
            print('Review',work/'feedback.json','and edit',draft)
        else:
            v=read(work/'feedback.json')['version']
            revised=read(work/f'revision-{v+1}.json')
            if args.preview:
                attach_previews(revised,args.preview.resolve())
            client.post('board-revise',dict(id=ident,version=v,board=revised))
            print('Returned to storyboard review')
        return
    if args.mode=='once':
        process(client,engine)
        return
    while True:
        try:
            if process(client,engine):
                continue
        except Exception as error:
            print('Storyboard job error:',type(error).__name__,file=sys.stderr)
        time.sleep(30)


if __name__=='__main__':
    main()
