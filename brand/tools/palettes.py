"""Palette tokens for the three Opossum brand directions, plus WCAG 2.x contrast maths."""

def _lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def luminance(hex_):
    h = hex_.lstrip('#')
    r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    return 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b)

def contrast(a, b):
    la, lb = luminance(a), luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)

def hsl_triplet(hex_):
    h = hex_.lstrip('#')
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    mx, mn = max(r, g, b), min(r, g, b)
    l = (mx + mn) / 2
    if mx == mn:
        hh = s = 0.0
    else:
        d = mx - mn
        s = d / (2 - mx - mn) if l > 0.5 else d / (mx + mn)
        if mx == r:
            hh = ((g - b) / d) % 6
        elif mx == g:
            hh = (b - r) / d + 2
        else:
            hh = (r - g) / d + 4
        hh *= 60
    return f"{hh:.1f} {s * 100:.1f}% {l * 100:.1f}%"

# token order is also display order
PALETTES = {
    'dusk': {
        'brand': {'plum': '#3B1F3A', 'nose-pink': '#E8738F', 'cream': '#FBF4E9', 'fur-grey': '#8B817A'},
        'light': {
            'bg': '#FBF4E9', 'surface': '#FFFCF7', 'surface-2': '#F3E8DA', 'border': '#E2D3C3',
            'text': '#3B1F3A', 'text-muted': '#6E5A68',
            'primary': '#3B1F3A', 'on-primary': '#FBF4E9',
            'accent': '#E8738F', 'on-accent': '#3B1F3A', 'accent-text': '#B0355A',
            'owed': '#1E7048', 'owe': '#B3311B',
            'banner': '#3B1F3A', 'on-banner': '#FBF4E9',
        },
        'dark': {
            'bg': '#1D0F1D', 'surface': '#2A172A', 'surface-2': '#3B1F3A', 'border': '#55354F',
            'text': '#FBF4E9', 'text-muted': '#C4B2BD',
            'primary': '#E8738F', 'on-primary': '#1D0F1D',
            'accent': '#E8738F', 'on-accent': '#1D0F1D', 'accent-text': '#F29AB0',
            'owed': '#6FD6A0', 'owe': '#FF9479',
            'banner': '#FBF4E9', 'on-banner': '#3B1F3A',
        },
    },
    'scontrino': {
        'brand': {'ink': '#1C1A17', 'saffron': '#F4B400', 'paper': '#F5F0E6', 'thermal-grey': '#8A8377'},
        'light': {
            'bg': '#F5F0E6', 'surface': '#FFFDF8', 'surface-2': '#EBE4D5', 'border': '#D6CDBB',
            'text': '#1C1A17', 'text-muted': '#5D574D',
            'primary': '#1C1A17', 'on-primary': '#F5F0E6',
            'accent': '#F4B400', 'on-accent': '#1C1A17', 'accent-text': '#7A5600',
            'owed': '#1B6B43', 'owe': '#B02A1C',
            'banner': '#F4B400', 'on-banner': '#1C1A17',
        },
        'dark': {
            'bg': '#161411', 'surface': '#211F1A', 'surface-2': '#2E2B24', 'border': '#454034',
            'text': '#F1EBDD', 'text-muted': '#ADA596',
            'primary': '#F4B400', 'on-primary': '#161411',
            'accent': '#F4B400', 'on-accent': '#161411', 'accent-text': '#F7C63A',
            'owed': '#78D3A0', 'owe': '#FF9482',
            'banner': '#F4B400', 'on-banner': '#161411',
        },
    },
    'aperitivo': {
        'brand': {'spritz': '#EA5F16', 'vermouth': '#2A1712', 'sand': '#FFF5EA', 'peel': '#FFD9B8'},
        'light': {
            'bg': '#FFF5EA', 'surface': '#FFFFFF', 'surface-2': '#FFE9D6', 'border': '#EFD3BC',
            'text': '#2A1712', 'text-muted': '#6C5247',
            'primary': '#EA5F16', 'on-primary': '#2A1712',
            'accent': '#2A1712', 'on-accent': '#FFF5EA', 'accent-text': '#A83F0B',
            'owed': '#17694A', 'owe': '#A8123E',
            'banner': '#2A1712', 'on-banner': '#FFF5EA',
        },
        'dark': {
            'bg': '#1C110D', 'surface': '#2A1A14', 'surface-2': '#3A251C', 'border': '#573A2C',
            'text': '#FFF1E4', 'text-muted': '#CDB5A7',
            'primary': '#FF8A47', 'on-primary': '#1C110D',
            'accent': '#FFD9B8', 'on-accent': '#1C110D', 'accent-text': '#FF9F66',
            'owed': '#72D6A6', 'owe': '#FF86A3',
            'banner': '#FFF1E4', 'on-banner': '#1C110D',
        },
    },
}

