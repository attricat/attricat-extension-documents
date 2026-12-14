/* The Templates application: a blueprint's templates, and the one being
 * edited as the page it prints. Templates are saved to the extension's
 * storage for their blueprint (../library.ts); the dialog and the server
 * component read them from there. */
import type { AttricatClient, BlueprintSummary, RecordPick } from '@attricat/extension';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EditorState } from 'prosemirror-state';
import { isInTable } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import type { JSX } from 'preact';
import { blueprintsWithTemplates, deleteTemplate, loadLibrary, saveTemplate, type Library } from '../library';
import { textsFor, type Texts } from '../texts';
import {
  codesOf,
  freshId,
  maximumName,
  maximumSideBySide,
  maximumTemplates,
  maximumText,
  maximumWidth,
  problemOf,
  textLength,
  type Block,
  type PageSize,
  type Problem,
  type Template,
} from '../templates';
import { bodySchema, contentOf } from './document';
import { Editor } from './Editor';
import {
  addColumn,
  addRow,
  addSideColumn,
  alignColumn,
  boxAt,
  columnAlign,
  columnsAt,
  insertAllValues,
  insertBox,
  insertColumns,
  insertField,
  insertRule,
  insertTable,
  isActiveBlock,
  isHeaderRowOn,
  redo,
  removeBox,
  removeColumn,
  removeColumns,
  removeRow,
  removeSideColumn,
  removeTable,
  resizeColumn,
  setHeading,
  setParagraph,
  toggleBox,
  toggleHeaderRow,
  undo,
  type Labels,
} from './editing';
import { Icon, type IconName } from './icons';
import { Preview } from './Preview';
import { recordIdIn, recordPath, sampleOf, type RecordRead, type Sample } from './sample';
import { notPrinted, unknownCodes } from './suggestions';

/* The frame's `attricat` object: the client calls, and what the host
 * passes in. */
export type FrameAttricat = AttricatClient & {
  theme?: { color_mode?: string };
  locale?: { language?: string; format_locale?: string; time_zone?: string };
};

type Draft = {
  /* The ID the template is saved under, or null for one not saved yet. */
  previousId: string | null;
  template: Template;
  /* Changes when the editors start again from `template`. */
  key: number;
};

type Notice = { tone: 'success' | 'error' | 'info'; text: string };

type Known = { id: string; name: string };

const byName = (a: Known, b: Known) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/* The blueprint whose templates this viewer had open last, kept in their
 * browser only. */
const lastBlueprintKey = 'attricat-documents:blueprint';
const lastBlueprint = () => {
  try {
    return localStorage.getItem(lastBlueprintKey);
  } catch {
    return null;
  }
};
const rememberBlueprint = (id: string) => {
  try {
    localStorage.setItem(lastBlueprintKey, id);
  } catch {
    // Without browser storage the first blueprint opens next time.
  }
};

const attributeCode = /^[a-z0-9_-]{1,64}$/;

/* A value as JSON with its keys sorted: storage may hand objects back with
 * their keys in another order. */
