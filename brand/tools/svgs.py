"""Hand-drawn SVG geometry for the three Opossum brand directions.

Everything here is plain shapes and paths typed by hand; no tracing, no fonts.
The lettering is a monoline construction (circles, stems, arcs), so the wordmarks
carry no font-licence dependency.
"""
import math

_uid = [0]
def uid(prefix='m'):
    _uid[0] += 1
    return f'{prefix}{_uid[0]}'

def svg(viewbox, body, w=None, h=None, title=None):
    x, y, vw, vh = viewbox
    w = w or vw
    h = h or vh
    t = f'<title>{title}</title>' if title else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {vw} {vh}" '
            f'width="{w}" height="{h}" role="img">{t}{body}</svg>\n')

# ---------------------------------------------------------------- lettering
def _s(cx, top, r, rx_k=0.62):
    rx, ry = r * rx_k, r * 0.5
    c1y, c2y = top + ry, top + 3 * ry
    a = math.radians(32)
    x1, y1 = cx + rx * math.cos(a), c1y - ry * math.sin(a)
    x3, y3 = cx - rx * math.cos(a), c2y + ry * math.sin(a)
    return (f'M{x1:.1f} {y1:.1f}A{rx:.1f} {ry:.1f} 0 1 0 {cx:.1f} {top + 2 * ry:.1f}'
            f'A{rx:.1f} {ry:.1f} 0 1 1 {x3:.1f} {y3:.1f}')

