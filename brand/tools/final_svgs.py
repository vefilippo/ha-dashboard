"""Refined marks for the final Opossum system (parent brand + Opossum Split).

Master grid: 1024 x 1024, every key dimension a multiple of 8.
  head     bezier teardrop, 672 wide, chin at y=880
  heart    the pale face, inset at least 72 from the head edge
  ears     r=128 at (248,304) and (776,304); inner ear r=72
  eyes     r=40 at (408,544) and (616,544); small build r=48
  nose     56 x 44 ellipse at (512,840); small build 64 x 52
  seam     28 wide (Split only); small build 44
The "small build" drops inner ears and eye highlights and is used at 48 px and below.
"""
from svgs import svg, uid, lettering, dead_dusk, sit_waiting

HEAD = 'M512 240C720 240 848 360 848 520C848 664 704 792 512 880C320 792 176 664 176 520C176 360 304 240 512 240Z'
HEART = 'M512 424C560 336 720 320 768 440C816 560 664 744 512 848C360 744 208 560 256 440C304 320 464 336 512 424Z'
EARS = ((248, 304), (776, 304))
EYES = ((408, 544), (616, 544))
CENTRE = (512, 530)          # centre of the head's bounding box
BOX = (112, 168, 800, 720)   # tight viewBox around the head


def tally_strokes(color, small=False):
    """Tally's one change inside the face field: a tally mark on the forehead, between the
    heart's notch and the eyes (4 strokes and a diagonal; small build, 48 px and below:
    3 short thick bars, no diagonal)."""
    if small:
        xs, top, bottom, w, diag = (452, 512, 572), 432, 468, 56, None
    else:
        xs, top, bottom, w, diag = (446, 492, 532, 578), 424, 484, 24, (420, 478, 604, 430)
    o = [f'<line x1="{x}" y1="{top}" x2="{x}" y2="{bottom}" stroke="{color}" stroke-width="{w}" stroke-linecap="round"/>' for x in xs]
    if diag:
        x1, y1, x2, y2 = diag
        o.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="{w}" stroke-linecap="round"/>')
    return ''.join(o)


def tana_roof(color, small=False):
    """Tana's one change inside the face field: a roofline on the forehead (the den, the house).
    Small build (48 px and below): a solid roof triangle set a little higher, so it never reads as brows."""
    if small:
        return f'<path d="M460 490L512 444L564 490Z" fill="{color}" stroke="{color}" stroke-width="12" stroke-linejoin="round"/>'
    # ends and apex keep >= 20 units clear of the eyes (r=40 at 408/616,544) and of the heart notch (512,424)
    return (f'<polyline points="468,498 512,460 556,498" fill="none" stroke="{color}" stroke-width="28" '
            f'stroke-linecap="round" stroke-linejoin="round"/>')