const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(',')}]`
    : value !== null && typeof value === 'object'
      ? `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
          .join(',')}}`
      : JSON.stringify(value);

/* Whether two templates print the same documents under the same name. A
 * template saved as text and the same content as blocks are the same. */
const sameTemplate = (a: Template, b: Template) =>
  a.id === b.id &&
  a.name === b.name &&
  (a.title ?? '') === (b.title ?? '') &&
  canonical(contentOf(a)) === canonical(contentOf(b)) &&
  (a.page_size ?? 'a4') === (b.page_size ?? 'a4') &&
  (a.attach_to ?? '') === (b.attach_to ?? '');

const labelsFor = (texts: Texts, kind: 'title' | 'body'): Labels => ({
  field: (code) => (code === 'record.id' ? texts.recordId : code === 'record.fingerprint' ? texts.fingerprint : code),
  allValues: texts.allValuesLabel,
  allValuesCode: texts.allValuesCode,
  allValuesValue: texts.allValuesValue,
  placeholder: kind === 'title' ? texts.titlePlaceholder : texts.bodyPlaceholder,
  label: kind === 'title' ? texts.title : texts.body,
});

type ToolProps = {
  icon?: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  pressed?: boolean;
  showLabel?: boolean;
  title?: string;
};

/* A toolbar button. Pressing it keeps the editor's selection. */
const Tool = ({ icon, label, onPress, disabled, pressed, showLabel, title }: ToolProps) => (
  <button
    aria-label={showLabel ? undefined : label}
    aria-pressed={pressed === undefined ? undefined : pressed}
    class={`tool${pressed ? ' tool-pressed' : ''}`}
    disabled={disabled}
    onClick={onPress}
    onMouseDown={(event) => event.preventDefault()}
    title={title ?? label}
    type="button"
  >
    {icon && <Icon name={icon} />}
    {showLabel && <span>{label}</span>}
  </button>
);

/* A setting: its label names the input; help and errors describe it. */
const Field = ({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: string;
  error?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: 'true' }) => JSX.Element;
}) => {
  const id = useRef(`setting-${Math.random().toString(36).slice(2)}`).current;
  const describedBy = error ? `${id}-error` : help ? `${id}-help` : undefined;
  return (
    <div class="setting">
      <label class="setting-label" for={id}>
        {label}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? 'true' : undefined })}
      {error ? (
        <span class="setting-error" id={`${id}-error`}>
          {error}
        </span>
      ) : help ? (
        <span class="setting-help" id={`${id}-help`}>
          {help}
        </span>
      ) : null}
    </div>
  );
};

export const App = ({ attricat, language }: { attricat: FrameAttricat; language: string }) => {
  const texts = textsFor(language);
  const [library, setLibrary] = useState<Library | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [bodyState, setBodyState] = useState<EditorState | null>(null);
  const [picker, setPicker] = useState<{ code: string; invalid: boolean } | null>(null);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  // The record the preview fills in, the ones previewed this visit, and
  // what was pasted to find one.
  const [sample, setSample] = useState<Sample | null>(null);
  const [recent, setRecent] = useState<Sample[]>([]);
  const [recordInput, setRecordInput] = useState('');
  const [recordState, setRecordState] = useState<'idle' | 'loading' | 'invalid' | 'failed' | 'pickFailed'>('idle');
  // The blueprint whose templates are open, the blueprints that have
  // templates, and whether one must be chosen first.
  const [blueprint, setBlueprint] = useState<BlueprintSummary | null>(null);
  const [known, setKnown] = useState<Known[]>([]);
  const [unchosen, setUnchosen] = useState(false);
  const keys = useRef(0);
  const views = useRef<{ title: EditorView | null; body: EditorView | null }>({ title: null, body: null });
  const target = useRef<'title' | 'body'>('body');
  const draftRef = useRef(draft);
  draftRef.current = draft;

  /* Opens a template to edit. Its content is edited as blocks, so one
   * saved as text is saved as blocks from then on. */
  const open = (template: Template, previousId: string | null) => {
    keys.current += 1;
    const { body: _body, ...rest } = template;
    setDraft({ previousId, template: { ...rest, content: contentOf(template) }, key: keys.current });
    setConfirming(false);
    setPicker(null);
  };

  /* Reads a blueprint's templates again and opens `select`, or the first
   * one. With `keep`, the open editors stay as they are (after a save). */
  const load = async (blueprintId: string, select?: string, keep = false) => {
    try {
      const next = await loadLibrary(attricat.storage, blueprintId);
      setLibrary(next);
      setFailed(false);
      const chosen = next.entries.find((entry) => entry.template.id === select) ?? next.entries[0];
      if (!chosen) return;
      const current = draftRef.current;
      // What was typed while the save went on stays in the draft.
      if (keep && current && current.template.id === chosen.template.id)
        setDraft((draft) => draft && { ...draft, previousId: chosen.template.id });
      else open(chosen.template, chosen.template.id);
    } catch {
      setFailed(true);
      setNotice({ tone: 'error', text: texts.loadFailed });
    }
  };

  /* Opens a blueprint's templates. Records previewed for another blueprint
   * are forgotten. */
  const openBlueprint = async (next: BlueprintSummary) => {
    setBlueprint(next);
    setUnchosen(false);
    setKnown((list) => [...list.filter((item) => item.id !== next.id), { id: next.id, name: next.name }].sort(byName));
    setSample(null);
    setRecent([]);
    setNotice(null);
    rememberBlueprint(next.id);
    await load(next.id);
  };

  const switchTo = async (id: string) => {
    try {
      await openBlueprint(await attricat.blueprints.get({ id }));
    } catch {
      setNotice({ tone: 'error', text: texts.blueprintFailed });
    }
  };

  /* Opens Attricat's blueprint picker, then the chosen blueprint's templates. */
  const chooseBlueprint = async () => {
    try {
      const picked = await attricat.blueprints.pick({ title: texts.blueprintPickTitle });
      if (picked) await switchTo(picked.id);
    } catch {
      setNotice({ tone: 'error', text: texts.blueprintFailed });
    }
  };

  /* Opens the blueprint this viewer had open last, or else the first that
   * has templates; with neither, asks for one. Blueprints the viewer may
   * not read are left out. */
  const start = async () => {
    try {
      const ids = await blueprintsWithTemplates(attricat.storage);
      const last = lastBlueprint();
      if (last && !ids.includes(last)) ids.unshift(last);
      const read = await Promise.all(ids.map((id) => attricat.blueprints.get({ id }).catch(() => null)));
      const readable = read.filter((item): item is BlueprintSummary => item !== null);
      setKnown(readable.map(({ id, name }) => ({ id, name })).sort(byName));
      const first = readable.find((item) => item.id === last) ?? [...readable].sort(byName)[0];
      setFailed(false);
      if (first) await openBlueprint(first);
      else setUnchosen(true);
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => void start(), []);

  const update = (patch: Partial<Template>) => {
    setDraft((current) => current && { ...current, template: { ...current.template, ...patch } });
    setNotice(null);
  };

  /* Reads a record through the viewer's own session and previews it. */
  const showRecord = async (input: string, picked?: RecordPick) => {
    const id = recordIdIn(input);
    if (!id) {
      setRecordState('invalid');
      return;
    }
    setRecordState('loading');
    try {
      const read = await attricat.request<RecordRead>(recordPath(id));
      const fromRecord = sampleOf(read, {
        words: language,
        numbers: attricat.locale?.format_locale ?? language,
      });
      // A record picked earlier keeps the names the picker gave it.
      const known = recent.find((item) => item.id === fromRecord.id);
      const next: Sample = {
        ...fromRecord,
        blueprint: picked?.blueprint.name || known?.blueprint || fromRecord.blueprint,
        label: picked?.label || known?.label,
      };
      setSample(next);
      setRecent((list) => [next, ...list.filter((item) => item.id !== next.id)].slice(0, 6));
      setRecordInput('');
      setRecordState('idle');
    } catch {
      setRecordState('failed');
    }
  };

  /* Opens Attricat's record picker and previews the record chosen. */
  const pickRecord = async () => {
    setRecordState('idle');
    try {
      const picked = await attricat.records.pick({
        title: texts.pickTitle,
        ...(blueprint ? { blueprint: blueprint.code } : {}),
      });
      if (picked) await showRecord(picked.record_id, picked);
    } catch {
      setRecordState('pickFailed');
    }
  };

  const recordError = recordState === 'invalid' || recordState === 'failed' || recordState === 'pickFailed';

  if (failed && !library)
    return (
      <main class="app">
        <h1 class="app-title">{texts.appTitle}</h1>
        <p class="notice notice-error" role="alert">
          {texts.loadFailed}
        </p>
        <button class="button" onClick={() => void start()} type="button">
          {texts.retry}
        </button>
      </main>
    );
  if (unchosen)
    return (
      <main class="app app-start">
        <h1 class="app-title">{texts.appTitle}</h1>
        <p class="muted">{texts.blueprintIntro}</p>
        {notice && (
          <p class={`notice notice-${notice.tone}`} role="alert">
            {notice.text}
          </p>
        )}
        <button class="button button-primary" onClick={() => void chooseBlueprint()} type="button">
          {texts.chooseBlueprint}
        </button>
      </main>
    );
  if (!library || !draft || !blueprint)
    return (
      <main class="app">
        <h1 class="app-title">{texts.appTitle}</h1>
        <p class="muted" role="status">
          {texts.loading}
        </p>
      </main>
    );

  const templates = library.entries.map((entry) => entry.template);
  const template = draft.template;
  const isNew = draft.previousId === null;
  const others = templates.filter((item) => item.id !== draft.previousId);
  const problem = problemOf(template, others);
  const count = templates.length + (isNew ? 1 : 0);
  // A draft differs from what is saved, or has not been saved at all.
  const saved = library.entries.find((entry) => entry.template.id === draft.previousId)?.template;
  const dirty = !saved || !sameTemplate(saved, template);
  const canSave = dirty && !busy && problem === null;
  const errorFor = (...kinds: Problem['kind'][]) =>
    problem && kinds.includes(problem.kind) ? texts.problem(problem) : undefined;
  const pageError =
    problem && !['name', 'id', 'duplicate_id', 'attach_to'].includes(problem.kind) ? texts.problem(problem) : undefined;
  const codes = codesOf(template);
  const fields = blueprint.attributes;
  const typeable = fields.filter((field) => !notPrinted(field)).map((field) => field.code);
  const fileFields = fields.filter((field) => field.value_type === 'file');
  const unknown = unknownCodes(codes, blueprint);
  const content = template.content ?? [];
  const bodyLength = textLength(content);

  const blocked = () => {
    if (!dirty) return false;
    setNotice({ tone: 'info', text: texts.switchBlocked });
    return true;
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setNotice(null);
    try {
      await saveTemplate(attricat.storage, library, draft.previousId, template);
      await load(library.blueprintId, template.id, true);
      setNotice({ tone: 'success', text: texts.saved });
    } catch {
      setNotice({ tone: 'error', text: texts.saveFailed });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setConfirming(false);
    if (isNew) {
      const first = library.entries[0];
      if (first) open(first.template, first.template.id);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await deleteTemplate(attricat.storage, library, draft.previousId!);
      await load(library.blueprintId);
      setNotice({ tone: 'success', text: texts.deleted });
    } catch {
      setNotice({ tone: 'error', text: texts.deleteFailed });
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    const saved = library.entries.find((entry) => entry.template.id === draft.previousId) ?? library.entries[0];
    setNotice(null);
    if (saved) open(saved.template, saved.template.id);
  };

  const create = (from?: Template) => {
    if (blocked() || count >= maximumTemplates) return;
    const all = [...templates, template];
    setNotice(null);
    open(
      from
        ? { ...from, id: freshId(all), name: texts.copyName(from.name).slice(0, maximumName) }
        : { id: freshId(all), name: texts.newTemplateName, title: '', content: [], page_size: 'a4' },
      null,
    );
  };

  /* Runs a command in the body editor and goes on editing there. */
  const run = (command: (state: EditorState, dispatch?: EditorView['dispatch'], view?: EditorView) => boolean) => {
    const view = views.current.body;
    if (!view) return;
    command(view.state, view.dispatch, view);
    view.focus();
  };
  const can = (command: (state: EditorState) => boolean) => (bodyState ? command(bodyState) : false);

  const insert = (code: string) => {
    const view = views.current[target.current] ?? views.current.body;
    if (!view) return;
    insertField(code)(view.state, view.dispatch);
    view.focus();
    setPicker(null);
  };
  const insertTyped = () => {
    const code = picker?.code.trim().replace(/^\{\{\s*|\s*\}\}$/g, '') ?? '';
    if (!attributeCode.test(code)) setPicker({ code: picker?.code ?? '', invalid: true });
    else insert(code);
  };

  const inTable = bodyState ? isInTable(bodyState) : false;
  const sideBySide = bodyState ? columnsAt(bodyState) : null;
  const framed = bodyState ? boxAt(bodyState) : null;
  const headerOn = bodyState ? isHeaderRowOn(bodyState) : false;
  const align = bodyState ? columnAlign(bodyState) : null;
  const blockStyle = !bodyState
    ? 'paragraph'
    : isActiveBlock(bodyState, bodySchema.nodes.heading, { level: 1 })
      ? 'heading1'
      : isActiveBlock(bodyState, bodySchema.nodes.heading, { level: 2 })
        ? 'heading2'
        : 'paragraph';
  const canStyle = can(setParagraph) || can(setHeading(1)) || can(setHeading(2)) || blockStyle !== 'paragraph';

  return (
    <main class="app">
      <header class="app-header">
        <div>
          <h1 class="app-title">{texts.appTitle}</h1>
          <p class="muted">{texts.appIntro}</p>
          <div class="row blueprint-bar">
            <label class="setting-label" for="blueprint">
              {texts.blueprint}
            </label>
            <select
              class="input input-compact"
              disabled={busy}
              id="blueprint"
              onChange={(event) => {
                const id = event.currentTarget.value;
                if (blocked()) {
                  event.currentTarget.value = blueprint.id;
                  return;
                }
                void switchTo(id);
              }}
              value={blueprint.id}
            >
              {known.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <button class="button" disabled={busy} onClick={() => blocked() || void chooseBlueprint()} type="button">
              {texts.otherBlueprint}
            </button>
          </div>
        </div>
        <div class="row">
          <button
            class="button"
            disabled={busy || count >= maximumTemplates}
            onClick={() => create()}
            title={count >= maximumTemplates ? texts.limitReached(maximumTemplates) : undefined}
            type="button"
          >
            <Icon name="plus" />
            <span>{texts.newTemplate}</span>
          </button>
        </div>
      </header>
      {library.source === 'builtin' && <p class="notice notice-info">{texts.sourceBuiltin(blueprint.name)}</p>}
      {library.source === 'legacy' && <p class="notice notice-info">{texts.sourceLegacy(blueprint.name)}</p>}
      <div class="layout">
        <nav aria-label={texts.templateList} class="list">
          <ul>
            {library.entries.map(({ template: item }) => {
              const current = item.id === draft.previousId;
              return (
                <li key={item.id}>
                  <button
                    aria-current={current ? 'page' : undefined}
                    class={`list-item${current ? ' list-item-current' : ''}`}
                    onClick={() => {
                      if (current || blocked()) return;
                      setNotice(null);
                      open(item, item.id);
                    }}
                    type="button"
                  >
                    <Icon name="file" />
                    <span class="list-name">{current ? template.name || item.name : item.name}</span>
                    {current && dirty && <span aria-label={texts.unsaved} class="dot" title={texts.unsaved} />}
                  </button>
                </li>
              );
            })}
            {isNew && (
              <li>
                <button aria-current="page" class="list-item list-item-current" type="button">
                  <Icon name="file" />
                  <span class="list-name">{template.name || texts.newTemplateName}</span>
                  <span aria-label={texts.unsaved} class="dot" title={texts.unsaved} />
                </button>
              </li>
            )}
          </ul>
          {count >= maximumTemplates && <p class="muted small">{texts.limitReached(maximumTemplates)}</p>}
        </nav>

        <section aria-label={template.name} class="work">
          <div class="actions">
            <div class="row">
              <button class="button button-primary" disabled={!canSave} onClick={() => void save()} type="button">
                {busy ? texts.saving : texts.save}
              </button>
              <button class="button" disabled={!dirty || busy} onClick={discard} type="button">
                {texts.discard}
              </button>
              {dirty && <span class="badge">{texts.unsaved}</span>}
            </div>
            <div class="row">
              <button
                class="button"
                disabled={busy || count >= maximumTemplates}
                onClick={() => create(template)}
                type="button"
              >
                <Icon name="copy" />
                <span>{texts.duplicate}</span>
              </button>
              <button
                class="button button-danger"
                disabled={busy || (!isNew && library.source !== 'saved' && library.entries.length <= 1)}
                onClick={() => setConfirming(true)}
                type="button"
              >
                <Icon name="trash" />
                <span>{texts.delete}</span>
              </button>
            </div>
          </div>
          {confirming && (
            <div class="notice notice-error row" role="alertdialog" aria-label={texts.delete}>
              <span>{texts.confirmDelete(template.name)}</span>
              <button class="button button-danger" onClick={() => void remove()} type="button">
                {texts.delete}
              </button>
              <button class="button" onClick={() => setConfirming(false)} type="button">
                {texts.keep}
              </button>
            </div>
          )}
          {notice && (
            <div class={`notice notice-${notice.tone} row`} role={notice.tone === 'error' ? 'alert' : 'status'}>
              <span>{notice.text}</span>
              {notice.tone === 'error' && (
                <button
                  class="button"
                  onClick={() => {
                    setNotice(null);
                    void load(library.blueprintId, draft.previousId ?? undefined);
                  }}
                  type="button"
                >
                  {texts.reload}
                </button>
              )}
            </div>
          )}

          <fieldset class="settings">
            <legend class="visually-hidden">{texts.settings}</legend>
            <Field error={errorFor('name')} label={texts.name}>
              {(props) => (
                <input
                  {...props}
                  class="input"
                  maxLength={maximumName}
                  onInput={(event) => update({ name: event.currentTarget.value })}
                  value={template.name}
                />
              )}
            </Field>
            <Field error={errorFor('id', 'duplicate_id')} help={texts.idHelp} label={texts.id}>
              {(props) => (
                <input
                  {...props}
                  class="input mono"
                  maxLength={32}
                  onInput={(event) => update({ id: event.currentTarget.value })}
                  spellcheck={false}
                  value={template.id}
                />
              )}
            </Field>
            <Field label={texts.pageSize}>
              {(props) => (
                <select
                  {...props}
                  class="input"
                  onChange={(event) => update({ page_size: event.currentTarget.value as PageSize })}
                  value={template.page_size ?? 'a4'}
                >
                  <option value="a4">A4</option>
                  <option value="letter">Letter</option>
                </select>
              )}
            </Field>
            <Field error={errorFor('attach_to')} help={texts.attachToHelp} label={texts.attachTo}>
              {(props) => (
                <>
                  <input
                    {...props}
                    class="input mono"
                    list="file-fields"
                    maxLength={64}
                    onInput={(event) => {
                      // An empty field leaves the key out: the template saves nowhere.
                      const code = event.currentTarget.value.trim();
                      setDraft((current) => {
                        if (!current) return current;
                        const { attach_to: _previous, ...rest } = current.template;
                        return { ...current, template: code ? { ...rest, attach_to: code } : rest };
                      });
                      setNotice(null);
                    }}
                    spellcheck={false}
                    value={template.attach_to ?? ''}
                  />
                  {/* The blueprint's file fields, offered as the field is typed. */}
                  <datalist id="file-fields">
                    {fileFields.map((field) => (
                      <option key={field.code} label={field.name} value={field.code} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
          </fieldset>

          <div aria-label={texts.view} class="tabs" role="tablist">
            {(['edit', 'preview'] as const).map((item) => (
              <button
                aria-selected={mode === item}
                class={`tab${mode === item ? ' tab-selected' : ''}`}
                key={item}
                onClick={() => {
                  setMode(item);
                  setPicker(null);
                }}
                role="tab"
                type="button"
              >
                {item === 'edit' ? texts.edit : texts.preview}
              </button>
            ))}
          </div>

          {mode === 'preview' && (
            <div class="record-picker">
              <div>
                <button
                  class="button button-primary"
                  disabled={recordState === 'loading'}
                  onClick={() => void pickRecord()}
                  type="button"
                >
                  <Icon name="search" />
                  {texts.chooseRecord}
                </button>
              </div>
              {/* No <form>: the frame's sandbox blocks form submission. */}
              <div class="row">
                <div class="setting picker-input">
                  <label class="setting-label" for="preview-record">
                    {texts.previewRecord}
                  </label>
                  <input
                    aria-describedby="preview-record-help"
                    aria-invalid={recordState === 'invalid' || recordState === 'failed' ? 'true' : undefined}
                    class="input mono"
                    id="preview-record"
                    onInput={(event) => {
                      setRecordInput(event.currentTarget.value);
                      if (recordState !== 'loading') setRecordState('idle');
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && recordState !== 'loading') {
                        event.preventDefault();
                        void showRecord(recordInput);
                      }
                    }}
                    placeholder="https://…/records/…"
                    spellcheck={false}
                    value={recordInput}
                  />
                </div>
                <button
                  class="button"
                  disabled={recordState === 'loading'}
                  onClick={() => void showRecord(recordInput)}
                  type="button"
                >
                  {recordState === 'loading' ? texts.previewLoading : texts.show}
                </button>
              </div>
              <p
                class={recordError ? 'setting-error' : 'setting-help'}
                id="preview-record-help"
                role={recordError ? 'alert' : undefined}
              >
                {recordState === 'invalid'
                  ? texts.previewInvalid
                  : recordState === 'failed'
                    ? texts.previewFailed
                    : recordState === 'pickFailed'
                      ? texts.pickFailed
                      : texts.previewRecordHelp}
              </p>
              {recent.length > 0 && (
                <div class="chips" aria-label={texts.recentRecords} role="group">
                  {recent.map((item) => (
                    <button
                      aria-pressed={sample?.id === item.id}
                      class={`chip chip-record${sample?.id === item.id ? ' chip-current' : ''}`}
                      key={item.id}
                      onClick={() => void showRecord(item.id)}
                      title={item.id}
                      type="button"
                    >
                      {texts.recordLabel(item.blueprint, item.label, item.id)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {mode === 'edit' && (
          <div aria-label={texts.toolbar} class="toolbar" role="toolbar">
            <select
              aria-label={texts.blockStyle}
              class="input input-compact"
              disabled={!canStyle}
              onChange={(event) => {
                const value = event.currentTarget.value;
                run(value === 'heading1' ? setHeading(1) : value === 'heading2' ? setHeading(2) : setParagraph);
              }}
              value={blockStyle}
            >
              <option value="paragraph">{texts.paragraph}</option>
              <option value="heading1">{texts.heading1}</option>
              <option value="heading2">{texts.heading2}</option>
            </select>
            <span class="separator" />
            <Tool
              icon="braces"
              label={texts.insertField}
              onPress={() => setPicker(picker ? null : { code: '', invalid: false })}
              pressed={picker !== null}
              showLabel
            />
            <Tool disabled={!can(insertTable)} icon="table" label={texts.insertTable} onPress={() => run(insertTable)} showLabel />
            <Tool disabled={!can(insertRule)} icon="rule" label={texts.insertRule} onPress={() => run(insertRule)} showLabel />
            <Tool
              disabled={!can(insertAllValues)}
              icon="rows"
              label={texts.insertAllValues}
              onPress={() => run(insertAllValues)}
              showLabel
            />
            <span class="separator" />
            <Tool
              disabled={!can(insertColumns)}
              icon="columns"
              label={texts.insertColumns}
              onPress={() => run(insertColumns)}
              showLabel
              title={can(insertColumns) ? undefined : texts.columnsWhere}
            />
            <Tool
              disabled={!can(insertBox)}
              icon="box"
              label={texts.insertBox}
              onPress={() => run(insertBox)}
              showLabel
              title={can(insertBox) ? undefined : texts.boxWhere}
            />
            <span class="separator" />
            <Tool disabled={!can(undo)} icon="undo" label={texts.undo} onPress={() => run(undo)} />
            <Tool disabled={!can(redo)} icon="redo" label={texts.redo} onPress={() => run(redo)} />
          </div>
          )}
          {mode === 'edit' && inTable && (
            <div aria-label={texts.tableTools} class="toolbar toolbar-table" role="toolbar">
              <span class="toolbar-caption">{texts.tableTools}</span>
              <Tool disabled={!can(addRow)} icon="rowAdd" label={texts.addRow} onPress={() => run(addRow)} />
              <Tool disabled={!can(addColumn)} icon="columnAdd" label={texts.addColumn} onPress={() => run(addColumn)} />
              <Tool disabled={!can(removeRow)} icon="rowRemove" label={texts.deleteRow} onPress={() => run(removeRow)} />
              <Tool
                disabled={!can(removeColumn)}
                icon="columnRemove"
                label={texts.deleteColumn}
                onPress={() => run(removeColumn)}
              />
              <span class="separator" />
              <Tool icon="header" label={texts.headerRow} onPress={() => run(toggleHeaderRow)} pressed={headerOn} />
              {(['left', 'center', 'right'] as const).map((side) => (
                <Tool
                  disabled={!headerOn}
                  icon={side === 'left' ? 'alignLeft' : side === 'center' ? 'alignCenter' : 'alignRight'}
                  key={side}
                  label={side === 'left' ? texts.alignLeft : side === 'center' ? texts.alignCenter : texts.alignRight}
                  onPress={() => run(alignColumn(side))}
                  pressed={headerOn && align === side}
                  title={headerOn ? undefined : texts.alignNeedsHeader}
                />
              ))}
              <span class="separator" />
              <Tool icon="trash" label={texts.deleteTable} onPress={() => run(removeTable)} />
            </div>
          )}
          {mode === 'edit' && sideBySide && (
            <div aria-label={texts.columnTools} class="toolbar toolbar-table" role="toolbar">
              <span class="toolbar-caption">{texts.columnTools}</span>
              <Tool
                disabled={!can(addSideColumn)}
                icon="columnAdd"
                label={texts.addSideColumn}
                onPress={() => run(addSideColumn)}
                title={sideBySide.count >= maximumSideBySide ? texts.sideBySideLimit(maximumSideBySide) : undefined}
              />
              <Tool
                disabled={!can(removeSideColumn)}
                icon="columnRemove"
                label={texts.removeSideColumn}
                onPress={() => run(removeSideColumn)}
              />
              <span class="separator" />
              <Tool disabled={!can(resizeColumn(-1))} icon="narrower" label={texts.narrower} onPress={() => run(resizeColumn(-1))} />
              <span class="toolbar-caption" aria-live="polite">
                {texts.columnWidth(sideBySide.width, maximumWidth)}
              </span>
              <Tool disabled={!can(resizeColumn(1))} icon="wider" label={texts.wider} onPress={() => run(resizeColumn(1))} />
              <span class="separator" />
              <Tool icon="trash" label={texts.removeColumns} onPress={() => run(removeColumns)} title={texts.removeColumnsHint} />
            </div>
          )}
          {mode === 'edit' && framed && (
            <div aria-label={texts.boxTools} class="toolbar toolbar-table" role="toolbar">
              <span class="toolbar-caption">{texts.boxTools}</span>
              <Tool
                label={texts.boxBorder}
                onPress={() => run(toggleBox('border'))}
                pressed={framed.node.attrs.border === true}
                showLabel
              />
              <Tool
                label={texts.boxFill}
                onPress={() => run(toggleBox('fill'))}
                pressed={framed.node.attrs.fill === true}
                showLabel
              />
              <span class="separator" />
              <Tool icon="trash" label={texts.removeBox} onPress={() => run(removeBox)} title={texts.removeBoxHint} />
            </div>
          )}
          {mode === 'edit' && picker && (
            <div class="picker">
              <div class="row">
                <label class="setting picker-input">
                  <span class="setting-label">{texts.fieldCode}</span>
                  <input
                    aria-describedby="picker-help"
                    aria-invalid={picker.invalid ? 'true' : undefined}
                    autoFocus
                    class="input mono"
                    list="known-codes"
                    onInput={(event) => setPicker({ code: event.currentTarget.value, invalid: false })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        insertTyped();
                      } else if (event.key === 'Escape') setPicker(null);
                    }}
                    placeholder="price"
                    spellcheck={false}
                    value={picker.code}
                  />
                </label>
                <button class="button button-primary" onClick={insertTyped} type="button">
                  {texts.insert}
                </button>
                <Tool icon="close" label={texts.close} onPress={() => setPicker(null)} />
              </div>
              <datalist id="known-codes">
                {typeable.map((code) => (
                  <option key={code} value={code} />
                ))}
              </datalist>
              <p class={picker.invalid ? 'setting-error' : 'setting-help'} id="picker-help">
                {picker.invalid ? texts.fieldInvalid : texts.fieldHelp}
              </p>
              <div class="chips">
                <button class="chip chip-record" onClick={() => insert('record.id')} onMouseDown={(e) => e.preventDefault()} type="button">
                  {texts.recordId}
                </button>
                <button
                  class="chip chip-record"
                  onClick={() => insert('record.fingerprint')}
                  onMouseDown={(e) => e.preventDefault()}
                  type="button"
                >
                  {texts.fingerprint}
                </button>
              </div>
              <div class="suggest-group" role="group" aria-label={texts.suggestFrom(blueprint.name)}>
                <span class="muted small">{texts.suggestFrom(blueprint.name)}</span>
                {fields.length > 0 && (
                  <div class="chips">
                    {fields.map((field) => {
                      const reason = notPrinted(field);
                      return (
                        <button
                          aria-disabled={reason ? 'true' : undefined}
                          aria-label={reason ? `${field.name}: ${texts.notPrinted(reason)}` : undefined}
                          class="chip chip-field"
                          key={field.code}
                          onClick={() => reason === null && insert(field.code)}
                          onMouseDown={(e) => e.preventDefault()}
                          title={reason ? texts.notPrinted(reason) : field.description ?? field.code}
                          type="button"
                        >
                          <span>{field.name}</span>
                          {/* An unnamed attribute's name is already its code. */}
                          {field.name !== field.code.replaceAll('_', ' ') && <code>{field.code}</code>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <div class={`page page-${template.page_size ?? 'a4'}`} hidden={mode !== 'edit'}>
            <Editor
              key={`title-${draft.key}-${language}`}
              kind="title"
              labels={labelsFor(texts, 'title')}
              onChange={(title) => update({ title: title as string })}
              onFocus={() => (target.current = 'title')}
              onView={(view) => (views.current.title = view)}
              value={template.title ?? ''}
            />
            <hr class="page-title-rule" />
            <Editor
              key={`body-${draft.key}-${language}`}
              kind="body"
              labels={labelsFor(texts, 'body')}
              onChange={(value) => update({ content: value as Block[] })}
              onFocus={() => (target.current = 'body')}
              onState={setBodyState}
              onView={(view) => (views.current.body = view)}
              value={content}
            />
          </div>
          {mode === 'preview' &&
            (sample ? (
              <Preview
                content={content}
                fingerprint={texts.fingerprintStandIn}
                label={texts.previewLabel}
                missingNote={texts.previewMissing}
                pageSize={template.page_size ?? 'a4'}
                sample={sample}
                title={template.title ?? ''}
              />
            ) : (
              <p class="notice notice-info">{texts.previewEmpty}</p>
            ))}
          <div class="below-page" hidden={mode !== 'edit'}>
            <span class={bodyLength > maximumText ? 'setting-error' : 'muted small'}>
              {texts.characters(bodyLength, maximumText)}
            </span>
            <span class="muted small">{codes.length > 0 ? texts.reads(codes.join(', ')) : texts.readsNothing}</span>
            {unknown.length > 0 && (
              <span class="muted small">{texts.notInBlueprint(blueprint.name, unknown.join(', '))}</span>
            )}
          </div>
          {pageError && (
            <p class="setting-error" role="alert">
              {pageError}
            </p>
          )}
          {mode === 'edit' && <p class="muted small">{texts.shortcuts}</p>}
        </section>
      </div>
    </main>
  );
};
