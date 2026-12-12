/* Where templates are kept: each one in the extension's storage under
 * `template/<id>`, written by the Templates application. Until one is saved
 * there, the built-in ones apply. The server
 * component reads them the same way (server/core/src/template.rs,
 * `resolve`); keep the two in step. */
import type { AttricatClient } from '@attricat/extension';
import { builtins, type Template } from './templates';

export type Storage = AttricatClient['storage'];

export const storagePrefix = 'template/';
export const keyOf = (id: string) => `${storagePrefix}${id}`;

export type Entry = { template: Template; revision?: number };

export type Source = 'saved' | 'builtin';

export type Library = { source: Source; entries: Entry[] };

type Page = { entries?: { key: string; value: unknown; revision: number }[]; cursor?: string | null };

const isTemplate = (value: unknown): value is Template => {
  if (typeof value !== 'object' || value === null) return false;
  const template = value as Record<string, unknown>;
  return typeof template.id === 'string' && typeof template.name === 'string' && typeof template.body === 'string';
};

const byName = (a: Entry, b: Entry) =>
  a.template.name.localeCompare(b.template.name) || a.template.id.localeCompare(b.template.id);

/* The templates runs use now, sorted by name. */
export const loadLibrary = async (storage: Storage): Promise<Library> => {
  const entries: Entry[] = [];
  let cursor: string | undefined;
  do {
    const page = await storage.list<Page>({ prefix: storagePrefix, limit: 100, ...(cursor ? { cursor } : {}) });
    for (const entry of page?.entries ?? [])
      if (isTemplate(entry.value) && entry.key === keyOf(entry.value.id))
        entries.push({ template: entry.value, revision: entry.revision });
    cursor = page?.cursor ?? undefined;
  } while (cursor);
  if (entries.length > 0) return { source: 'saved', entries: entries.sort(byName) };
  return { source: 'builtin', entries: builtins.map((template) => ({ template })) };
};

/* Before the first template is saved, the ones that apply are saved with it,
 * so that saving one never makes the others disappear. */
const seed = async (storage: Storage, library: Library, except: string[]) => {
  if (library.source === 'saved') return;
  for (const { template } of library.entries)
    if (!except.includes(template.id)) await storage.set({ key: keyOf(template.id), value: template });
};

const revisionOf = (library: Library, id: string | null) =>
  library.source === 'saved' && id !== null
    ? library.entries.find((entry) => entry.template.id === id)?.revision
    : undefined;

/* Saves a template: a new one when `previousId` is null, otherwise the one
 * that had that ID, which a changed ID renames. An edit someone else saved
 * in the meantime makes the save fail instead of being overwritten. */
export const saveTemplate = async (
  storage: Storage,
  library: Library,
  previousId: string | null,
  template: Template,
): Promise<void> => {
  await seed(storage, library, [template.id, ...(previousId ? [previousId] : [])]);
  const revision = revisionOf(library, previousId);
  if (previousId !== null && previousId !== template.id) {
    await storage.set({ key: keyOf(template.id), value: template });
    if (library.source === 'saved')
      await storage.delete({ key: keyOf(previousId), ...(revision !== undefined ? { expected_revision: revision } : {}) });
    return;
  }
  await storage.set({
    key: keyOf(template.id),
    value: template,
    ...(revision !== undefined ? { expected_revision: revision } : {}),
  });
};

/* Deletes a template. Deleting the last saved one brings back the
 * built-in templates. */
export const deleteTemplate = async (storage: Storage, library: Library, id: string): Promise<void> => {
  if (library.source !== 'saved') {
    await seed(storage, library, [id]);
    return;
  }
  const revision = revisionOf(library, id);
  await storage.delete({ key: keyOf(id), ...(revision !== undefined ? { expected_revision: revision } : {}) });
};
