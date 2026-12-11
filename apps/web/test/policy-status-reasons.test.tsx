// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { ApiProvider } from '../src/api/api-context.tsx';
import type { Api } from '../src/api/client.ts';
import { usePolicyStatus } from '../src/classroom/use-policy-status.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-12-11T10:00:00.000Z';
const receipt = (rules: Record<string, { state: string; code?: string }>, status = 'failed') => ({
  applied: null,
  status,
  rules,
  reportedAt: AT,
});

function statusOf(baseline: { companion: unknown; helper: unknown }) {
  const api = {
    get: vi.fn(async () => ({
      devices: [
        {
          deviceId: id(10),
          baseline: { desired: { org: 1, site: 0 }, status: 'failed', ...baseline },
          lesson: null,
          suspendedUntil: null,
        },
      ],
    })),
  } as unknown as Api;
  const wrapper = ({ children }: { children: ReactNode }) => <ApiProvider api={api}>{children}</ApiProvider>;
  return renderHook(() => usePolicyStatus(id(3)), { wrapper });
}

describe('tile reasons of a device with a helper', () => {
  test('companion web rules are not listed once the helper reported the layer', async () => {
    const { result } = statusOf({
      companion: receipt({ 'web.blocked': { state: 'failed', code: 'extension_missing' } }),
      helper: receipt({ 'os.standardUser': { state: 'failed', code: 'apply_failed' } }),
    });
    await waitFor(() => expect(result.current.get(id(10))).toBeDefined());
    expect(result.current.get(id(10))?.reasons).toEqual(['apply_failed']);
  });

  test('without a helper receipt the companion web reason stays', async () => {
    const { result } = statusOf({
      companion: receipt({ 'web.blocked': { state: 'failed', code: 'extension_missing' } }),
      helper: null,
    });
    await waitFor(() => expect(result.current.get(id(10))).toBeDefined());
    expect(result.current.get(id(10))?.reasons).toEqual(['extension_missing']);
  });
});
