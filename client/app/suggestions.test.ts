import { describe, expect, it } from 'vitest';
import { keepBlueprint, keptBlueprint, notPrinted, suggestionsKeyOf, unknownCodes } from './suggestions';
import { storagePrefix } from '../library';
import type { Storage } from '../library';

const field = (code: string, value_type: string) => ({
  code,
  name: code,
  description: null,
  value_type,
  cardinality: null,
  context_editable: null,
});

describe('field suggestions', () => {
  it('offers the value types a document prints', () => {
    for (const type of ['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'time'])
      expect(notPrinted({ value_type: type }), type).toBeNull();
    expect(notPrinted({ value_type: 'file' })).toBe('file');
    expect(notPrinted({ value_type: 'relationship' })).toBe('relationship');
    expect(notPrinted({ value_type: 'owned_records' })).toBe('relationship');
    expect(notPrinted({ value_type: 'json' })).toBe('json');
  });

  it('names the template’s fields the blueprint lacks, never record fields', () => {
    const blueprint = { attributes: [field('name', 'string'), field('price', 'number')] };
    expect(unknownCodes(['name', 'prcie', 'record.id', 'sku'], blueprint)).toEqual(['prcie', 'sku']);
  });

  it('keeps the blueprint apart from the templates', async () => {
    const kept = new Map<string, unknown>();
    const storage = {
      get: async ({ key }: { key: string }) => (kept.has(key) ? { key, value: kept.get(key), revision: 1 } : null),
      set: async ({ key, value }: { key: string; value: unknown }) => void kept.set(key, value),
    } as unknown as Storage;
    expect(suggestionsKeyOf('offer').startsWith(storagePrefix)).toBe(false);
    expect(await keptBlueprint(storage, 'offer')).toBeNull();
    await keepBlueprint(storage, 'offer', 'b-1');
    expect(await keptBlueprint(storage, 'offer')).toBe('b-1');
    kept.set(suggestionsKeyOf('label'), 'not a choice');
    expect(await keptBlueprint(storage, 'label')).toBeNull();
  });
});
