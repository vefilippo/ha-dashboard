"""Values and copy for the final Opossum brand system (parent "Opossum" + product "Opossum Split")."""

BRAND = {
    'plum': '#3B1F3A',       # parent colour: tiles, dark surfaces, text on light
    'night': '#1D0F1D',      # darkest plum: dark-mode page, eyes
    'cream': '#FBF4E9',      # light page, face on dark tiles
    'paper': '#FFFCF7',      # cards, face on light surfaces
    'nose-pink': '#E8738F',  # nose, inner ears; Split product accent
    'blush': '#F6B3C3',      # right half of the Split face
    'rose': '#B0355A',       # ".split" suffix on light, inner ear on plum; never for amounts
    'fur': '#8B817A',        # hood on light surfaces, strong borders
    'fur-light': '#9C918A',
    'senape': '#D9B53A',      # Opossum Tally accent: ".tally" suffix on plum, highlights
    'senape-text': '#7A6200', # Tally text-safe shade: ".tally" on light, tally strokes on the face  # hood on plum
    'pesca': '#F3B489',       # Opossum Tana accent: ".tana" suffix on plum, highlights
    'pesca-text': '#8E4F24',  # Tana text-safe shade: ".tana" on light, roofline on the face
}

TOKENS = {
    'light': {
        'bg': '#FBF4E9', 'surface': '#FFFCF7', 'surface-2': '#F3E8DA',
        'border': '#E2D3C3', 'border-strong': '#857A73',
        'text': '#3B1F3A', 'text-muted': '#6E5A68',
        'primary': '#3B1F3A', 'on-primary': '#FBF4E9',
        'accent': '#E8738F', 'on-accent': '#3B1F3A',
        'link': '#7A2E6E',
        'owed': '#1E7048', 'owe': '#B23A00',
        'banner': '#3B1F3A', 'on-banner': '#FBF4E9',
    },
    'dark': {
        'bg': '#1D0F1D', 'surface': '#2A172A', 'surface-2': '#3B1F3A',
        'border': '#55354F', 'border-strong': '#8E7A88',
        'text': '#FBF4E9', 'text-muted': '#C4B2BD',
        'primary': '#E8738F', 'on-primary': '#1D0F1D',
        'accent': '#E8738F', 'on-accent': '#1D0F1D',
        'link': '#E2B6DC',
        'owed': '#6FD6A0', 'owe': '#FF8F4D',
        'banner': '#FBF4E9', 'on-banner': '#3B1F3A',
    },
}

USES = {
    'bg': 'Page background', 'surface': 'Cards, sheets, popovers', 'surface-2': 'Tinted cards, avatars, hover',
    'border': 'Decorative hairlines', 'border-strong': 'Input and control borders (3:1)',
    'text': 'Body text, headings', 'text-muted': 'Secondary text',
    'primary': 'Primary button, add-expense button', 'on-primary': 'Label on primary',
    'accent': 'Product accent: chips, highlights, illustration', 'on-accent': 'Label on accent',
    'link': 'Links, focus ring', 'owed': '"You are owed" amounts', 'owe': '"You owe" amounts, destructive actions',
    'banner': 'Offline banner background', 'on-banner': 'Offline banner text',
}

# (foreground, background, use, minimum)
PAIRS = [
    ('text', 'bg', 'Body text on page', 4.5), ('text', 'surface', 'Body text on card', 4.5), ('text', 'surface-2', 'Body text on tinted card', 4.5),
    ('text-muted', 'bg', 'Secondary text on page', 4.5), ('text-muted', 'surface', 'Secondary text on card', 4.5),
    ('text-muted', 'surface-2', 'Secondary text on tinted card', 4.5),
    ('on-primary', 'primary', 'Primary button label', 4.5), ('on-accent', 'accent', 'Accent chip label', 4.5),
    ('link', 'bg', 'Link on page', 4.5), ('link', 'surface', 'Link on card', 4.5),
    ('owed', 'bg', 'Owed amount on page', 4.5), ('owed', 'surface', 'Owed amount on card', 4.5), ('owed', 'surface-2', 'Owed amount on tinted card', 4.5),
    ('owe', 'bg', 'Owe amount on page', 4.5), ('owe', 'surface', 'Owe amount on card', 4.5), ('owe', 'surface-2', 'Owe amount on tinted card', 4.5),
    ('on-banner', 'banner', 'Offline banner text', 4.5),
    ('primary', 'bg', 'Primary button against page (non-text)', 3.0), ('primary', 'surface', 'Primary button against card (non-text)', 3.0),
    ('border-strong', 'bg', 'Input border on page (non-text)', 3.0), ('border-strong', 'surface', 'Input border on card (non-text)', 3.0),
    ('link', 'surface-2', 'Focus ring on tinted card (non-text)', 3.0),
]

