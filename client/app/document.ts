/* The editor's documents and the template content they hold. A template's
 * content is a tree of blocks (../templates.ts, `Block`) that the server
 * component sets with Typst (server/core/src/render.rs): the editor shows
 * it as the page it prints, and saves what it shows back as blocks. The
 * schema allows only what the blocks can say, so what someone writes here
 * is what a document prints.
 *
 *   blocks                      editor
 *   heading, level 1 or 2       heading
 *   paragraph lines             one paragraph, lines kept apart by breaks
 *   rule                        rule
 *   table                       table; a header row carries the alignment
 *   values                      all_values
 *   columns                     columns of 2-3 column nodes, each with a width
 *   box                         box, with a border and/or a background
 *   field                       field, anywhere text goes
 *
 * Columns hold blocks and boxes; boxes hold blocks. So columns are never
 * inside columns, nor boxes inside boxes, as the server requires.
 *
 * Templates saved by Documents 0.5.0 and earlier have a text body, which
 * `parseBody` reads (as server/core/src/template.rs, `blocks`, does). */
import { Fragment, Schema, Slice, type Node } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';
import { maximumSideBySide, maximumWidth, type Align, type Block, type Inline, type Line, type Template } from '../templates';

export type { Align };

const markName = /^(?:[a-z0-9_-]{1,64}|record\.(?:id|fingerprint|values))$/;

export const recordValues = 'record.values';

const alignOf = (value: string | null | undefined): Align =>
  value === 'center' || value === 'right' ? value : 'left';

