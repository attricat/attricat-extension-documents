import { describe, expect, it } from 'vitest';
import { numberText, recordIdIn, sampleOf, valueText } from './sample';

const en = { words: 'en', numbers: 'en-US' };

describe('values as a run prints them', () => {
  it('formats numbers like server/core/src/format.rs', () => {
    expect(numberText('1234567.5', 'pl-PL')).toBe('1 234 567,5');
    expect(numberText('1234.5', 'pl-PL')).toBe('1234,5');
    expect(numberText('1234567.5', 'en-US')).toBe('1,234,567.5');
    expect(numberText('1234', 'en')).toBe('1,234');
    expect(numberText('-12345.25', 'de-DE')).toBe('-12.345,25');
    expect(numberText('1234567', 'und')).toBe('1234567');
    expect(numberText('1e21', 'en')).toBe('1e21');
    expect(numberText('-1234567', 'de-DE')).toBe('-1.234.567');
    expect(numberText('999', 'de')).toBe('999');
    expect(numberText('0.125', 'fr_FR')).toBe('0,125');
    expect(numberText('1234567.5', '')).toBe('1234567.5');
    expect(numberText('1234567.5', 'xx')).toBe('1234567.5');
    expect(valueText(true, { words: '', numbers: '' })).toBe('yes');
  });

  it('prints words, lists and text, and leaves out what does not print', () => {
    expect(valueText(true, { words: 'pl', numbers: 'en' })).toBe('tak');
    expect(valueText(false, en)).toBe('no');
    expect(valueText(['a', 2, { id: 'x' }], en)).toBe('a, 2');
    expect(valueText('  text  ', en)).toBe('text');
    expect(valueText('   ', en)).toBeNull();
    expect(valueText({ items: [] }, en)).toBeNull();
    expect(valueText(null, en)).toBeNull();
  });

  it('takes the default context’s values in code order, cut at 2000 characters', () => {
    const sample = sampleOf(
      {
        record: { id: 'r1' },
        blueprint: { blueprint: { name: 'Product' } },
        context: {
          default: { title: 'Łożysko', price: 12345.5, files: [{ id: 'f' }], long: 'x'.repeat(2100) },
          pl: { title: 'Inny' },
        },
      },
      { words: 'pl', numbers: 'pl-PL' },
    );
    expect([...sample.values.keys()]).toEqual(['long', 'price', 'title']);
    expect(sample.values.get('price')).toBe('12 345,5');
    expect(sample.values.get('title')).toBe('Łożysko');
    expect(sample.values.get('long')).toHaveLength(2000);
    expect(sample.blueprint).toBe('Product');
  });

  it('finds a record ID in an ID or a link', () => {
    const id = '0193c2f4-7a1e-7b3a-9c55-2f6f0c1d8e21';
    expect(recordIdIn(id)).toBe(id);
    expect(recordIdIn(`https://app.example/records/${id.toUpperCase()}?tab=x`)).toBe(id);
    expect(recordIdIn('price')).toBeNull();
  });
});
