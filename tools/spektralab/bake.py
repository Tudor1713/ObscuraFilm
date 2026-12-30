"""Tone calibration and LUTs for every film.   python -I tools/spektralab/bake.py [stock ...]

A stored photo is already a finished picture: a camera's contrast curve is baked into its sRGB values. Printed
straight through a film and its paper it gets a second, much steeper one (about gamma 2.3 round mid grey), and
SpektraLab's auto exposure pulls every picture to the same grey, so nights turn into days and white towns into
slate. So each film is calibrated here instead:

  1. render a neutral wedge and read T, the film + paper's own characteristic curve (exposure -> print);
  2. decide the grey scale the film should have on screen, D (contrast and black level per stock, STYLE);
  3. solve the exposure for each of the 256 picture levels, P = T^-1(D): "pre" in tone.json.

lab.js exposes a photo through P at a fixed exposure and scales the paper's white up to the screen's ("white",
"black"); hue, saturation, crossover, grain and halation stay the spectral engine's own. The LUTs are the same
chain on a 33^3 grid, so the preview and the print agree.
"""
import json, os, struct, subprocess, sys, tempfile, zlib
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
ENG = os.environ.get('SPEKTRALAB_DIR') or os.path.join(ROOT, 'build', 'runtime', 'spektralab')
LUTS = os.path.join(ROOT, 'app', 'luts')
PAIRS = [r for r in json.load(open(os.path.join(LUTS, 'bake-report.json'), encoding='utf8')) if 'error' not in r]
N, HEAD = 33, 3          # LUT size; stops of headroom kept above 1.0 in the 16-bit exposure files

# contrast at mid grey, and how much of the paper's own black is kept (1 = as deep / as milky as the print)
STYLE = {
    'kodak_portra_160': (1.05, .8), 'kodak_portra_400': (1.08, .8), 'kodak_portra_800': (1.12, .8),
    'kodak_portra_800_push1': (1.22, .7), 'kodak_portra_800_push2': (1.33, .6), 'kodak_gold_200': (1.14, .8),
    'kodak_ultramax_400': (1.2, .7), 'kodak_ektar_100': (1.24, .6), 'fujifilm_c200': (1.13, .8),
    'fujifilm_pro_400h': (1.02, .9), 'fujifilm_xtra_400': (1.2, .7), 'kodak_ektachrome_100': (1.2, 1),
    'kodak_kodachrome_64': (1.3, 1), 'fujifilm_provia_100f': (1.18, 1), 'fujifilm_velvia_100': (1.32, 1),
    'cinestill_800t': (1.1, 1), 'kodak_vision3_50d': (1.06, 1), 'kodak_vision3_250d': (1.06, 1),
    'kodak_vision3_200t': (1.06, 1), 'kodak_vision3_500t': (1.04, 1), 'kodak_verita_200d': (1.08, 1),
    'kodak_tri_x_400': (1.28, .6), 'kodak_tmax_100': (1.14, .5), 'ilford_hp5_plus_400': (1.12, .7),
    'fujifilm_neopan_acros_100_ii': (1.2, .5),
}
PIVOT = 118 / 255        # mid grey stays where it is
WHITE, PAPER = .972, .985   # picture white on screen; the paper's bare white sits just above it


def dec(c): return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
def enc(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def png16(path, a):      # the engine reads 16-bit PNGs as linear light
    h, w, _ = a.shape
    b, row = np.clip(a * 65535 + .5, 0, 65535).astype('>u2').tobytes(), w * 6
    raw = b''.join(b'\0' + b[i * row:(i + 1) * row] for i in range(h))
    ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 16, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw, 1)) + ch(b'IEND', b''))


GEO = dict(crop=dict(x=0, y=0, width=1, height=1), angle=0, quarterTurns=0, flipH=False, flipV=False, aspect='free', intendedSize=None, lockedRatio=None)
Z, C = dict(hue=0, saturation=0, luminance=0), dict(points=[[0, 0], [1, 1]])
ADJ = dict(enabled=False, temperature=0, tint=0, exposure=0, contrast=0, brightness=0, saturation=0, highlights=0, shadows=0, blackPoint=0, whitePoint=0,
           curves=dict(rgb=C, luma=C, red=C, green=C, blue=C), colorBalance=dict(master=Z, shadows=Z, midtones=Z, highlights=Z), vignette=dict(amount=0, midpoint=50))


class Host:
    def __init__(self):
        res = os.path.join(ENG, 'engine') if os.path.exists(os.path.join(ENG, 'engine')) else os.path.join(ENG, 'host', 'engine')
        self.p = subprocess.Popen([os.path.join(ENG, 'spektralab-host.exe'), '--resources', res], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, creationflags=0x08000000)
        self.n = 0
        self.call('hello')

    def call(self, method, params=None):
        self.n += 1
        j = json.dumps(dict(id=self.n, method=method, params=params or {})).encode()
        self.p.stdin.write(struct.pack('<II', len(j), 0) + j)
        self.p.stdin.flush()
        while True:
            h, n = struct.unpack('<II', self.p.stdout.read(8))
            q, payload = json.loads(self.p.stdout.read(h)), self.p.stdout.read(n) if n else b''
            if q.get('id') != self.n: continue
            if q.get('ok') is False: raise RuntimeError(json.dumps(q['error'])[:400])
            return q.get('result'), payload

    def render(self, path, p, size):
        sid = self.call('open', dict(path=path.replace('\\', '/'), params=p))[0]['session']
        try:
            r, px = self.call('render_view', dict(session=sid, params=p, adjustments=ADJ, geometry=GEO, source_geometry=GEO, tier='preview',
                                                  display='srgb', long_edge=size, generation=1, format='rgba16'))
        finally:
            self.call('close', dict(session=sid))
        im = r['image']
        return np.frombuffer(px, '<u2').reshape(im['height'], im['width'], 4)[..., :3] / 65535


