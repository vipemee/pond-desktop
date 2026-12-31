// The texts of a program in its languages; for a page as for Node. English is the reference and the fallback.

const langOf = (tag) => String(tag).toLowerCase().split(/[-_]/)[0];
const placeholders = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join();

/**
 * [catalogues] is { en: { key: text }, fr: { ... } }, with {name} where a value goes.
 * use(['fr-CH', 'en']) picks the language; dates() is the tag for dates, undefined for the system's own.
 */
export function createTexts(catalogues) {
  let current = 'en';
  let tag;
  return {
    use(wanted) {
      tag = [].concat(wanted || []).find((x) => Object.hasOwn(catalogues, langOf(x)));
      current = tag ? langOf(tag) : 'en';
      if (current === 'en') tag = undefined;
      return current;
    },
    language: () => current,
    dates: () => tag,
    t(key, values = {}) {
      const text = catalogues[current][key] ?? catalogues.en[key] ?? key;
      return text.replace(/\{(\w+)\}/g, (all, name) => (Object.hasOwn(values, name) ? String(values[name]) : all));
    },
    /** All texts of the language, for a page that fills them in by itself. */
    all: () => ({ ...catalogues.en, ...catalogues[current] }),
  };
}

/** For a test: every language has every text and no other, with the same placeholders. Returns the faults. */
export function compareTexts(catalogues) {
  const faults = [];
  for (const [lang, texts] of Object.entries(catalogues)) {
    for (const key of new Set([...Object.keys(catalogues.en), ...Object.keys(texts)])) {
      if (!catalogues.en[key]) faults.push(`${key}: not in English`);
      else if (!texts[key]) faults.push(`${key}: not in ${lang}`);
      else if (placeholders(texts[key]) !== placeholders(catalogues.en[key])) faults.push(`${key}: other placeholders in ${lang}`);
    }
  }
  return faults;
}