def lettering(word, r, w, gap, color, upper=False, cap='round', s_k=0.62, ascpad=0):
    """Monoline lettering. r = half x-height (or half cap height), w = stroke width.
    Returns (svg_group, width, descender)."""
    x = w / 2
    base = 2 * r + w / 2 + ascpad
    top = w / 2 + ascpad
    asc = r * 0.95
    d = []
    desc = 0
    for ch in word:
        if ch in 'oO':
            d.append(f'M{x:.1f} {top + r:.1f}a{r} {r} 0 1 0 {2 * r} 0a{r} {r} 0 1 0 {-2 * r} 0Z')
            adv = 2 * r
        elif ch == 'p':
            desc = r * 1.05
            d.append(f'M{x:.1f} {top:.1f}V{base + desc:.1f}')
            d.append(f'M{x:.1f} {top + r:.1f}a{r} {r} 0 1 0 {2 * r} 0a{r} {r} 0 1 0 {-2 * r} 0Z')
            adv = 2 * r
        elif ch == 'P':
            rb = r * 0.52
            b = r * 1.35
            d.append(f'M{x:.1f} {base:.1f}V{top:.1f}H{x + b - rb:.1f}'
                     f'A{rb:.1f} {rb:.1f} 0 0 1 {x + b - rb:.1f} {top + 2 * rb:.1f}H{x:.1f}')
            adv = b
        elif ch in 'sS':
            k = s_k
            d.append(_s(x + r * k, top, r, k))
            adv = 2 * r * k
        elif ch == 'u':
            ru = r * 0.86
            d.append(f'M{x:.1f} {top:.1f}V{base - ru:.1f}A{ru:.1f} {ru:.1f} 0 0 0 {x + 2 * ru:.1f} {base - ru:.1f}'
                     f'M{x + 2 * ru:.1f} {top:.1f}V{base:.1f}')
            adv = 2 * ru
        elif ch == 'a':  # bowl like the o, closed by a right stem from top to base
            d.append(f'M{x:.1f} {top + r:.1f}a{r} {r} 0 1 0 {2 * r} 0a{r} {r} 0 1 0 {-2 * r} 0Z')
            d.append(f'M{x + 2 * r:.1f} {top:.1f}V{base:.1f}')
            adv = 2 * r
        elif ch == 'y':  # the u, its right stem running down to a descender hook
            ru = r * 0.86
            desc = r * 1.05
            h = ru * 0.6
            d.append(f'M{x:.1f} {top:.1f}V{base - ru:.1f}A{ru:.1f} {ru:.1f} 0 0 0 {x + 2 * ru:.1f} {base - ru:.1f}'
                     f'M{x + 2 * ru:.1f} {top:.1f}V{base + desc - h:.1f}'
                     f'A{h:.1f} {h:.1f} 0 0 1 {x + 2 * ru - 2 * h:.1f} {base + desc - h:.1f}')
            adv = 2 * ru
        elif ch == 'U':
            ru = r * 0.82
            d.append(f'M{x:.1f} {top:.1f}V{base - ru:.1f}A{ru:.1f} {ru:.1f} 0 0 0 {x + 2 * ru:.1f} {base - ru:.1f}V{top:.1f}')
            adv = 2 * ru
        elif ch == 'm':
            a = r * 0.74
            d.append(f'M{x:.1f} {top:.1f}V{base:.1f}')
            d.append(f'M{x:.1f} {top + a:.1f}A{a:.1f} {a:.1f} 0 0 1 {x + 2 * a:.1f} {top + a:.1f}V{base:.1f}')
            d.append(f'M{x + 2 * a:.1f} {top + a:.1f}A{a:.1f} {a:.1f} 0 0 1 {x + 4 * a:.1f} {top + a:.1f}V{base:.1f}')
            adv = 4 * a
        elif ch == 'n':  # the m with a single arch (added for opossum.tana)
            a = r * 0.86
            d.append(f'M{x:.1f} {top:.1f}V{base:.1f}')
            d.append(f'M{x:.1f} {top + a:.1f}A{a:.1f} {a:.1f} 0 0 1 {x + 2 * a:.1f} {top + a:.1f}V{base:.1f}')
            adv = 2 * a
        elif ch == 'M':
            m = r * 1.0
            d.append(f'M{x:.1f} {base:.1f}V{top:.1f}L{x + m:.1f} {base - r * 0.55:.1f}L{x + 2 * m:.1f} {top:.1f}V{base:.1f}')
            adv = 2 * m
        elif ch == 'A':
            d.append(f'M{x:.1f} {base:.1f}L{x + r:.1f} {top:.1f}L{x + 2 * r:.1f} {base:.1f}'
                     f'M{x + 0.36 * r:.1f} {base - 0.72 * r:.1f}H{x + 1.64 * r:.1f}')
            adv = 2 * r
        elif ch == 'L':
            d.append(f'M{x:.1f} {top:.1f}V{base:.1f}H{x + 1.15 * r:.1f}')
            adv = 1.15 * r
        elif ch == 'D':
            d.append(f'M{x:.1f} {top:.1f}H{x + 0.6 * r:.1f}A{r} {r} 0 0 1 {x + 0.6 * r:.1f} {base:.1f}H{x:.1f}Z')
            adv = 1.6 * r
        elif ch == 'T':
            d.append(f'M{x:.1f} {top:.1f}H{x + 1.6 * r:.1f}M{x + 0.8 * r:.1f} {top:.1f}V{base:.1f}')
            adv = 1.6 * r
        elif ch == 'E':
            d.append(f'M{x + 1.15 * r:.1f} {top:.1f}H{x:.1f}V{base:.1f}H{x + 1.15 * r:.1f}M{x:.1f} {top + r:.1f}H{x + 0.95 * r:.1f}')
            adv = 1.15 * r
        elif ch == '.':
            d.append(f'M{x:.1f} {base:.1f}h0.01')
            adv = 0
        elif ch == 'l':
            d.append(f'M{x:.1f} {top - asc:.1f}V{base:.1f}')
            adv = 0
        elif ch == 'i':
            d.append(f'M{x:.1f} {top:.1f}V{base:.1f}M{x:.1f} {top - asc * 0.8:.1f}h0.01')
            adv = 0
        elif ch == 't':
            q = r * 0.45
            d.append(f'M{x + q:.1f} {top - asc * 0.62:.1f}V{base - q:.1f}A{q:.1f} {q:.1f} 0 0 0 {x + 2 * q:.1f} {base:.1f}'
                     f'M{x:.1f} {top:.1f}H{x + 2.3 * q:.1f}')
            adv = 2.3 * q
        else:
            adv = r
        x += adv + gap + w
    width = x - gap - w / 2
    join = 'round'
    g = (f'<path d="{"".join(d)}" fill="none" stroke="{color}" stroke-width="{w}" '
         f'stroke-linecap="{cap}" stroke-linejoin="{join}"/>')
    return g, width, desc

# ---------------------------------------------------------------- shared face geometry (1024 box)
HEAD = 'M512 240C720 240 850 360 850 520C850 660 700 790 512 880C324 790 174 660 174 520C174 360 304 240 512 240Z'
HEART = 'M512 420C560 330 720 320 770 440C815 560 660 740 512 850C364 740 209 560 254 440C304 320 464 330 512 420Z'
EARS = ((250, 300), (774, 300))
EYES = ((410, 545), (614, 545))

