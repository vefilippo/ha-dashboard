import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTranslator, fmtNumber, fmtDateTime } from '../solution/public/i18n.js';
import { listLanguages, readCatalog } from '../solution/src/languages.js';
import { useLanguage, I18N_DIR } from './helpers/lang.js';

test('translator: lookup, placeholders, unknown placeholder kept', () => {
  const tr = createTranslator({ code: 'en', catalog: { _meta: { name: 'English', locale: 'en-GB' }, a: 'Hi {name} {x}' }, fallback: {} });
  assert.equal(tr('a', { name: 'Anna' }), 'Hi Anna {x}');
  assert.equal(tr.code, 'en');
  assert.equal(tr.locale, 'en-GB');
  assert.equal(tr.has('a'), true);
  assert.equal(tr.has('b'), false);
});

test('translator: plural by Intl.PluralRules, other as fallback form', () => {
  const tr = createTranslator({ code: 'it', catalog: { _meta: { name: 'Italiano', locale: 'it-IT' }, n: { one: '{count} luce', other: '{count} luci' } }, fallback: {} });
  assert.equal(tr('n', { count: 1 }), '1 luce');
  assert.equal(tr('n', { count: 3 }), '3 luci');
  assert.equal(tr('n', { count: 0 }), '0 luci');
});

test('translator: missing key -> English fallback -> key', () => {
  const tr = createTranslator({ code: 'it', catalog: { _meta: { name: 'Italiano', locale: 'it-IT' } }, fallback: { b: 'B en' } });
  assert.equal(tr('b'), 'B en');
  assert.equal(tr('zzz'), 'zzz');
});

test('fmtNumber and fmtDateTime follow the active locale; clock is 24 h', () => {
  useLanguage('en');
  assert.equal(fmtNumber(4.2, { decimals: 1 }), '4.2');
  assert.equal(fmtDateTime(new Date(2026, 11, 16, 15, 5), { hour: '2-digit', minute: '2-digit' }), '15:05');
  useLanguage('it');
  assert.equal(fmtNumber(4.2, { decimals: 1 }), '4,2');
  assert.equal(fmtDateTime(new Date(2026, 11, 16, 9, 5), { hour: '2-digit', minute: '2-digit' }), '09:05');
});

