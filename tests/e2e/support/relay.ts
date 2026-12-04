import { randomBytes } from 'node:crypto';
import { SESSION_PRINCIPAL_PREFIX } from '@netschool/meshcentral-adapter';
import WebSocket from 'ws';
import type { ApiInstance } from '../../contracts/harness/api.ts';
import type { MeshCentralInstance } from '../../contracts/harness/meshcentral.ts';
import { waitFor } from '../../contracts/harness/viewer.ts';
import type { MeshSpy } from './mesh-spy.ts';

export interface Relay {
  viewer: WebSocket; // brauzer tomoni, gateway orqali
  agent: WebSocket; // agent o'rinbosari, to'g'ridan-to'g'ri MeshCentral'ga
  agentFrames: string[]; // matn o'zicha, binary hex
  send(frame: string | Buffer): void; // brauzer tomonidan
  close(): void;
}

// Haqiqiy agent tunnel so'rovida oladigan relay cookie'si: sessiya principal'ining nomidan. MeshCentral relay'ning
// ikki tomoni bir foydalanuvchiniki bo'lishini talab qiladi.
async function relayCookie(mc: MeshCentralInstance, username: string, password: string): Promise<string> {
  const auth = `${Buffer.from(username).toString('base64')},${Buffer.from(password).toString('base64')}`;
  const control = new WebSocket(mc.url, { ca: mc.ca, headers: { 'x-meshauth': auth } });
  const seen: { action?: string; rcookie?: string }[] = [];
  control.on('message', (data) => seen.push(JSON.parse(data.toString())));
  control.on('error', () => {});
  try {
    await waitFor(() => seen.some((m) => m.action === 'serverinfo'), 8_000, 'principal login');
    control.send(JSON.stringify({ action: 'authcookie' }));
    await waitFor(() => seen.some((m) => m.action === 'authcookie'), 8_000, 'relay cookie');
  } finally {
    control.close();
  }
  const cookie = seen.find((m) => m.action === 'authcookie')?.rcookie;
  if (!cookie) throw new Error('authcookie without rcookie');
  return cookie;
}

export async function openRelay(opts: {
  api: ApiInstance;
  mc: MeshCentralInstance;
  spy: MeshSpy;
  cookie: string;
  sessionId: string;
  meshNodeId: string;
}): Promise<Relay> {
  const { api, mc, spy, cookie, sessionId, meshNodeId } = opts;
  const issued = await api.request('POST', `/api/v1/remote-sessions/${sessionId}/ticket`, { cookie });
  if (issued.status !== 200) throw new Error(`ticket: ${issued.status}`);
  const browser = api.browser();
  const redeemed = await browser.redeem(new URL(issued.json.url).searchParams.get('ticket') ?? '');
  const page = await browser.get(String(redeemed.headers.location));
  const handle = /var authCookie = '(nsh_[^']+)';/.exec(page.body)?.[1];
  if (!handle) throw new Error(`viewer page without an auth handle (${page.status})`);

  const principal = spy.requests.find(
    (r) => r.action === 'adduser' && r.payload.username === `${SESSION_PRINCIPAL_PREFIX}${sessionId}`,
  );
  if (!principal) throw new Error('session principal was not created');
  const rauth = await relayCookie(mc, String(principal.payload.username), String(principal.payload.pass));

  const node = encodeURIComponent(`node//${meshNodeId}`);
  const id = randomBytes(8).toString('hex');
  const viewer = browser.socket(`/meshrelay.ashx?browser=1&p=2&nodeid=${node}&id=${id}&auth=${handle}`);
  const viewerFrames: string[] = [];
  viewer.on('message', (data) => viewerFrames.push(data.toString()));
  viewer.on('error', () => {});

  const origin = new URL(mc.url).origin;
  const agent = new WebSocket(
    `${origin}/meshrelay.ashx?p=2&nodeid=${node}&id=${id}&rauth=${encodeURIComponent(rauth)}`,
    {
      ca: mc.ca,
    },
  );
  const agentFrames: string[] = [];
  agent.on('message', (data, isBinary) =>
    agentFrames.push(isBinary ? (data as Buffer).toString('hex') : data.toString()),
  );
  agent.on('error', () => {});

  const close = () => {
    viewer.terminate();
    agent.terminate();
  };
  // MeshCentral ikki tomon juftlanganda har biriga 'c' (yoki 'cr') yuboradi.
  const paired = (frames: string[]) => frames.some((f) => f.startsWith('c'));
  await waitFor(() => paired(viewerFrames) && paired(agentFrames), 8_000, 'relay pairing').catch((err) => {
    close();
    throw err;
  });
  return { viewer, agent, agentFrames, send: (frame) => viewer.send(frame), close };
}
