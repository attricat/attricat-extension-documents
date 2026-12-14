import { describe, expect, it } from 'vitest';
import { renderContribution } from '@attricat/extension/testing';
import { GenerateDialog, poll } from './GenerateDialog';
import type { Run } from './attricat';
import { textsFor } from './i18n';
import {
  blueprintsWithTemplates,
  deleteTemplate,
  keyOf,
  legacyKeyOf,
  loadLibrary,
  saveTemplate,
  type Storage,
} from './library';
import manifest from '../manifest.json';
import { builtins, codesOf, freshId, problemOf, type Template } from './templates';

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
    { id: 'a3', name: 'offer.render.json' },
  ],
};

/* Storage as the host keeps it: values with revisions, and `set` and
 * `delete` refused when `expected_revision` is not the current one.
 * `initial` templates are saved for blueprint `b`, the action's, and
 * `legacy` ones without a blueprint. */
const fakeStorage = (initial: Template[] = [], legacy: Template[] = []) => {
  const entries = new Map<string, { value: unknown; revision: number }>();
  for (const template of initial) entries.set(keyOf('b', template.id), { value: template, revision: 1 });
  for (const template of legacy) entries.set(legacyKeyOf(template.id), { value: template, revision: 1 });
  const storage = {
    entries,
    get: async ({ key }: { key: string }) => entries.get(key) ?? null,
    set: async ({ key, value, expected_revision }: { key: string; value: unknown; expected_revision?: number }) => {
      const current = entries.get(key);
      if (expected_revision !== undefined && current?.revision !== expected_revision) throw new Error('Request denied');
      const revision = (current?.revision ?? 0) + 1;
      entries.set(key, { value: structuredClone(value), revision });
      return { revision };
    },
    delete: async ({ key, expected_revision }: { key: string; expected_revision?: number }) => {
      if (expected_revision !== undefined && entries.get(key)?.revision !== expected_revision) throw new Error('Request denied');
      entries.delete(key);
      return null;
    },
    list: async ({ prefix = '' }: { prefix?: string } = {}) => ({
      entries: [...entries]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => ({ key, ...entry })),
      cursor: null,
    }),
  };
  return storage;
};

/* A host that keeps `saved` templates, starts runs and answers with the
 * given states in turn. */
const host = (states: Run[], saved: Template[] = own) => {
  let reads = 0;
  const storage = fakeStorage(saved);
  return {
    'storage.list': storage.list,
    'operations.start': () => ({ run_id: 'run-1' }),
    'operations.get': () => states[Math.min(reads++, states.length - 1)],
    'operations.cancel': () => null,
    'operations.download': () => null,
  };
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ids = (storage: ReturnType<typeof fakeStorage>) => [...storage.entries.keys()].sort();

describe('generate dialog', () => {
  it('starts a run for the chosen template and output, then offers its files', async () => {
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(3),
      broker: host([{ id: 'run-1', status: 'running', can_cancel: true, progress: { completed: 1, total: 3 } }, finished]),
    });
    await view.settle();
    view.getByText('Generates PDF documents from 3 records.');
    expect(view.queryAllByText('Each document is also saved to the record’s “datasheet” field.')).toEqual([]);
    // Saved templates are offered by name.
    expect(view.getByLabel('Template').props.options).toEqual([
      { value: 'label', label: 'Label' },
      { value: 'offer', label: 'Offer' },
    ]);
    expect(view.getByLabel('Template').props.value).toBe('label');
    await view.fire(view.getByLabel('Template'), 'change', { value: 'offer' });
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
    // The job sent to the render service is not offered.
    expect(view.queryAllByText('Download offer.render.json')).toEqual([]);
    await view.fire(view.getByText('Download offer.zip'), 'press');
    expect(view.calls.at(-1)).toEqual({
      method: 'operations.download',
      payload: { run_id: 'run-1', artifact_id: 'a1' },
    });
    expect(view.warnings()).toEqual([]);
  });

  it('offers the built-in templates and no output choice for one record', async () => {
    const view = await renderContribution(GenerateDialog, {
      // Templates saved for another blueprint are not this record's.
      context: { ...actionContext(1), blueprint_id: 'c' },
      broker: host([finished]),
    });
    await view.settle();
    view.getByText('Generates a PDF document from this record.');
    expect(view.getByLabel('Template').props.options).toEqual(
      builtins.map((template) => ({ value: template.id, label: template.name })),
    );
    expect(view.getByLabel('Template').props.value).toBe(builtins[0].id);
    expect(view.queryAllByText('Output')).toEqual([]);
    await view.fire(view.getByText('Generate'), 'press');
    await view.settle();
    const started = view.calls.find((call) => call.method === 'operations.start');
    expect(started?.payload).toMatchObject({ input: { template: builtins[0].id, output: 'individual' } });
  });

  it('says so when the templates cannot be read', async () => {
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(1),
      broker: { 'storage.list': () => Promise.reject(new Error('Request denied')) },
    });
    await view.settle();
    view.getByText('The templates could not be loaded. Close the dialog and try again.');
    expect(view.getByText('Generate').props.disabled).toBe(true);
  });

  it('says where documents are saved, and when they are not', async () => {
    const saving = [{ ...own[0], attach_to: 'datasheet' }, own[1]];
    const view = await renderContribution(GenerateDialog, {
      context: actionContext(3),
      broker: host([finished], saving),
    });
    await view.settle();
    await view.fire(view.getByLabel('Template'), 'change', { value: 'offer' });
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
      broker: host([running, running, { id: 'run-1', status: 'cancelled' }]),
    });
    await view.settle();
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
      locale: 'pl',
      formatLocale: 'en-GB',
      broker: {
        'storage.list': fakeStorage(own).list,
        'operations.start': () => {
          attempts += 1;
          if (attempts === 1) throw new Error('refused');
          return { run_id: 'run-1' };
        },
        'operations.get': () => finished,
      },
    });
    await view.settle();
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

