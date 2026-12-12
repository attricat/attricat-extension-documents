import { describe, expect, it } from 'vitest';
import { builtins } from '../templates';
import { lineProblems, parseBody, parseTitle, serializeBody, serializeTitle } from './document';

const roundTrip = (body: string) => serializeBody(parseBody(body));

describe('body text and the editor document', () => {
  it('keeps the built-in templates as they are', () => {
    for (const template of builtins) expect(roundTrip(template.body)).toBe(template.body);
  });

  it('reads every kind of block the server renders', () => {
    const doc = parseBody(
      '# Title {{ sku }}\n## Sub\nFirst line\nsecond {{ price }}\n\n---\n{{ record.values }}\n| A | B |\n|---|:---:|\n| {{ x }} | 2 |',
    );
    expect(doc.toJSON().content.map((block: { type: string }) => block.type)).toEqual([
      'heading',
      'heading',
      'paragraph',
      'rule',
      'all_values',
      'table',
    ]);
    expect(doc.child(0).attrs.level).toBe(1);
    expect(doc.child(1).attrs.level).toBe(2);
    // Two lines without a blank between them are one paragraph.
    expect(doc.child(2).childCount).toBe(4);
    const table = doc.child(5);
    expect(table.child(0).child(1).type.name).toBe('table_header');
    expect(table.child(1).child(1).attrs.align).toBe('center');
    expect(table.child(1).child(0).child(0).attrs.code).toBe('x');
    // Blocks come back apart, with a blank line between each.
    expect(serializeBody(doc)).toBe(
      '# Title {{ sku }}\n\n## Sub\n\nFirst line\nsecond {{ price }}\n\n---\n\n{{ record.values }}\n\n| A | B |\n|---|:---:|\n| {{ x }} | 2 |',
    );
  });

  it('pads ragged tables, and keeps headerless tables left-aligned', () => {
    expect(roundTrip('| a |\n| b | c |')).toBe('| a |  |\n| b | c |');
    expect(roundTrip('|---|\n| a |')).toBe('| a |');
    expect(roundTrip('| a | b |\n| c | d |\n|---|---:|')).toBe('| a | b |\n| c | d |');
  });

  it('keeps what the server would not read as a mark as text', () => {
    const doc = parseBody('Price {{ Price Net }} and {{ open');
    expect(doc.child(0).childCount).toBe(1);
    expect(serializeBody(doc)).toBe('Price {{ Price Net }} and {{ open');
  });

  it('saves a pipe in a cell so it stays in its cell', () => {
    const doc = parseBody('| a |');
    const cell = doc.child(0).child(0).child(0);
    const edited = doc.replace(
      2 + 1,
      2 + 1 + cell.content.size,
      parseBody('| x |').child(0).child(0).child(0).slice(0),
    );
    expect(serializeBody(edited)).toBe('| x |');
    const piped = parseBody('a').type.schema.nodes.doc.create(null, [
      doc.child(0).copy(
        doc.child(0).content.replaceChild(
          0,
          doc.child(0).child(0).copy(
            doc.child(0).child(0).content.replaceChild(0, cell.type.create(null, doc.type.schema.text('1|2'))),
          ),
        ),
      ),
    ]);
    expect(serializeBody(piped)).toBe('| 1¦2 |');
  });

  it('finds paragraph lines that would print as another block', () => {
    const schema = parseBody('').type.schema;
    const { doc, paragraph, hard_break } = schema.nodes;
    const lines = ['# not a heading', 'fine', '| not a row', '----', '#fine'];
    const content = lines.flatMap((line, index) => [...(index ? [hard_break.create()] : []), schema.text(line)]);
    expect(lineProblems(doc.create(null, [paragraph.create(null, content)]))).toEqual([
      '# not a heading',
      '| not a row',
      '----',
    ]);
  });

  it('reads and writes a title on one line', () => {
    expect(serializeTitle(parseTitle('{{ title }} – {{ sku }}'))).toBe('{{ title }} – {{ sku }}');
    expect(parseTitle('{{ title }}').child(0).type.name).toBe('field');
    expect(serializeTitle(parseTitle(''))).toBe('');
  });

  it('reads an empty body as one empty paragraph', () => {
    expect(parseBody('').childCount).toBe(1);
    expect(serializeBody(parseBody('\n\n'))).toBe('');
  });
});
