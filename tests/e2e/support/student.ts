import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, uptime } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { runEnrollCli } from '../../../apps/companion/src/cli/enroll.ts';
import { type AgentStatus, CompanionAgent } from '../../../apps/companion/src/core/agent.ts';
import { StateCache } from '../../../apps/companion/src/core/cache.ts';
import { createClock, type MonotonicClock } from '../../../apps/companion/src/core/clock.ts';
import { CommandProcessor } from '../../../apps/companion/src/core/commands.ts';
import { HubClient } from '../../../apps/companion/src/core/hub-client.ts';
import { RequestSigner } from '../../../apps/companion/src/core/identity.ts';
import { loadEnrollment } from '../../../apps/companion/src/core/machine-store.ts';
import { OverlayController, type OverlayView } from '../../../apps/companion/src/core/overlay.ts';
import type { ApiInstance } from '../../contracts/harness/api.ts';

// Companion yadrosining tez intervallari (apps/companion/test/agent.test.ts bilan bir xil).
const FAST = {
  heartbeatMs: 40,
  pollWaitSeconds: 1,
  capabilityCheckMs: 40,
  overlayTickMs: 20,
  backoffMinMs: 20,
  backoffMaxMs: 80,
  rejectedProbeMs: 10_000,
};

export interface TestClock {
  advance(ms: number): void; // vaqt o'tdi: monoton, uptime va devor soati
  setWall(deltaMs: number): void; // faqat devor soati surildi
}

// Haqiqiy soat manbalari ustiga siljish.
function shiftedClock(): TestClock & { clock: MonotonicClock; reboot(): void } {
  const shift = { perfMs: 0, uptimeMs: 0, wallMs: 0 };
  const clock = createClock({
    perfNowMs: () => performance.now() + shift.perfMs,
    uptimeSeconds: () => uptime() + shift.uptimeMs / 1000,
    wallMs: () => Date.now() + shift.wallMs,
  });
  return {
    clock,
    advance(ms) {
      shift.perfMs += ms;
      shift.uptimeMs += ms;
      shift.wallMs += ms;
    },
    setWall(deltaMs) {
      shift.wallMs += deltaMs;
    },
    // OS uptime 1 s ga qaytadi, devor soati o'zgarmaydi: boot vaqti boshqa bo'ladi.
    reboot() {
      shift.uptimeMs = 1_000 - uptime() * 1000;
    },
  };
}

export interface Student {
  deviceId: string;
  meshNodeId: string;
  clock: TestClock;
  // Joriy (yoki oxirgi) ishga tushirishdagi agent va uning barcha holatlari.
  readonly agent: CompanionAgent;
  readonly statuses: readonly AgentStatus[];
  // Overlay'ning har bir o'zgarishi (Companion oynani shu bo'yicha ochadi/yopadi): holatlar orasida ham yo'qolmaydi.
  readonly overlayChanges: readonly OverlayView[];
  last(): AgentStatus;
  start(): Promise<void>;
  stop(): Promise<void>;
  reboot(): void;
  close(): Promise<void>;
}

// O'quvchi kompyuteri: admin bergan token bilan haqiqiy `enroll`, admin tasdiqlagan MeshCentral bog'lash va
// Companion yadrosi (Electron'siz). Kesh faylda: qayta ishga tushirishda saqlanadi.
export async function enrollStudent(api: ApiInstance, opts: { roomId: string; name: string }): Promise<Student> {
  const root = mkdtempSync(join(tmpdir(), 'ns-student-'));
  const machineDir = join(root, 'machine');
  const caFile = join(root, 'hub-ca.pem');
  writeFileSync(caFile, api.ca);

  const admin = await api.login('admin1');
  const issued = await api.request('POST', '/api/v1/enrollments', {
    cookie: admin,
    body: { siteId: api.siteId, roomId: opts.roomId },
  });
  if (issued.status !== 201) throw new Error(`enrollment token: ${issued.status}`);
  const lines: string[] = [];
  const code = await runEnrollCli(
    ['--hub', api.baseUrl, '--ca', caFile],
    { NETSCHOOL_COMPANION_DIR: machineDir, NETSCHOOL_ENROLL_TOKEN: issued.json.token },
    { out: (l) => lines.push(l), err: (l) => lines.push(l) },
    { helper: () => null },
  );
  if (code !== 0) throw new Error(`enroll failed (${code}): ${lines.join(' ')}`);
  const enrollment = loadEnrollment(machineDir);
  if (!enrollment) throw new Error('enrollment was not written');
  const { deviceId } = enrollment.config;

  const meshNodeId = await api.addMeshNode(opts.name);
  const bound = await api.request('PUT', `/api/v1/devices/${deviceId}/mesh-binding`, {
    cookie: admin,
    body: { meshNodeId },
  });
  if (bound.status !== 200) throw new Error(`mesh binding: ${bound.status} ${JSON.stringify(bound.json)}`);

  const time = shiftedClock();
  let running: { agent: CompanionAgent; stop(): Promise<void> } | null = null;
  let agent: CompanionAgent | null = null;
  let statuses: AgentStatus[] = [];
  let overlayChanges: OverlayView[] = [];

  const stop = async () => {
    const current = running;
    running = null;
    await current?.stop();
  };

  return {
    deviceId,
    meshNodeId,
    clock: time,
    get agent() {
      if (!agent) throw new Error('the companion was never started');
      return agent;
    },
    get statuses() {
      return statuses;
    },
    get overlayChanges() {
      return overlayChanges;
    },
    last() {
      const s = statuses.at(-1);
      if (!s) throw new Error('no status yet');
      return s;
    },
    async start() {
      const hub = new HubClient({
        origin: enrollment.config.hubOrigin,
        ca: enrollment.ca,
        signer: new RequestSigner(enrollment.identity),
      });
      const cache = StateCache.open(join(root, 'state.sqlite'));
      const changes: OverlayView[] = [];
      overlayChanges = changes;
      const overlay = new OverlayController(time.clock, cache, (view) => changes.push(view));
      const commands = new CommandProcessor({
        hub,
        cache,
        overlay,
        ui: { showMessage: () => {} },
        retryDelayMs: 5,
      });
      const seen: AgentStatus[] = [];
      statuses = seen;
      const next = new CompanionAgent(
        {
          hub,
          cache,
          overlay,
          commands,
          thumbnails: null,
          recording: null,
          facts: async () => ({ platform: 'win32', arch: 'x64', sessionType: null, screenAccess: 'unknown' }),
          onStatus: (s) => seen.push(s),
        },
        FAST,
      );
      agent = next;
      running = {
        agent: next,
        async stop() {
          await next.stop();
          hub.close();
          cache.close();
        },
      };
      await next.start();
    },
    stop,
    reboot: () => time.reboot(),
    async close() {
      await stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