const placeholders = (v) => {
  const texts = typeof v === 'string' ? [v] : Object.values(v ?? {});
  return [...new Set(texts.flatMap((s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort();
};
const isPlural = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Every *.json in the folder must be a usable language (listLanguages would quietly skip a broken one,
// so a contributor's file would pass the tests and never appear): name, JSON, _meta, locale.
function catalogProblems(dir) {
  const d = dir instanceof URL ? dir : new URL(`file:///${String(dir).replace(/\\/g, '/').replace(/^\/+/, '')}/`);
  const problems = [];
  for (const f of fs.readdirSync(d).filter((n) => n.endsWith('.json'))) {
    const code = f.slice(0, -5);
    if (!/^[a-z]{2}$/.test(code)) { problems.push(`${f}: the name must be a two-letter ISO 639-1 code, e.g. de.json`); continue; }
    let cat;
    try { cat = JSON.parse(fs.readFileSync(new URL(f, d), 'utf8')); } catch (e) { problems.push(`${f}: not valid JSON (${e.message})`); continue; }
    if (!cat?._meta?.name) problems.push(`${f}: _meta.name missing`);
    if (!cat?._meta?.locale) problems.push(`${f}: _meta.locale missing`);
    else if (Intl.PluralRules.supportedLocalesOf([cat._meta.locale]).length !== 1) problems.push(`${f}: _meta.locale "${cat._meta.locale}" is not supported`);
    if (!problems.some((x) => x.startsWith(f)) && !readCatalog(d, code)) problems.push(`${f}: rejected by readCatalog`);
  }
  return problems;
}

test('catalogs: every language has exactly the keys of en.json, the same placeholders, and every plural form its locale needs', () => {
  const langs = listLanguages(I18N_DIR);
  assert.ok(langs.some((l) => l.code === 'en') && langs.some((l) => l.code === 'it'), 'en and it ship');
  const en = readCatalog(I18N_DIR, 'en');
  const keys = (c) => Object.keys(c).filter((k) => k !== '_meta').sort();
  const problems = [];
  for (const { code, locale } of langs) {
    const cat = readCatalog(I18N_DIR, code);
    const rules = new Intl.PluralRules(locale);
    const needed = [...new Set(Array.from({ length: 201 }, (_, n) => rules.select(n)))];
    for (const k of keys(en)) if (!(k in cat)) problems.push(`${code}: ${k}: missing`);
    for (const k of keys(cat)) {
      if (!(k in en)) { problems.push(`${code}: ${k}: not in en.json`); continue; }
      const v = cat[k];
      if (typeof v !== 'string' && !isPlural(v)) { problems.push(`${code}: ${k}: must be a text or plural forms`); continue; }
      if (isPlural(v)) for (const f of needed) if (typeof v[f] !== 'string') problems.push(`${code}: ${k}: plural form "${f}" missing`);
      if (placeholders(v).join() !== placeholders(en[k]).join()) problems.push(`${code}: ${k}: placeholders {${placeholders(v)}} differ from en {${placeholders(en[k])}}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('listLanguages: sorted by own name, files without valid _meta skipped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-'));
  fs.writeFileSync(path.join(dir, 'it.json'), JSON.stringify({ _meta: { name: 'Italiano', locale: 'it-IT' } }));
  fs.writeFileSync(path.join(dir, 'en.json'), JSON.stringify({ _meta: { name: 'English', locale: 'en-GB' } }));
  fs.writeFileSync(path.join(dir, 'xx.json'), JSON.stringify({ hello: 'no meta' }));
  fs.writeFileSync(path.join(dir, 'broken.json'), '{ nope');
  fs.writeFileSync(path.join(dir, 'Bad.json'), JSON.stringify({ _meta: { name: 'Bad', locale: 'en-GB' } }));
  assert.deepEqual(listLanguages(dir), [
    { code: 'en', name: 'English', locale: 'en-GB' },
    { code: 'it', name: 'Italiano', locale: 'it-IT' },
  ]);
  assert.equal(readCatalog(dir, 'zz'), null);
  assert.equal(readCatalog(dir, '../en'), null, 'only plain codes are read');
});


test('every validation error code has a text in every shipped language', () => {
  const src = ['solution/src/config.js', 'solution/public/settings-model.js']
    .map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  const found = new Set([...src.matchAll(/\bE\('([a-z][\w.]+)'/g), ...src.matchAll(/\bcode: '([a-z][\w.]+)'/g)].map((m) => m[1]));
  for (const field of ['kelvin', 'rgb']) found.add(`preset.${field}`); // built as `preset.${field}`
  assert.ok(found.size > 30, `found only ${found.size} codes`);
  const missing = [];
  for (const { code } of listLanguages(I18N_DIR)) {
    const cat = readCatalog(I18N_DIR, code);
    for (const c of found) if (!(`errors.${c}` in cat)) missing.push(`${code}: errors.${c}`);
  }
  assert.deepEqual(missing, []);
});

test('loadLanguage: a failed download sets nothing and returns null (the page retries); a good one becomes active', async () => {
  const { loadLanguage, activeTranslator, setTranslator, t } = await import('../solution/public/i18n.js');
  const realFetch = globalThis.fetch;
  const en = readCatalog(I18N_DIR, 'en');
  const it = readCatalog(I18N_DIR, 'it');
  try {
    setTranslator(null);
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal(await loadLanguage('it'), null);
    assert.equal(activeTranslator(), null, 'no half-loaded language: raw keys must never reach the wall');
    globalThis.fetch = async (url) => (String(url).includes('/it.json') ? { ok: false } : { ok: true, json: async () => en });
    assert.equal(await loadLanguage('it'), null, 'Italian missing: do not show English on an Italian wall');
    globalThis.fetch = async (url) => ({ ok: true, json: async () => (String(url).includes('/it.json') ? it : en) });
    const tr = await loadLanguage('it');
    assert.equal(tr.code, 'it');
    assert.equal(t('common.noResponse'), 'Non ha risposto. Riprova.');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('catalog check: a broken or misnamed language file is reported, never skipped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-'));
  fs.copyFileSync(new URL('en.json', I18N_DIR), path.join(dir, 'en.json'));
  fs.writeFileSync(path.join(dir, 'de.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'fr.json'), JSON.stringify({ hello: 'no meta' }));
  fs.writeFileSync(path.join(dir, 'pt-BR.json'), JSON.stringify({ _meta: { name: 'Português', locale: 'pt-BR' } }));
  const problems = catalogProblems(dir);
  for (const f of ['de.json', 'fr.json', 'pt-BR.json']) assert.ok(problems.some((p) => p.startsWith(f)), `${f}: ${JSON.stringify(problems)}`);
  assert.deepEqual(catalogProblems(I18N_DIR), [], 'the shipped files are all valid');
});
