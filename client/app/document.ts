/* The editor's documents and their text. A template's body is saved as the
 * line-based text the server component renders (server/core/src/template.rs,
 * `blocks`): the editor shows that text as the page it prints, and saves
 * what it shows back as that text. The schema allows only what the text
 * can say, so what someone writes here is what a document prints.
 *
 *   body text                   editor
 *   # Heading, ## Heading       heading, level 1 or 2
 *   lines without a blank       one paragraph, lines kept apart by breaks
 *   ---                         rule
 *   | a | b |, |---|---:|       table; a header row carries the alignment
 *   {{ record.values }} alone   all_values
 *   {{ code }}                  field, anywhere text goes
 *
 * Blank lines separate blocks. Text has no escapes, so a paragraph line
 * that would read as another block is reported (`lineProblems`), and a `|`
 * inside a cell is saved as `¦`. */
import { Fragment, Schema, Slice, type Node } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';

export type Align = 'left' | 'center' | 'right';

const markName = /^(?:[a-z0-9_-]{1,64}|record\.(?:id|fingerprint|values))$/;

export const recordValues = 'record.values';

const alignOf = (value: string | null | undefined): Align =>
  value === 'center' || value === 'right' ? value : 'left';

const field = {
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  draggable: true,
  attrs: { code: {} },
  toDOM: (node: Node) => ['span', { class: 'field', 'data-code': node.attrs.code }, `{{ ${node.attrs.code} }}`] as const,
  parseDOM: [{ tag: 'span[data-code]', getAttrs: (dom: HTMLElement) => ({ code: dom.getAttribute('data-code') }) }],
};

const text = { group: 'inline' };

export const bodySchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      toDOM: () => ['p', 0] as const,
      parseDOM: [{ tag: 'p' }],
    },
    heading: {
      group: 'block',
      content: '(text | field)*',
      attrs: { level: { default: 1 } },
      defining: true,
      toDOM: (node: Node) => [`h${node.attrs.level === 2 ? 3 : 2}`, 0] as const,
      parseDOM: [
        { tag: 'h1', attrs: { level: 1 } },
        { tag: 'h2', attrs: { level: 1 } },
        { tag: 'h3', attrs: { level: 2 } },
        { tag: 'h4', attrs: { level: 2 } },
      ],
    },
    rule: {
      group: 'block',
      toDOM: () => ['hr'] as const,
      parseDOM: [{ tag: 'hr' }],
    },
    all_values: {
      group: 'block',
      atom: true,
      selectable: true,
      toDOM: () => ['div', { class: 'all-values', 'data-all-values': '' }, `{{ ${recordValues} }}`] as const,
      parseDOM: [{ tag: 'div[data-all-values]' }],
    },
    ...tableNodes({
      tableGroup: 'block',
      cellContent: '(text | field)*',
      cellAttributes: {
        align: {
          default: 'left',
          getFromDOM: (dom) => alignOf(dom.style.textAlign),
          setDOMAttr: (value, attrs) => {
            if (value !== 'left') attrs.style = `${attrs.style ?? ''}text-align: ${value};`;
          },
        },
      },
    }),
    text,
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      toDOM: () => ['br'] as const,
      parseDOM: [{ tag: 'br' }],
    },
    field,
  },
});

/* A title: one line of text and fields. */
export const titleSchema = new Schema({
  nodes: {
    doc: { content: '(text | field)*' },
    text: {},
    field,
  },
});

/* Text with its `{{ name }}` marks as fields. Anything that is not a mark
 * the server would read (an unclosed `{{`, a name that is not a code)
 * stays text, so the person sees it and the checks name it. */
export const inlineNodes = (schema: Schema, line: string): Node[] => {
  const nodes: Node[] = [];
  let literal = '';
  const flush = () => {
    if (literal) nodes.push(schema.text(literal));
    literal = '';
  };
  let rest = line;
  for (;;) {
    const start = rest.indexOf('{{');
    const end = start < 0 ? -1 : rest.indexOf('}}', start + 2);
    if (end < 0) break;
    const name = rest.slice(start + 2, end).trim();
    if (markName.test(name)) {
      literal += rest.slice(0, start);
      flush();
      nodes.push(schema.nodes.field.create({ code: name }));
    } else {
      literal += rest.slice(0, end + 2);
    }
    rest = rest.slice(end + 2);
  }
  literal += rest;
  flush();
  return nodes;
};

const cellsOf = (line: string) =>
  line
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

/* A table's `|---|---:|` line, as its columns' alignment. */
const separatorOf = (line: string): Align[] | null => {
  const aligns: Align[] = [];
  for (const cell of cellsOf(line)) {
    const dashes = cell.replace(/^:+|:+$/g, '');
    if (!/^-+$/.test(dashes)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : 'left');
  }
  return aligns;
};

const tableOf = (header: string[] | null, aligns: Align[], rows: string[][]): Node | null => {
  const all = header ? [header, ...rows] : rows;
  if (all.length === 0) return null;
  const columns = Math.max(...all.map((row) => row.length));
  const { table, table_row, table_cell, table_header } = bodySchema.nodes;
  const rowOf = (cells: string[], isHeader: boolean) =>
    table_row.create(
      null,
      Array.from({ length: columns }, (_, column) =>
        (isHeader ? table_header : table_cell).create(
          { align: header ? (aligns[column] ?? 'left') : 'left' },
          inlineNodes(bodySchema, cells[column] ?? ''),
        ),
      ),
    );
  return table.create(null, all.map((cells, index) => rowOf(cells, header !== null && index === 0)));
};

const isRule = (line: string) => /^-{3,}$/.test(line);

