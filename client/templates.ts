/* Templates, and the checks the Templates application makes while someone
 * edits one. The server component checks a template again before a run
 * starts (server/core/src/template.rs); keep the two in step.
 *
 * A template's content is a tree of blocks. Templates saved by Documents
 * 0.5.0 and earlier have a text body instead, which the editor reads into
 * blocks (app/document.ts) and the server reads the same way. */
import builtinTemplates from '../templates/builtins.json';

export type PageSize = 'a4' | 'letter';

export type Align = 'left' | 'center' | 'right';

/* A piece of a line: text, or a field that prints a record's value. */
export type Inline = { type: 'text'; text: string } | { type: 'field'; code: string };

export type Line = Inline[];

export type Block =
  | { type: 'heading'; level: 1 | 2; text: Line }
  /* Lines that follow one another; all of them empty leave a gap. */
  | { type: 'paragraph'; lines: Line[] }
  | { type: 'rule' }
  /* With `header`, the first row is the header. */
  | { type: 'table'; header: boolean; aligns: Align[]; rows: Line[][] }
  /* Every saved value, as a table. */
  | { type: 'values' }
  /* Columns side by side, each `widths[i]` parts of the width. */
  | { type: 'columns'; widths: number[]; columns: Block[][] }
  | { type: 'box'; border: boolean; fill: boolean; content: Block[] };

export type Template = {
  id: string;
  name: string;
  title?: string;
  content?: Block[];
  /* The text body of a template saved by Documents 0.5.0 or earlier. */
  body?: string;
  page_size?: PageSize;
  /* The code of a file attribute that keeps each record's document. */
  attach_to?: string;
};

export const maximumTemplates = 12;
export const maximumBody = 4000;
/* The text of a template's content, fields excluded. */
export const maximumText = 8000;
export const maximumTitle = 200;
export const maximumName = 60;
const maximumMarks = 100;
const maximumBlocks = 300;
const maximumColumns = 8;
export const maximumSideBySide = 3;
export const maximumWidth = 4;

export const builtins = builtinTemplates as Template[];

const recordMarks = ['record.id', 'record.fingerprint', 'record.values'];
const attributeCode = /^[a-z0-9_-]{1,64}$/;
const templateId = /^[a-z0-9_-]{1,32}$/;

export type Problem =
  | { kind: 'id' }
  | { kind: 'duplicate_id' }
  | { kind: 'name' }
  | { kind: 'title_length' }
  | { kind: 'body_length' }
  | { kind: 'text_length' }
  | { kind: 'too_many_blocks' }
  | { kind: 'layout' }
  | { kind: 'unclosed'; where: 'title' | 'body' }
  | { kind: 'mark'; where: 'title' | 'body'; name: string }
  | { kind: 'values_in_title' }
  | { kind: 'too_many_marks' }
  | { kind: 'too_many_columns' }
  | { kind: 'attach_to' };

/* The names of a text's marks, or the problem that stops them being read. */
const marks = (text: string, where: 'title' | 'body'): { names: string[] } | { problem: Problem } => {
  const names: string[] = [];
  let rest = text;
  for (;;) {
    const start = rest.indexOf('{{');
    if (start < 0) return { names };
    const end = rest.indexOf('}}', start + 2);
    if (end < 0) return { problem: { kind: 'unclosed', where } };
    const name = rest.slice(start + 2, end).trim();
    if (!attributeCode.test(name) && !recordMarks.includes(name)) return { problem: { kind: 'mark', where, name } };
    names.push(name);
    rest = rest.slice(end + 2);
  }
};

/* Every block in `blocks` and inside them, outermost first. */
export const walk = (blocks: Block[]): Block[] =>
  blocks.flatMap((block) => [
    block,
    ...(block.type === 'columns' ? block.columns.flatMap(walk) : block.type === 'box' ? walk(block.content) : []),
  ]);

/* The lines of a block's own text. */
const linesOf = (block: Block): Line[] =>
  block.type === 'heading'
    ? [block.text]
    : block.type === 'paragraph'
      ? block.lines
      : block.type === 'table'
        ? block.rows.flat()
        : [];

const fieldsOf = (block: Block): string[] => [
  ...linesOf(block).flatMap((line) => line.flatMap((inline) => (inline.type === 'field' ? [inline.code] : []))),
  ...(block.type === 'values' ? ['record.values'] : []),
];

/* The characters of text a template's content holds, fields excluded. */
export const textLength = (blocks: Block[]) =>
  walk(blocks)
    .flatMap(linesOf)
    .flat()
    .reduce((sum, inline) => sum + (inline.type === 'text' ? [...inline.text].length : 0), 0);

