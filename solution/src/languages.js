// The interface languages: one JSON catalog per language in solution/public/i18n (served to the browser
// as /i18n/<code>.json). A language exists when its file parses and has _meta { name, locale }.
import fs from 'node:fs';

const CODE = /^[a-z]{2}$/;

const fileIn = (dir, name) => new URL(name, dir instanceof URL ? dir : new URL(`file:///${String(dir).replace(/\\/g, '/').replace(/^\/+/, '')}/`));

function validMeta(m) {
  if (!m || typeof m.name !== 'string' || !m.name.trim() || typeof m.locale !== 'string') return false;
  try {
    return Intl.PluralRules.supportedLocalesOf([m.locale]).length === 1;
  } catch {
    return false;
  }
}

// The catalog of one language, or null (unknown code, unreadable or invalid file).
export function readCatalog(dir, code) {
  if (typeof code !== 'string' || !CODE.test(code)) return null;
  try {
    const cat = JSON.parse(fs.readFileSync(fileIn(dir, `${code}.json`), 'utf8'));
    return cat && typeof cat === 'object' && !Array.isArray(cat) && validMeta(cat._meta) ? cat : null;
  } catch {
    return null;
  }
}

// [{ code, name, locale }] for every valid catalog, sorted by the language's own name.
export function listLanguages(dir) {
  let names;
  try {
    names = fs.readdirSync(fileIn(dir, '.'));
  } catch {
    return [];
  }
  return names
    .map((n) => /^([a-z]{2})\.json$/.exec(n)?.[1])
    .filter(Boolean)
    .map((code) => ({ code, cat: readCatalog(dir, code) }))
    .filter((x) => x.cat)
    .map(({ code, cat }) => ({ code, name: cat._meta.name, locale: cat._meta.locale }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
