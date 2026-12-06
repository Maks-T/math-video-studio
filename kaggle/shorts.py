"""Render the interactive algebra challenges as individual vertical videos."""
import argparse
import base64
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess as sp
import tempfile
import wave
import zipfile
from array import array

from playwright.sync_api import sync_playwright
from run_kaggle import start_static_server, WORK_ROOT, AUDIO_EXTS, probe_audio_duration

ROOT = Path(__file__).resolve().parents[1]
FPS = 30


def cues(path, seconds):
    rate = 48000
    samples = array('h', [0]) * (seconds * rate)
    notes = [(0, 392), (.16, 587), (3, 440), (4, 440), (5, 440),
             (6.25, 523), (6.42, 659), (10, 659), (10.16, 784),
             (10.32, 988), (12.5, 784), (12.72, 1047)]
    for start, hz in notes:
        for n in range(rate):
            t = n / rate
            env = min(1, t * 80) * math.exp(-t * (15 if hz == 440 else 6))
            samples[round(start * rate) + n] += int(4200 * env * math.sin(math.tau * hz * t))
    with wave.open(str(path), 'wb') as out:
        out.setparams((1, 2, rate, 0, 'NONE', ''))
        out.writeframes(samples.tobytes())


def render(page, index, seconds, sound, voice, dest):
    args = ['ffmpeg','-loglevel','error','-y','-f','image2pipe','-framerate',str(FPS),
            '-vcodec','mjpeg','-i','pipe:0','-i',str(sound)]
    if voice:
        if probe_audio_duration(voice) > seconds:
            raise ValueError(f'{voice} длиннее {seconds} с. Сократите запись.')
        args += ['-i',str(voice),'-filter_complex',
                 '[1:a]volume=0.42[fx];[2:a][fx]amix=inputs=2:normalize=0,alimiter=limit=0.94[a]',
                 '-map','0:v','-map','[a]']
    tmp = dest.with_suffix('.partial.mp4')
    args += ['-c:v','libx264','-threads','4','-preset','veryfast','-crf','17',
             '-pix_fmt','yuv420p','-c:a','aac','-b:a','160k','-t',str(seconds),
             '-movflags','+faststart',str(tmp)]
    with sp.Popen(args, stdin=sp.PIPE) as proc:
        for frame in range(seconds * FPS):
            data = page.evaluate("""([i,t])=>{
                shorts.draw(i,t);
                return document.querySelector('canvas').toDataURL('image/jpeg',.97).split(',')[1]
            }""", [index, frame / FPS])
            proc.stdin.write(base64.b64decode(data))
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError(f'FFmpeg failed for {dest}')
    tmp.replace(dest)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--lessons',default='all',help='all или 1,3,7')
    parser.add_argument('--voices',type=Path,default=Path('/kaggle/input'))
    parser.add_argument('--output',type=Path,default=WORK_ROOT/'shorts')
    args = parser.parse_args()
    out = args.output
    out.mkdir(parents=True,exist_ok=True)
    dist = ROOT/'render-dist'
    key = hashlib.sha256(Path(__file__).read_bytes())
    for file in sorted(dist.rglob('*')):
        if file.is_file():
            key.update(file.read_bytes())
    server,url = start_static_server(dist)
    files = []
    try:
        with sync_playwright() as pw, tempfile.TemporaryDirectory() as folder:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            page = browser.new_page()
            page.goto(url.split('?')[0]+'?shorts')
            page.wait_for_function('!!window.shorts')
            page.evaluate("""async ()=>{
                await Promise.all([600,800].map(w=>document.fonts.load(w+' 64px Manrope','АяAx2−²')));
                await document.fonts.ready
            }""")
            episodes,seconds = page.evaluate('[shorts.episodes,shorts.duration]')
            selected = range(1,len(episodes)+1) if args.lessons=='all' else sorted(set(map(int,args.lessons.split(','))))
            if not all(1<=i<=len(episodes) for i in selected):
                raise ValueError('Нет такого урока')
            sound = Path(folder)/'tones.wav'
            cues(sound,seconds)
            for i in selected:
                name = f'short-{i:02}'
                voices = [p for p in args.voices.rglob(name+'.*') if p.suffix.lower() in AUDIO_EXTS]
                if len(voices)>1:
                    raise ValueError(f'Несколько записей {name}: {voices}')
                voice = next(iter(voices),None)
                digest = key.copy()
                if voice:
                    digest.update(voice.read_bytes())
                dest = out/(name+'.mp4')
                stamp = dest.with_suffix('.sha256')
                print(name,voice or 'без диктора',flush=True)
                if not (dest.exists() and stamp.exists() and stamp.read_text()==digest.hexdigest()):
                    render(page,i-1,seconds,sound,voice,dest)
                    stamp.write_text(digest.hexdigest())
                hook,q,wrong,correct,hint,line,why,answer = episodes[i-1]
                script = dest.with_suffix('.txt')
                script.write_text(f'{hook} {q} = ? Выбери А или Б. #алгебра #7класс\n\n'
                                  f'0–6 с   {hook} Выбери ответ.\n6–10 с   {hint}. {line}\n'
                                  f'10–16 с   {why}. Ответ {["А","Б"][correct]} — {answer}.\n',encoding='utf8')
                files.extend([dest,script])
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    archive = out.parent/'algebra-shorts.zip'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_STORED) as z:
        for file in files:
            z.write(file,file.name)
    print(archive)


if __name__ == '__main__':
    main()
