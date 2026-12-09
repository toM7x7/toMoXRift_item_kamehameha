# v8 sound candidates for the volley (2026-12-09, user: "the sound is cheap").
#   python scripts/make-sfx-v8.py            -> output/sfx-cand/B and output/sfx-cand/C (audition, gitignored)
#   python scripts/make-sfx-v8.py --set B --public   -> the chosen set into public/ (what the item plays)
# Chosen 2026-12-09: B, without the bell (user: "no scale, the heavy and thick one"). The bell (se-chime) and the far
# landing (se-impact) are only made for the audition.
#
# Why v5 sounded cheap (measured, docs/sfx.md §5):
#   - the shot is a laser's head cut to 0.16 s (a click), the just is mostly hiss (centroid 9 kHz)
#   - consecutive justs pitched the WHOLE shot up to 19 semitones (x3): the thump became a squeak
#   - one sample every time, mono and dry (no room, no width)
# v8 builds each shot from layers (punch / body / crack / air) with 3 variations, keeps the body at its own pitch and
# puts the climbing scale on a separate bell (se-chime). Stereo; the room is added at play time (src/audio).
# B = deep and heavy ("don / bo"), C = sharp and crackling ("bashu / bachi").
import argparse
from pathlib import Path
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT.parent / 'ki-charge-orb' / 'public'
SR = 48000


def load(name):
    d, sr = sf.read(SRC / name, dtype='float64')
    assert sr == SR, (name, sr)
    return d if d.ndim == 1 else d.mean(1)


def T(sec): return np.arange(int(sec * SR)) / SR


def env(t, att, tau, hold=0.):
    a = np.clip(t / max(att, 1e-4), 0, 1)
    return a * np.where(t < att + hold, 1, np.exp(-(t - att - hold) / tau))


def bp(x, lo, hi, order=2): return sosfilt(butter(order, [lo, hi], 'bandpass', fs=SR, output='sos'), x)
def lp(x, hz, order=2): return sosfilt(butter(order, hz, 'lowpass', fs=SR, output='sos'), x)
def hp(x, hz, order=2): return sosfilt(butter(order, hz, 'highpass', fs=SR, output='sos'), x)


def sweep_bp(x, f0, f1, tau, q=1.4, blocks=64):
    """Band-pass whose centre glides from f0 to f1 (exponentially, time constant tau): the 'whoomp' of the body."""
    n = len(x); out = np.zeros(n); step = n // blocks + 1
    for i in range(0, n, step):
        t = i / SR; f = f1 + (f0 - f1) * np.exp(-t / tau)
        lo, hi = f / (1 + .5 / q), min(f * (1 + .5 / q), SR / 2 - 100)
        seg = bp(x[max(0, i - 2048):i + step], lo, hi)
        out[i:i + step] = seg[-len(out[i:i + step]):]
    return out


def sat(x, drive): return np.tanh(x * drive) / np.tanh(drive)


def pad(x, n): return np.pad(x, (0, max(0, n - len(x))))[:n]


def st(l, r=None):
    r = l if r is None else r
    n = max(len(l), len(r)); return np.stack([pad(l, n), pad(r, n)], 1)


def mix(*parts):
    """parts: (stereo or mono signal, offset s, gain dB)."""
    n = max(int(o * SR) + len(s) for s, o, _ in parts); out = np.zeros((n, 2))
    for s, o, g in parts:
        s = s if s.ndim == 2 else st(s); i = int(o * SR)
        out[i:i + len(s)] += s * 10 ** (g / 20)
    return out


def fade_out(x, sec):
    n = int(sec * SR); x = x.copy(); x[-n:] *= (np.linspace(1, 0, n) ** 2)[:, None]; return x


def trim_tail(x, db=-60):
    a = np.abs(x).max(1); idx = np.where(a > a.max() * 10 ** (db / 20))[0]
    return x[:idx[-1] + int(.02 * SR)] if len(idx) else x


fire, boom, crackle = load('se-fire.mp3'), load('se-fire-boom.mp3'), load('se-full-loop.ogg')


