import { describe, expect, it } from 'vitest';
import { notPrinted, unknownCodes } from './suggestions';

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
});
