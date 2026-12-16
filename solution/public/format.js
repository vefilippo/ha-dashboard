// Pure formatting and copy helpers for the panel (no DOM). Copy is Italian, verbatim from the design.
// Must run on the Android 11 system WebView (Chromium ~90): only use APIs available there (see tests).

const MINUS = '−';
const DASH = '—';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Fixed decimals, Italian comma, real minus sign, never "−0".
function num(v, digits) {
  const s = Math.abs(v).toFixed(digits);
  const zero = Number(s) === 0;
  return `${v < 0 && !zero ? MINUS : ''}${s.replace('.', ',')}`;
}

// A plain number with fixed decimals (Italian comma, real minus), "—" when missing.
export const fmtDec = (v, digits) => (isNum(v) ? num(v, digits) : DASH);
export const fmtKw = (w) => (isNum(w) ? `${num(w / 1000, 1)} kW` : DASH);
export const fmtW = (w) => (isNum(w) ? `${num(w, 0)} W` : DASH);
export const fmtKwh = (k) => (isNum(k) ? `${num(k, 1)} kWh` : DASH);
export const fmtTemp = (t) => (isNum(t) ? `${num(t, 1)}°` : DASH);
export const fmtHum = (h) => (isNum(h) ? `${num(h, 0)}%` : DASH);

const pad2 = (n) => String(n).padStart(2, '0');
export const fmtClock = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

const WEEKDAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre',
  'ottobre', 'novembre', 'dicembre'];
export const fmtDate = (d) => `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

export const lastDataLine = (d) => `Ultimo dato: ${d ? fmtClock(d) : DASH}`;

// Header weather: today's min/max in whole degrees (forecast values), rain only if enabled and present.
export function weatherLine(w, showRain) {
  if (!w) return '';
  const parts = [];
  if (isNum(w.min)) parts.push(`min ${num(w.min, 0)}°`);
  if (isNum(w.max)) parts.push(`max ${num(w.max, 0)}°`);
  if (showRain) {
    if (isNum(w.rainPct)) parts.push(`pioggia ${num(w.rainPct, 0)}%`);
    else if (isNum(w.precipMm) && w.precipMm > 0) parts.push(`pioggia ${num(w.precipMm, 1)} mm`);
  }
  return parts.join(' · ');
}

const count = (v) => (isNum(v) && v > 0 ? Math.round(v) : 0);

// Both halves always (prototype v23, ruling R12), except everything off and closed.
export function countsLine(view) {
  const rooms = count(view?.roomsOnCount);
  const covers = count(view?.coversOpenCount);
  if (!rooms && !covers) return 'Tutto spento';
  const a = !rooms ? 'Luci spente' : rooms === 1 ? '1 stanza accesa' : `${rooms} stanze accese`;
  const b = !covers ? 'tapparelle chiuse' : covers === 1 ? '1 tapparella aperta' : `${covers} tapparelle aperte`;
  return `${a} · ${b}`;
}

const UNKNOWN = { line: "Non so chi c'è in casa.", sub: 'Controlla il gruppo Residenti nelle impostazioni.', button: null };

// Presence copy for Casa. Guests (automations off) override line and sub only; the button follows
// presence. "unknown" keeps its own copy even with guests (it is the actionable message).
export function presenceCopy(view) {
  const p = view?.presence;
  let out;
  if (p === 'leave') {
    out = {
      line: view.residentName ? `Sei a casa, ${view.residentName}.` : 'Sei a casa.',
      sub: countsLine(view),
      button: { label: 'Esco di casa', kind: 'leave' },
    };
  } else if (p === 'arrive') {
    out = { line: 'Eccoti a casa.', sub: countsLine(view), button: { label: 'Sono a casa', kind: 'arrive' } };
  } else if (p === 'others') {
    const n = isNum(view.homeCount) && view.homeCount >= 2 ? num(view.homeCount, 0) : null;
    out = { line: n ? `In casa siete in ${n}.` : "In casa c'è qualcun altro.", sub: 'Se esci, luci e tapparelle restano come sono.', button: null };
  } else {
    return { ...UNKNOWN };
  }
  if (view.automationsOn === false) {
    // The guests box under the button says "Automazioni di presenza in pausa".
    out.line = 'Ci sono ospiti.';
    out.sub = countsLine(view);
  }
  return out;
}

export function roomStateText(room) {
  const on = room?.onCount || 0;
  const total = room?.lightCount || 0;
  if (!on) return 'Spenta';
  if (on < total) return `${on} di ${total} accese`;
  return isNum(room.brightness) ? `Accesa · ${num(room.brightness, 0)}%` : 'Accesa';
}

const COVER_WORDS = { open: 'aperta', closed: 'chiusa', partial: 'a metà', opening: 'si apre…', closing: 'si chiude…' };
export function coverWord(cover) {
  const s = cover?.state;
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(COVER_WORDS, s) ? COVER_WORDS[s] : DASH;
}

export function undoText(meta, secondsLeft) {
  const s = Math.max(0, Math.ceil(isNum(secondsLeft) ? secondsLeft : 0));
  switch (meta?.kind) {
    case 'leave': return `Esco: tra ${s} s spengo e chiudo.`;
    case 'arrive': return `Rientro: tra ${s} s apro.`;
    case 'lights_off': return 'Luci spente.';
    case 'covers':
      if (meta.action === 'open') return `Apro le tapparelle tra ${s} s.`;
      if (meta.action === 'close') return `Chiudo le tapparelle tra ${s} s.`;
      return '';
    default: return '';
  }
}

const kwNum = (w) => num(w / 1000, 1);
const usable = (e) => Boolean(e) && e.available !== false;

// Meter message, keyed on the server's tier (calm | watch | near | over), never on pct.
export function meterCopy(energy) {
  if (!usable(energy)) return { message: DASH, tier: 'calm' };
  const kwOk = isNum(energy.meterW) && isNum(energy.limitW);
  const x = kwOk ? kwNum(energy.meterW) : '';
  const l = kwOk ? kwNum(energy.limitW) : '';
  switch (energy.tier) {
    case 'watch':
      return { message: isNum(energy.pct) ? `Occhio: sei al ${num(energy.pct, 0)}%.` : DASH, tier: 'watch' };
    case 'near':
      return { message: kwOk ? `Sei a ${x} kW su ${l}. Aspetta prima di accendere altro.` : DASH, tier: 'near' };
    case 'over':
      return { message: kwOk ? `Oltre il limite: ${x} kW su ${l}. Spegni qualcosa.` : DASH, tier: 'over' };
    default: return { message: 'Tutto tranquillo.', tier: 'calm' };
  }
}

// One-line strip under the Casa header: only from the "near" tier (≥ 90 % of the limit) up.
export function casaStrip(view) {
  const e = view?.energy;
  if (!usable(e) || !isNum(e.meterW) || !isNum(e.limitW)) return null;
  if (e.tier === 'near') return { message: `Sei a ${kwNum(e.meterW)} kW su ${kwNum(e.limitW)}.`, tier: 'near' };
  if (e.tier === 'over') return meterCopy(e);
  return null;
}