# logo colour pairs, checked at the 3:1 graphics threshold
LOGO_PAIRS = [
    ('plum', 'cream', 'Wordmark on cream'), ('cream', 'plum', 'Wordmark on plum'),
    ('rose', 'cream', '".split" suffix on cream'), ('nose-pink', 'plum', '".split" suffix on plum'),
    ('fur', 'cream', 'Hood against cream'), ('fur-light', 'plum', 'Hood against plum tile'),
    ('blush', 'plum', 'Blush half against plum seam'), ('cream', 'plum', 'Cream half against plum seam'),
    ('senape-text', 'cream', '".tally" suffix on cream'), ('senape', 'plum', '".tally" suffix on plum'),
    ('senape-text', 'paper', 'Tally strokes on paper face'), ('senape-text', 'cream', 'Tally strokes on cream face'),
]

FONTS = {
    'display': ('Bricolage Grotesque', '600, 800', 'Headlines, totals, product names. Tracking -0.02em, line-height 1.05.'),
    'body': ('Figtree', '400, 500, 700', 'Body, labels, buttons and every amount. Amounts always use font-variant-numeric: tabular-nums.'),
    'css': 'family=Bricolage+Grotesque:wght@400;600;800&family=Figtree:wght@400;500;600;700',
    'stack_display': "'Bricolage Grotesque', 'Figtree', system-ui, sans-serif",
    'stack_body': "'Figtree', system-ui, sans-serif",
}
SHAPE = {'radius': '1rem', 'radius-card': '20px', 'radius-control': '12px', 'radius-pill': '999px'}

TAGLINE = {'en': 'The friend who always pays you back.', 'it': "L'amico che i soldi te li ridà sempre."}

STORE = [
    ('App name / store title', 30, 'Opossum Split', 'Opossum Split'),
    ('App Store subtitle', 30, 'Group expenses with friends', 'Dividi le spese con gli amici'),
    ('Play title with function', 30, 'Opossum Split: group expenses', 'Opossum Split: spese di gruppo'),
    ('Play short description', 80, 'Group expenses offline, receipts split item by item, pay-back in one tap.',
     'Spese di gruppo anche offline, scontrini divisi voce per voce, saldi in un tap.'),
]

FEATURES = [
    ('Group balance', 'Pouch', 'Marsupio', 'In Italian "marsupio" is both the pouch and the belt bag where the money goes.'),
    ('Group', 'Den', 'Tana', 'Home base in Italian playground games.'),
    ('Settle up', 'Empty the pouch', 'Svuota il marsupio', 'Button label may stay "Settle up" / "Salda" where space is tight.'),
    ('Everyone settled', 'All square', 'Tana libera tutti!', 'Shown with the SETTLED / SALDATO stamp.'),
    ('Settled state', 'SETTLED', 'SALDATO', 'Stamp. Only when every balance in the group is zero.'),
    ('Reminder', 'Wake the opossum', 'Batti un colpo', 'Sent by the opossum, not by the user. Never "possum".'),
    ('Offline mode', 'Playing dead', 'Faccio il morto', 'About the app, never about a friend.'),
    ('Receipt scan', 'Sniff a receipt', 'Fiuta lo scontrino', ''),
    ('Claim link', 'Pick yours', 'Ognuno il suo', 'Friends tap their own items from a shared link.'),
    ('Pay-back links', 'Pay-back links', 'Link per saldare', 'Never "Opossum Pay".'),
]