def tana_casetta(B, dark, guests=False):
    """Tana's mascot scene "la casetta": the parent waiting pose (sit_waiting, unchanged) sitting in the
    open door of a small house whose roof is the Tana roofline. viewBox (0 0 800 520).
    Two windows flank the door. guests=True (presence automations paused, APPROVED 2026-12-15, option
    "Festa"): the windows and the doorway are lit and a string of small lights hangs under the roof."""
    plum, pink, cream, night = B['plum'], B['nose-pink'], B['cream'], B['night']
    if dark:
        bg, wall, door, roof = night, plum, '#2A172A', B['pesca']
        pose = sit_waiting(B['fur-light'], '#E9DFD3', cream, pink, B['rose'], night, pink, 'rgba(0,0,0,0)')
    else:
        bg, wall, door, roof = cream, '#F3E8DA', B['paper'], B['pesca-text']
        pose = sit_waiting(B['fur'], '#E9DFD3', B['paper'], plum, pink, night, pink, 'rgba(0,0,0,0)')
    pesca = B['pesca']
    win_fill, glow = door, ''
    if guests:
        gid = uid('w')
        glow = (f'<defs><radialGradient id="{gid}" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="{cream}"/>'
                f'<stop offset="1" stop-color="{pesca}"/></radialGradient></defs>'
                f'<rect x="216" y="270" width="80" height="86" rx="16" fill="{pesca}" opacity="0.18"/>'
                f'<rect x="504" y="270" width="80" height="86" rx="16" fill="{pesca}" opacity="0.18"/>')
        win_fill = f'url(#{gid})'
    windows = (glow +
               f'<rect x="228" y="282" width="56" height="62" rx="10" fill="{win_fill}"/>'
               f'<rect x="516" y="282" width="56" height="62" rx="10" fill="{win_fill}"/>'
               f'<rect x="254" y="282" width="4" height="62" fill="{plum}"/>'
               f'<rect x="542" y="282" width="4" height="62" fill="{plum}"/>')
    extra = ''
    if guests:
        extra = (f'<path d="M300 480V330A100 100 0 0 1 500 330V480Z" fill="{pesca}" opacity="0.30"/>'
                 f'<path d="M322 480V334A78 78 0 0 1 478 334V480Z" fill="{pesca}" opacity="0.22"/>')
        dots = [(214, 284), (246, 291), (280, 286), (314, 267), (345, 237), (372, 194)]
        dots += [(800 - x, y) for x, y in dots]
        cols = (cream, pink, pesca)
        extra += ('<g id="garland">'
                  '<path d="M196 262Q298 300 400 128" fill="none" stroke="#C4B2BD" stroke-width="3" opacity="0.7"/>'
                  '<path d="M604 262Q502 300 400 128" fill="none" stroke="#C4B2BD" stroke-width="3" opacity="0.7"/>'
                  + ''.join(f'<circle cx="{x}" cy="{y}" r="9" fill="{cols[i % 3]}"/>' for i, (x, y) in enumerate(dots))
                  + '</g>')
    return (f'<rect x="210" y="230" width="380" height="250" rx="18" fill="{wall}"/>'
            + windows +
            f'<polyline points="180,250 400,90 620,250" fill="none" stroke="{roof}" stroke-width="34" '
            f'stroke-linecap="round" stroke-linejoin="round"/>'
            f'<path d="M300 480V330A100 100 0 0 1 500 330V480Z" fill="{door}"/>'
            + extra +
            f'<rect x="150" y="478" width="500" height="10" rx="5" fill="{B["fur"]}" opacity="0.5"/>'
            f'<g transform="translate(400 478) scale(0.5) translate(-390 -420)">{pose}</g>')


def face(c, split=False, small=False, tally=False, tana=False):
    """c: dict with hood, face, half (right half, Split only), seam, ear, ear_inner, eye, nose."""
    o = []
    for ex, ey in EARS:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="128" fill="{c["ear"]}"/>')
        if not small:
            o.append(f'<circle cx="{ex}" cy="{ey}" r="72" fill="{c["ear_inner"]}"/>')
    o.append(f'<path d="{HEAD}" fill="{c["hood"]}"/>')
    if split:
        sw = 44 if small else 28
        cid = uid('c')
        o.append(f'<clipPath id="{cid}"><path d="{HEART}"/></clipPath><g clip-path="url(#{cid})">'
                 f'<rect x="176" y="240" width="{336 - sw / 2:g}" height="640" fill="{c["face"]}"/>'
                 f'<rect x="{512 + sw / 2:g}" y="240" width="{336 - sw / 2:g}" height="640" fill="{c["half"]}"/>'
                 f'<rect x="{512 - sw / 2:g}" y="240" width="{sw}" height="640" fill="{c["seam"]}"/></g>')
    else:
        o.append(f'<path d="{HEART}" fill="{c["face"]}"/>')
    if tally:
        o.append(tally_strokes(c["tally"], small))
    if tana:
        o.append(tana_roof(c["tana"], small))
    er = 48 if small else 40
    for ex, ey in EYES:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="{er}" fill="{c["eye"]}"/>')
        if not small:
            o.append(f'<circle cx="{ex - 12}" cy="{ey - 14}" r="12" fill="{c["face"]}"/>')
    nx, ny = (64, 52) if small else (56, 44)
    o.append(f'<ellipse cx="512" cy="840" rx="{nx}" ry="{ny}" fill="{c["nose"]}"/>')
    return ''.join(o)


