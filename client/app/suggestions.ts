/* Field suggestions from the blueprint whose templates are open: Insert field
 * offers its attributes, and the page names the codes it lacks. */
import type { BlueprintAttribute, BlueprintSummary } from '@attricat/extension';

/* Value types a document prints, as the operation's `scalar_text` and
 * sample.ts do: text, numbers, yes/no, and dates and times, which are saved
 * as text. Files, relationships, owned records and JSON print nothing. */
const printableTypes = new Set(['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'time']);

export type NotPrinted = 'file' | 'relationship' | 'json';

/* Why an attribute's values never print, or null when they do. */
export const notPrinted = (attribute: Pick<BlueprintAttribute, 'value_type'>): NotPrinted | null => {
  if (printableTypes.has(attribute.value_type)) return null;
  if (attribute.value_type === 'file') return 'file';
  if (attribute.value_type === 'relationship' || attribute.value_type === 'owned_records') return 'relationship';
  return 'json';
};

/* The template's attribute codes that the blueprint has no attribute for. */
export const unknownCodes = (codes: readonly string[], blueprint: Pick<BlueprintSummary, 'attributes'>) => {
  const known = new Set(blueprint.attributes.map((attribute) => attribute.code));
  return codes.filter((code) => !code.startsWith('record.') && !known.has(code));
};
