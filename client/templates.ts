/* Templates as the installation's configuration holds them, and the checks
 * the editor makes while someone types. The server component checks a
 * template again before a run starts (server/core/src/template.rs); keep
 * the two in step. */
import builtinTemplates from '../templates/builtins.json';

export type PageSize = 'a4' | 'letter';

export type Template = {
  id: string;
  name: string;
  title?: string;
  body: string;
  page_size?: PageSize;
  /* The code of a file attribute that keeps each record's document. */
  attach_to?: string;
};

export type Configuration = { templates?: Template[] } & Record<string, unknown>;

export const maximumTemplates = 12;
export const maximumBody = 4000;
export const maximumTitle = 200;
export const maximumName = 60;
const maximumMarks = 60;
const maximumColumns = 8;

export const builtins = builtinTemplates as Template[];

/* The templates a run can use: the saved ones, or the built-in ones while
 * none are saved. */
export const templatesOf = (configuration: Configuration | null | undefined): Template[] => {
  const saved = configuration?.templates;
  return Array.isArray(saved) && saved.length > 0 ? saved : builtins;
};

const recordMarks = ['record.id', 'record.fingerprint', 'record.values'];
const attributeCode = /^[a-z0-9_-]{1,64}$/;
const templateId = /^[a-z0-9_-]{1,32}$/;

export type Problem =
  | { kind: 'id' }
  | { kind: 'duplicate_id' }
  | { kind: 'name' }
  | { kind: 'title_length' }
  | { kind: 'body_length' }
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

/* The first thing wrong with a template, or null. */
export const problemOf = (template: Template, others: Template[] = []): Problem | null => {
  if (!templateId.test(template.id)) return { kind: 'id' };
  if (others.some((other) => other.id === template.id)) return { kind: 'duplicate_id' };
  const name = template.name.trim();
  if (name.length === 0 || [...template.name].length > maximumName) return { kind: 'name' };
  if (template.attach_to !== undefined && !attributeCode.test(template.attach_to)) return { kind: 'attach_to' };
  const title = template.title ?? '';
  if (title.includes('\n') || [...title].length > maximumTitle) return { kind: 'title_length' };
  if (template.body.trim().length === 0 || [...template.body].length > maximumBody) return { kind: 'body_length' };
  const inTitle = marks(title, 'title');
  if ('problem' in inTitle) return inTitle.problem;
  if (inTitle.names.includes('record.values')) return { kind: 'values_in_title' };
  const inBody = marks(template.body, 'body');
  if ('problem' in inBody) return inBody.problem;
  if (inTitle.names.length + inBody.names.length > maximumMarks) return { kind: 'too_many_marks' };
  const widest = template.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|'))
    .map((line) => line.replace(/^\|/, '').replace(/\|$/, '').split('|').length)
    .reduce((most, columns) => Math.max(most, columns), 0);
  if (widest > maximumColumns) return { kind: 'too_many_columns' };
  return null;
};

/* The attribute codes a template reads, in the order they first appear. */
export const codesOf = (template: Template): string[] => {
  const found = [marks(template.title ?? '', 'title'), marks(template.body, 'body')];
  const names = found.flatMap((result) => ('names' in result ? result.names : []));
  return [...new Set(names.filter((name) => !name.startsWith('record.')))];
};

/* An ID no template has yet: `template`, `template-2`, … */
export const freshId = (templates: Template[]): string => {
  const taken = new Set(templates.map((template) => template.id));
  if (!taken.has('template')) return 'template';
  for (let number = 2; ; number += 1) if (!taken.has(`template-${number}`)) return `template-${number}`;
};