describe('template library', () => {
  const asStorage = (storage: ReturnType<typeof fakeStorage>) => storage as unknown as Storage;
  const key = (id: string) => keyOf('b', id);

  it('reads a blueprint’s templates, or else the ones without a blueprint, or else the built-in ones', async () => {
    const saved = await loadLibrary(asStorage(fakeStorage(own)), 'b');
    expect(saved.source).toBe('saved');
    expect(saved.entries.map((entry) => [entry.template.id, entry.revision])).toEqual([
      ['label', 1],
      ['offer', 1],
    ]);
    // Another blueprint's templates are not this one's.
    const other = await loadLibrary(asStorage(fakeStorage(own)), 'c');
    expect(other.source).toBe('builtin');
    expect(other.entries.map((entry) => entry.template)).toEqual(builtins);
    const legacy = await loadLibrary(asStorage(fakeStorage([], own)), 'c');
    expect(legacy.source).toBe('legacy');
    expect(legacy.entries.map((entry) => [entry.template.id, entry.revision])).toEqual([
      ['label', undefined],
      ['offer', undefined],
    ]);
    expect(await blueprintsWithTemplates(asStorage(fakeStorage(own, own)))).toEqual(['b']);
  });

  it('keeps the templates that applied when a blueprint’s first one is saved', async () => {
    const storage = fakeStorage();
    const library = await loadLibrary(asStorage(storage), 'b');
    const edited = { ...builtins[1], name: 'Karta' };
    await saveTemplate(asStorage(storage), library, builtins[1].id, edited);
    expect(ids(storage)).toEqual(builtins.map((template) => key(template.id)).sort());
    expect(storage.entries.get(key(edited.id))?.value).toEqual(edited);

    // Templates without a blueprint are copied, and stay for other blueprints.
    const older = fakeStorage([], own);
    await saveTemplate(asStorage(older), await loadLibrary(asStorage(older), 'b'), 'offer', { ...own[0], name: 'New' });
    expect(ids(older)).toEqual([legacyKeyOf('label'), legacyKeyOf('offer'), key('label'), key('offer')]);
    expect((older.entries.get(key('offer'))?.value as Template).name).toBe('New');
    expect((await loadLibrary(asStorage(older), 'c')).source).toBe('legacy');
  });

  it('saves a new template, renames one, and refuses to overwrite a newer edit', async () => {
    const storage = fakeStorage(own);
    let library = await loadLibrary(asStorage(storage), 'b');
    const fresh = { id: 'sheet', name: 'Sheet', title: '', body: 'x', page_size: 'a4' as const };
    await saveTemplate(asStorage(storage), library, null, fresh);
    library = await loadLibrary(asStorage(storage), 'b');
    await saveTemplate(asStorage(storage), library, 'sheet', { ...fresh, id: 'renamed' });
    expect(ids(storage)).toEqual(['templates/b/label', 'templates/b/offer', 'templates/b/renamed']);

    library = await loadLibrary(asStorage(storage), 'b');
    // Someone else saves the offer after this library was read.
    await storage.set({ key: key('offer'), value: { ...own[0], name: 'Theirs' } });
    await expect(saveTemplate(asStorage(storage), library, 'offer', { ...own[0], name: 'Mine' })).rejects.toThrow();
    expect((storage.entries.get(key('offer'))?.value as Template).name).toBe('Theirs');
    await expect(deleteTemplate(asStorage(storage), library, 'offer')).rejects.toThrow();
  });

  it('deletes a saved template, and deleting one that applies saves the rest', async () => {
    const storage = fakeStorage(own);
    await deleteTemplate(asStorage(storage), await loadLibrary(asStorage(storage), 'b'), 'label');
    expect(ids(storage)).toEqual(['templates/b/offer']);
    const fresh = fakeStorage();
    await deleteTemplate(asStorage(fresh), await loadLibrary(asStorage(fresh), 'b'), builtins[0].id);
    expect(ids(fresh)).toEqual(builtins.slice(1).map((template) => key(template.id)));
  });
});