/* Whether blocks nest as the server allows: columns of 2-3 parts, not
 * inside columns, and boxes not inside boxes. */
const nestsWell = (blocks: Block[], inColumns: boolean, inBox: boolean): boolean =>
  blocks.every((block) => {
    if (block.type === 'heading') return block.level === 1 || block.level === 2;
    if (block.type === 'table')
      return (
        block.aligns.length >= 1 &&
        block.aligns.length <= maximumColumns &&
        block.rows.length > 0 &&
        block.rows.every((row) => row.length === block.aligns.length)
      );
    if (block.type === 'columns')
      return (
        !inColumns &&
        block.columns.length >= 2 &&
        block.columns.length <= maximumSideBySide &&
        block.widths.length === block.columns.length &&
        block.widths.every((width) => Number.isInteger(width) && width >= 1 && width <= maximumWidth) &&
        block.columns.every((column) => nestsWell(column, true, inBox))
      );
    if (block.type === 'box') return !inBox && nestsWell(block.content, inColumns, true);
    return true;
  });

/* The first thing wrong with a template, or null. */
export const problemOf = (template: Template, others: Template[] = []): Problem | null => {
  if (!templateId.test(template.id)) return { kind: 'id' };
  if (others.some((other) => other.id === template.id)) return { kind: 'duplicate_id' };
  const name = template.name.trim();
  if (name.length === 0 || [...template.name].length > maximumName) return { kind: 'name' };
  if (template.attach_to !== undefined && !attributeCode.test(template.attach_to)) return { kind: 'attach_to' };
  const title = template.title ?? '';
  if (title.includes('\n') || [...title].length > maximumTitle) return { kind: 'title_length' };
  const inTitle = marks(title, 'title');
  if ('problem' in inTitle) return inTitle.problem;
  if (inTitle.names.includes('record.values')) return { kind: 'values_in_title' };
  if (template.content) return contentProblem(template.content, inTitle.names.length);
  const body = template.body ?? '';
  if (body.trim().length === 0 || [...body].length > maximumBody) return { kind: 'body_length' };
  const inBody = marks(body, 'body');
  if ('problem' in inBody) return inBody.problem;
  if (inTitle.names.length + inBody.names.length > maximumMarks) return { kind: 'too_many_marks' };
  const widest = body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|'))
    .map((line) => line.replace(/^\|/, '').replace(/\|$/, '').split('|').length)
    .reduce((most, columns) => Math.max(most, columns), 0);
  if (widest > maximumColumns) return { kind: 'too_many_columns' };
  return null;
};

const contentProblem = (content: Block[], titleMarks: number): Problem | null => {
  const all = walk(content);
  // Something must print: a block of its own, or a paragraph with text or
  // fields; columns and boxes of empty paragraphs print nothing.
  const prints = all.some((block) =>
    block.type === 'paragraph'
      ? block.lines.some((line) => line.length > 0)
      : block.type !== 'columns' && block.type !== 'box',
  );
  if (!prints) return { kind: 'body_length' };
  if (textLength(content) > maximumText) return { kind: 'text_length' };
  if (all.length > maximumBlocks) return { kind: 'too_many_blocks' };
  for (const code of all.flatMap(fieldsOf))
    if (!attributeCode.test(code) && !recordMarks.includes(code)) return { kind: 'mark', where: 'body', name: code };
  if (titleMarks + all.flatMap(fieldsOf).length > maximumMarks) return { kind: 'too_many_marks' };
  if (all.some((block) => block.type === 'table' && block.aligns.length > maximumColumns)) return { kind: 'too_many_columns' };
  if (!nestsWell(content, false, false)) return { kind: 'layout' };
  return null;
};

/* The attribute codes a template reads, in the order they first appear. */
export const codesOf = (template: Template): string[] => {
  const inTitle = marks(template.title ?? '', 'title');
  const names = [
    ...('names' in inTitle ? inTitle.names : []),
    ...(template.content
      ? walk(template.content).flatMap(fieldsOf)
      : (() => {
          const inBody = marks(template.body ?? '', 'body');
          return 'names' in inBody ? inBody.names : [];
        })()),
  ];
  return [...new Set(names.filter((name) => !name.startsWith('record.')))];
};

/* An ID no template has yet: `template`, `template-2`, … */
export const freshId = (templates: Template[]): string => {
  const taken = new Set(templates.map((template) => template.id));
  if (!taken.has('template')) return 'template';
  for (let number = 2; ; number += 1) if (!taken.has(`template-${number}`)) return `template-${number}`;
};
