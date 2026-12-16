import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  presenceCopy,
  roomStateText,
  coverWord,
  countsLine,
  undoText,
  meterCopy,
  casaStrip,
  fmtKw,
  fmtW,
  fmtKwh,
  fmtTemp,
  fmtHum,
  fmtClock,
  fmtDate,
  weatherLine,
  lastDataLine,
} from '../solution/public/format.js';
import { bulb, drop, weather } from '../solution/public/icons.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('it'); // these tests pin the Italian texts (tests/panel-english.test.js covers English)

const M = '−'; // real minus sign

const view = (over = {}) => ({
  presence: 'leave', homeCount: 1, residentName: 'Marco', automationsOn: true,
  roomsOnCount: 0, coversOpenCount: 0, ...over,
});

test('presenceCopy: leave with a name, without a name', () => {
  assert.deepEqual(presenceCopy(view({ roomsOnCount: 2, coversOpenCount: 1 })), {
    line: 'Sei a casa, Marco.', sub: '2 stanze accese · 1 tapparella aperta',
    button: { label: 'Esco di casa', kind: 'leave' },
  });
  assert.equal(presenceCopy(view({ residentName: null })).line, 'Sei a casa.');
  assert.equal(presenceCopy(view()).sub, 'Tutto spento');
});

test('presenceCopy: others has no button', () => {
  assert.deepEqual(presenceCopy(view({ presence: 'others', homeCount: 3, residentName: null })), {
    line: 'In casa siete in 3.', sub: 'Se esci, luci e tapparelle restano come sono.', button: null,
  });
});

test('presenceCopy: others without a usable homeCount drops the number', () => {
  for (const homeCount of [undefined, null, Number.NaN, 'x']) {
    const line = presenceCopy(view({ presence: 'others', homeCount, residentName: null })).line;
    assert.equal(line, "In casa c'è qualcun altro.");
  }
});

test('presenceCopy: arrive', () => {
  assert.deepEqual(presenceCopy(view({ presence: 'arrive', homeCount: 0, residentName: null, roomsOnCount: 1 })), {
    line: 'Eccoti a casa.', sub: '1 stanza accesa · tapparelle chiuse', button: { label: 'Sono a casa', kind: 'arrive' },
  });
});

test('presenceCopy: unknown (and missing view) has no button', () => {
  const unknown = { line: "Non so chi c'è in casa.", sub: 'Controlla il gruppo Residenti nelle impostazioni.', button: null };
  assert.deepEqual(presenceCopy(view({ presence: 'unknown', homeCount: 0, residentName: null })), unknown);
  assert.deepEqual(presenceCopy(null), unknown);
  assert.deepEqual(presenceCopy(view({ presence: 'garbage' })), unknown);
});

test('presenceCopy: guests override the line; the sub is the counts line (the guests box says "in pausa"); the button follows presence', () => {
  assert.deepEqual(presenceCopy(view({ automationsOn: false, roomsOnCount: 1 })), {
    line: 'Ci sono ospiti.', sub: '1 stanza accesa · tapparelle chiuse', button: { label: 'Esco di casa', kind: 'leave' },
  });
  assert.deepEqual(presenceCopy(view({ presence: 'arrive', homeCount: 0, automationsOn: false })).button,
    { label: 'Sono a casa', kind: 'arrive' });
  assert.deepEqual(presenceCopy(view({ presence: 'others', homeCount: 2, automationsOn: false })), {
    line: 'Ci sono ospiti.', sub: 'Tutto spento', button: null,
  });
});

test('countsLine: always both halves (prototype v23, ruling R12); all off', () => {
  assert.equal(countsLine(view()), 'Tutto spento');
  assert.equal(countsLine(view({ roomsOnCount: 1 })), '1 stanza accesa · tapparelle chiuse');
  assert.equal(countsLine(view({ roomsOnCount: 4 })), '4 stanze accese · tapparelle chiuse');
  assert.equal(countsLine(view({ coversOpenCount: 1 })), 'Luci spente · 1 tapparella aperta');
  assert.equal(countsLine(view({ coversOpenCount: 2 })), 'Luci spente · 2 tapparelle aperte');
  assert.equal(countsLine(view({ roomsOnCount: 4, coversOpenCount: 2 })), '4 stanze accese · 2 tapparelle aperte');
  assert.equal(countsLine(view({ roomsOnCount: 1, coversOpenCount: 1 })), '1 stanza accesa · 1 tapparella aperta');
  assert.equal(countsLine(null), 'Tutto spento');
});

