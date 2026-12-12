/* What the dialog shares with the server component: the operation it starts
 * and the shape of a run as Attricat reports it. */
import type { useAttricat } from '@attricat/extension';

export type Attricat = ReturnType<typeof useAttricat>;

export const operationId = 'generate-documents';

export type Output = 'individual' | 'zip' | 'combined';

export type RunStatus = 'queued' | 'running' | 'cancelling' | 'cancelled' | 'completed' | 'failed' | 'paused';

export type Run = {
  id: string;
  status: RunStatus | string;
  progress?: {
    completed?: number;
    total?: number;
    outcome?: { succeeded?: number; failed?: number; skipped?: number };
  } | null;
  can_cancel?: boolean;
  outputs_expired?: boolean;
  artifacts?: { id: string; name?: string | null }[];
};

const activeStatuses = new Set(['queued', 'running', 'cancelling', 'paused']);

export const isActive = (run: Run) => activeStatuses.has(run.status);

/* A key that names one request to start a run: retrying with it returns the
 * same run instead of starting another. Visible ASCII, 28 characters. */
export const newIdempotencyKey = (): string => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `doc-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
};