VOICE = [
    ('Plain first', 'Say what happened and what to do next. Wit comes second.',
     'Prima chiaro', 'Di\' cosa è successo e cosa fare adesso. La battuta viene dopo.'),
    ('Laugh at yourself, never at people', 'The opossum plays dead, loses signal, is oddly proud of its maths. It never calls anyone stingy or late.',
     'Autoironia, mai ironia sugli altri', "L'opossum fa il morto, resta senza rete, va fiero dei suoi conti. Non dà mai del tirchio o del ritardatario a nessuno."),
    ('One joke at most; none where money is at risk', 'No humour in errors, failed payments, disputes, permissions or anything legal.',
     'Una battuta al massimo; nessuna quando ci sono di mezzo i soldi', 'Niente umorismo in errori, pagamenti non riusciti, contestazioni, permessi o testi legali.'),
    ('The opossum says "I" only where it helps', 'First person in empty states, onboarding, offline and nudges. System messages are neutral.',
     "L'opossum parla in prima persona solo dove serve", 'Prima persona in stati vuoti, onboarding, offline e promemoria. I messaggi di sistema restano neutri.'),
    ('Promise only what stays true', 'Unlimited expenses, works offline, item-by-item receipts, pay-back links. Never "no ads".',
     'Prometti solo ciò che resta vero', 'Spese illimitate, funziona offline, scontrini voce per voce, link per saldare. Mai "senza pubblicità".'),
    ('Italian is written, not translated', 'Use "tu", Italian idioms and Italian number format (23,50 €). English uses €23.50.',
     "L'italiano si scrive, non si traduce", 'Dai del tu, usa modi di dire italiani e il formato 23,50 €. In inglese: €23.50.'),
]

# moment -> {lang: (headline, body)}
COPY = [
    ('hero', 'Landing hero', {
        'en': ('The friend who always pays you back.',
               "Opossum Split keeps the group's tab. Add expenses even with no signal, split receipts item by item, and settle in one tap with Satispay, PayPal, Revolut or IBAN."),
        'it': ("L'amico che i soldi te li ridà sempre.",
               'Opossum Split tiene i conti del gruppo. Segni le spese anche senza rete, dividi lo scontrino voce per voce e saldi in un tap con Satispay, PayPal, Revolut o bonifico.')}),
    ('empty', 'Empty state', {
        'en': ('Nothing in the pouch yet.', "Add the first expense and I'll do the maths. I'm oddly good at it."),
        'it': ('Marsupio vuoto.', 'Aggiungi la prima spesa: ai conti ci penso io. Stranamente, mi riesce bene.')}),
    ('offline', 'Offline banner ("playing dead")', {
        'en': ("No signal. I'm playing dead. Your expenses aren't.", "Keep adding: they're saved on this phone and sync when you're back online."),
        'it': ('Niente rete: faccio il morto. Le tue spese no.', 'Continua pure a segnarle: restano sul telefono e si sincronizzano appena torna la connessione.')}),
    ('nudge', 'Settle-up nudge', {
        'en': ('Psst. Marta fronted €23.50 for Friday dinner.', 'Pay her back in one tap?'),
        'it': ('Ehi, venerdì Marta ha anticipato 23,50 € per la cena.', 'Glieli ridai con un tap?')}),
    ('error', 'Error (no jokes)', {
        'en': ("Couldn't save to the server.", 'Your expense is safe on this phone. Try again.'),
        'it': ('Salvataggio sul server non riuscito.', 'La spesa è al sicuro su questo telefono. Riprova.')}),
    ('pay_error', 'Payment or dispute (no jokes)', {
        'en': ("The payment link didn't open.", 'Nothing was sent. Try again, or copy the IBAN.'),
        'it': ('Il link di pagamento non si è aperto.', "Non è stato inviato nulla. Riprova, oppure copia l'IBAN.")}),
    ('settled', 'Group settled (with stamp)', {
        'en': ('All square.', 'Nobody owes anybody. Until the next dinner.'),
        'it': ('Tana libera tutti!', 'Nessuno deve niente a nessuno. Fino alla prossima cena.')}),
]