def mono(color, split=False, small=False, tally=False, tana=False):
    """One-colour build. Whole face: heart knocked out, eyes and nose put back.
    Split: left half knocked out, right half solid inside a knocked-out outline, eye knocked out."""
    m = uid('k')
    er = 48 if small else 40
    gap = 36 if small else 26
    o = [f'<mask id="{m}" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">']
    for ex, ey in EARS:
        o.append(f'<circle cx="{ex}" cy="{ey}" r="128" fill="#fff"/>')
    o.append(f'<path d="{HEAD}" fill="#fff"/>')
    if split:
        cid = uid('c')
        sw = 44 if small else 28
        o.append(f'<clipPath id="{cid}"><path d="{HEART}"/></clipPath><g clip-path="url(#{cid})">'
                 f'<rect x="176" y="240" width="{336 + sw / 2:g}" height="640" fill="#000"/>'
                 f'<path d="{HEART}" fill="none" stroke="#000" stroke-width="{gap * 2}"/></g>')
        o.append(f'<circle cx="{EYES[0][0]}" cy="{EYES[0][1]}" r="{er}" fill="#fff"/>')
        o.append(f'<circle cx="{EYES[1][0]}" cy="{EYES[1][1]}" r="{er}" fill="#000"/>')
        o.append(f'<ellipse cx="512" cy="840" rx="{64 + gap}" ry="{50 + gap}" fill="#000"/>')
    else:
        o.append(f'<path d="{HEART}" fill="#000"/>')
        for ex, ey in EYES:
            o.append(f'<circle cx="{ex}" cy="{ey}" r="{er}" fill="#fff"/>')
        if tally:  # the tally is put back solid on the knocked-out face
            o.append(tally_strokes("#fff", small))
        if tana:   # the roofline is put back solid on the knocked-out face
            o.append(tana_roof("#fff", small))
    o.append('<ellipse cx="512" cy="840" rx="60" ry="48" fill="#fff"/></mask>')
    o.append(f'<rect width="1024" height="1024" fill="{color}" mask="url(#{m})"/>')
    return ''.join(o)


def placed(inner, scale, cx=512, cy=512):
    return f'<g transform="translate({cx} {cy}) scale({scale}) translate(-{CENTRE[0]} -{CENTRE[1]})">{inner}</g>'


def tile(bg, inner, scale=0.86, radius=0):
    r = f' rx="{radius}"' if radius else ''
    return f'<rect width="1024" height="1024"{r} fill="{bg}"/>{placed(inner, scale)}'


def lockup(mark, words, height_pad=0, gap=40):
    """Horizontal lockup. words: list of (text, colour). Returns svg string."""
    r, w, g = 60, 34, 16
    pad = r * 0.95 if any(ch in t for t, _ in words for ch in 'lit') else 0
    ms = 0.27
    x = BOX[2] * ms + 44
    cy = 12 + pad + w / 2 + r                      # centre of the x-height
    parts = [f'<g transform="translate(0 {cy - BOX[3] * ms / 2:.0f}) scale({ms}) translate(-{BOX[0]} -{BOX[1]})">{mark}</g>']
    desc = 0
    for i, (t, col) in enumerate(words):
        grp, tw, d = lettering(t, r, w, g, col, ascpad=pad)
        desc = max(desc, d)
        parts.append(f'<g transform="translate({x:.0f} 12)">{grp}</g>')
        x += tw + 26
    top = min(-12, cy - BOX[3] * ms / 2 - 12)
    return svg((-12, top, x - 26 + 24, pad + 12 + 2 * r + w + desc + 12 - top), ''.join(parts), title=''.join(t for t, _ in words))


def stacked(mark, words):
    r, w, g = 60, 34, 16
    pad = r * 0.95
    groups, total, desc = [], 0, 0
    for t, col in words:
        grp, tw, d = lettering(t, r, w, g, col, ascpad=pad)
        groups.append((grp, total)); total += tw + 26; desc = max(desc, d)
    total -= 26
    mw = BOX[2] * 0.36
    body = f'<g transform="translate({(total - mw) / 2:.0f} 0) scale(0.36) translate(-{BOX[0]} -{BOX[1]})">{mark}</g>'
    y = BOX[3] * 0.36 + 28
    body += ''.join(f'<g transform="translate({x:.0f} {y:.0f})">{grp}</g>' for grp, x in groups)
    return svg((-16, -16, total + 32, y + pad + 2 * r + w + desc + 32), body, title=''.join(t for t, _ in words))


