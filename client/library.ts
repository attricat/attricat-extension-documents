/* Where templates are kept. Templates belong to a blueprint: each one is kept
 * in the extension's storage under `templates/<blueprint id>/<id>`, written by
 * the Templates application. Until a blueprint has any, the templates saved
 * before templates belonged to a blueprint (`template/<id>`) apply to it, and
 * until there are any of those, the built-in ones. The server component
 * resolves them the same way (server/core/src/template.rs, `resolve`); keep
 * the two in step. */
import type { AttricatClient } from '@attricat/extension';
import { builtins, type Template } from './templates';

export type Storage = AttricatClient['storage'];

export const blueprintsPrefix = 'templates/';
export const blueprintPrefix = (blueprintId: string) => `${blueprintsPrefix}${blueprintId}/`;
export const keyOf = (blueprintId: string, id: string) => `${blueprintPrefix(blueprintId)}${id}`;
/* Templates saved by Documents 0.5.0 and earlier, for every blueprint. */
export const legacyPrefix = 'template/';
export const legacyKeyOf = (id: string) => `${legacyPrefix}${id}`;

export type Entry = { template: Template; revision?: number };

/* Where the templates that apply come from: the blueprint's own, the ones
 * saved without a blueprint, or the built-in ones. */
export type Source = 'saved' | 'legacy' | 'builtin';

export type Library = { blueprintId: string; source: Source; entries: Entry[] };

type Page = { entries?: { key: string; value: unknown; revision: number }[]; cursor?: string | null };

const isTemplate = (value: unknown): value is Template => {
  if (typeof value !== 'object' || value === null) return false;
  const template = value as Record<string, unknown>;
  return (
    typeof template.id === 'string' &&
    typeof template.name === 'string' &&
    (Array.isArray(template.content) || typeof template.body === 'string')
  );
};

const byName = (a: Entry, b: Entry) =>
  a.template.name.localeCompare(b.template.name) || a.template.id.localeCompare(b.template.id);

/* Every storage entry under `prefix`. */
const listAll = async (storage: Storage, prefix: string) => {
  const entries: NonNullable<Page['entries']> = [];
  let cursor: string | undefined;
  do {
    const page = await storage.list<Page>({ prefix, limit: 100, ...(cursor ? { cursor } : {}) });
    entries.push(...(page?.entries ?? []));
    cursor = page?.cursor ?? undefined;
  } while (cursor);
  return entries;
};

/* The templates saved under `prefix`, each under its own ID's key. */
const templatesUnder = async (storage: Storage, prefix: string): Promise<Entry[]> =>
  (await listAll(storage, prefix))
    .filter((entry) => isTemplate(entry.value) && entry.key === `${prefix}${entry.value.id}`)
    .map((entry) => ({ template: entry.value as Template, revision: entry.revision }));

/* The templates runs for a blueprint's records use now, sorted by name. */
export const loadLibrary = async (storage: Storage, blueprintId: string): Promise<Library> => {
  const own = await templatesUnder(storage, blueprintPrefix(blueprintId));
  if (own.length > 0) return { blueprintId, source: 'saved', entries: own.sort(byName) };
  const legacy = await templatesUnder(storage, legacyPrefix);
  if (legacy.length > 0)
    return { blueprintId, source: 'legacy', entries: legacy.map(({ template }) => ({ template })).sort(byName) };
  return { blueprintId, source: 'builtin', entries: builtins.map((template) => ({ template })) };
};

/* The IDs of the blueprints that have templates saved for them. */
export const blueprintsWithTemplates = async (storage: Storage): Promise<string[]> => {
  const ids = (await listAll(storage, blueprintsPrefix)).map((entry) => entry.key.slice(blueprintsPrefix.length).split('/')[0]);
  return [...new Set(ids.filter((id) => id.length > 0))];
};

/* Before a blueprint's first template is saved, the ones that apply to it
 * are saved for it too, so that saving one never makes the others disappear. */
const seed = async (storage: Storage, library: Library, except: string[]) => {
  if (library.source === 'saved') return;
  for (const { template } of library.entries)
    if (!except.includes(template.id)) await storage.set({ key: keyOf(library.blueprintId, template.id), value: template });
};

const revisionOf = (library: Library, id: string | null) =>
  library.source === 'saved' && id !== null
    ? library.entries.find((entry) => entry.template.id === id)?.revision
    : undefined;

/* Saves a template for the library's blueprint: a new one when `previousId`
 * is null, otherwise the one that had that ID, which a changed ID renames.
 * An edit someone else saved in the meantime makes the save fail instead of
 * being overwritten. */
export const saveTemplate = async (
  storage: Storage,
  library: Library,
  previousId: string | null,
  template: Template,
): Promise<void> => {
  const key = (id: string) => keyOf(library.blueprintId, id);
  await seed(storage, library, [template.id, ...(previousId ? [previousId] : [])]);
  const revision = revisionOf(library, previousId);
  if (previousId !== null && previousId !== template.id) {
    await storage.set({ key: key(template.id), value: template });
    if (library.source === 'saved')
      await storage.delete({ key: key(previousId), ...(revision !== undefined ? { expected_revision: revision } : {}) });
    return;
  }
  await storage.set({
    key: key(template.id),
    value: template,
    ...(revision !== undefined ? { expected_revision: revision } : {}),
  });
};

/* Deletes one of a blueprint's templates. Deleting its last one brings back
 * what applied before it had any. */
export const deleteTemplate = async (storage: Storage, library: Library, id: string): Promise<void> => {
  if (library.source !== 'saved') {
    await seed(storage, library, [id]);
    return;
  }
  const revision = revisionOf(library, id);
  await storage.delete({
    key: keyOf(library.blueprintId, id),
    ...(revision !== undefined ? { expected_revision: revision } : {}),
  });
};
