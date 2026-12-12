import { describe, expect, it } from 'vitest';
import { renderContribution } from '@attricat/extension/testing';
import { GenerateDialog, poll } from './GenerateDialog';
import { Templates } from './TemplateEditor';
import type { Run } from './attricat';
import { textsFor } from './i18n';
import manifest from '../manifest.json';
import { builtins, codesOf, freshId, problemOf, templatesOf, type Template } from './templates';

// A running run is looked at again quickly in tests.
poll.delayMs = 10;

const actionContext = (records: number) => ({
  context_version: 1 as const,
  action_id: 'generate-selection-documents',
  outlet: 'explorer_bulk_action',
  blueprint_id: 'b',
  blueprint_version: 1,
  context_id: null,
  record_ids: Array.from({ length: records }, (_, index) => `record-${index}`),
  locale: 'en',
});

const own: Template[] = [
  { id: 'offer', name: 'Offer', title: '{{ title }}', body: 'Price: {{ price }}', page_size: 'a4' },
  { id: 'label', name: 'Label', title: '', body: '{{ sku }}', page_size: 'letter' },
];

const finished: Run = {
  id: 'run-1',
  status: 'completed',
  progress: { completed: 3, total: 3, outcome: { succeeded: 2, failed: 1, skipped: 0 } },
  artifacts: [
    { id: 'a1', name: 'offer.zip' },
    { id: 'a2', name: 'report.json' },
  ],
};

/* A host that starts runs and answers with the given states in turn. */
const host = (states: Run[]) => {
  let reads = 0;
  return {
    'operations.start': () => ({ run_id: 'run-1' }),
    'operations.get': () => states[Math.min(reads++, states.length - 1)],
    'operations.cancel': () => null,
    'operations.download': () => null,
  };
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('generate dialog', () => {
  it('starts a run for the chosen template and output, then offers its files', async () => {
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(3),
      configuration: { templates: own },
      broker: host([{ id: 'run-1', status: 'running', can_cancel: true, progress: { completed: 1, total: 3 } }, finished]),
    });
    view.getByText('Generates PDF documents from 3 records.');
    expect(view.queryAllByText('Each document is also saved to the record’s “datasheet” field.')).toEqual([]);
    expect(view.getByLabel('Template').props.value).toBe('offer');
    await view.fire(view.getByLabel('Template'), 'change', { value: 'label' });
    await view.fire(view.getByLabel('Output'), 'change', { value: 'zip' });
    await view.fire(view.getByText('Generate'), 'press');
    await view.settle();
    const started = view.calls.find((call) => call.method === 'operations.start');
    expect(started?.payload).toMatchObject({
      operation_id: 'generate-documents',
      input: { template: 'label', output: 'zip', locale: 'en', format_locale: 'en' },
    });
    expect((started?.payload as { idempotency_key: string }).idempotency_key).toMatch(/^doc-[0-9a-f]{24}$/);
    // The host refuses an input the manifest's schema does not describe.
    const schema = manifest.server.operations[0].request_schema;
    const input = (started?.payload as { input: Record<string, string> }).input;
    for (const [key, value] of Object.entries(input)) {
      const property = (schema.properties as Record<string, { pattern?: string; enum?: string[] }>)[key];
      expect(property, key).toBeDefined();
      if (property.pattern) expect(new RegExp(property.pattern).test(value), key).toBe(true);
      if (property.enum) expect(property.enum).toContain(value);
    }

    await wait(60);
    await view.settle();
    view.getByText('Done');
    view.getByText('2 generated · 1 failed');
    view.getByText('The report lists why each record failed.');
    view.getByText('Generate again');
    await view.fire(view.getByText('Download offer.zip'), 'press');
    expect(view.calls.at(-1)).toEqual({
      method: 'operations.download',
      payload: { run_id: 'run-1', artifact_id: 'a1' },
    });
    expect(view.warnings()).toEqual([]);
  });

  it('offers the built-in templates and no output choice for one record', async () => {
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(1),
      configuration: {},
      broker: host([finished]),
    });
    view.getByText('Generates a PDF document from this record.');
    expect(view.getByLabel('Template').props.options).toEqual(
      builtins.map((template) => ({ value: template.id, label: template.name })),
    );
    expect(view.queryAllByText('Output')).toEqual([]);
    await view.fire(view.getByText('Generate'), 'press');
    await view.settle();
    const started = view.calls.find((call) => call.method === 'operations.start');
    expect(started?.payload).toMatchObject({ input: { template: builtins[0].id, output: 'individual' } });
  });

  it('says where documents are saved, and when they are not', async () => {
    const saving = [{ ...own[0], attach_to: 'datasheet' }, own[1]];
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(3),
      configuration: { templates: saving },
      broker: host([finished]),
    });
    view.getByText('Each document is also saved to the record’s “datasheet” field.');
    await view.fire(view.getByLabel('Output'), 'change', { value: 'combined' });
    view.getByText('Documents are saved to the “datasheet” field only when each record gets a separate PDF.');
    await view.fire(view.getByLabel('Template'), 'change', { value: 'label' });
    expect(view.queryAllByText(/saved to the/)).toEqual([]);
    expect(view.warnings()).toEqual([]);
  });

  it('lets a running run be cancelled', async () => {
    const running: Run = { id: 'run-1', status: 'running', can_cancel: true, progress: { completed: 0, total: 3 } };
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(3),
      configuration: { templates: own },
      broker: host([running, running, { id: 'run-1', status: 'cancelled' }]),
    });
    await view.fire(view.getByText('Generate'), 'press');
    await view.settle();
    view.getByText('Generating');
    view.getByText('0 of 3');
    await view.fire(view.getByText('Cancel'), 'press');
    await wait(60);
    await view.settle();
    expect(view.calls.some((call) => call.method === 'operations.cancel')).toBe(true);
    view.getByText('Cancelled');
    view.unmount();
  });

  it('says so when the run cannot be started, and retries with the same key', async () => {
    let attempts = 0;
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(2),
      configuration: { templates: own },
      locale: 'pl',
      formatLocale: 'en-GB',
      broker: {
        'operations.start': () => {
          attempts += 1;
          if (attempts === 1) throw new Error('refused');
          return { run_id: 'run-1' };
        },
        'operations.get': () => finished,
      },
    });
    await view.fire(view.getByText('Generuj'), 'press');
    await view.settle();
    view.getByText('Nie udało się rozpocząć generowania. Spróbuj ponownie.');
    await view.fire(view.getByText('Generuj'), 'press');
    await view.settle();
    const keys = view.calls
      .filter((call) => call.method === 'operations.start')
      .map((call) => (call.payload as { idempotency_key: string }).idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(view.calls.find((call) => call.method === 'operations.start')?.payload).toMatchObject({
      input: { locale: 'pl', format_locale: 'en-GB' },
    });
    view.getByText('Gotowe');
  });
});