def face_colour(hood, face, ear, ear_inner, eye, nose, simple=False, eyes='open'):
    """Direction A character face. Layer order: ears, hood, heart face, eyes, nose."""
    o = []
    for ex, ey in EARS:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="128" fill="{ear}"/>')
        if not simple:
            o.append(f'<circle cx="{ex}" cy="{ey}" r="70" fill="{ear_inner}"/>')
    o.append(f'<path d="{HEAD}" fill="{hood}"/>')
    o.append(f'<path d="{HEART}" fill="{face}"/>')
    er = 46 if simple else 38
    if eyes == 'open':
        for ex, ey in EYES:
            o.append(f'<circle cx="{ex}" cy="{ey}" r="{er}" fill="{eye}"/>')
            if not simple:
                o.append(f'<circle cx="{ex - 12}" cy="{ey - 14}" r="11" fill="{face}"/>')
    else:  # one eye shut, one peeking: it is only pretending
        ex, ey = EYES[0]
        o.append(f'<path d="M{ex - 40} {ey - 6}Q{ex} {ey + 34} {ex + 40} {ey - 6}" fill="none" stroke="{eye}" stroke-width="22" stroke-linecap="round"/>')
        ex, ey = EYES[1]
        o.append(f'<circle cx="{ex}" cy="{ey}" r="34" fill="{eye}"/>')
        o.append(f'<path d="M{ex - 52} {ey - 44}h104" stroke="{eye}" stroke-width="22" stroke-linecap="round"/>')
    nr = (62, 48) if simple else (54, 42)
    o.append(f'<ellipse cx="512" cy="840" rx="{nr[0]}" ry="{nr[1]}" fill="{nose}"/>')
    return ''.join(o)

def face_split(hood, left, right, seam, ear, ear_inner, eye, nose, simple=False):
    """Heart face divided down the middle: the mark itself says "split"."""
    c = uid('c')
    o = []
    for ex, ey in EARS:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="128" fill="{ear}"/>')
        if not simple:
            o.append(f'<circle cx="{ex}" cy="{ey}" r="70" fill="{ear_inner}"/>')
    o.append(f'<path d="{HEAD}" fill="{hood}"/>')
    sw = 34 if simple else 26
    o.append(f'<clipPath id="{c}"><path d="{HEART}"/></clipPath><g clip-path="url(#{c})">'
             f'<rect x="150" y="200" width="{362 - sw / 2}" height="700" fill="{left}"/>'
             f'<rect x="{512 + sw / 2}" y="200" width="400" height="700" fill="{right}"/>'
             f'<rect x="{512 - sw / 2}" y="200" width="{sw}" height="700" fill="{seam}"/></g>')
    er = 46 if simple else 38
    for ex, ey in EYES:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="{er}" fill="{eye}"/>')
    o.append(f'<ellipse cx="512" cy="840" rx="{62 if simple else 54}" ry="{48 if simple else 42}" fill="{nose}"/>')
    return ''.join(o)

def face_silhouette(color, simple=False):
    """One-colour version: ears + hood filled, heart face knocked out, eyes and nose put back."""
    m = uid('k')
    er = 48 if simple else 40
    o = [f'<mask id="{m}" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">']
    for ex, ey in EARS:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="128" fill="#fff"/>')
    o.append(f'<path d="{HEAD}" fill="#fff"/><path d="{HEART}" fill="#000"/>')
    for ex, ey in EYES:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="{er}" fill="#fff"/>')
    o.append('<ellipse cx="512" cy="840" rx="60" ry="46" fill="#fff"/></mask>')
    o.append(f'<rect width="1024" height="1024" fill="{color}" mask="url(#{m})"/>')
    return ''.join(o)

def stamp(ink, paper, nose, simple=False, ring=True):
    """Direction B: the heart-face mark used as a rubber stamp. Two inks at most."""
    o = []
    if ring:
        o.append(f'<circle cx="512" cy="556" r="470" fill="none" stroke="{ink}" stroke-width="20" stroke-dasharray="4 30" stroke-linecap="round"/>')
        o.append(f'<circle cx="512" cy="556" r="430" fill="none" stroke="{ink}" stroke-width="12"/>')
    o.append(f'<g transform="translate(512 566) scale(0.84) translate(-512 -560)">{face_colour(ink, paper, ink, ink, ink, nose, simple=True)}</g>')
    return ''.join(o)

