import { describe, expect, it } from 'vitest';
import { builtins, problemOf, type Block } from '../templates';
import { contentOf, fromBlocks, parseBody, parseTitle, serializeTitle, toBlocks } from './document';

const text = (value: string) => ({ type: 'text', text: value }) as const;
const field = (code: string) => ({ type: 'field', code }) as const;

describe('a text body as blocks', () => {
  it('reads every kind of block the server reads', () => {
    expect(
      toBlocks(
        parseBody(
          '# Title {{ sku }}\n## Sub\nFirst line\nsecond {{ price }}\n\n---\n{{ record.values }}\n| A | B |\n|---|:---:|\n| {{ x }} | 2 |',
        ),
      ),
    ).toEqual([
      { type: 'heading', level: 1, text: [text('Title '), field('sku')] },
      { type: 'heading', level: 2, text: [text('Sub')] },
      // Two lines without a blank between them are one paragraph.
      { type: 'paragraph', lines: [[text('First line')], [text('second '), field('price')]] },
      { type: 'rule' },
      { type: 'values' },
      {
        type: 'table',
        header: true,
        aligns: ['left', 'center'],
        rows: [
          [[text('A')], [text('B')]],
          [[field('x')], [text('2')]],
        ],
      },
    ]);
  });

  it('pads ragged tables, and keeps headerless tables left-aligned', () => {
    const [ragged] = toBlocks(parseBody('| a |\n| b | c |'));
    expect(ragged).toMatchObject({ header: false, aligns: ['left', 'left'], rows: [[[text('a')], []], [[text('b')], [text('c')]]] });
    expect(toBlocks(parseBody('| a | b |\n| c | d |\n|---|---:|'))[0]).toMatchObject({ header: false, aligns: ['left', 'left'] });
  });

  it('keeps what the server would not read as a mark as text', () => {
    expect(toBlocks(parseBody('Price {{ Price Net }} and {{ open'))).toEqual([
      { type: 'paragraph', lines: [[text('Price {{ Price Net }} and {{ open')]] },
    ]);
  });

  it('reads the built-in templates into content the checks accept', () => {
    for (const template of builtins) {
      const content = contentOf(template);
      expect(content.length).toBeGreaterThan(0);
      expect(problemOf({ ...template, body: undefined, content })).toBeNull();
    }
  });
});

describe('content and the editor document', () => {
  const layout: Block[] = [
    { type: 'heading', level: 1, text: [text('Offer '), field('title')] },
    {
      type: 'columns',
      widths: [1, 2],
      columns: [
        [{ type: 'box', border: true, fill: false, content: [{ type: 'paragraph', lines: [[field('sku')], [text('net')]] }] }],
        [
          { type: 'table', header: true, aligns: ['left', 'right'], rows: [[[text('Field')], [text('Value')]], [[text('Price')], [field('price')]]] },
          { type: 'values' },
        ],
      ],
    },
    // A gap between blocks stays.
    { type: 'paragraph', lines: [[]] },
    { type: 'box', border: false, fill: true, content: [{ type: 'rule' }] },
  ];

  it('comes back as it went in', () => {
    expect(toBlocks(fromBlocks(layout))).toEqual(layout);
    expect(problemOf({ id: 'offer', name: 'Offer', content: layout })).toBeNull();
  });

  it('leaves room to type after a container, without saving it', () => {
    const doc = fromBlocks(layout);
    expect(doc.lastChild?.type.name).toBe('paragraph');
    expect(toBlocks(doc)).toHaveLength(layout.length);
  });

  it('gives an empty container a paragraph, and saves it empty', () => {
    const empty: Block[] = [{ type: 'columns', widths: [1, 1], columns: [[], []] }];
    const doc = fromBlocks(empty);
    expect(doc.child(0).child(0).child(0).type.name).toBe('paragraph');
    expect(toBlocks(doc)).toEqual(empty);
    expect(problemOf({ id: 'a', name: 'A', content: empty })).toEqual({ kind: 'body_length' });
  });

  it('allows columns only on the page, and boxes not inside boxes', () => {
    const doc = fromBlocks(layout);
    const { columns, column, box, paragraph } = doc.type.schema.nodes;
    expect(column.validContent(columns.createAndFill()!.content)).toBe(false);
    expect(box.validContent(box.create(null, paragraph.create()).content)).toBe(true);
    expect(() => box.create(null, [box.create(null, paragraph.create())]).check()).toThrow();
    expect(() => column.create(null, [columns.createAndFill()!]).check()).toThrow();
  });

  it('reads and writes a title on one line', () => {
    expect(serializeTitle(parseTitle('{{ title }} – {{ sku }}'))).toBe('{{ title }} – {{ sku }}');
    expect(parseTitle('{{ title }}').child(0).type.name).toBe('field');
    expect(serializeTitle(parseTitle(''))).toBe('');
  });

  it('reads an empty body as no blocks', () => {
    expect(parseBody('').childCount).toBe(1);
    expect(toBlocks(parseBody('\n\n'))).toEqual([]);
  });
});