/* A body's text as an editor document. */
export const parseBody = (body: string): Node => {
  const { paragraph, heading, rule, all_values, hard_break } = bodySchema.nodes;
  const blocks: Node[] = [];
  // The lines of the paragraph being read; a blank line or another block
  // ends it.
  let lines: Node[][] | null = null;
  const endParagraph = () => {
    if (lines) blocks.push(paragraph.create(null, lines.flatMap((line, index) => (index > 0 ? [hard_break.create(), ...line] : line))));
    lines = null;
  };
  const all = body.split(/\r?\n/).map((line) => line.trim());
  for (let index = 0; index < all.length; index += 1) {
    const line = all[index];
    if (line === '') {
      endParagraph();
    } else if (line.startsWith('## ') || line.startsWith('# ')) {
      endParagraph();
      const level = line.startsWith('## ') ? 2 : 1;
      blocks.push(heading.create({ level }, inlineNodes(bodySchema, line.slice(level + 1).trim())));
    } else if (isRule(line)) {
      endParagraph();
      blocks.push(rule.create());
    } else if (line.startsWith('|')) {
      endParagraph();
      let header: string[] | null = null;
      let aligns: Align[] = [];
      const rows: string[][] = [];
      while (index < all.length && all[index].startsWith('|')) {
        const separator = separatorOf(all[index]);
        if (separator === null) rows.push(cellsOf(all[index]));
        else if (rows.length === 1 && header === null) {
          header = rows.pop() ?? null;
          aligns = separator;
        }
        index += 1;
      }
      index -= 1;
      const table = tableOf(header, aligns, rows);
      if (table) blocks.push(table);
    } else {
      const parts = inlineNodes(bodySchema, line);
      if (parts.length === 1 && parts[0].type.name === 'field' && parts[0].attrs.code === recordValues) {
        endParagraph();
        blocks.push(all_values.create());
      } else {
        (lines ??= []).push(parts);
      }
    }
  }
  endParagraph();
  if (blocks.length === 0) blocks.push(paragraph.create());
  return bodySchema.nodes.doc.create(null, blocks);
};

/* A line's text and fields as template text. */
const lineText = (nodes: Node[], cell = false): string =>
  nodes
    .map((node) => {
      if (node.type.name === 'field') return `{{ ${node.attrs.code} }}`;
      const value = node.text ?? '';
      return cell ? value.replace(/\|/g, '¦') : value;
    })
    .join('')
    .trim();

const childrenOf = (node: Node): Node[] => {
  const children: Node[] = [];
  node.forEach((child) => children.push(child));
  return children;
};

/* A paragraph's lines: its content split at breaks. */
const paragraphLines = (paragraph: Node): string[] => {
  const lines: Node[][] = [[]];
  paragraph.forEach((child) => {
    if (child.type.name === 'hard_break') lines.push([]);
    else lines[lines.length - 1].push(child);
  });
  return lines.map((line) => lineText(line));
};

const separatorText: Record<Align, string> = { left: '---', center: ':---:', right: '---:' };

const tableText = (table: Node): string => {
  const rows = childrenOf(table);
  const hasHeader = rows.length > 0 && childrenOf(rows[0]).every((cell) => cell.type.name === 'table_header');
  const rowText = (row: Node) => `| ${childrenOf(row).map((cell) => lineText(childrenOf(cell), true)).join(' | ')} |`;
  const lines = rows.map(rowText);
  if (hasHeader) {
    const separator = childrenOf(rows[0]).map((cell) => separatorText[alignOf(cell.attrs.align)]);
    lines.splice(1, 0, `|${separator.join('|')}|`);
  }
  return lines.join('\n');
};

/* An editor document as a body's text. */
export const serializeBody = (doc: Node): string =>
  childrenOf(doc)
    .map((block) => {
      switch (block.type.name) {
        case 'heading': {
          const content = lineText(childrenOf(block));
          return content ? `${block.attrs.level === 2 ? '##' : '#'} ${content}` : '';
        }
        case 'rule':
          return '---';
        case 'all_values':
          return `{{ ${recordValues} }}`;
        case 'table':
          return tableText(block);
        default: {
          const lines = paragraphLines(block);
          // Blank lines inside a paragraph would split it, and blank lines
          // at its ends only add space that collapses into the gap.
          while (lines.length > 0 && lines[0] === '') lines.shift();
          while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
          return lines.join('\n');
        }
      }
    })
    .filter((text) => text !== '')
    .join('\n\n');

/* A title's text as an editor document. */
export const parseTitle = (title: string): Node =>
  titleSchema.nodes.doc.create(null, inlineNodes(titleSchema, title.replace(/\s*\n\s*/g, ' ')));

export const serializeTitle = (doc: Node): string => lineText(childrenOf(doc));

/* Paragraph lines the server would read as another kind of block. */
export const lineProblems = (doc: Node): string[] =>
  childrenOf(doc)
    .filter((block) => block.type.name === 'paragraph')
    .flatMap(paragraphLines)
    .filter((line) => line.startsWith('# ') || line.startsWith('## ') || line.startsWith('|') || isRule(line));

/* Pasted text: its `{{ code }}` marks become fields. */
export const withFields = (schema: Schema, slice: Slice): Slice => {
  const convert = (fragment: Fragment): Fragment => {
    const nodes: Node[] = [];
    fragment.forEach((node) => {
      if (node.isText && node.text?.includes('{{')) {
        for (const part of inlineNodes(schema, node.text)) nodes.push(part.isText ? part.mark(node.marks) : part);
      } else nodes.push(node.copy(convert(node.content)));
    });
    return Fragment.fromArray(nodes);
  };
  return new Slice(convert(slice.content), slice.openStart, slice.openEnd);
};