const widthOf = (value: unknown): number => {
  const width = Number(value);
  return Number.isInteger(width) ? Math.min(Math.max(width, 1), maximumWidth) : 1;
};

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
    doc: { content: '(block | columns | box)+' },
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
    columns: {
      content: `column{2,${maximumSideBySide}}`,
      isolating: true,
      toDOM: () => ['div', { class: 'layout-columns', 'data-columns': '' }, 0] as const,
      parseDOM: [{ tag: 'div[data-columns]' }],
    },
    column: {
      content: '(block | box)+',
      attrs: { width: { default: 1 } },
      isolating: true,
      toDOM: (node: Node) =>
        ['div', { class: 'layout-column', 'data-width': String(node.attrs.width), style: `flex-grow: ${node.attrs.width}` }, 0] as const,
      parseDOM: [{ tag: 'div[data-width]', getAttrs: (dom: HTMLElement) => ({ width: widthOf(dom.dataset.width) }) }],
    },
    box: {
      content: 'block+',
      attrs: { border: { default: true }, fill: { default: false } },
      isolating: true,
      toDOM: (node: Node) =>
        [
          'div',
          {
            class: `layout-box${node.attrs.border ? ' layout-box-border' : ''}${node.attrs.fill ? ' layout-box-fill' : ''}`,
            'data-box': '',
            'data-border': String(node.attrs.border),
            'data-fill': String(node.attrs.fill),
          },
          0,
        ] as const,
      parseDOM: [
        {
          tag: 'div[data-box]',
          getAttrs: (dom: HTMLElement) => ({ border: dom.dataset.border !== 'false', fill: dom.dataset.fill === 'true' }),
        },
      ],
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

/* A text body (Documents 0.5.0 and earlier) as an editor document. */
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

const childrenOf = (node: Node): Node[] => {
  const children: Node[] = [];
  node.forEach((child) => children.push(child));
  return children;
};

/* ------------------------------------------------- editor and blocks -- */

/* Text and fields as a line: adjacent text joined, nothing empty. */
const lineOf = (nodes: Node[]): Line => {
  const line: Line = [];
  for (const node of nodes) {
    if (node.type.name === 'field') line.push({ type: 'field', code: node.attrs.code });
    else if (node.isText && node.text) {
      const last = line[line.length - 1];
      if (last?.type === 'text') last.text += node.text;
      else line.push({ type: 'text', text: node.text });
    }
  }
  return line;
};

/* A paragraph's lines: its content split at breaks. */
const paragraphLines = (paragraph: Node): Line[] => {
  const lines: Node[][] = [[]];
  paragraph.forEach((child) => {
    if (child.type.name === 'hard_break') lines.push([]);
    else lines[lines.length - 1].push(child);
  });
  return lines.map(lineOf);
};

const isEmptyParagraph = (block: Block) => block.type === 'paragraph' && block.lines.every((line) => line.length === 0);

/* The blocks a container holds. Empty paragraphs at its end are where the
 * cursor waits for more, not gaps, so they are left out. */
const blocksIn = (container: Node): Block[] => {
  const blocks = childrenOf(container).map(blockOf);
  while (blocks.length > 0 && isEmptyParagraph(blocks[blocks.length - 1])) blocks.pop();
  return blocks;
};

const blockOf = (node: Node): Block => {
  switch (node.type.name) {
    case 'heading':
      return { type: 'heading', level: node.attrs.level === 2 ? 2 : 1, text: lineOf(childrenOf(node)) };
    case 'rule':
      return { type: 'rule' };
    case 'all_values':
      return { type: 'values' };
    case 'table': {
      const rows = childrenOf(node);
      const header = rows.length > 0 && childrenOf(rows[0]).every((cell) => cell.type.name === 'table_header');
      const first = rows.length > 0 ? childrenOf(rows[0]) : [];
      return {
        type: 'table',
        header,
        aligns: first.map((cell) => (header ? alignOf(cell.attrs.align) : 'left')),
        rows: rows.map((row) => childrenOf(row).map((cell) => lineOf(childrenOf(cell)))),
      };
    }
    case 'columns': {
      const columns = childrenOf(node);
      return { type: 'columns', widths: columns.map((column) => widthOf(column.attrs.width)), columns: columns.map(blocksIn) };
    }
    case 'box':
      return { type: 'box', border: node.attrs.border === true, fill: node.attrs.fill === true, content: blocksIn(node) };
    default:
      return { type: 'paragraph', lines: paragraphLines(node) };
  }
};

/* An editor document as a template's content. */
export const toBlocks = (doc: Node): Block[] => blocksIn(doc);

const inlinesOf = (line: Line): Node[] =>
  line.flatMap((inline: Inline) =>
    inline.type === 'field'
      ? [bodySchema.nodes.field.create({ code: inline.code })]
      : inline.text
        ? [bodySchema.text(inline.text)]
        : [],
  );

/* Blocks as a container's children; an empty container gets a paragraph. */
const nodesOf = (blocks: Block[]): Node[] => {
  const nodes = blocks.map(nodeOf);
  return nodes.length > 0 ? nodes : [bodySchema.nodes.paragraph.create()];
};

const nodeOf = (block: Block): Node => {
  const { paragraph, heading, rule, all_values, table, table_row, table_cell, table_header, columns, column, box, hard_break } =
    bodySchema.nodes;
  switch (block.type) {
    case 'heading':
      return heading.create({ level: block.level }, inlinesOf(block.text));
    case 'rule':
      return rule.create();
    case 'values':
      return all_values.create();
    case 'table':
      return table.create(
        null,
        block.rows.map((row, rowIndex) =>
          table_row.create(
            null,
            row.map((cell, column) =>
              (block.header && rowIndex === 0 ? table_header : table_cell).create(
                { align: block.header ? (block.aligns[column] ?? 'left') : 'left' },
                inlinesOf(cell),
              ),
            ),
          ),
        ),
      );
    case 'columns':
      return columns.create(
        null,
        block.columns.map((blocks, index) => column.create({ width: widthOf(block.widths[index]) }, nodesOf(blocks))),
      );
    case 'box':
      return box.create({ border: block.border, fill: block.fill }, nodesOf(block.content));
    default:
      return paragraph.create(
        null,
        block.lines.flatMap((line, index) => (index > 0 ? [hard_break.create(), ...inlinesOf(line)] : inlinesOf(line))),
      );
  }
};

/* A template's content as an editor document. Anything below a container
 * that cannot be typed after (a table, columns, a box) gets a paragraph. */
export const fromBlocks = (blocks: Block[]): Node => {
  const nodes = nodesOf(blocks);
  if (!nodes[nodes.length - 1].isTextblock) nodes.push(bodySchema.nodes.paragraph.create());
  return bodySchema.nodes.doc.create(null, nodes);
};

/* A template's content: its blocks, or its text body read as blocks. */
export const contentOf = (template: Template): Block[] => template.content ?? toBlocks(parseBody(template.body ?? ''));

/* --------------------------------------------------------------- title -- */

/* A line's text and fields as template text. */
const lineText = (nodes: Node[]): string =>
  nodes
    .map((node) => (node.type.name === 'field' ? `{{ ${node.attrs.code} }}` : (node.text ?? '')))
    .join('')
    .trim();

/* A title's text as an editor document. */
export const parseTitle = (title: string): Node =>
  titleSchema.nodes.doc.create(null, inlineNodes(titleSchema, title.replace(/\s*\n\s*/g, ' ')));

export const serializeTitle = (doc: Node): string => lineText(childrenOf(doc));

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
