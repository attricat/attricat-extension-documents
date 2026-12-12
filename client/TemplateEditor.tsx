/* extension_configuration: the document templates as a form. Attricat keeps
 * the JSON editor beside it and saves; this form proposes the whole
 * configuration. It is shown before the extension is enabled, so it makes
 * no host calls. */
import { useConfigurationEditor } from '@attricat/extension';
import { Button, Divider, Heading, Select, Stack, Text, TextField } from '@attricat/ui-kit';
import { useState } from 'preact/hooks';
import { useTexts } from './i18n';
import {
  builtins,
  codesOf,
  freshId,
  maximumBody,
  maximumName,
  maximumTemplates,
  maximumTitle,
  problemOf,
  type Configuration,
  type PageSize,
  type Template,
} from './templates';

export const Templates = () => {
  const editor = useConfigurationEditor<Configuration>();
  const { texts } = useTexts();
  const configuration: Configuration = editor.configuration ?? {};
  const saved = Array.isArray(configuration.templates) ? configuration.templates : [];
  const usingBuiltins = saved.length === 0;
  const templates = usingBuiltins ? builtins : saved;
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, templates.length - 1);
  const template = templates[index];
  const disabled = editor.readOnly;

  /* Settings this form doesn't show, added as JSON, are kept. Without
   * templates the key is left out, so the built-in ones apply. */
  const propose = (next: Template[]) => {
    const { templates: _previous, ...rest } = configuration;
    void editor.propose(next.length > 0 ? { ...rest, templates: next } : rest);
  };
  const change = (patch: Partial<Template>) =>
    propose(templates.map((item, at) => (at === index ? { ...item, ...patch } : item)));

  const problem = problemOf(
    template,
    templates.filter((_, at) => at !== index),
  );
  const errorFor = (...kinds: string[]) => (problem && kinds.includes(problem.kind) ? texts.problem(problem) : undefined);
  const inTitle = problem && 'where' in problem && problem.where === 'title';
  const codes = codesOf(template);

  return (
    <Stack gap="md">
      <Text size="sm" tone="muted">
        {texts.editorIntro}
      </Text>
      {usingBuiltins && (
        <Text size="sm" tone="info">
          {texts.usingBuiltins}
        </Text>
      )}
      {editor.errors.length > 0 && <Text tone="error">{editor.errors[0]}</Text>}
      <Select
        label={texts.templateToEdit}
        onChange={({ value }) => setSelected(Math.max(0, templates.findIndex((item) => item.id === value)))}
        options={templates.map((item) => ({ value: item.id, label: item.name || item.id }))}
        value={template.id}
      />
      <Stack align="center" direction="horizontal" gap="sm" wrap>
        <Button
          disabled={disabled || templates.length >= maximumTemplates}
          onPress={() => {
            propose([
              ...templates,
              { id: freshId(templates), name: texts.newTemplateName, title: '', body: texts.newTemplateBody, page_size: 'a4' },
            ]);
            setSelected(templates.length);
          }}
        >
          {texts.addTemplate}
        </Button>
        <Button
          disabled={disabled || usingBuiltins}
          onPress={() => {
            propose(templates.filter((_, at) => at !== index));
            setSelected(Math.max(0, index - 1));
          }}
          tone="danger"
        >
          {texts.deleteTemplate}
        </Button>
        <Button
          disabled={disabled || usingBuiltins}
          onPress={() => {
            propose([]);
            setSelected(0);
          }}
          variant="text"
        >
          {texts.restoreBuiltins}
        </Button>
      </Stack>
      {templates.length >= maximumTemplates && (
        <Text size="sm" tone="muted">
          {texts.limitReached(maximumTemplates)}
        </Text>
      )}
      <Divider />
      <TextField
        disabled={disabled}
        error={errorFor('name')}
        label={texts.name}
        maxLength={maximumName}
        onChange={({ value }) => change({ name: value })}
        value={template.name}
      />
      <TextField
        disabled={disabled}
        error={errorFor('id', 'duplicate_id')}
        helperText={texts.idHelp}
        label={texts.id}
        maxLength={32}
        monospace
        onChange={({ value }) => change({ id: value })}
        value={template.id}
      />
      <Select
        disabled={disabled}
        label={texts.pageSize}
        onChange={({ value }) => change({ page_size: (value as PageSize | null) ?? 'a4' })}
        options={[
          { value: 'a4', label: 'A4' },
          { value: 'letter', label: 'Letter' },
        ]}
        value={template.page_size ?? 'a4'}
      />
      <TextField
        disabled={disabled}
        error={errorFor('title_length', 'values_in_title') ?? (inTitle ? texts.problem(problem) : undefined)}
        helperText={texts.titleHelp}
        label={texts.title}
        maxLength={maximumTitle}
        monospace
        onChange={({ value }) => change({ title: value })}
        value={template.title ?? ''}
      />
      <TextField
        disabled={disabled}
        error={errorFor('attach_to')}
        helperText={texts.attachToHelp}
        label={texts.attachTo}
        maxLength={64}
        monospace
        onChange={({ value }) => {
          // An empty field leaves the key out: the template saves nowhere.
          const { attach_to: _previous, ...rest } = template;
          const code = value.trim();
          propose(templates.map((item, at) => (at === index ? (code ? { ...rest, attach_to: code } : rest) : item)));
        }}
        value={template.attach_to ?? ''}
      />
      <TextField
        disabled={disabled}
        error={
          errorFor('body_length', 'too_many_marks', 'too_many_columns') ??
          (problem && 'where' in problem && problem.where === 'body' ? texts.problem(problem) : undefined)
        }
        helperText={codes.length > 0 ? texts.reads(codes.join(', ')) : texts.readsNothing}
        label={texts.body}
        maxLength={maximumBody}
        monospace
        multiline
        onChange={({ value }) => change({ body: value })}
        rows={12}
        value={template.body}
      />
      <Stack gap="xs">
        <Heading level={3}>{texts.syntaxTitle}</Heading>
        {texts.syntax.map((line) => (
          <Text key={line} size="sm" tone="muted">
            {line}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
};
