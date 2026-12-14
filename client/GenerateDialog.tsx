/* action_dialog: starts the `generate-documents` run for the records the
 * action captured, follows it, and offers its files. Attricat draws the
 * dialog's title and close control; closing never cancels a started run. */
import { useAttricat, useOutletContext, type ActionContext } from '@attricat/extension';
import { Badge, Button, Select, Stack, Text } from '@attricat/ui-kit';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isActive, newIdempotencyKey, operationId, type Output, type Run } from './attricat';
import { useTexts } from './i18n';
import { loadLibrary } from './library';
import type { Template } from './templates';

/* How often a running run is looked at again; tests shorten it. */
export const poll = { delayMs: 2000 };

type Phase =
  | { state: 'idle'; error?: string }
  | { state: 'starting' }
  | { state: 'following'; run: Run; error?: string };

const statusTone = (status: string) => {
  if (status === 'completed') return 'success' as const;
  if (status === 'failed') return 'error' as const;
  if (status === 'cancelled') return 'warning' as const;
  return 'info' as const;
};

export const GenerateDialog = () => {
  const context = useOutletContext<ActionContext>();
  const attricat = useAttricat();
  const { texts, locale, formatLocale } = useTexts();
  const count = context.record_ids?.length ?? 0;

  // The templates of the records' blueprint, or the ones that apply until
  // it has any.
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [templateId, setTemplateId] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    loadLibrary(attricat.storage, context.blueprint_id).then(
      (library) => {
        if (!current) return;
        const loaded = library.entries.map((entry) => entry.template);
        setTemplates(loaded);
        setTemplateId((chosen) => (chosen && loaded.some((item) => item.id === chosen) ? chosen : (loaded[0]?.id ?? null)));
      },
      () => current && setLoadFailed(true),
    );
    return () => {
      current = false;
    };
  }, []);
  const [output, setOutput] = useState<Output>('individual');
  const [phase, setPhase] = useState<Phase>({ state: 'idle' });
  // One key per request: a retry of the same request finds the same run,
  // and a changed request never reuses a key that may already name one.
  const pendingKey = useRef<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
      clearTimeout(timer.current);
    },
    [],
  );

  const follow = async (runId: string) => {
    clearTimeout(timer.current);
    try {
      const run = await attricat.operations.get<Run>({ run_id: runId });
      if (!mounted.current) return;
      setPhase({ state: 'following', run });
      if (isActive(run)) timer.current = setTimeout(() => void follow(runId), poll.delayMs);
    } catch {
      if (mounted.current)
        setPhase((current) =>
          current.state === 'following' ? { ...current, error: texts.statusFailed } : { state: 'idle', error: texts.statusFailed },
        );
    }
  };

  const start = async () => {
    if (!templateId) return;
    pendingKey.current ??= newIdempotencyKey();
    setPhase({ state: 'starting' });
    try {
      const { run_id } = await attricat.operations.start({
        operation_id: operationId,
        input: {
          template: templateId,
          output: count > 1 ? output : 'individual',
          locale,
          format_locale: formatLocale,
        },
        idempotency_key: pendingKey.current,
      });
      pendingKey.current = undefined;
      if (!mounted.current) return;
      setPhase({ state: 'following', run: { id: run_id, status: 'queued' } });
      void follow(run_id);
    } catch {
      if (mounted.current) setPhase({ state: 'idle', error: texts.startFailed });
    }
  };

  const run = phase.state === 'following' ? phase.run : null;
  const busy = phase.state === 'starting' || (run !== null && isActive(run));
  const error = phase.state === 'starting' ? undefined : phase.error;

  const act = async (call: () => Promise<unknown>, failure: string, then?: () => void) => {
    try {
      await call();
      then?.();
    } catch {
      if (mounted.current && run) setPhase({ state: 'following', run, error: failure });
    }
  };

  const attachTo = templates?.find((item) => item.id === templateId)?.attach_to;
  const separate = count <= 1 || output === 'individual';
  const outcome = run?.progress?.outcome;
  // The jobs sent to the render service are outputs too, but nobody needs
  // to download them.
  const files =
    run?.status === 'completed' && !run.outputs_expired
      ? (run.artifacts ?? []).filter((file) => !(file.name ?? '').endsWith('.render.json'))
      : [];

  return (
    <Stack gap="md">
      <Text tone="muted">{texts.dialogIntro(count)}</Text>
      {loadFailed && <Text tone="error">{texts.templatesFailed}</Text>}
      <Select
        disabled={busy || templates === null}
        label={texts.template}
        onChange={({ value }) => {
          pendingKey.current = undefined;
          setTemplateId(value);
        }}
        options={(templates ?? []).map((template) => ({ value: template.id, label: template.name }))}
        value={templateId}
      />
      {count > 1 && (
        <Select
          disabled={busy}
          label={texts.output}
          onChange={({ value }) => {
            pendingKey.current = undefined;
            setOutput((value as Output | null) ?? 'individual');
          }}
          options={[
            { value: 'individual', label: texts.outputIndividual },
            { value: 'zip', label: texts.outputZip },
            { value: 'combined', label: texts.outputCombined },
          ]}
          value={output}
        />
      )}
      {attachTo && (
        <Text size="sm" tone="muted">
          {separate ? texts.savedTo(attachTo) : texts.notSaved(attachTo)}
        </Text>
      )}
      <Stack align="center" direction="horizontal" gap="sm" wrap>
        <Button
          disabled={!templateId || templates === null || count === 0}
          icon="file"
          loading={busy}
          onPress={() => void start()}
          variant="primary"
        >
          {run && !busy ? texts.generateAgain : texts.generate}
        </Button>
        {run?.can_cancel && isActive(run) && (
          <Button
            onPress={() =>
              void act(
                () => attricat.operations.cancel({ run_id: run.id }),
                texts.cancelFailed,
                () => void follow(run.id),
              )
            }
          >
            {texts.cancel}
          </Button>
        )}
      </Stack>
      {phase.state === 'starting' && <Text tone="muted">{texts.starting}</Text>}
      {run && (
        <Stack gap="sm">
          <Stack align="center" direction="horizontal" gap="sm" wrap>
            <Badge tone={statusTone(run.status)}>{texts.status[run.status] ?? run.status}</Badge>
            {run.progress?.total ? (
              <Text size="sm" tone="muted">
                {texts.progress(run.progress.completed ?? 0, run.progress.total)}
              </Text>
            ) : null}
            {outcome && !isActive(run) ? (
              <Text size="sm" tone="muted">
                {texts.outcome(outcome.succeeded ?? 0, outcome.failed ?? 0, outcome.skipped ?? 0)}
              </Text>
            ) : null}
          </Stack>
          {isActive(run) && (
            <Text size="sm" tone="muted">
              {texts.closeHint}
            </Text>
          )}
          {!isActive(run) && (outcome?.failed ?? 0) > 0 && (
            <Text size="sm" tone="warning">
              {texts.failedHint}
            </Text>
          )}
          {run.status === 'completed' && run.outputs_expired && <Text tone="warning">{texts.expired}</Text>}
          {files.length > 0 && (
            <Stack align="start" gap="xs">
              {files.map((file) => (
                <Button
                  icon="download"
                  key={file.id}
                  onPress={() =>
                    void act(
                      () => attricat.operations.download({ run_id: run.id, artifact_id: file.id }),
                      texts.downloadFailed,
                    )
                  }
                  variant="text"
                >
                  {texts.download(file.name ?? texts.report)}
                </Button>
              ))}
            </Stack>
          )}
        </Stack>
      )}
      {error && <Text tone="error">{error}</Text>}
    </Stack>
  );
};