def stamp(word, ink):
    r, w = 44, 15
    grp, tw, _ = lettering(word, r, w, 20, ink, upper=True, cap='round')
    mw = 150
    W, H = mw + tw + 96, 2 * r + w + 76
    body = (f'<g transform="rotate(-6 {W / 2:.0f} {H / 2:.0f})">'
            f'<rect x="6" y="6" width="{W - 12:.0f}" height="{H - 12:.0f}" rx="26" fill="none" stroke="{ink}" stroke-width="10"/>'
            f'<rect x="24" y="24" width="{W - 48:.0f}" height="{H - 48:.0f}" rx="12" fill="none" stroke="{ink}" stroke-width="4"/>'
            f'<g transform="translate(40 {(H - 720 * 0.16) / 2:.0f}) scale(0.16) translate(-{BOX[0]} -{BOX[1]})">{mono(ink, small=True)}</g>'
            f'<g transform="translate({mw + 30} 38)">{grp}</g></g>')
    return svg((-14, -22, W + 28, H + 44), body, title=word)


def build(B):
    """B: brand colours. Returns {relative path: svg text}."""
    plum, pink, cream, night = B['plum'], B['nose-pink'], B['cream'], B['night']
    on_light = dict(hood=B['fur'], face=B['paper'], half=B['blush'], seam=plum, ear=plum, ear_inner=pink, eye=night, nose=pink)
    on_dark = dict(hood=B['fur-light'], face=cream, half=B['blush'], seam=plum, ear=pink, ear_inner=B['rose'], eye=night, nose=pink)
    box = BOX
    out = {}
    # ---- parent: Opossum
    out['parent/svg/opossum-mark.svg'] = svg(box, face(on_light), 512, 461, title='Opossum')
    out['parent/svg/opossum-mark-on-dark.svg'] = svg(box, face(on_dark), 512, 461, title='Opossum')
    out['parent/svg/opossum-mark-mono.svg'] = svg(box, mono(plum), 512, 461, title='Opossum, one colour')
    out['parent/svg/opossum-mark-mono-small.svg'] = svg(box, mono(plum, small=True), 32, 29, title='Opossum, one colour, small')
    out['parent/svg/opossum-mark-mono-on-dark.svg'] = svg(box, mono(cream), 512, 461, title='Opossum, one colour')
    out['parent/svg/opossum-tile.svg'] = svg((0, 0, 1024, 1024), tile(plum, face(on_dark)), title='Opossum')
    out['parent/svg/wordmark-opossum.svg'] = lockup(face(on_light), [('opossum', plum)])
    out['parent/svg/wordmark-opossum-on-dark.svg'] = lockup(face(on_dark), [('opossum', cream)])
    # ---- product: Opossum Split
    out['split/svg/split-mark.svg'] = svg(box, face(on_light, split=True), 512, 461, title='Opossum Split')
    out['split/svg/split-mark-on-dark.svg'] = svg(box, face(on_dark, split=True), 512, 461, title='Opossum Split')
    out['split/svg/split-mark-mono.svg'] = svg(box, mono(plum, split=True), 512, 461, title='Opossum Split, one colour')
    out['split/svg/split-mark-mono-small.svg'] = svg(box, mono(plum, split=True, small=True), 32, 29, title='Opossum Split, one colour, small')
    out['split/svg/split-mark-mono-on-dark.svg'] = svg(box, mono(cream, split=True), 512, 461, title='Opossum Split, one colour')
    out['split/svg/split-app-icon.svg'] = svg((0, 0, 1024, 1024), tile(plum, face(on_dark, split=True)), title='Opossum Split app icon')
    out['split/svg/split-favicon.svg'] = svg((0, 0, 1024, 1024), tile(plum, face(on_dark, split=True, small=True), 0.92, radius=224), 32, 32, title='Opossum Split')
    words_l = [('opossum', plum), ('.split', B['rose'])]
    words_d = [('opossum', cream), ('.split', pink)]
    out['split/svg/lockup-opossum-split.svg'] = lockup(face(on_light, split=True), words_l)
    out['split/svg/lockup-opossum-split-on-dark.svg'] = lockup(face(on_dark, split=True), words_d)
    out['split/svg/lockup-opossum-split-stacked.svg'] = stacked(face(on_light, split=True), words_l)
    out['split/svg/lockup-opossum-split-stacked-on-dark.svg'] = stacked(face(on_dark, split=True), words_d)
    # ---- product: Opossum Tally (strokes always in the text-safe senape: they sit on the
    # cream/paper face, where the bright senape is below 3:1)
    tl = dict(on_light, tally=B['senape-text'])
    td = dict(on_dark, tally=B['senape-text'])
    out['tally/svg/tally-mark.svg'] = svg(box, face(tl, tally=True), 512, 461, title='Opossum Tally')
    out['tally/svg/tally-mark-on-dark.svg'] = svg(box, face(td, tally=True), 512, 461, title='Opossum Tally')
    out['tally/svg/tally-mark-mono.svg'] = svg(box, mono(plum, tally=True), 512, 461, title='Opossum Tally, one colour')
    out['tally/svg/tally-mark-mono-small.svg'] = svg(box, mono(plum, small=True, tally=True), 32, 29, title='Opossum Tally, one colour, small')
    out['tally/svg/tally-mark-mono-on-dark.svg'] = svg(box, mono(cream, tally=True), 512, 461, title='Opossum Tally, one colour')
    out['tally/svg/tally-app-icon.svg'] = svg((0, 0, 1024, 1024), tile(plum, face(td, tally=True)), title='Opossum Tally app icon')
    out['tally/svg/tally-favicon.svg'] = svg((0, 0, 1024, 1024), tile(plum, face(td, small=True, tally=True), 0.92, radius=224), 32, 32, title='Opossum Tally')
    tw_l = [('opossum', plum), ('.tally', B['senape-text'])]
    tw_d = [('opossum', cream), ('.tally', B['senape'])]
    out['tally/svg/lockup-opossum-tally.svg'] = lockup(face(tl, tally=True), tw_l)
    out['tally/svg/lockup-opossum-tally-on-dark.svg'] = lockup(face(td, tally=True), tw_d)
    out['tally/svg/lockup-opossum-tally-stacked.svg'] = stacked(face(tl, tally=True), tw_l)
    out['tally/svg/lockup-opossum-tally-stacked-on-dark.svg'] = stacked(face(td, tally=True), tw_d)
    # header-size lockups (mark at 48 px and below: the small build, as BRAND.md §2 requires)
    out['tally/svg/lockup-opossum-tally-small.svg'] = lockup(face(tl, small=True, tally=True), tw_l)
    out['tally/svg/lockup-opossum-tally-small-on-dark.svg'] = lockup(face(td, small=True, tally=True), tw_d)
    # ---- product: Opossum Tana (roofline always in the text-safe pesca: it sits on the
    # cream/paper face, where the bright pesca is below 3:1)
    nl = dict(on_light, tana=B['pesca-text'])
    nd = dict(on_dark, tana=B['pesca-text'])
    out['tana/svg/tana-mark.svg'] = svg(box, face(nl, tana=True), 512, 461, title='Opossum Tana')
    out['tana/svg/tana-mark-on-dark.svg'] = svg(box, face(nd, tana=True), 512, 461, title='Opossum Tana')
    out['tana/svg/tana-mark-mono.svg'] = svg(box, mono(plum, tana=True), 512, 461, title='Opossum Tana, one colour')
    out['tana/svg/tana-mark-mono-small.svg'] = svg(box, mono(plum, small=True, tana=True), 32, 29, title='Opossum Tana, one colour, small')
    out['tana/svg/tana-mark-mono-on-dark.svg'] = svg(box, mono(cream, tana=True), 512, 461, title='Opossum Tana, one colour')
    out['tana/svg/tana-app-icon.svg'] = svg((0, 0, 1024, 1024), tile(plum, face(nd, tana=True)), title='Opossum Tana app icon')
    out['tana/svg/tana-favicon.svg'] = svg((0, 0, 1024, 1024), tile(plum, face(nd, small=True, tana=True), 0.92, radius=224), 32, 32, title='Opossum Tana')
    nw_l = [('opossum', plum), ('.tana', B['pesca-text'])]
    nw_d = [('opossum', cream), ('.tana', B['pesca'])]
    out['tana/svg/lockup-opossum-tana.svg'] = lockup(face(nl, tana=True), nw_l)
    out['tana/svg/lockup-opossum-tana-on-dark.svg'] = lockup(face(nd, tana=True), nw_d)
    out['tana/svg/lockup-opossum-tana-stacked.svg'] = stacked(face(nl, tana=True), nw_l)
    out['tana/svg/lockup-opossum-tana-stacked-on-dark.svg'] = stacked(face(nd, tana=True), nw_d)
    out['tana/svg/scene-casetta-on-dark.svg'] = svg((0, 0, 800, 520), tana_casetta(B, True), title='')
    out['tana/svg/scene-casetta.svg'] = svg((0, 0, 800, 520), tana_casetta(B, False), title='')
    out['tana/svg/scene-casetta-ospiti-on-dark.svg'] = svg((0, 0, 800, 520), tana_casetta(B, True, guests=True), title='')
    out['tana/svg/scene-casetta-ospiti.svg'] = svg((0, 0, 800, 520), tana_casetta(B, False, guests=True), title='')
    out['tana/svg/lockup-opossum-tana-small.svg'] = lockup(face(nl, small=True, tana=True), nw_l)
    out['tana/svg/lockup-opossum-tana-small-on-dark.svg'] = lockup(face(nd, small=True, tana=True), nw_d)
    for word in ('SETTLED', 'SALDATO'):
        out[f'split/svg/stamp-{word.lower()}.svg'] = stamp(word, plum)
        out[f'split/svg/stamp-{word.lower()}-on-dark.svg'] = stamp(word, cream)
    # ---- mascot (whole face: the seam belongs to the Split logo, not to the character)
    out['parent/svg/mascot-playing-dead.svg'] = svg((80, 200, 1080, 460),
        dead_dusk(B['fur'], '#E9DFD3', B['paper'], plum, pink, night, pink, 'rgba(59,31,58,0.14)'), title='Opossum playing dead')
    out['parent/svg/mascot-playing-dead-on-dark.svg'] = svg((80, 200, 1080, 460),
        dead_dusk(B['fur-light'], '#E9DFD3', cream, pink, B['rose'], night, pink, 'rgba(0,0,0,0.35)'), title='Opossum playing dead')
    # ---- export sources
    ex = {
        'tile': svg((0, 0, 1024, 1024), tile(plum, face(on_dark, split=True))),
        'tile_small': svg((0, 0, 1024, 1024), tile(plum, face(on_dark, split=True, small=True), 0.92)),
        'tile_round': svg((0, 0, 1024, 1024), tile(plum, face(on_dark, split=True), radius=224)),
        'tile_round_small': svg((0, 0, 1024, 1024), tile(plum, face(on_dark, split=True, small=True), 0.92, radius=224)),
        'maskable': svg((0, 0, 1024, 1024), tile(plum, face(on_dark, split=True), 0.78)),
        'android_fg': svg((0, 0, 1024, 1024), placed(face(on_dark, split=True), 0.62)),
        'android_bg': svg((0, 0, 1024, 1024), f'<rect width="1024" height="1024" fill="{plum}"/>'),
        'android_mono': svg((0, 0, 1024, 1024), placed(mono('#FFFFFF', split=True), 0.62)),
        'tana': {
            'tile': svg((0, 0, 1024, 1024), tile(plum, face(nd, tana=True))),
            'tile_round': svg((0, 0, 1024, 1024), tile(plum, face(nd, tana=True), radius=224)),
            'tile_round_small': svg((0, 0, 1024, 1024), tile(plum, face(nd, small=True, tana=True), 0.92, radius=224)),
            'maskable': svg((0, 0, 1024, 1024), tile(plum, face(nd, tana=True), 0.78)),
        },
        'tally': {
            'tile': svg((0, 0, 1024, 1024), tile(plum, face(td, tally=True))),
            'tile_round': svg((0, 0, 1024, 1024), tile(plum, face(td, tally=True), radius=224)),
            'tile_round_small': svg((0, 0, 1024, 1024), tile(plum, face(td, small=True, tally=True), 0.92, radius=224)),
            'maskable': svg((0, 0, 1024, 1024), tile(plum, face(td, tally=True), 0.78)),
        },
    }
    return out, ex