describe('templates', () => {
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
    expect(problemOf({ ...template, body: '{{ a }} '.repeat(101) })).toEqual({ kind: 'too_many_marks' });
    expect(problemOf({ ...template, body: '|a'.repeat(9) })).toEqual({ kind: 'too_many_columns' });
    expect(problemOf({ ...template, attach_to: 'Data Sheet' })).toEqual({ kind: 'attach_to' });
    expect(problemOf({ ...template, attach_to: 'datasheet' })).toBeNull();
    expect(problemOf({ ...template, body: '{{ record.id }} {{ record.fingerprint }}\n{{ record.values }}' })).toBeNull();
    // Content is checked as blocks: fields, how blocks nest, and size.
    const content = (blocks: unknown) => problemOf({ ...template, body: undefined, content: blocks as Template['content'] });
    expect(content([{ type: 'paragraph', lines: [[{ type: 'field', code: 'price' }]] }])).toBeNull();
    expect(content([{ type: 'paragraph', lines: [[{ type: 'field', code: 'Bad Code' }]] }])).toEqual({ kind: 'mark', where: 'body', name: 'Bad Code' });
    expect(content([{ type: 'paragraph', lines: [[]] }])).toEqual({ kind: 'body_length' });
    expect(content([{ type: 'paragraph', lines: [[{ type: 'text', text: 'x'.repeat(8001) }]] }])).toEqual({ kind: 'text_length' });
    expect(content([{ type: 'box', border: true, fill: false, content: [{ type: 'box', border: true, fill: false, content: [{ type: 'rule' }] }] }])).toEqual({ kind: 'layout' });
    expect(content([{ type: 'columns', widths: [1, 5], columns: [[{ type: 'rule' }], []] }])).toEqual({ kind: 'layout' });
  });

  it('lists the codes a template reads and finds a free ID', () => {
    expect(codesOf({ id: 'a', name: 'A', title: '{{ title }}', body: '{{ price }} {{ title }} {{ record.id }}' })).toEqual([
      'title',
      'price',
    ]);
    expect(freshId(own)).toBe('template');
    expect(freshId([{ ...own[0], id: 'template' }, { ...own[0], id: 'template-2' }])).toBe('template-3');
  });

  it('agrees with the manifest', () => {
    const templatePattern = new RegExp(manifest.server.operations[0].request_schema.properties.template.pattern);
    for (const template of builtins) {
      expect(problemOf(template)).toBeNull();
      expect(templatePattern.test(template.id)).toBe(true);
    }
    // Documents are set by a render service: its address is configuration,
    // its token a secret, and it is reached through one host rule.
    expect(manifest.configuration.schema.required).toEqual(['render_url']);
    expect(manifest.server.secrets.map((secret) => secret.name)).toEqual(['render_token']);
    expect(manifest.host_permissions.map((rule) => rule.id)).toEqual(['render']);
    expect(manifest.permissions).toEqual(expect.arrayContaining(['network.request', 'secrets.read', 'artifacts.read']));
    expect(manifest.optional_permissions).toEqual(['attricat.write']);
    const ids = manifest.ui.map((contribution) => contribution.id as string);
    expect(ids).toContain('generate-dialog');
    // The Templates application: a page and its sidebar link, drawn by the
    // frame artifact; templates are kept in the extension's storage.
    const route = manifest.ui.find((contribution) => contribution.id === 'templates');
    expect(route).toMatchObject({ kind: 'route', artifact: 'app' });
    expect(manifest.ui.find((contribution) => contribution.kind === 'navigation')).toMatchObject({ route: 'templates' });
    expect(manifest.artifacts.find((artifact) => artifact.id === 'app')).toMatchObject({ kind: 'client_frame' });
    expect(manifest.permissions).toContain('storage.extension');
    // The preview's record picker is host API 1.5's `attricat.records.pick`,
    // choosing a blueprint 1.6's `attricat.blueprints.pick`.
    expect(manifest.permissions).toContain('client.records.pick');
    expect(manifest.permissions).toContain('client.blueprints.pick');
    expect(manifest.attricat.host_api).toBe('>=1.7.0, <2.0.0');
    expect(manifest.ui.some((contribution) => contribution.outlet === 'extension_configuration')).toBe(false);
  });
});

describe('translations', () => {
  it('cover the same texts in both languages', () => {
    const english = textsFor('en');
    const polish = textsFor('pl-PL');
    expect(Object.keys(polish).sort()).toEqual(Object.keys(english).sort());
    expect(Object.keys(polish.status).sort()).toEqual(Object.keys(english.status).sort());
    expect(polish.records(1)).toBe('1 rekord');
    expect(polish.records(3)).toBe('3 rekordy');
    expect(polish.records(5)).toBe('5 rekordów');
    expect(polish.records(22)).toBe('22 rekordy');
    expect(textsFor('de')).toBe(english);
  });
});
