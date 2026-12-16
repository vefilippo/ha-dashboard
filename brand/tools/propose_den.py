"""PROPOSED mascot pose for Opossum Tana: the opossum in its tana (not approved).

Reuses the approved "waiting" mascot (sat up, tail curled, both eyes open, nothing held) unchanged
and places it in three settings. Writes one HTML fragment.
    python brand/tools/propose_den.py OUT.html
"""
import os
import re
import sys

# Parent-brand mascots vendored into this repo (refreshed by hand from the brand system).
SKILL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'final', 'parent', 'svg')
C = {'plum': '#3B1F3A', 'night': '#1D0F1D', 'cream': '#FBF4E9', 'paper': '#FFFCF7', 'fur': '#8B817A',
     'fur-light': '#9C918A', 'pesca': '#F3B489', 'pesca-text': '#8E4F24', 'surface2-dark': '#2A172A',
     'surface2': '#F3E8DA', 'border': '#E2D3C3'}


def waiting(dark):
    """Inner markup of the approved waiting mascot (viewBox 0 0 760 460), shadow dropped."""
    s = open(os.path.join(SKILL, 'mascot-waiting-on-dark.svg' if dark else 'mascot-waiting.svg'), encoding='utf-8').read()
    inner = re.search(r'<svg[^>]*>(.*)</svg>', s, re.S).group(1)
    inner = re.sub(r'<title>.*?</title>', '', inner)
    return re.sub(r'<ellipse cx="390" cy="428"[^>]*/>', '', inner, count=1)


def mascot(dark, x, y, scale):
    """Place the mascot so its seat (390, 420) lands at (x, y)."""
    return f'<g transform="translate({x} {y}) scale({scale}) translate(-390 -420)">{waiting(dark)}</g>'


def burrow(dark):
    """A: outside the den -- an earth mound with a round, lamp-lit opening; the opossum sits in the doorway."""
    ground = C['surface2-dark'] if dark else C['surface2']
    mound = C['plum'] if dark else C['border']
    hole = C['night'] if dark else C['plum']
    sky = '#140A14' if dark else C['cream']
    return (f'<rect x="0" y="0" width="800" height="520" fill="{sky}"/>'
            f'<path d="M0 470 Q400 440 800 470 V520 H0Z" fill="{ground}"/>'
            f'<path d="M90 472 C110 120 690 120 710 472Z" fill="{mound}"/>'
            f'<clipPath id="hole{int(dark)}"><path d="M235 472 V320 A165 165 0 0 1 565 320 V472Z"/></clipPath>'
            f'<path d="M235 472 V320 A165 165 0 0 1 565 320 V472Z" fill="{hole}"/>'
            f'<g clip-path="url(#hole{int(dark)})"><ellipse cx="400" cy="300" rx="190" ry="170" fill="{C["pesca"]}" '
            f'opacity="{0.30 if dark else 0.18}"/></g>'
            + mascot(dark, 400, 470, 0.5))


def house(dark):
    """B: the house -- a small house with the logo's roofline as the roof; the opossum sits in the open door."""
    bg = C['night'] if dark else C['cream']
    wall = C['plum'] if dark else C['paper']
    door = C['surface2-dark'] if dark else C['surface2']
    return (f'<rect x="0" y="0" width="800" height="520" fill="{bg}"/>'
            f'<rect x="210" y="230" width="380" height="250" rx="18" fill="{wall}"/>'
            f'<polyline points="180,250 400,90 620,250" fill="none" stroke="{C["pesca"] if dark else C["pesca-text"]}" '
            f'stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>'
            f'<path d="M300 480 V330 A100 100 0 0 1 500 330 V480Z" fill="{door}"/>'
            f'<rect x="150" y="478" width="500" height="10" rx="5" fill="{C["fur"]}" opacity="0.5"/>'
            + mascot(dark, 400, 478, 0.5))


def den_inside(dark):
    """C: inside the den -- a round, warm room seen in cross-section, a lamp glowing, the opossum at home."""
    soil = C['plum'] if dark else C['surface2']
    room = C['night'] if dark else C['paper']
    return (f'<rect x="0" y="0" width="800" height="520" fill="{soil}"/>'
            f'<ellipse cx="400" cy="300" rx="330" ry="200" fill="{room}"/>'
            f'<circle cx="610" cy="210" r="46" fill="{C["pesca"]}" opacity="0.35"/>'
            f'<circle cx="610" cy="210" r="18" fill="{C["pesca"]}"/>'
            f'<line x1="610" y1="100" x2="610" y2="192" stroke="{C["fur"]}" stroke-width="6"/>'
            f'<path d="M110 430 Q400 470 690 430" fill="none" stroke="{C["fur"]}" stroke-width="8" stroke-linecap="round" opacity="0.6"/>'
            + mascot(dark, 380, 440, 0.62))


SCENES = [('burrow', 'A', 'The burrow (my pick)', 'Outside the den: an earth mound with a round, lamp-lit opening, the opossum '
           'sitting in the doorway. The truest "tana", and the warm glow is the pesca accent.'),
          ('house', 'B', 'The little house', 'A small house whose roof is the logo\'s roofline, the opossum sitting in the open '
           'door. Ties straight to the mark; reads more "home" than "den".'),
          ('inside', 'C', 'Inside the den', 'A cosy round room seen in cross-section, a lamp glowing, the opossum at home. '
           'Cutest, but busiest at small sizes.')]


def page():
    draw = {'burrow': burrow, 'house': house, 'inside': den_inside}
    o = ['<h2>Opossum Tana: mascot "in its tana" <span style="font-size:.6em;color:#B23A00">PROPOSED</span></h2>',
         '<p class="subtitle">The approved "waiting" opossum, unchanged, placed in its den. For the panel\'s nobody-home '
         'and welcome moments. Light and dark shown; the panel itself will be dark at night.</p><div class="options">']
    for key, letter, title, why in SCENES:
        pics = ''.join(f'<svg viewBox="0 0 800 520" width="340" style="border-radius:16px;display:block">{draw[key](d)}</svg>'
                       for d in (True, False))
        o.append(f'<div class="option" data-choice="{key}" onclick="toggleSelect(this)"><div class="letter">{letter}</div>'
                 f'<div class="content"><h3>{title}</h3><p>{why}</p>'
                 f'<div style="display:flex;gap:16px;margin-top:10px;flex-wrap:wrap">{pics}</div></div></div>')
    o.append('</div>')
    return ''.join(o)


if __name__ == '__main__':
    open(sys.argv[1], 'w', encoding='utf-8').write(page())