test('roomStateText: off, on, on with brightness, partial, unavailable', () => {
  assert.equal(roomStateText({ onCount: 0, lightCount: 1, brightness: null }), 'Spenta');
  assert.equal(roomStateText({ onCount: 1, lightCount: 1, brightness: null }), 'Accesa');
  assert.equal(roomStateText({ onCount: 1, lightCount: 1, brightness: 60 }), 'Accesa · 60%');
  assert.equal(roomStateText({ onCount: 2, lightCount: 2, brightness: 45 }), 'Accesa · 45%');
  assert.equal(roomStateText({ onCount: 1, lightCount: 2, brightness: 80 }), '1 di 2 accese');
  assert.equal(roomStateText({ onCount: 3, lightCount: 4, brightness: null }), '3 di 4 accese');
  assert.equal(roomStateText({ onCount: 0, lightCount: 0, brightness: null, available: false }), 'Spenta');
  assert.equal(roomStateText(null), 'Spenta');
  assert.equal(roomStateText({ onCount: 1, lightCount: 1, brightness: 59.6 }), 'Accesa · 60%');
});

test('coverWord: every cover state', () => {
  assert.equal(coverWord({ state: 'open' }), 'aperta');
  assert.equal(coverWord({ state: 'closed' }), 'chiusa');
  assert.equal(coverWord({ state: 'partial', position: 40 }), 'a metà');
  assert.equal(coverWord({ state: 'opening' }), 'si apre…');
  assert.equal(coverWord({ state: 'closing' }), 'si chiude…');
  assert.equal(coverWord({ state: 'unavailable' }), '—');
  assert.equal(coverWord(null), '—');
});

test('undoText: every meta kind', () => {
  assert.equal(undoText({ kind: 'leave' }, 10), 'Esco: tra 10 s spengo e chiudo.');
  assert.equal(undoText({ kind: 'arrive' }, 3), 'Rientro: tra 3 s apro.');
  assert.equal(undoText({ kind: 'lights_off' }, 7), 'Luci spente.');
  assert.equal(undoText({ kind: 'covers', action: 'open' }, 9), 'Apro le tapparelle tra 9 s.');
  assert.equal(undoText({ kind: 'covers', action: 'close' }, 1), 'Chiudo le tapparelle tra 1 s.');
  assert.equal(undoText({ kind: 'leave' }, -2), 'Esco: tra 0 s spengo e chiudo.');
  assert.equal(undoText({ kind: 'leave' }, 4.2), 'Esco: tra 5 s spengo e chiudo.');
  assert.equal(undoText({ kind: 'nope' }, 4), '');
  assert.equal(undoText(null, 4), '');
});

const en = (over = {}) => ({ available: true, meterW: 1800, limitW: 4500, pct: 40, tier: 'calm', ...over });

test('meterCopy: keys on tier, not pct', () => {
  assert.deepEqual(meterCopy(en()), { message: 'Tutto tranquillo.', tier: 'calm' });
  assert.deepEqual(meterCopy(en({ meterW: 3420, pct: 76, tier: 'watch' })), { message: 'Occhio: sei al 76%.', tier: 'watch' });
  assert.deepEqual(meterCopy(en({ meterW: 4200, pct: 93, tier: 'near' })),
    { message: 'Sei a 4,2 kW su 4,5. Aspetta prima di accendere altro.', tier: 'near' });
  assert.deepEqual(meterCopy(en({ meterW: 4700, pct: 104, tier: 'over' })),
    { message: 'Oltre il limite: 4,7 kW su 4,5. Spegni qualcosa.', tier: 'over' });
  // pct disagrees with tier: tier wins
  assert.equal(meterCopy(en({ pct: 95, tier: 'calm' })).message, 'Tutto tranquillo.');
});

test('meterCopy: unavailable or missing energy shows a dash', () => {
  assert.deepEqual(meterCopy(en({ available: false })), { message: '—', tier: 'calm' });
  assert.deepEqual(meterCopy(null), { message: '—', tier: 'calm' });
});

test('meterCopy / casaStrip: non-finite meterW or pct give a dash, pct is an integer', () => {
  assert.deepEqual(meterCopy(en({ meterW: Number.NaN, tier: 'near' })), { message: '—', tier: 'near' });
  assert.deepEqual(meterCopy(en({ meterW: null, tier: 'over' })), { message: '—', tier: 'over' });
  assert.deepEqual(meterCopy(en({ pct: undefined, tier: 'watch' })), { message: '—', tier: 'watch' });
  assert.equal(meterCopy(en({ pct: 75.6, tier: 'watch' })).message, 'Occhio: sei al 76%.');
  assert.equal(casaStrip({ energy: en({ meterW: Number.NaN, tier: 'near' }) }), null);
});

test('casaStrip: null below 90 % (by tier), near and over messages', () => {
  assert.equal(casaStrip({ energy: en() }), null);
  assert.equal(casaStrip({ energy: en({ tier: 'watch', pct: 89 }) }), null);
  assert.deepEqual(casaStrip({ energy: en({ meterW: 4200, pct: 93, tier: 'near' }) }), { message: 'Sei a 4,2 kW su 4,5.', tier: 'near' });
  assert.deepEqual(casaStrip({ energy: en({ meterW: 4700, pct: 104, tier: 'over' }) }),
    { message: 'Oltre il limite: 4,7 kW su 4,5. Spegni qualcosa.', tier: 'over' });
  assert.equal(casaStrip({ energy: en({ tier: 'over', available: false }) }), null);
  assert.equal(casaStrip({ energy: null }), null);
  assert.equal(casaStrip(null), null);
});