def punch(t, f0, f1, ftau, tau, drive=2.2):
    """A sine kick gliding f0 -> f1, saturated so small speakers hear it as a 'don'."""
    f = f1 + (f0 - f1) * np.exp(-t / ftau); ph = 2 * np.pi * np.cumsum(f) / SR
    return sat(np.sin(ph) * env(t, .0015, tau), drive)


def air(rng, t, lo, hi, att, tau, width=1.):
    """Decorrelated left / right rush (the width)."""
    e = env(t, att, tau)
    l, r = bp(rng.standard_normal(len(t)), lo, hi) * e, bp(rng.standard_normal(len(t)), lo, hi) * e
    m = (l + r) / 2; return st(m + (l - m) * width, m + (r - m) * width)


def shot(kind, seed, just=False):
    rng = np.random.default_rng(seed); t = T(.62); v = rng.uniform(-1, 1, 4)
    if kind == 'B':  # deep and heavy
        p = punch(t, 165 + 15 * v[0], 52, .03, .085 + .01 * v[1], 2.6)
        body = sat(sweep_bp(rng.standard_normal(len(t)), 1500 + 200 * v[2], 300, .06, 1.2) * env(t, .002, .075) * 3.2, 1.5)
        crack = hp(rng.standard_normal(len(t)), 2200) * env(t, .0007, .007)
        tex = lp(pad(fire[:int(.3 * SR)], len(t)), 3500) * env(t, .002, .06)
        a = air(rng, t, 250, 1100, .012, .16 + .02 * v[3], 1.)
        parts = [(st(p), 0, -1), (st(body), 0, -4), (st(crack), 0, -12 + (5 if just else 0)), (st(tex), 0, -15), (a, .006, -7)]
        if just:  # a timed hit: a firmer, brighter snap and a fuller rush
            snap = bp(rng.standard_normal(len(t)), 2500, 7000) * env(t, .001, .02)
            parts += [(st(snap), 0, -11), (air(rng, t, 600, 2600, .008, .12), .004, -15)]
    else:  # C: sharp and crackling
        p = punch(t, 120 + 10 * v[0], 55, .02, .055 + .008 * v[1], 2.0)
        body = sweep_bp(rng.standard_normal(len(t)), 3200 + 300 * v[2], 900, .045, 1.6) * env(t, .001, .05) * 3
        crack = hp(rng.standard_normal(len(t)), 1800) * env(t, .0006, .012)
        off = int((.30 + .12 * (v[3] + 1) / 2) * SR)
        el = hp(pad(crackle[off:off + int(.3 * SR)], len(t)), 1200) * env(t, .002, .045)
        tex = pad(fire[:int(.3 * SR)], len(t)) * env(t, .001, .045)
        a = air(rng, t, 700, 3000, .006, .1, 1.)
        parts = [(st(p), 0, -3), (st(sat(body, 1.6)), 0, -3), (st(crack), 0, -9 + (4 if just else 0)), (st(el), .004, -9), (st(tex), 0, -12), (a, .004, -8)]
        if just:
            parts += [(st(hp(rng.standard_normal(len(t)), 4000) * env(t, .001, .03)), 0, -14), (st(el), .03, -14)]
    return fade_out(trim_tail(mix(*parts)), .06)


def chime(kind):
    """The reward bell for a chain of justs (pitched along the scale at play time, the body is not)."""
    t = T(.9); f0 = 784.
    rng = np.random.default_rng(7)
    parts = [(1, 1, .32), (2.0, .45, .18), (3.01, .25, .1), (4.18, .14, .06)] if kind == 'B' else [(1, 1, .22), (2.76, .5, .12), (5.4, .22, .05), (8.9, .1, .03)]
    l = np.zeros(len(t)); r = np.zeros(len(t))
    for k, (m, a, tau) in enumerate(parts):
        vib = 1 + .002 * np.sin(2 * np.pi * 5.5 * t + k)
        ph = 2 * np.pi * np.cumsum(f0 * m * vib) / SR
        l += a * np.sin(ph) * env(t, .002, tau); r += a * np.sin(ph * 1.0007 + .3) * env(t, .002, tau)
    sp = hp(rng.standard_normal(len(t)), 6000) * env(t, .001, .05) * .25
    return fade_out(trim_tail(st(l + sp, r + sp)), .1)


