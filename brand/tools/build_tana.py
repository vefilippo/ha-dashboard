"""Builds brand/final: the Opossum Tana product identity (APPROVED 2026-12-14) (this app's own brand build).

    python brand/tools/build_tana.py              # SVGs + web rasters
    python brand/tools/build_tana.py --no-raster  # SVGs only

Marks and lettering come from the shared Opossum drawing code (svgs.py, final_svgs.py, copied from
the Opossum Split brand build, which stays the reference); this script keeps only Tana's files.
PNG exports are drawn on a canvas in a local headless browser (Edge or Chrome); nothing is sent
anywhere. The build stops if a Tana colour pair drops below its WCAG minimum.
"""
import base64, html, json, os, re, struct, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(os.path.dirname(HERE), 'final')
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import palettes as pal
import final_data as F
import final_svgs as S

BROWSERS = [r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', r'C:\Program Files\Google\Chrome\Application\chrome.exe',
            '/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
# (foreground, background, use, minimum)
PAIRS = [('pesca', 'plum', 'accent vs plum', 3.0), ('pesca-text', 'cream', 'text-safe shade vs cream', 4.5),
         ('plum', 'pesca', 'label on accent', 4.5), ('pesca-text', 'paper', 'Tana roofline on paper face', 3.0),
         ('pesca-text', 'cream', 'Tana roofline on cream face', 3.0), ('pesca', 'night', 'accent on night', 3.0)]


def write(rel, data):
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'wb' if isinstance(data, bytes) else 'w', **({} if isinstance(data, bytes) else {'encoding': 'utf-8', 'newline': '\n'})) as f:
        f.write(data)


def find_browser():
    return next((b for b in BROWSERS if os.path.exists(b)), None)


def png_size(data):
    return struct.unpack('>II', data[16:24])


def ico(pngs):
    out = struct.pack('<HHH', 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    for size, data in pngs:
        out += struct.pack('<BBBBHHII', size % 256, size % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return out + b''.join(d for _, d in pngs)


def run_browser(browser, args, url, timeout=120):
    with tempfile.TemporaryDirectory() as prof:
        cmd = [browser, '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1',
               f'--user-data-dir={prof}'] + args + [url]
        return subprocess.run(cmd, capture_output=True, timeout=timeout)


def rasterise(browser, jobs):
    payload = json.dumps([{'n': n, 's': s, 'w': w, 'h': h, 'b': b} for n, s, w, h, b in jobs])
    page = ("<!DOCTYPE html><meta charset='utf-8'><pre id='out'>PENDING</pre><script>\n(async () => {\n  const jobs = " + payload + ";\n"
            "  const res = {};\n  for (const j of jobs) {\n    const img = new Image();\n"
            "    img.src = URL.createObjectURL(new Blob([j.s], {type: 'image/svg+xml'}));\n    await img.decode();\n"
            "    const c = document.createElement('canvas'); c.width = j.w; c.height = j.h;\n    const x = c.getContext('2d');\n"
            "    if (j.b) { x.fillStyle = j.b; x.fillRect(0, 0, j.w, j.h); }\n    x.imageSmoothingQuality = 'high';\n    x.drawImage(img, 0, 0, j.w, j.h);\n"
            "    res[j.n] = c.toDataURL('image/png').split(',')[1];\n  }\n  document.getElementById('out').textContent = 'DONE' + JSON.stringify(res);\n"
            "})().catch(err => { document.getElementById('out').textContent = 'ERR ' + err; });\n</script>")
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, 'raster.html')
        with open(p, 'w', encoding='utf-8') as f:
            f.write(page)
        r = run_browser(browser, ['--virtual-time-budget=20000', '--dump-dom'], 'file:///' + p.replace('\\', '/'))
    m = re.search(r'<pre id="out">DONE(.*?)</pre>', r.stdout.decode('utf-8', 'replace'), re.S)
    if not m:
        raise RuntimeError('raster failed: ' + r.stdout.decode('utf-8', 'replace')[:300])
    return {k: base64.b64decode(v) for k, v in json.loads(html.unescape(m.group(1))).items()}


def main():
    B = F.BRAND
    bad = []
    for fg, bg, use, need in PAIRS:
        ratio = pal.contrast(B[fg], B[bg])
        print(f'  {use:32} {B[fg]} on {B[bg]}  {ratio:.2f}:1 (min {need})')
        if ratio < need:
            bad.append(use)
    if bad:
        sys.exit('CONTRAST FAIL: ' + ', '.join(bad))
    files, ex = S.build(B)
    for rel, text in files.items():
        if rel.startswith('tana/'):
            write(rel, text)
    write('exports/web/favicon.svg', files['tana/svg/tana-favicon.svg'])
    write('exports/web/logo.svg', files['tana/svg/tana-mark.svg'])
    write('exports/web/logo-on-dark.svg', files['tana/svg/tana-mark-on-dark.svg'])
    if '--no-raster' in sys.argv:
        return
    browser = find_browser()
    if not browser:
        sys.exit('No Edge/Chrome found for the raster exports.')
    t, plum = ex['tana'], B['plum']
    jobs = [('web/favicon-16.png', t['tile_round_small'], 16, 16, None), ('web/favicon-32.png', t['tile_round_small'], 32, 32, None),
            ('web/favicon-48.png', t['tile_round_small'], 48, 48, None), ('web/apple-touch-icon.png', t['tile'], 180, 180, plum),
            ('web/icon-192.png', t['tile_round'], 192, 192, None), ('web/icon-512.png', t['tile_round'], 512, 512, None),
            ('web/icon-maskable-192.png', t['maskable'], 192, 192, plum), ('web/icon-maskable-512.png', t['maskable'], 512, 512, plum)]
    pngs = rasterise(browser, jobs)
    for name, _, w, h, _ in jobs:
        assert png_size(pngs[name]) == (w, h), (name, png_size(pngs[name]))
        write('exports/' + name, pngs[name])
    write('exports/web/favicon.ico', ico([(s, pngs[f'web/favicon-{s}.png']) for s in (16, 32, 48)]))
    print('built', ROOT)


if __name__ == '__main__':
    main()
