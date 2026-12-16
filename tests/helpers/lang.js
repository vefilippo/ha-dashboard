// Test helper: make a shipped language active, as the browser does after loadLanguage().
import { readCatalog } from '../../solution/src/languages.js';
import { createTranslator, setTranslator } from '../../solution/public/i18n.js';

export const I18N_DIR = new URL('../../solution/public/i18n/', import.meta.url);

export function useLanguage(code) {
  const tr = createTranslator({ code, catalog: readCatalog(I18N_DIR, code), fallback: readCatalog(I18N_DIR, 'en') });
  setTranslator(tr);
  return tr;
}