test('fmtKw / fmtW / fmtKwh: Italian decimals, real minus, dash for missing', () => {
  assert.equal(fmtKw(4200), '4,2 kW');
  assert.equal(fmtKw(4249), '4,2 kW');
  assert.equal(fmtKw(0), '0,0 kW');
  assert.equal(fmtKw(-1500), `${M}1,5 kW`);
  assert.equal(fmtKw(-20), '0,0 kW');
  assert.equal(fmtKw(null), '—');
  assert.equal(fmtW(350.4), '350 W');
  assert.equal(fmtW(0), '0 W');
  assert.equal(fmtW(-12), `${M}12 W`);
  assert.equal(fmtW(undefined), '—');
  assert.equal(fmtKwh(7.44), '7,4 kWh');
  assert.equal(fmtKwh(186), '186,0 kWh');
  assert.equal(fmtKwh(Number.NaN), '—');
});

test('fmtTemp / fmtHum', () => {
  assert.equal(fmtTemp(23.34), '23,3°');
  assert.equal(fmtTemp(6), '6,0°');
  assert.equal(fmtTemp(-0.2), `${M}0,2°`);
  assert.equal(fmtTemp(-0.04), '0,0°');
  assert.equal(fmtTemp(-12.5), `${M}12,5°`);
  assert.equal(fmtTemp(null), '—');
  assert.equal(fmtHum(27.6), '28%');
  assert.equal(fmtHum(0), '0%');
  assert.equal(fmtHum(null), '—');
});

test('fmtClock / fmtDate', () => {
  assert.equal(fmtClock(new Date(2026, 11, 14, 8, 5)), '08:05');
  assert.equal(fmtClock(new Date(2026, 11, 14, 18, 42)), '18:42');
  assert.equal(fmtClock(new Date(2026, 11, 14, 0, 0)), '00:00');
  assert.equal(fmtDate(new Date(2026, 11, 14, 8, 42)), 'lunedì 14 dicembre');
  assert.equal(fmtDate(new Date(2026, 0, 1, 12, 0)), 'giovedì 1 gennaio');
  assert.equal(fmtDate(new Date(2026, 7, 16, 12, 0)), 'domenica 16 agosto');
});

test('lastDataLine', () => {
  assert.equal(lastDataLine(new Date(2026, 11, 14, 8, 42)), 'Ultimo dato: 08:42');
  assert.equal(lastDataLine(null), 'Ultimo dato: —');
});

test('weatherLine: whole-degree min/max with real minus, rain only when asked and present', () => {
  const w = { condition: 'cloudy', min: -1, max: 6.4, rainPct: 30, precipMm: 1.2 };
  assert.equal(weatherLine(w, false), `min ${M}1° · max 6°`);
  assert.equal(weatherLine(w, true), `min ${M}1° · max 6° · pioggia 30%`);
  assert.equal(weatherLine({ ...w, rainPct: null }, true), `min ${M}1° · max 6° · pioggia 1,2 mm`);
  assert.equal(weatherLine({ ...w, rainPct: null, precipMm: 0 }, true), `min ${M}1° · max 6°`);
  assert.equal(weatherLine({ ...w, rainPct: null, precipMm: null }, true), `min ${M}1° · max 6°`);
  assert.equal(weatherLine({ min: -0.4, max: null }, false), 'min 0°');
  assert.equal(weatherLine({ min: null, max: null }, true), '');
  assert.equal(weatherLine(null, true), '');
});

test('icons: colour must be #rrggbb (else the pesca token), size is coerced', () => {
  assert.match(bulb(true, 30, '#ff8a80'), /fill="#ff8a80"/);
  const bad = bulb(true, 30, '"/><script>alert(1)</script>');
  assert.doesNotMatch(bad, /script/);
  assert.match(bad, /fill="#F3B489"/);
  assert.match(bulb(false, '40'), /width="40"/);
  assert.match(bulb(false, 'x" onload="y'), /width="24"/);
  assert.doesNotMatch(drop(Number.NaN), /NaN/);
  assert.doesNotMatch(weather('sunny', -5), /width="-5"/);
});

test('format.js has no dead presence states', () => {
  const src = fs.readFileSync(new URL('../solution/public/format.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /suspended/);
});

test('panel scripts avoid APIs newer than Chromium 90 (Android 11 WebView)', () => {
  const dir = new URL('../solution/public/', import.meta.url);
  for (const f of ['format.js', 'app.js', 'icons.js', 'shell-model.js']) {
    const src = fs.readFileSync(new URL(f, dir), 'utf8');
    for (const re of [/Object\.hasOwn\b/, /\.at\(/, /structuredClone/, /\.findLast/, /\.toSorted/, /\?\?=|\|\|=|&&=/]) {
      assert.doesNotMatch(src, re, `${f} uses ${re}`);
    }
  }
});