def finish(kind):
    rng = np.random.default_rng(31); t = T(2.6)
    p = punch(t, 120, 34, .09, .45, 3.0)
    roar = air(rng, t, 120, 2600 if kind == 'B' else 4200, .02, .55, 1.)
    roar2 = air(rng, t, 60, 400, .04, .8, .6)
    crack = hp(rng.standard_normal(len(t)), 1500) * env(t, .001, .02)
    tex = pad(fire[:int(1.0 * SR)], len(t)) * env(t, .002, .5)
    bm = pad(boom[int(.1 * SR):], len(t)) * env(t, .005, .9)
    parts = [(st(p), 0, -7), (roar, .005, -2), (roar2, .01, -5), (st(crack), 0, -8), (st(tex), 0, -12 if kind == 'B' else -8), (st(bm), 0, -3)]
    if kind == 'C':
        el = hp(pad(crackle[int(.2 * SR):int(1.6 * SR)], len(t)), 1500) * env(t, .01, .5)
        parts.append((st(el), .02, -8))
    return fade_out(trim_tail(mix(*parts)), .5)


def clash(kind, seed):
    rng = np.random.default_rng(seed); t = T(.7)
    p = punch(t, 140, 45, .03, .1, 2.6)
    burst = sat(bp(rng.standard_normal(len(t)), 400, 5000) * env(t, .001, .05) * 3, 1.4)
    off = int((.3 + .1 * rng.uniform()) * SR)
    el = hp(pad(crackle[off:off + int(.4 * SR)], len(t)), 1500) * env(t, .002, .09)
    debris = air(rng, t, 300, 2000, .01, .22)
    parts = [(st(p), 0, -2), (st(burst), 0, -4 if kind == 'C' else -6), (st(el), 0, -6 if kind == 'C' else -10), (debris, .01, -6)]
    return fade_out(trim_tail(mix(*parts)), .08)


def impact(seed):
    """Far landing 'don' (option: v8 plays it only if chosen; the landing itself is still off)."""
    rng = np.random.default_rng(seed); t = T(1.)
    p = punch(t, 95, 38, .05, .16, 2.0)
    dust = air(rng, t, 120, 900, .015, .32, .8)
    return fade_out(trim_tail(mix((st(p), 0, -1), (dust, .01, -5))), .2)


def save(path, x, peak_db=-1.):
    x = x / max(1e-9, np.abs(x).max()) * 10 ** (peak_db / 20)
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(path, x, SR, format='MP3')
    return f'{path.name} {len(x) / SR:.2f}s {path.stat().st_size // 1024}KB'


def build(kind, out, shipped=False):
    rep = []
    for i in range(3):
        rep.append(save(out / f'se-shot-{i + 1}.mp3', shot(kind, 100 + i)))
        rep.append(save(out / f'se-just-{i + 1}.mp3', shot(kind, 200 + i, just=True)))
        rep.append(save(out / f'se-clash-{i + 1}.mp3', clash(kind, 300 + i)))
    rep.append(save(out / 'se-finish.mp3', finish(kind)))
    if not shipped:
        rep.append(save(out / 'se-chime.mp3', chime(kind)))
        for i in range(2): rep.append(save(out / f'se-impact-{i + 1}.mp3', impact(400 + i)))
    print(kind, ' / '.join(rep))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--set'); ap.add_argument('--public', action='store_true'); a = ap.parse_args()
    if a.public: build(a.set or 'B', ROOT / 'public', True)
    else:
        for k in (a.set,) if a.set else ('B', 'C'): build(k, ROOT / 'output' / 'sfx-cand' / k)
