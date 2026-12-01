#!/usr/bin/env python3
"""Rendered contrast audit (#1273, design system pass 1 of epic #1377 Flat).

Token pairs (``npm run design:contrast``) only say what the tokens *could* do.
This scores what is actually on screen: it serves the web build, lets
``contrast-probe.js`` walk ~15 screens in both skins in headless Chromium, and
scores every visible run of text against the real background pixels under it
(read from a second screenshot with all text made transparent).

    npm run design:rendered                 # build:web if needed, all screens
    npm run design:rendered -- --build      # rebuild dist-web first
    npm run design:rendered -- --only code,help --out /tmp/x

Writes to dist-design/rendered/ (git-ignored):
    <screen>-<skin>.png       what people see
    <screen>-<skin>-bg.png    the same with the text removed (the scored pixels)
    <screen>-pair.png         light | dark side by side
    report.json / report.md   every scored run, failures, parity gaps

Thresholds are WCAG 2.x AA: 4.5:1, or 3:1 for large text (>= 24px, or
>= 18.66px at weight 700+). Disabled controls are exempt in WCAG but are
listed anyway, because the Flat principles say not to grey things out.

Measuring only. Needs Node with Playwright and its Chromium (already on the
dev box; this does not install browsers) and Python 3 with Pillow.
Exit status is 0 unless the run itself broke; the numbers are the result.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    sys.exit('rendered-contrast needs Pillow: python3 -m pip install pillow')

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / 'dist-web'


# --- colour maths ---------------------------------------------------------

def parse_css_colour(s: str):
    s = s.strip().lower()
    m = re.match(r'rgba?\(([^)]*)\)', s)
    if m:
        parts = [p for p in re.split(r'[\s,/]+', m.group(1)) if p]
        r, g, b = (float(x) for x in parts[:3])
        a = float(parts[3].rstrip('%')) / (100 if parts[3].endswith('%') else 1) if len(parts) > 3 else 1.0
        return (r, g, b, a)
    m = re.match(r'#([0-9a-f]{6})', s)
    if m:
        h = m.group(1)
        return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 1.0)
    return None


def lum(c):
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2])


def ratio(a, b):
    la, lb = lum(a), lum(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def over(fg, alpha, bg):
    return tuple(fg[i] * alpha + bg[i] * (1 - alpha) for i in range(3))


def hexc(c):
    return '#%02x%02x%02x' % tuple(int(round(v)) for v in c[:3])


def background_of(img: Image.Image, x, y, w, h):
    """Dominant colour under a run of text, plus how uniform the area is.

    Flat surfaces are solid, so the most common pixel is the background. When
    no colour covers half the box (an image, a gradient, a striped mat) the
    run is scored against the worst of the colours that cover >= 10% of it.
    """
    box = img.crop((x, y, x + w, y + h)).convert('RGB')
    if box.width * box.height > 6000:
        box = box.resize((max(1, box.width // 2), max(1, box.height // 2)), Image.NEAREST)
    pixels = box.get_flattened_data() if hasattr(box, 'get_flattened_data') else box.getdata()
    counts = Counter(pixels)
    total = sum(counts.values())
    (top, n), = counts.most_common(1)
    return top, n / total, [c for c, k in counts.most_common(6) if k / total >= 0.10]


# --- server + probe -------------------------------------------------------

def free_port(start=5195):
    for port in range(start, start + 100):
        with socket.socket() as s:
            try:
                s.bind(('127.0.0.1', port))
                return port
            except OSError:
                continue
    raise SystemExit('no free port from %d' % start)


def run_probe(out: Path, only: str | None, build: bool):
    if build or not (DIST / 'index.html').exists():
        print('building the web app (npm run build:web)…', flush=True)
        subprocess.run(['npm', 'run', 'build:web'], cwd=ROOT, check=True)
    port = free_port()
    server = subprocess.Popen(
        [sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1', '--directory', str(DIST)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            with socket.socket() as s:
                if s.connect_ex(('127.0.0.1', port)) == 0:
                    break
            time.sleep(0.1)
        cmd = ['node', str(ROOT / 'scripts/design/contrast-probe.js'), '--url', f'http://127.0.0.1:{port}/', '--out', str(out)]
        if only:
            cmd += ['--only', only]
        subprocess.run(cmd, cwd=ROOT, check=True)
    finally:
        server.terminate()
        server.wait(timeout=5)


# --- scoring --------------------------------------------------------------

def score(out: Path):
    probe = json.loads((out / 'probe.json').read_text())
    rows = []
    screens = []
    for page in probe:
        bg_img = Image.open(out / page['bg'])
        W, H = bg_img.size
        n_fail = 0
        for it in page['items']:
            fg = parse_css_colour(it['color'])
            if not fg:
                continue
            x, y = max(0, it['x']), max(0, it['y'])
            w, h = min(W - x, it['w']), min(H - y, it['h'])
            if w < 2 or h < 4:
                continue
            bg, share, mixed = background_of(bg_img, x, y, w, h)
            alpha = fg[3] * it['opacity']
            # score against the worst significant background colour
            worst = None
            for cand in ([bg] + mixed if share < 0.5 else [bg]):
                ink = over(fg, alpha, cand)
                r = ratio(ink, cand)
                if worst is None or r < worst[0]:
                    worst = (r, cand, ink)
            r, cand, ink = worst
            large = it['fontSize'] >= 24 or (it['fontSize'] >= 18.66 and it['fontWeight'] >= 700)
            need = 3.0 if large else 4.5
            status = 'pass' if r >= need else ('exempt' if it['disabled'] else 'fail')
            if status == 'fail':
                n_fail += 1
            rows.append({
                'screen': page['screen'], 'skin': page['skin'], 'sel': it['sel'], 'text': it['text'],
                'x': x, 'y': y, 'w': w, 'h': h, 'fontSize': it['fontSize'], 'fontWeight': it['fontWeight'],
                'fg': hexc(ink), 'fgCss': it['color'], 'opacity': it['opacity'], 'bg': hexc(cand),
                'uniform': round(share, 2), 'ratio': round(r, 2), 'need': need, 'status': status,
                'placeholder': it.get('placeholder', False),
            })
        screens.append({'screen': page['screen'], 'skin': page['skin'], 'theme': page['theme'], 'error': page['error'],
                        'runs': len([r for r in rows if r['screen'] == page['screen'] and r['skin'] == page['skin']]),
                        'fail': n_fail})
    return rows, screens


def pairs(out: Path, names):
    for name in names:
        a, b = out / f'{name}-light.png', out / f'{name}-dark.png'
        if not (a.exists() and b.exists()):
            continue
        la, lb = Image.open(a), Image.open(b)
        pair = Image.new('RGB', (la.width + lb.width + 8, max(la.height, lb.height)), (128, 128, 128))
        pair.paste(la, (0, 0))
        pair.paste(lb, (la.width + 8, 0))
        pair.save(out / f'{name}-pair.png')


def report(out: Path, rows, screens):
    fails = [r for r in rows if r['status'] == 'fail']
    by = defaultdict(list)
    for r in fails:
        by[(r['sel'], r['skin'])].append(r)
    groups = sorted(by.items(), key=lambda kv: min(x['ratio'] for x in kv[1]))
    # parity: selectors failing in one skin but passing everywhere in the other
    status = defaultdict(lambda: {'light': set(), 'dark': set()})
    for r in rows:
        if r['status'] in ('pass', 'fail'):
            status[r['sel']][r['skin']].add(r['status'])
    one_skin = {'light': [], 'dark': []}
    for sel, st in status.items():
        for skin, other in (('light', 'dark'), ('dark', 'light')):
            if 'fail' in st[skin] and st[other] == {'pass'}:
                one_skin[skin].append(sel)

    lines = ['# Rendered contrast', '',
             f'{len(rows)} runs of text scored on {len({s["screen"] for s in screens})} screens × 2 skins; '
             f'{len(fails)} below AA ({sum(1 for r in rows if r["status"] == "exempt")} more on disabled controls).', '',
             '| Screen | Light runs | Light fails | Dark runs | Dark fails |', '|---|---:|---:|---:|---:|']
    names = []
    for s in screens:
        if s['screen'] not in names:
            names.append(s['screen'])
    for name in names:
        li = next((s for s in screens if s['screen'] == name and s['skin'] == 'light'), None)
        da = next((s for s in screens if s['screen'] == name and s['skin'] == 'dark'), None)
        cell = lambda s, k: '—' if not s else (str(s[k]) + (' ⚠ nav' if s['error'] and k == 'fail' else ''))
        lines.append(f'| {name} | {cell(li, "runs")} | {cell(li, "fail")} | {cell(da, "runs")} | {cell(da, "fail")} |')
    lines += ['', '## Failing elements, worst first', '',
              '| Ratio | Need | Skin | Selector | Ink on background | Screens | Example |', '|---:|---:|---|---|---|---|---|']
    for (sel, skin), rs in groups:
        w = min(rs, key=lambda r: r['ratio'])
        scr = ', '.join(sorted({r['screen'] for r in rs}))
        lines.append(f'| {w["ratio"]:.2f} | {w["need"]} | {skin} | `{sel}` | {w["fg"]} on {w["bg"]} | {scr} | {w["text"][:40].replace("|", "/")} |')
    lines += ['', '## Fails in one skin only (parity gaps)', '',
              f'- Light only ({len(one_skin["light"])}): ' + ', '.join(f'`{s}`' for s in sorted(one_skin['light'])),
              f'- Dark only ({len(one_skin["dark"])}): ' + ', '.join(f'`{s}`' for s in sorted(one_skin['dark'])), '']
    (out / 'report.md').write_text('\n'.join(lines))
    (out / 'report.json').write_text(json.dumps({'screens': screens, 'rows': rows, 'oneSkin': one_skin}, indent=1))
    return lines, groups


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--out', default=str(ROOT / 'dist-design' / 'rendered'))
    ap.add_argument('--only', help='comma-separated screen names')
    ap.add_argument('--build', action='store_true', help='run npm run build:web first')
    ap.add_argument('--score-only', action='store_true', help='re-score an existing probe.json')
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    if not a.score_only:
        run_probe(out, a.only, a.build)
    rows, screens = score(out)
    pairs(out, list(dict.fromkeys(s['screen'] for s in screens)))
    lines, _ = report(out, rows, screens)
    print('\n'.join(lines[:4 + 2 + len({s["screen"] for s in screens})]))
    print(f'\nFull report: {os.path.relpath(out / "report.md", Path.cwd())}')


if __name__ == '__main__':
    main()
