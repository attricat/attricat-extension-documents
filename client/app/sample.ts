/* A template filled in with one record's values, as a run in the default
 * context prints it. The record is read through the viewer's own session
 * (`attricat.request`), so a preview shows only what they may read.
 *
 * Values print as the server component prints them: keep `valueText` and
 * `numberText` in step with `scalar_text` (server/component/src/operation.rs)
 * and server/core/src/format.rs. */

/* What the preview needs from `GET /api/v1/records/<id>`. */
export type RecordRead = {
  record: { id: string };
  blueprint?: { blueprint?: { name?: string; code?: string } };
  /* Each context's own values by attribute code, by context code. */
  context?: Record<string, Record<string, unknown>>;
};

export type Locales = { words: string; numbers: string };

/* A record's printed values, and what identifies it. */
export type Sample = {
  id: string;
  blueprint: string;
  /* The record's label as Attricat shows it, when the picker gave one. */
  label?: string;
  values: Map<string, string>;
};

export const defaultContext = 'default';
const maximumValueChars = 2000;
const noBreakSpace = ' ';

const languageOf = (locale: string) => locale.split(/[-_]/)[0].toLowerCase();

type Numbers = { decimal: string; group: string | null; minGrouped: number };

const numbersFor = (locale: string): Numbers => {
  const grouped = (decimal: string, group: string, minGrouped: number) => ({ decimal, group, minGrouped });
  const language = languageOf(locale);
  if (['en', 'ja', 'zh', 'ko', 'he', 'th'].includes(language)) return grouped('.', ',', 4);
  if (language === 'pl') return grouped(',', noBreakSpace, 5);
  if (language === 'es') return grouped(',', '.', 5);
  if (['de', 'nl', 'it', 'pt', 'da', 'tr', 'id', 'el', 'ro', 'hr', 'sl'].includes(language)) return grouped(',', '.', 4);
  if (['fr', 'cs', 'sk', 'ru', 'uk', 'sv', 'nb', 'no', 'fi', 'bg', 'hu', 'lt', 'lv', 'et'].includes(language))
    return grouped(',', noBreakSpace, 4);
  return { decimal: '.', group: null, minGrouped: Infinity };
};

/* A number's text in a locale's separators, never rounded. */
export const numberText = (text: string, locale: string): string => {
  const sign = text.startsWith('-') ? '-' : '';
  const digits = sign ? text.slice(1) : text;
  const [integer, fraction, extra] = digits.split('.');
  const plain = (part: string | undefined) => part !== undefined && /^[0-9]+$/.test(part);
  if (extra !== undefined || !plain(integer) || (fraction !== undefined && !plain(fraction))) return text;
  const numbers = numbersFor(locale);
  let out = sign;
  if (numbers.group !== null && integer.length >= numbers.minGrouped) {
    for (let index = 0; index < integer.length; index += 1) {
      if (index > 0 && (integer.length - index) % 3 === 0) out += numbers.group;
      out += integer[index];
    }
  } else out += integer;
  if (fraction !== undefined) out += numbers.decimal + fraction;
  return out;
};

const booleanText = (value: boolean, locale: string) => {
  const language = languageOf(locale);
  if (language === 'pl') return value ? 'tak' : 'nie';
  if (language === 'de') return value ? 'ja' : 'nein';
  return value ? 'yes' : 'no';
};

/* A saved value's printed text, or null for one that does not print
 * (files, relationships, JSON objects, empty text). */
export const valueText = (value: unknown, locales: Locales): string | null => {
  if (typeof value === 'string') return value.trim() ? value.trim() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? numberText(String(value), locales.numbers) : null;
  if (typeof value === 'boolean') return booleanText(value, locales.words);
  if (Array.isArray(value)) {
    const parts = value.map((item) => valueText(item, locales)).filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(', ') : null;
  }
  return null;
};

const truncate = (text: string) => {
  const characters = [...text];
  return characters.length > maximumValueChars ? characters.slice(0, maximumValueChars).join('') : text;
};

/* The values a run in the default context prints for a record, by code in
 * code order. */
export const sampleOf = (read: RecordRead, locales: Locales): Sample => {
  const saved = read.context?.[defaultContext] ?? {};
  const values = new Map<string, string>();
  for (const code of Object.keys(saved).sort()) {
    const raw = saved[code];
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in raw ? (raw as { value: unknown }).value : raw;
    const text = valueText(entry, locales);
    if (text !== null) values.set(code, truncate(text));
  }
  return { id: read.record.id, blueprint: read.blueprint?.blueprint?.name ?? '', values };
};

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/* The record ID in what someone pasted: an ID or a link to a record. */
export const recordIdIn = (text: string): string | null => text.match(uuid)?.[0].toLowerCase() ?? null;

export const recordPath = (id: string) => `/api/v1/records/${id}`;