# ---------------------------------------------------------------- direction C: the carry (profile, 1024 box)
JOEYS = ((270, 462), (400, 406), (532, 404))

def carry_head(body, face, eye, nose, closed=False, simple=False):
    o = [f'<circle cx="688" cy="414" r="{82 if simple else 78}" fill="{body}"/>']
    if face and not simple:
        o.append(f'<circle cx="688" cy="414" r="38" fill="{face}"/>')
    o.append(f'<circle cx="736" cy="562" r="146" fill="{body}"/>')
    o.append(f'<path d="M806 462L926 602L770 682Z" fill="{body}" stroke="{body}" stroke-width="56" stroke-linejoin="round"/>')
    if face:
        o.append(f'<path d="M800 452C868 466 916 540 952 598C958 630 936 650 908 654C856 688 800 704 756 700C708 648 716 508 800 452Z" fill="{face}"/>')
    if closed:
        o.append(f'<path d="M794 548q28 30 56 0" fill="none" stroke="{eye}" stroke-width="15" stroke-linecap="round"/>')
    else:
        o.append(f'<circle cx="822" cy="552" r="{30 if simple else 24}" fill="{eye}"/>')
    if nose:
        o.append(f'<circle cx="934" cy="612" r="{32 if simple else 28}" fill="{nose}"/>')
    return ''.join(o)

def joey(jx, jy, r, body, face, eye, simple=False):
    o = []
    if not simple:
        o.append(f'<circle cx="{jx - r * 0.68:.0f}" cy="{jy - r * 0.74:.0f}" r="{r * 0.38:.0f}" fill="{body}"/>'
                 f'<circle cx="{jx + r * 0.68:.0f}" cy="{jy - r * 0.74:.0f}" r="{r * 0.38:.0f}" fill="{body}"/>')
    o.append(f'<circle cx="{jx}" cy="{jy}" r="{r}" fill="{body}"/>')
    if face:
        o.append(f'<circle cx="{jx}" cy="{jy + r * 0.06:.0f}" r="{r * 0.74:.0f}" fill="{face}"/>')
    if not simple:
        o.append(f'<circle cx="{jx - r * 0.3:.0f}" cy="{jy:.0f}" r="{r * 0.13:.0f}" fill="{eye}"/>'
                 f'<circle cx="{jx + r * 0.3:.0f}" cy="{jy:.0f}" r="{r * 0.13:.0f}" fill="{eye}"/>')
    return ''.join(o)

def carry(body, face, eye, nose, simple=False):
    """face=None gives the flat one-colour build (eye = knock-out colour)."""
    o = [f'<path d="M222 606C128 596 88 500 150 448C202 406 268 454 238 502C222 526 190 518 188 496" fill="none" '
         f'stroke="{body}" stroke-width="{60 if simple else 46}" stroke-linecap="round"/>']
    for jx, jy in JOEYS:
        o.append(joey(jx, jy, 76 if simple else 64, body, face, eye if face else eye, simple=simple))
    o.append(f'<rect x="318" y="700" width="88" height="140" rx="44" fill="{body}"/>')
    o.append(f'<rect x="548" y="700" width="88" height="140" rx="44" fill="{body}"/>')
    o.append(f'<ellipse cx="460" cy="612" rx="268" ry="176" fill="{body}"/>')
    o.append(carry_head(body, face, eye, nose, simple=simple))
    return ''.join(o)

def carry_silhouette(color, simple=False):
    m = uid('k')
    inner = carry('#fff', None, '#000', None, simple=simple)
    return (f'<mask id="{m}" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">{inner}</mask>'
            f'<rect width="1024" height="1024" fill="{color}" mask="url(#{m})"/>')

# ---------------------------------------------------------------- playing-dead poses (1200 x 720)
def _dead_body(fur, belly, paw, head, shadow, stroke=None, tail=None):
    st = f' stroke="{stroke}" stroke-width="16"' if stroke else ''
    o = []
    if shadow:
        o.append(shadow)
    o.append(f'<path d="M900 500C1020 505 1085 440 1062 372C1044 318 972 322 968 368C966 398 1000 406 1012 384" fill="none" '
             f'stroke="{tail or stroke or fur}" stroke-width="{16 if stroke else 34}" stroke-linecap="round"/>')
    for x, rot in ((520, -14), (594, -4), (736, 6), (810, 16)):
        o.append(f'<g transform="rotate({rot} {x} 400)"><rect x="{x - 24}" y="262" width="48" height="150" rx="24" fill="{fur}"{st}/>')
        if paw:
            o.append(f'<circle cx="{x}" cy="268" r="25" fill="{paw}"/>')
        o.append('</g>')
    o.append(f'<ellipse cx="660" cy="474" rx="286" ry="122" fill="{fur}"{st}/>')
    if belly:
        o.append(f'<ellipse cx="672" cy="432" rx="200" ry="60" fill="{belly}"/>')
    o.append(f'<g transform="translate(300 446) rotate(96) scale(0.41) translate(-512 -560)">{head}</g>')
    return ''.join(o)

