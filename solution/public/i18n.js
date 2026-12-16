// Interface language: one JSON file per language in /i18n/<code>.json (see docs/guide.md, "Add a language").
// A catalog is { _meta: { name, locale }, "<key>": "text with {placeholders}" | { one, other, ... } }.
// Plural objects are keyed by Intl.PluralRules categories and filled with params.count.
// Pure module: the panel, Settings, the models (and their tests) and the server all import it.

const FALLBACK_LOCALE = 'en-GB';

const fill = (text, params) => String(text).replace(/\{(\w+)\}/g, (m, name) => (Object.prototype.hasOwnProperty.call(params, name) && params[name] != null ? String(params[name]) : m));

const own = (obj, key) => obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key) && key !== '_meta';

// tr(key, params): the text in this language, else in English (fallback), else the key itself.
export function createTranslator({ code, catalog, fallback }) {
  const cat = catalog ?? {};
  const fb = fallback ?? {};
  const locale = typeof cat._meta?.locale === 'string' ? cat._meta.locale : FALLBACK_LOCALE;
  const rules = new Intl.PluralRules(locale);
  const fbRules = new Intl.PluralRules(typeof fb._meta?.locale === 'string' ? fb._meta.locale : FALLBACK_LOCALE);
  const pick = (value, params, pluralRules) => {
    if (typeof value === 'string') return fill(value, params);
    const n = Number(params.count);
    const form = Number.isFinite(n) ? pluralRules.select(n) : 'other';
    const text = typeof value[form] === 'string' ? value[form] : value.other;
    return typeof text === 'string' ? fill(text, params) : null;
  };
  function tr(key, params = {}) {
    const p = params ?? {};
    if (own(cat, key)) {
      const s = pick(cat[key], p, rules);
      if (s !== null) return s;
    }
    if (own(fb, key)) {
      const s = pick(fb[key], p, fbRules);
      if (s !== null) return s;
    }
    return key;
  }
  tr.code = code;
  tr.locale = locale;
  tr.has = (key) => own(cat, key);
  return tr;
}

// The active translator: set once the page (or a test, or the server) has loaded its language.
let active = null;

export function setTranslator(tr) {
  active = tr;
}

export function activeTranslator() {
  return active;
}

export function t(key, params) {
  return active ? active(key, params) : key;
}

const activeLocale = () => active?.locale ?? FALLBACK_LOCALE;

export function fmtNumber(value, { decimals = 0 } = {}) {
  return new Intl.NumberFormat(activeLocale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false }).format(value);
}

// The clock is 24-hour in every language (hourCycle h23).
export function fmtDateTime(date, options = {}) {
  return new Intl.DateTimeFormat(activeLocale(), { hourCycle: 'h23', ...options }).format(date);
}

// Validation errors travel as { code, params }; this words them ('errors.<code>'), joined with '; '.
export function renderErrors(errors, tr = active) {
  const say = tr ?? ((key) => key);
  return (Array.isArray(errors) ? errors : []).map((e) => {
    const key = `errors.${e?.code}`;
    const text = say(key, e?.params ?? {});
    // A code this language (and English) has no text for: a generic line naming the code.
    return text === key ? say('errors.generic', { code: String(e?.code) }) : text;
  }).join('; ');
}

// Browser only: fill static markup. data-i18n="key" sets the text; data-i18n-<attr>="key" sets that
// attribute (aria-label, title, placeholder).
export function applyTexts(root) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.getAttribute('data-i18n'));
  for (const attr of ['aria-label', 'title', 'placeholder']) {
    for (const el of root.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`)));
  }
}

// Browser only: fetch the language (and English, the fallback) and make it active. A failed download
// sets nothing and returns null, so the page can retry: raw keys (or English on an Italian wall) never show.
export async function loadLanguage(code) {
  const get = async (c) => {
    try {
      const r = await fetch(`/i18n/${encodeURIComponent(c)}.json`, { cache: 'no-cache' });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  };
  const [catalog, fallback] = await Promise.all([get(code), code === 'en' ? null : get('en')]);
  if (!catalog || (code !== 'en' && !fallback)) return null;
  const tr = createTranslator({ code, catalog, fallback: code === 'en' ? catalog : fallback });
  setTranslator(tr);
  return tr;
}