describe('template editor', () => {
  const editorContext = (configuration: unknown) => ({
    context_version: 1 as const,
    configuration,
    schema: null,
    read_only: false,
    errors: [],
  });

  it('shows the built-in templates until some are saved, and saves the whole list on an edit', async () => {
    const view = await renderContribution(Templates, { context: editorContext({ other: 1 }) });
    view.getByText('These are the built-in templates. They apply until you save templates of your own.');
    expect(view.getByLabel('Name').props.value).toBe(builtins[0].name);
    await view.fire(view.getByLabel('Name'), 'change', { value: 'Karta' });
    expect(view.configurationProposals().at(-1)).toEqual({
      other: 1,
      templates: [{ ...builtins[0], name: 'Karta' }, ...builtins.slice(1)],
    });
    expect(view.warnings()).toEqual([]);
  });

  it('edits the selected template and names what it reads', async () => {
    const view = await renderContribution(Templates, { context: editorContext({ templates: own }) });
    await view.fire(view.getByLabel('Template to edit'), 'change', { value: 'label' });
    expect(view.getByLabel('Body').props.value).toBe('{{ sku }}');
    expect(view.getByLabel('Body').props.helperText).toBe('Reads: sku');
    expect(view.getByLabel('Page size').props.value).toBe('letter');
    await view.fire(view.getByLabel('Body'), 'change', { value: '{{ sku }} {{ ean }}' });
    expect(view.configurationProposals().at(-1)).toEqual({
      templates: [own[0], { ...own[1], body: '{{ sku }} {{ ean }}' }],
    });
  });

  it('points at a mark that is not an attribute code', async () => {
    const broken = [{ ...own[0], body: 'Price: {{ Price Net }}' }];
    const view = await renderContribution(Templates, { context: editorContext({ templates: broken }) });
    expect(view.getByLabel('Body').props.error).toBe('{{ Price Net }} in the body is not an attribute code.');
    expect(view.getByLabel('Title').props.error).toBeUndefined();
  });

  it('sets and clears the file field documents are saved to', async () => {
    const view = await renderContribution(Templates, { context: editorContext({ templates: own }) });
    const field = view.getByLabel('Save to file field');
    expect(field.props.value).toBe('');
    await view.fire(field, 'change', { value: ' datasheet ' });
    expect(view.configurationProposals().at(-1)).toEqual({ templates: [{ ...own[0], attach_to: 'datasheet' }, own[1]] });
    const saving = await renderContribution(Templates, {
      context: editorContext({ templates: [{ ...own[0], attach_to: 'Data Sheet' }] }),
    });
    expect(saving.getByLabel('Save to file field').props.error).toBe(
      'Enter a file field’s code: lowercase letters, digits, - or _.',
    );
    await saving.fire(saving.getByLabel('Save to file field'), 'change', { value: '' });
    const cleared = saving.configurationProposals().at(-1) as { templates: object[] };
    expect('attach_to' in cleared.templates[0]).toBe(false);
  });

  it('adds, deletes and restores templates', async () => {
    const view = await renderContribution(Templates, { context: editorContext({ templates: own }) });
    await view.fire(view.getByText('Add template'), 'press');
    expect(view.configurationProposals().at(-1)).toEqual({
      templates: [
        ...own,
        { id: 'template', name: 'New template', title: '', body: '{{ record.values }}', page_size: 'a4' },
      ],
    });
    await view.fire(view.getByText('Delete template'), 'press');
    await view.fire(view.getByText('Restore built-in templates'), 'press');
    expect(view.configurationProposals().at(-1)).toEqual({});
  });

  it('is in Polish for a Polish viewer and read-only when asked', async () => {
    const view = await renderContribution(Templates, {
      context: { ...editorContext({ templates: own }), read_only: true },
      locale: 'pl',
    });
    expect(view.getByLabel('Treść').props.disabled).toBe(true);
    expect(view.getByText('Dodaj szablon').props.disabled).toBe(true);
  });
});