def flat(pr, ev):        # the film and paper alone: no grain, halation or glare, no lens blur
    p = dict(film_stock=pr['id'], print_stock=pr['print'], scan_film=bool(pr.get('scan')), auto_exposure=False, exposure_baseline_ev=ev,
             film_format_mm=200, lens_blur_um=0, grain_active=False, grain_sublayers_active=False, halation_active=False, glare_active=False,
             input_color_space='sRGB', input_cctf_decoding=True)
    if pr['print'] == 'ilford_multigrade_iv_rc': p.update(c_filter_neutral=0, m_filter_neutral=0, y_filter_neutral=68)
    return p


def patches(host, tmp, cols, pr, ev):      # exposures (n, 3), 1.0 = 2^-HEAD of full scale -> prints (n, 3) in linear light
    P, side = 12, int(np.ceil(np.sqrt(len(cols))))
    a = np.concatenate([cols, np.repeat(cols[-1:], side * side - len(cols), 0)]).reshape(side, side, 3)
    png16(tmp, a.repeat(P, 0).repeat(P, 1) / 2 ** HEAD)
    r = host.render(tmp, flat(pr, ev + HEAD), side * P)
    return dec(r.reshape(side, P, side, P, 3)[:, 4:8, :, 4:8].mean(axis=(1, 3)).reshape(-1, 3)[:len(cols)])


LUMA = np.array([.2126, .7152, .0722])


def bake(pr):
    host, tmp = Host(), os.path.join(tempfile.gettempdir(), f"anhe-{pr['id']}.png")
    g, keep = STYLE[pr['id']]
    x = 2.0 ** np.linspace(-11, HEAD, 400)
    T = patches(host, tmp, np.repeat(x[:, None], 3, 1), pr, pr['ev'])
    white, black = T[-1], T[0]
    white = .3 * (white @ LUMA) + .7 * white          # keep a trace of the paper's own tint
    lo, hi = black * (1 - keep), white / dec(np.array(PAPER))
    post = lambda l: np.clip((l - lo) / (hi - lo), 0, 1)
    tone = np.maximum.accumulate(post(T) @ LUMA)
    v = np.arange(256) / 255
    s = np.where(v < PIVOT, PIVOT * (v / PIVOT) ** g, 1 - (1 - PIVOT) * ((1 - v) / (1 - PIVOT)) ** g)
    bk = float(enc(tone[0])) + .004
    D = dec(bk + (WHITE - bk) * s)
    pre = 2 ** np.interp(D, tone, np.log2(x))
    # the 33 LUT levels fall between picture levels, so P is read at 33 / 255 steps
    lv = np.interp(np.arange(N) / (N - 1) * 255, np.arange(256), pre)
    b, gg, r = np.meshgrid(lv, lv, lv, indexing='ij')
    lut = enc(post(patches(host, tmp, np.stack([r, gg, b], -1).reshape(-1, 3), pr, pr['ev'])).reshape(N, N, N, 3))   # [b][g][r]
    strip = (np.clip(lut, 0, 1) * 255 + .5).astype(np.uint8).transpose(1, 0, 2, 3).reshape(N, N * N, 3)       # y = g, x = b*N + r
    Image.fromarray(strip, 'RGB').save(os.path.join(LUTS, pr['id'] + '.png'), optimize=True)
    host.p.kill()
    os.remove(tmp)
    grey = lut[np.arange(N), np.arange(N), np.arange(N)] * 255
    print(f"{pr['id']:32s} g {g:.2f}  black {grey[0].round(0)}  mid {grey[15].round(0)}  white {grey[-1].round(0)}  P {pre[0]:.4f}..{pre[118]:.3f}..{pre[-1]:.2f}", flush=True)
    return pr['id'], dict(ev=pr['ev'], pre=[round(float(q), 5) for q in pre], lo=[round(float(q), 5) for q in lo], hi=[round(float(q), 5) for q in hi])


if __name__ == '__main__':
    from concurrent.futures import ThreadPoolExecutor
    want = sys.argv[1:]
    path = os.path.join(LUTS, 'tone.json')
    films = json.load(open(path, encoding='utf8'))['films'] if os.path.exists(path) else {}
    with ThreadPoolExecutor(4) as ex:
        films.update(dict(ex.map(bake, [p for p in PAIRS if not want or p['id'] in want])))
    with open(path, 'w', encoding='utf8', newline='\n') as f:
        f.write('{"head": %d, "films": {\n' % HEAD + ',\n'.join(f' {json.dumps(k)}: {json.dumps(films[k])}' for k in sorted(films)) + '\n}}\n')
