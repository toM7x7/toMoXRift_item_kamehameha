# Builds the volley's recorded sound files (ready, tier, tier-max, break, grab, hum; public/se-*.mp3 / .ogg) from the charge orb's CC0 recordings
# (items/ki-charge-orb/public, sources and licences in that item's docs/sfx.md §7; ours in docs/sfx.md).
#   python scripts/make-sfx.py
# Every file: mono 48 kHz, no leading silence, peak -1 dBFS (the balance is set by the gains in src/audio/volley-audio.ts).
from pathlib import Path
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT.parent / 'ki-charge-orb' / 'public'
OUT = ROOT / 'public'
SR = 48000


def load(name):
    d, sr = sf.read(SRC / name, dtype='float64')
    assert sr == SR, (name, sr)
    return d if d.ndim == 1 else d.mean(1)


def cut(d, a, b):
    return d[int(a * SR):int(b * SR)].copy()


def fade(d, fin=.003, fout=.05):
    n = len(d)
    i, o = int(fin * SR), int(fout * SR)
    if i: d[:i] *= np.linspace(0, 1, i)
    if o: d[n - o:] *= np.linspace(1, 0, o) ** 2
    return d


def decay(d, hold, tau):
    """Keep the first `hold` seconds, then fall off exponentially (time constant tau): a punchy one-shot."""
    t = np.arange(len(d)) / SR
    return d * np.where(t < hold, 1, np.exp(-(t - hold) / tau))


def mix(*parts):
    """parts: (signal, offset s, gain dB)."""
    n = max(int(o * SR) + len(s) for s, o, _ in parts)
    out = np.zeros(n)
    for s, o, g in parts:
        i = int(o * SR)
        out[i:i + len(s)] += s * 10 ** (g / 20)
    return out


def highpass(d, hz):
    # One-pole high-pass (enough to keep the low thump from booming on small speakers).
    a = np.exp(-2 * np.pi * hz / SR)
    y = np.zeros_like(d)
    prev_x = prev_y = 0.
    for i, x in enumerate(d):
        prev_y = a * (prev_y + x - prev_x); prev_x = x; y[i] = prev_y
    return y


def save(name, d, fmt='MP3'):
    d = d / max(1e-9, np.abs(d).max()) * 10 ** (-1 / 20)
    path = OUT / name
    if fmt == 'OGG': sf.write(path, d, SR, format='OGG', subtype='VORBIS')
    else: sf.write(path, d, SR, format='MP3')
    print(f'{name}: {len(d) / SR:.2f} s, {path.stat().st_size // 1024} KB')


fire, boom, grab, stage2, stage3 = load('se-fire.mp3'), load('se-fire-boom.mp3'), load('se-grab.mp3'), load('se-stage2.mp3'), load('se-stage3.mp3')
crackle, hum, beat, fizzle = load('se-full-loop.ogg'), load('se-orb-hum.ogg'), load('se-heartbeat.mp3'), load('se-fizzle.mp3')

# shot / just / clash / finish: since v8 made by scripts/make-sfx-v8.py (layered stereo, set B).
# ready: a 90 ms crackle (the hand is charged again), not a beep.
save('se-ready.mp3', fade(decay(cut(crackle, .30, .42), .015, .03), .002, .04))
# tier up: level 2-3 the stage-2 swell (short), the top level the stage-3 burst.
save('se-tier.mp3', fade(cut(stage2, 0, .6), .002, .25))
save('se-tier-max.mp3', fade(cut(stage3, 0, 1.1), .002, .4))
# break: the chain was cut by an early shot. The charge orb's fizzle, its head only (a short "pshh").
save('se-break.mp3', fade(cut(fizzle, .25, .70), .003, .22))
# grab and the resting / held hum: reused as they are (the hum already loops).
save('se-grab.mp3', grab.copy())
save('se-hum.ogg', hum.copy(), 'OGG')