describe('templates', () => {
  it('uses saved templates, or the built-in ones', () => {
    expect(templatesOf(null)).toBe(builtins);
    expect(templatesOf({ templates: [] })).toBe(builtins);
    expect(templatesOf({ templates: own })).toBe(own);
  });

  it('finds the first problem of a template', () => {
    const template = own[0];
    expect(problemOf(template)).toBeNull();
    expect(problemOf(template, [own[0]])).toEqual({ kind: 'duplicate_id' });
    expect(problemOf({ ...template, id: 'Bad ID' })).toEqual({ kind: 'id' });
    expect(problemOf({ ...template, name: ' ' })).toEqual({ kind: 'name' });
    expect(problemOf({ ...template, title: 'a\nb' })).toEqual({ kind: 'title_length' });
    expect(problemOf({ ...template, body: ' ' })).toEqual({ kind: 'body_length' });
    expect(problemOf({ ...template, body: '{{ price' })).toEqual({ kind: 'unclosed', where: 'body' });
    expect(problemOf({ ...template, title: '{{ Nope }}' })).toEqual({ kind: 'mark', where: 'title', name: 'Nope' });
    expect(problemOf({ ...template, title: '{{ record.values }}' })).toEqual({ kind: 'values_in_title' });
    expect(problemOf({ ...template, body: '{{ a }} '.repeat(61) })).toEqual({ kind: 'too_many_marks' });
    expect(problemOf({ ...template, body: '|a'.repeat(9) })).toEqual({ kind: 'too_many_columns' });
    expect(problemOf({ ...template, attach_to: 'Data Sheet' })).toEqual({ kind: 'attach_to' });
    expect(problemOf({ ...template, attach_to: 'datasheet' })).toBeNull();
    expect(problemOf({ ...template, body: '{{ record.id }} {{ record.fingerprint }}\n{{ record.values }}' })).toBeNull();
  });

  it('lists the codes a template reads and finds a free ID', () => {
    expect(codesOf({ id: 'a', name: 'A', title: '{{ title }}', body: '{{ price }} {{ title }} {{ record.id }}' })).toEqual([
      'title',
      'price',
    ]);
    expect(freshId(own)).toBe('template');
    expect(freshId([{ ...own[0], id: 'template' }, { ...own[0], id: 'template-2' }])).toBe('template-3');
  });

  it('agrees with the manifest about what a configuration may hold', () => {
    const items = manifest.configuration.schema.properties.templates.items;
    for (const template of builtins) {
      expect(problemOf(template)).toBeNull();
      expect(Object.keys(template).every((key) => key in items.properties)).toBe(true);
      expect(new RegExp(items.properties.id.pattern).test(template.id)).toBe(true);
    }
    expect('attach_to' in items.properties).toBe(true);
    expect(manifest.optional_permissions).toEqual(['attricat.write', 'artifacts.read']);
    const ids = manifest.ui.map((contribution) => contribution.id);
    expect(ids).toContain('generate-dialog');
    expect(ids).toContain('templates');
  });
});

describe('translations', () => {
  it('cover the same texts in both languages', () => {
    const english = textsFor('en');
    const polish = textsFor('pl-PL');
    expect(Object.keys(polish).sort()).toEqual(Object.keys(english).sort());
    expect(Object.keys(polish.status).sort()).toEqual(Object.keys(english.status).sort());
    expect(polish.syntax).toHaveLength(english.syntax.length);
    expect(polish.records(1)).toBe('1 rekord');
    expect(polish.records(3)).toBe('3 rekordy');
    expect(polish.records(5)).toBe('5 rekordów');
    expect(polish.records(22)).toBe('22 rekordy');
    expect(textsFor('de')).toBe(english);
  });
});