# (foreground, background, role, minimum ratio)
PAIRS = [
    ('text', 'bg', 'Body text on page', 4.5),
    ('text', 'surface', 'Body text on card', 4.5),
    ('text', 'surface-2', 'Body text on tinted card', 4.5),
    ('text-muted', 'bg', 'Secondary text on page', 4.5),
    ('text-muted', 'surface', 'Secondary text on card', 4.5),
    ('text-muted', 'surface-2', 'Secondary text on tinted card', 4.5),
    ('on-primary', 'primary', 'Primary button label', 4.5),
    ('on-accent', 'accent', 'Accent chip / highlight label', 4.5),
    ('accent-text', 'bg', 'Link / accent text on page', 4.5),
    ('accent-text', 'surface', 'Link / accent text on card', 4.5),
    ('owed', 'bg', '"You are owed" amount on page', 4.5),
    ('owed', 'surface', '"You are owed" amount on card', 4.5),
    ('owe', 'bg', '"You owe" amount on page', 4.5),
    ('owe', 'surface', '"You owe" amount on card', 4.5),
    ('on-banner', 'banner', 'Offline banner text', 4.5),
    ('primary', 'bg', 'Primary button vs page (non-text)', 3.0),
    ('primary', 'surface', 'Primary button vs card (non-text)', 3.0),
]

def table(direction, mode):
    t = PALETTES[direction][mode]
    rows = []
    for fg, bg, role, need in PAIRS:
        r = contrast(t[fg], t[bg])
        rows.append({'fg': fg, 'bg': bg, 'fg_hex': t[fg], 'bg_hex': t[bg], 'role': role,
                     'ratio': r, 'need': need, 'ok': r >= need})
    return rows

if __name__ == '__main__':
    bad = 0
    for d in PALETTES:
        for m in ('light', 'dark'):
            print(f'== {d} / {m}')
            for row in table(d, m):
                flag = 'ok ' if row['ok'] else 'FAIL'
                bad += not row['ok']
                print(f"  {flag} {row['ratio']:5.2f} (>= {row['need']})  {row['fg']} {row['fg_hex']} on {row['bg']} {row['bg_hex']}  - {row['role']}")
    print('failures:', bad)

# Tokens from the imported "Opossum Split" kit (d-the-split/), kept verbatim so the same maths can check them.
KIT = {
    'brand': {'midnight': '#27243D', 'lavender': '#B3A5DE', 'ivory': '#F7F1EB', 'blush': '#EFA8B8', 'sage': '#A3D9B3', 'ear': '#77718E'},
    'light': {'background': '#F7F1EB', 'surface': '#FFFFFF', 'text': '#27243D', 'muted': '#5D586D', 'primary': '#6551A0',
              'onPrimary': '#FFFFFF', 'positive': '#246849', 'negative': '#A33C50'},
    'dark': {'background': '#181626', 'surface': '#27243D', 'text': '#F7F1EB', 'muted': '#C4BCD2', 'primary': '#B3A5DE',
             'onPrimary': '#27243D', 'positive': '#A3D9B3', 'negative': '#EFA8B8'},
}
KIT_PAIRS = [('text', 'background'), ('text', 'surface'), ('muted', 'background'), ('muted', 'surface'), ('onPrimary', 'primary'),
             ('primary', 'background'), ('positive', 'background'), ('positive', 'surface'), ('negative', 'background'), ('negative', 'surface')]

def kit_table(mode):
    t = KIT[mode]
    return [(fg, bg, t[fg], t[bg], contrast(t[fg], t[bg])) for fg, bg in KIT_PAIRS]