def dead_dusk(fur, belly, face, ear, ear_inner, eye, nose, shadow):
    head = face_colour(fur, face, ear, ear_inner, eye, nose, eyes='peek')
    return _dead_body(fur, belly, nose, head, f'<ellipse cx="630" cy="604" rx="430" ry="26" fill="{shadow}"/>')

def sit_waiting(fur, belly, face, ear, ear_inner, eye, nose, shadow):
    """Sat up on its haunches, tail curled at its side, head tilted, both eyes open: waiting for the first expense.
    Empty states only; offline stays "playing dead". viewBox (0 0 760 460)."""
    o = [f'<ellipse cx="390" cy="428" rx="230" ry="18" fill="{shadow}"/>']
    o.append(f'<path d="M470 400C560 410 600 360 584 318C570 282 524 288 524 322C524 344 550 350 560 334" fill="none" '
             f'stroke="{fur}" stroke-width="30" stroke-linecap="round"/>')
    for x in (290, 490):
        o.append(f'<ellipse cx="{x}" cy="412" rx="58" ry="22" fill="{fur}"/>')
    o.append(f'<ellipse cx="390" cy="318" rx="140" ry="108" fill="{fur}"/>')
    o.append(f'<ellipse cx="390" cy="336" rx="84" ry="72" fill="{belly}"/>')
    for x in (352, 428):
        o.append(f'<rect x="{x - 22}" y="314" width="44" height="104" rx="22" fill="{fur}"/><circle cx="{x}" cy="414" r="22" fill="{nose}"/>')
    head = face_colour(fur, face, ear, ear_inner, eye, nose)
    o.append(f'<g transform="translate(390 168) rotate(-10) scale(0.4) translate(-512 -560)">{head}</g>')
    return ''.join(o)

def dead_line(ink, paper, nose, marker, tail=None):
    head = face_colour(ink, paper, ink, ink, ink, nose, simple=True, eyes='peek')
    return _dead_body(paper, None, None, head, f'<path d="M150 566L1070 540L1076 626L156 644Z" fill="{marker}"/>', stroke=ink, tail=tail)

def dead_carry(body, face, eye, nose, shadow):
    """Mother flat on her back, joeys sitting on her belly, wide awake."""
    o = [f'<ellipse cx="620" cy="612" rx="430" ry="26" fill="{shadow}"/>']
    o.append(f'<path d="M890 520C1010 525 1070 462 1050 398C1034 348 968 350 962 394C958 422 990 430 1002 410" fill="none" stroke="{body}" stroke-width="36" stroke-linecap="round"/>')
    for x, rot in ((520, -20), (830, 22)):
        o.append(f'<g transform="rotate({rot} {x} 450)"><rect x="{x - 32}" y="290" width="64" height="170" rx="32" fill="{body}"/></g>')
    o.append(f'<ellipse cx="660" cy="496" rx="280" ry="116" fill="{body}"/>')
    o.append(f'<g transform="translate(318 492) rotate(-80) scale(0.8) translate(-736 -562)">{carry_head(body, face, eye, nose, closed=True)}</g>')
    for jx, jy in ((576, 366), (676, 348), (776, 368)):
        o.append(joey(jx, jy, 46, body, face, eye))
    return ''.join(o)

