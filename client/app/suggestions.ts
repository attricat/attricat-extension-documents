/* Field suggestions from a blueprint. Each template can remember a blueprint
 * whose attributes Insert field offers. It is kept in the extension's storage
 * under `suggestions/<template id>`, apart from the template, so runs and the
 * server component never see it. */
import type { BlueprintAttribute, BlueprintSummary } from '@attricat/extension';
import type { Storage } from '../library';

export const suggestionsPrefix = 'suggestions/';
export const suggestionsKeyOf = (templateId: string) => `${suggestionsPrefix}${templateId}`;

type Kept = { blueprint_id: string };

const isKept = (value: unknown): value is Kept =>
  typeof value === 'object' && value !== null && typeof (value as Kept).blueprint_id === 'string';

/* The blueprint kept for a template, or null when none is. */
export const keptBlueprint = async (storage: Storage, templateId: string): Promise<string | null> => {
  const entry = await storage.get<{ value?: unknown } | null>({ key: suggestionsKeyOf(templateId) });
  return isKept(entry?.value) ? entry.value.blueprint_id : null;
};

/* Keeps a template's blueprint. Saving needs the right to change the
 * extension's storage; without it the choice lasts only for this visit. */
export const keepBlueprint = (storage: Storage, templateId: string, blueprintId: string) =>
  storage.set({ key: suggestionsKeyOf(templateId), value: { blueprint_id: blueprintId } satisfies Kept });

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

/* The template's attribute codes that the blueprint has no attribute for.
 * Only a hint: one template can serve records of several blueprints. */
export const unknownCodes = (codes: readonly string[], blueprint: Pick<BlueprintSummary, 'attributes'>) => {
  const known = new Set(blueprint.attributes.map((attribute) => attribute.code));
  return codes.filter((code) => !code.startsWith('record.') && !known.has(code));
};