SCAN = [
    ('Screen title', 'Sniff a receipt', 'Fiuta lo scontrino'),
    ('Camera hint', 'Fit the whole receipt in the frame.', 'Inquadra tutto lo scontrino.'),
    ('Reading', 'Sniffing out the items…', 'Sto fiutando le voci…'),
    ('Review', 'Check what I read. Fix anything that looks off.', 'Controlla quello che ho letto e correggi se serve.'),
    ('Assign', 'Tap who had what.', 'Tocca chi ha preso cosa.'),
    ('Shared item', 'Everyone', 'Tutti'),
    ('Unassigned warning', '1 item has no one yet.', '1 voce è ancora senza nessuno.'),
    ('Shared charges', 'Cover charge and service are shared in proportion.', 'Coperto e servizio sono divisi in proporzione.'),
    ('Claim link', 'Send the link: everyone picks their own.', 'Manda il link: ognuno sceglie il suo.'),
    ('Confirm button', 'Split €53.00', 'Dividi 53,00 €'),
    ('Scan failed (no jokes)', "Couldn't read this receipt. Try again in better light, or enter the items by hand.",
     'Lettura dello scontrino non riuscita. Riprova con più luce, oppure inserisci le voci a mano.'),
]

MARK_DO = [
    'Start from the one-colour build. Add colour only if the one-colour version already reads.',
    'Keep the five anchors: round ears, grey hood, pale heart-shaped face, two round eyes, pink nose at the chin.',
    'Flat fills only. At most four colours plus the nose.',
    'On plum: ears nose-pink, hood fur-light, face cream. On cream: ears plum, hood fur, face paper.',
    'Use the small build (no inner ears, no eye highlights, larger eyes and nose, wider seam) at 48 px and below.',
    'Keep clear space of one ear radius around the mark and one "o" height around a lockup.',
    'Export launcher icons as full-bleed squares; the platform applies the mask.',
]
MARK_DONT = [
    'No teeth, open mouth, hissing, claws or whiskers.',
    'No tail in the logo. In illustrations the tail is a short spiral in fur colour; never bare, long or ringed.',
    'No patches or mask around the eyes (raccoon).',
    'No bins, rubbish, roadkill, X-eyes, illness or death jokes. "Playing dead" always shows one eye open.',
    'No gradients, shadows, outlines, textures, 3D or rotation of the mark.',
    'Never let the mark stand in for the first "o" of the wordmark.',
    'Never recolour one half of the Split face freely; the right half is blush, the left is the face colour.',
    'No pointed ears, no flattened snout, no added accessories that cover eyes or nose.',
]
MASCOT_RULES = [
    'The mascot is the whole-faced opossum. The seam is a logo device for Split and never appears on the character.',
    'The mascot has a job in every scene: carrying receipts, playing dead when offline, delivering a nudge, stamping a settled group.',
    'Allowed places: empty states, onboarding, offline banner, nudges, settled state, marketing.',
    'Not allowed: on, inside or next to ad placements; next to payment-provider logos; in error messages, failed payments or disputes; in list rows; in the add-expense form.',
    'Playing dead describes the app or the user ("I\'m playing dead"), never a named friend.',
    'No ads in the add-expense flow, and no brand claim of "no ads".',
    'One mascot per screen. Decorative mascot images have empty alt text.',
]
SUBBRAND_RULES = [
    'Parent brand: "Opossum", wordmark `opossum`, whole heart face. It owns plum, cream, paper, fur and the pink nose.',
    'Product name: "Opossum <Product>" in prose and stores; lockup `opossum.<product>`, lowercase, one short functional word.',
    'Never "Opossum Pay", "Opossum Money", "Opossum Finance" or bare "Possum".',
    'Product mark = the parent head with exactly one change inside the heart-shaped face field that carries the product idea. Ears, hood, eyes and nose never change. Split: a vertical seam; the right half takes the product accent tint.',
    'One accent per product. Split owns nose-pink (tint: blush). Plum, cream, fur, typography, radius, voice and the owe/owed colours are shared by every product.',
    'A new accent must not be green or red (reserved for owed/owe), must reach 3:1 against plum, and needs a text-safe shade that reaches 4.5:1 on cream. The suffix takes the text-safe shade on light and the accent on plum.',
    'App tiles are always plum. Products differ by face treatment and accent, not by tile colour.',
    'A new product identity is a proposal until the owner approves it.',
]
