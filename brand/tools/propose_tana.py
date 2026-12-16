"""PROPOSED identity options for Opossum Tana (opossum.tana) -- not approved.

Writes one HTML fragment comparing three face changes and three accents.
    python brand/tools/propose_tana.py OUT.html
"""
import sys

from final_svgs import BOX, EARS, EYES, HEAD, HEART, face, lockup, placed, tile, uid
from svgs import svg

B = {'plum': '#3B1F3A', 'night': '#1D0F1D', 'cream': '#FBF4E9', 'paper': '#FFFCF7', 'nose-pink': '#E8738F',
     'blush': '#F6B3C3', 'rose': '#B0355A', 'fur': '#8B817A', 'fur-light': '#9C918A'}

ACCENTS = {  # name: (accent, text-safe shade) -- computed: >=3:1 vs plum, >=4.5:1 on cream, dE>25 from taken colours
    'pesca':    ('#F3B489', '#8E4F24', 'warm lamp light by the door'),
    'caramello': ('#C98E5E', '#8A5321', 'wood and earth of the den'),
    'orchidea': ('#C97BD6', '#8A3A96', 'dusk violet'),
}


def shape(kind, color, small=False):
    """The one change inside the face field, on the forehead between the heart's notch and the eyes."""
    if kind == 'arch':      # the den entrance: a doorway with a round top
        x0, x1, base, r = (452, 572, 532, 60) if small else (464, 560, 530, 48)
        spring = base - r
        return (f'<path d="M{x0} {base}V{spring}A{r} {r} 0 0 1 {x1} {spring}V{base}Z" fill="{color}"/>')
    if kind == 'key':       # a keyhole
        if small:
            return (f'<circle cx="512" cy="462" r="36" fill="{color}"/>'
                    f'<path d="M494 470H530L548 532H476Z" fill="{color}"/>')
        return (f'<circle cx="512" cy="462" r="28" fill="{color}"/>'
                f'<path d="M498 470H526L540 530H484Z" fill="{color}"/>')
    if kind == 'roof':      # a roofline chevron
        pts, w = ('448,512 512,452 576,512', 56) if small else ('448,508 512,450 576,508', 34)
        return (f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="{w}" '
                f'stroke-linecap="round" stroke-linejoin="round"/>')
    raise ValueError(kind)


def tana_face(c, kind, small=False):
    return face(c, small=small) + shape(kind, c['tana'], small)


def tana_mono(color, kind, small=False):
    m = uid('k')
    er = 48 if small else 40
    o = [f'<mask id="{m}" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">']
    o += [f'<circle cx="{ex}" cy="{ey}" r="128" fill="#fff"/>' for ex, ey in EARS]
    o.append(f'<path d="{HEAD}" fill="#fff"/><path d="{HEART}" fill="#000"/>')
    o += [f'<circle cx="{ex}" cy="{ey}" r="{er}" fill="#fff"/>' for ex, ey in EYES]
    o.append(shape(kind, '#fff', small))
    o.append('<ellipse cx="512" cy="840" rx="60" ry="48" fill="#fff"/></mask>')
    o.append(f'<rect width="1024" height="1024" fill="{color}" mask="url(#{m})"/>')
    return ''.join(o)


def builds(text_safe):
    light = dict(hood=B['fur'], face=B['paper'], ear=B['plum'], ear_inner=B['nose-pink'], eye=B['night'],
                 nose=B['nose-pink'], tana=text_safe)
    dark = dict(hood=B['fur-light'], face=B['cream'], ear=B['nose-pink'], ear_inner=B['rose'], eye=B['night'],
                nose=B['nose-pink'], tana=text_safe)
    return light, dark


MARKS = [('arch', 'A', 'Den doorway', 'A round-topped doorway on the forehead: the entrance of the tana. '
          'Says "home" and "the door you walk through", and ties straight to the name.'),
         ('key', 'B', 'Keyhole', 'A keyhole on the forehead. Clear "door / lock" idea; reads a bit '
          'security-ish and is harder to see small.'),
         ('roof', 'C', 'Roofline', 'A roof chevron on the forehead. Instantly "house", but generic: '
          'every smart-home app uses a roof.')]