# ---------------------------------------------------------------- file sets
def build_dusk(P):
    plum, pink, cream, fur = P['plum'], P['nose-pink'], P['cream'], P['fur-grey']
    night = '#1D0F1D'
    out = {}
    face_on_plum = face_colour('#9C918A', cream, pink, '#B0355A', night, pink)
    face_on_cream = face_colour(fur, '#FFFCF7', plum, pink, night, pink)
    out['icon-1024.svg'] = svg((0, 0, 1024, 1024),
        f'<rect width="1024" height="1024" fill="{plum}"/>'
        f'<g transform="translate(512 540) scale(0.86) translate(-512 -560)">{face_on_plum}</g>', title='Opossum app icon')
    out['favicon-32.svg'] = svg((0, 0, 32, 32),
        f'<rect width="32" height="32" rx="7" fill="{plum}"/>'
        f'<g transform="translate(16 16.4) scale(0.0288) translate(-512 -560)">{face_colour("#9C918A", cream, pink, pink, night, pink, simple=True)}</g>',
        title='Opossum favicon')
    out['silhouette.svg'] = svg((120, 150, 784, 784), face_silhouette(plum), 512, 512, title='Opossum one-colour mark')
    out['silhouette-32.svg'] = svg((120, 150, 784, 784), face_silhouette(plum, simple=True), 32, 32, title='Opossum one-colour mark, small')
    for name, ink, facegrp in (('wordmark.svg', plum, face_on_cream), ('wordmark-on-dark.svg', cream, face_on_plum)):
        g, w, desc = lettering('opossum', 60, 34, 16, ink)
        mark = f'<g transform="translate(0 4) scale(0.215) translate(-120 -160)">{facegrp}</g>'
        body = mark + f'<g transform="translate(206 12)">{g}</g>'
        out[name] = svg((-10, -10, 206 + w + 20, 12 + 154 + desc + 20), body, title='Opossum')
    # variants that fold in the divided-face idea and the "opossum.split" product lockup
    split = lambda simple=False: face_split('#9C918A', cream, '#F6B3C3', plum, pink, '#B0355A', night, pink, simple=simple)
    out['icon-1024-split.svg'] = svg((0, 0, 1024, 1024),
        f'<rect width="1024" height="1024" fill="{plum}"/>'
        f'<g transform="translate(512 540) scale(0.86) translate(-512 -560)">{split()}</g>', title='Opossum Split app icon')
    out['favicon-32-split.svg'] = svg((0, 0, 32, 32),
        f'<rect width="32" height="32" rx="7" fill="{plum}"/>'
        f'<g transform="translate(16 16.4) scale(0.0288) translate(-512 -560)">{split(True)}</g>', title='Opossum Split favicon')
    pad = 60 * 0.95
    g1, w1, desc = lettering('opossum', 60, 34, 16, plum, ascpad=pad)
    g2, w2, _ = lettering('.split', 60, 34, 16, '#B0355A', ascpad=pad)
    markv = face_split(fur, '#FFFCF7', '#F6B3C3', plum, plum, pink, night, pink)
    mark = f'<g transform="translate(0 {pad + 4:.0f}) scale(0.215) translate(-120 -160)">{markv}</g>'
    out['wordmark-split.svg'] = svg((-10, -10, 206 + w1 + 40 + w2 + 20, pad + 12 + 154 + desc + 20),
        mark + f'<g transform="translate(206 12)">{g1}</g><g transform="translate({206 + w1 + 40:.0f} 12)">{g2}</g>', title='opossum.split')
    out['mascot-playing-dead.svg'] = svg((80, 200, 1080, 460),
        dead_dusk(fur, '#E9DFD3', '#FFFCF7', plum, pink, night, pink, 'rgba(59,31,58,0.14)'), title='Opossum playing dead')
    out['mascot-playing-dead-on-dark.svg'] = svg((80, 200, 1080, 460),
        dead_dusk('#9C918A', '#E9DFD3', cream, pink, '#B0355A', night, pink, 'rgba(0,0,0,0.35)'), title='Opossum playing dead')
    return out

