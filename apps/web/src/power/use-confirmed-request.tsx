import { type PowerActionType, type PowerPreview, type PowerScope, powerPreviewSchema } from '@netschool/contracts';
import { type ReactNode, useRef, useState } from 'react';
import { useApi } from '../api/api-context.tsx';
import { ApiFailure } from '../api/client.ts';
import { createIntent } from '../api/intent.ts';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';

interface Flow<R, P> {
  preview: (request: R) => Promise<P>;
  submit: (request: R, count: number, key: string) => Promise<unknown>;
  title: (request: R) => string;
  facts: (preview: P, request: R) => ReactNode;
}

// Preview → tasdiq oynasi → yuborish. 409 confirmation_required: son o'zgargan — preview yangilanadi, qayta yoziladi.
export function useConfirmedFlow<R, P extends { deviceCount: number }>(flow: Flow<R, P>, onDone: () => void) {
  const t = useT();
  const errorText = useErrorText();
  const [open, setOpen] = useState<{ request: R; preview: P } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const sendRef = useRef<{ request: R; count: number } | null>(null);
  const newIntent = () =>
    createIntent<unknown>(async (key) => {
      const send = sendRef.current;
      if (send) await flowRef.current.submit(send.request, send.count, key);
    });
  // Bitta tasdiq oynasi — bitta niyat: tarmoq xatosidan keyin qayta bosish o'sha Idempotency-Key bilan.
  const intent = useRef(newIntent());

  async function preview(request: R) {
    setError(null);
    try {
      const p = await flowRef.current.preview(request);
      intent.current = newIntent();
      setOpen({ request, preview: p });
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function confirm(count: number) {
    if (!open) return;
    setPending(true);
    setError(null);
    sendRef.current = { request: open.request, count };
    try {
      await intent.current.run();
      setOpen(null);
      onDone();
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'confirmation_required') {
        await preview(open.request);
        setError(t('error.confirmation_required'));
      } else {
        setError(errorText(err));
      }
    } finally {
      setPending(false);
    }
  }

  const dialog = open ? (
    <ConfirmDialog
      title={flow.title(open.request)}
      preview={open.preview}
      facts={flow.facts(open.preview, open.request)}
      pending={pending}
      error={error}
      onConfirm={(count) => void confirm(count)}
      onCancel={() => setOpen(null)}
    />
  ) : null;
  return { preview, dialog, error: open ? null : error };
}

// Quvvat amali va jadvali uchun.
export function useConfirmedRequest(submit: (count: number, key: string) => Promise<unknown>, onDone: () => void) {
  const api = useApi();
  const t = useT();
  const flow = useConfirmedFlow<{ type: PowerActionType; scope: PowerScope }, PowerPreview>(
    {
      preview: (request) => api.send('POST', '/api/v1/power-actions/preview', request, powerPreviewSchema),
      submit: (_request, count, key) => submit(count, key),
      title: ({ type }) => t('power.confirm.title', { type: t(`power.type.${type}`) }),
      facts: (p) => (
        <>
          {p.unbound > 0 && <li className="text-muted-foreground">{t('power.confirm.unbound', { n: p.unbound })}</li>}
          <li className="text-muted-foreground">
            {p.agentOnline === null || p.agentOffline === null
              ? t('power.confirm.noMesh')
              : t('power.confirm.agents', { on: p.agentOnline, off: p.agentOffline })}
          </li>
        </>
      ),
    },
    onDone,
  );
  return { ...flow, preview: (type: PowerActionType, scope: PowerScope) => flow.preview({ type, scope }) };
}