def page():
    acc, txt, _ = ACCENTS['pesca']
    light, dark = builds(txt)
    o = ['<h2>Opossum Tana: identity options <span style="font-size:.6em;color:#B23A00">PROPOSED</span></h2>',
         '<p class="subtitle">Same head, one change in the face, plum tile. Pick a face change (A/B/C), then an accent below.</p>',
         '<div class="options">']
    for kind, letter, title, why in MARKS:
        tile_svg = svg((0, 0, 1024, 1024), tile(B['plum'], tana_face(dark, kind), radius=224), 150, 150)
        cream_svg = svg(BOX, tana_face(light, kind), 150, 135)
        mono_svg = svg(BOX, tana_mono(B['plum'], kind), 110, 99)
        fav = svg((0, 0, 1024, 1024), tile(B['plum'], tana_face(dark, kind, small=True), 0.92, radius=224), 32, 32)
        fav16 = svg((0, 0, 1024, 1024), tile(B['plum'], tana_face(dark, kind, small=True), 0.92, radius=224), 16, 16)
        rec = ' <b>(my pick)</b>' if kind == 'arch' else ''
        o.append(f'<div class="option" data-choice="{kind}" onclick="toggleSelect(this)"><div class="letter">{letter}</div>'
                 f'<div class="content"><h3>{title}{rec}</h3><p>{why}</p>'
                 f'<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-top:10px">'
                 f'{tile_svg}<div style="background:#FBF4E9;padding:8px;border-radius:16px">{cream_svg}</div>'
                 f'<div style="background:#FBF4E9;padding:8px;border-radius:16px">{mono_svg}</div>'
                 f'<div style="display:flex;flex-direction:column;gap:6px;align-items:center">{fav}{fav16}'
                 f'<span style="font-size:11px;color:#888">32 / 16 px</span></div></div></div></div>')
    o.append('</div><h2 style="margin-top:34px">Accent</h2>'
             '<p class="subtitle">Shown with mark A. Each passes 3:1 against plum and has a text-safe shade at 4.5:1+ on cream; '
             'all are clearly different (&Delta;E&gt;25) from Split pink, Tally mustard and the money green/orange.</p>'
             '<div class="options">')
    contrast = {'pesca': ('8.11', '5.83'), 'caramello': ('5.21', '5.75'), 'orchidea': ('5.05', '6.15')}
    for name, (a, t, mood) in ACCENTS.items():
        l, d = builds(t)
        lk_l = lockup(tana_face(l, 'arch'), [('opossum', B['plum']), ('.tana', t)])
        lk_d = lockup(tana_face(d, 'arch'), [('opossum', B['cream']), ('.tana', a)])
        rec = ' <b>(my pick)</b>' if name == 'pesca' else ''
        cp, cc = contrast[name]
        o.append(f'<div class="option" data-choice="accent-{name}" onclick="toggleSelect(this)"><div class="letter">&#9679;</div>'
                 f'<div class="content"><h3>{name.capitalize()} {a}{rec}</h3><p>{mood}. Text-safe {t}. '
                 f'Contrast vs plum {cp}:1, text-safe on cream {cc}:1.</p>'
                 f'<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:8px">'
                 f'<span style="width:56px;height:56px;border-radius:14px;background:{a};display:inline-block"></span>'
                 f'<span style="width:56px;height:56px;border-radius:14px;background:{t};display:inline-block"></span>'
                 f'<div style="background:#FBF4E9;padding:14px 18px;border-radius:14px;width:320px">{lk_l.replace("<svg ", "<svg style=\"width:100%;height:auto;display:block\" ", 1)}</div>'
                 f'<div style="background:#3B1F3A;padding:14px 18px;border-radius:14px;width:320px">{lk_d.replace("<svg ", "<svg style=\"width:100%;height:auto;display:block\" ", 1)}</div>'
                 f'</div></div></div>')
    o.append('</div>')
    return ''.join(o)


if __name__ == '__main__':
    open(sys.argv[1], 'w', encoding='utf-8').write(page())
