import type { IncomingMessage } from 'node:http';
import { tick } from '@netschool/test-support';
import { expect } from 'vitest';
import type WebSocket from 'ws';
import type { ApiInstance } from './api.ts';
import type { Browser } from './gateway.ts';

export interface Viewer {
  browser: Browser;
  control: WebSocket;
  frames: string[];
}

// Brauzer yo'li: ticket → redeem (303) → kirish sahifasi → gateway orqali control.ashx, MeshCentral serverinfo'si bilan.
export async function attachViewer(api: ApiInstance, cookie: string, sessionId: string): Promise<Viewer> {
  const issued = await api.request('POST', `/api/v1/remote-sessions/${sessionId}/ticket`, { cookie });
  expect(issued.status).toBe(200);
  const url = new URL(issued.json.url);
  expect(url.origin).toBe(api.gatewayOrigin);
  expect(url.pathname).toBe('/rs/redeem');
  const browser = api.browser();
  const redeemed = await browser.redeem(url.searchParams.get('ticket') ?? '');
  expect(redeemed.status).toBe(303);
  const entry = await browser.get(String(redeemed.headers.location));
  expect(entry.status).toBe(200);

  const control = browser.socket('/control.ashx');
  const frames: string[] = [];
  control.on('message', (data) => frames.push(data.toString()));
  control.on('error', () => {});
  await new Promise<void>((resolve, reject) => {
    control.once('open', () => resolve());
    control.once('error', reject);
    control.once('unexpected-response', (_req, res: IncomingMessage) => reject(new Error(`upgrade ${res.statusCode}`)));
  });
  await waitFor(() => frames.some((f) => f.includes('"serverinfo"')), 8_000, 'serverinfo through the gateway');
  return { browser, control, frames };
}

export async function waitFor(check: () => boolean | Promise<boolean>, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`${what}: not within ${ms} ms`);
    await tick(25);
  }
}

// Soket yopilgan payt; `deadline`gacha yopilmasa undefined. Tinglovchi yopishdan OLDIN o'rnatiladi.
export function closeBy(ws: WebSocket, deadline: () => number): Promise<{ code: number; at: number } | undefined> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const watch = () => {
      timer = setTimeout(() => (Date.now() > deadline() ? resolve(undefined) : watch()), 25);
    };
    watch();
    ws.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, at: Date.now() });
    });
  });
}