def build_scontrino(P):
    ink, saffron, paper = P['ink'], P['saffron'], P['paper']
    white = '#FFFDF8'
    grey = P['thermal-grey']
    out = {}
    zig = ''.join(f'L{x} {900 if i % 2 else 862}' for i, x in enumerate(range(832, 191, -40)))
    receipt = (f'<path d="M192 160a40 40 0 0 1 40 -40h560a40 40 0 0 1 40 40V862{zig}Z" fill="{white}"/>'
               f'<g transform="translate(512 420) rotate(-7) scale(0.56) translate(-512 -556)">{stamp(ink, white, saffron)}</g>'
               f'<g stroke="{grey}" stroke-width="24" stroke-linecap="round"><path d="M276 742h230M276 806h160"/><path d="M660 742h88"/></g>'
               f'<path d="M640 806h108" stroke="{ink}" stroke-width="24" stroke-linecap="round"/>')
    out['icon-1024.svg'] = svg((0, 0, 1024, 1024), f'<rect width="1024" height="1024" fill="{saffron}"/>{receipt}', title='Opossum app icon')
    out['favicon-32.svg'] = svg((0, 0, 32, 32),
        f'<rect width="32" height="32" rx="7" fill="{saffron}"/>'
        f'<g transform="translate(16 16.3) scale(0.0292) translate(-512 -560)">{face_colour(ink, white, ink, ink, ink, ink, simple=True)}</g>',
        title='Opossum favicon')
    out['silhouette.svg'] = svg((20, 64, 984, 984), f'<g transform="rotate(-7 512 556)">{stamp(ink, "none", ink, ring=True).replace(face_colour(ink, "none", ink, ink, ink, ink, simple=True), face_silhouette(ink))}</g>', 512, 512, title='Opossum one-colour stamp')
    out['silhouette-32.svg'] = svg((120, 150, 784, 784), face_silhouette(ink, simple=True), 32, 32, title='Opossum one-colour mark, small')
    for name, col, fill in (('wordmark.svg', ink, white), ('wordmark-on-dark.svg', paper, ink)):
        g, w, desc = lettering('OPOSSUM', 58, 20, 26, col, upper=True, cap='butt')
        mark = f'<g transform="translate(0 -6) scale(0.2) translate(-120 -160)">{face_colour(col, fill, col, col, col, saffron, simple=True)}</g>'
        rule = f'<path d="M196 164h{w:.0f}" stroke="{col}" stroke-width="5" stroke-dasharray="3 9"/>'
        body = mark + f'<g transform="translate(196 8)">{g}</g>' + rule
        out[name] = svg((-10, -14, 196 + w + 22, 196), body, title='Opossum')
    out['mascot-playing-dead.svg'] = svg((80, 200, 1080, 480), dead_line(ink, white, saffron, saffron), title='Opossum playing dead')
    out['mascot-playing-dead-on-dark.svg'] = svg((80, 200, 1080, 480), dead_line(ink, paper, saffron, saffron, tail=paper), title='Opossum playing dead')
    return out

def build_aperitivo(P):
    spritz, dark, sand = P['spritz'], P['vermouth'], P['sand']
    out = {}
    out['icon-1024.svg'] = svg((0, 0, 1024, 1024),
        f'<rect width="1024" height="1024" fill="{spritz}"/>'
        f'<g transform="translate(512 512) scale(0.94) translate(-516 -590)">{carry(dark, sand, dark, dark)}</g>', title='Opossum app icon')
    out['favicon-32.svg'] = svg((0, 0, 32, 32),
        f'<rect width="32" height="32" rx="7" fill="{spritz}"/>'
        f'<g transform="translate(16 16) scale(0.0308) translate(-516 -590)">{carry(dark, sand, dark, dark, simple=True)}</g>', title='Opossum favicon')
    out['silhouette.svg'] = svg((70, 300, 920, 570), carry_silhouette(dark), 512, 317, title='Opossum one-colour mark')
    out['silhouette-32.svg'] = svg((70, 240, 920, 690), carry_silhouette(dark, simple=True), 32, 24, title='Opossum one-colour mark, small')
    for name, col, bg in (('wordmark.svg', dark, sand), ('wordmark-on-dark.svg', sand, dark)):
        g, w, desc = lettering('opossum', 58, 42, 8, col, s_k=0.68)
        mark = f'<g transform="scale(0.3) translate(-70 -330)">{carry(col, None, bg, None)}</g>'
        body = mark + f'<g transform="translate(300 8)">{g}</g>'
        out[name] = svg((-10, -14, 300 + w + 20, 8 + 158 + desc + 26), body, title='Opossum')
    out['mascot-playing-dead.svg'] = svg((120, 220, 1010, 440),
        dead_carry(dark, sand, dark, dark, 'rgba(42,23,18,0.14)'), title='Opossum playing dead')
    out['mascot-playing-dead-on-dark.svg'] = svg((120, 220, 1010, 440),
        dead_carry(P['peel'], dark, P['peel'], P['peel'], 'rgba(0,0,0,0.4)'), title='Opossum playing dead')
    return out

BUILDERS = {'dusk': build_dusk, 'scontrino': build_scontrino, 'aperitivo': build_aperitivo}
