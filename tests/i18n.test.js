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
