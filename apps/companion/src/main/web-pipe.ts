import { chmodSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { ExtensionReport, WebPolicyPush } from '../core/policy-sync.ts';

// P2c: o'quvchi sessiyasidagi named pipe (`\\.\pipe\netschool-web-<sessiya>`). Chrome/Edge native messaging host'i
// (netschool-helper.exe) shu yerga ulanib, web siyosatini extension'ga uzatadi va extension natijasini qaytaradi.
// Protokol: har xabar bitta JSON qator. Server faqat o'qish uchun ma'lumot beradi; noto'g'ri xabar ulanishni yopadi.

export const MAX_LINE_BYTES = 1024 * 1024;

const appliedSchema = z.strictObject({
  type: z.literal('applied'),
  browser: z.enum(['chrome', 'edge']),
  extensionVersion: z.string().regex(/^[0-9.]{1,32}$/),
  baselineHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  lessonHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});

export function webPipeName(sessionId: number): string {
  return `\\\\.\\pipe\\netschool-web-${sessionId}`;
}

// Linux/macOS: Unix soket (helper native host'i shu yo'lga ulanadi: native/helper/internal/nativehost/pipe_unix.go
// SocketPath bilan bir xil). Papka foydalanuvchiniki va 0700 — boshqa foydalanuvchi soketni almashtira olmaydi.
export function webSocketPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | null {
  if (platform === 'linux') {
    const xdg = env.XDG_RUNTIME_DIR;
    return xdg?.startsWith('/') ? join(xdg, 'netschool', 'web.sock') : null;
  }
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'NetSchool', 'web.sock');
  return null;
}

// Soket papkasini 0700 (egasi — shu foydalanuvchi) qiladi va oldingi ishga tushishdan qolgan soket faylini olib tashlaydi.
function prepareSocket(path: string): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.uid !== process.getuid?.()) throw new Error(`web socket dir is not ours: ${dir}`);
  chmodSync(dir, 0o700); // oldindan bor va ochiqroq bo'lsa ham
  try {
    if (!lstatSync(path).isSocket()) throw new Error(`web socket path is not a socket: ${path}`);
    unlinkSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

export async function startWebPipe(
  path: string,
  sync: { current(): WebPolicyPush; onExtensionReport(r: ExtensionReport): void },
  subscribe: (fn: (push: WebPolicyPush) => void) => () => void,
): Promise<{ close(): Promise<void> }> {
  if (process.platform !== 'win32') prepareSocket(path);
  const clients = new Set<Socket>();
  const send = (socket: Socket, push: WebPolicyPush) => {
    if (!socket.destroyed) socket.write(`${JSON.stringify({ type: 'policy', ...push })}\n`);
  };
  const unsubscribe = subscribe((push) => {
    for (const socket of clients) send(socket, push);
  });

  const server = createServer((socket) => {
    clients.add(socket);
    socket.setEncoding('utf8');
    let buf = '';
    socket.on('data', (chunk: string) => {
      buf += chunk;
      if (Buffer.byteLength(buf) > MAX_LINE_BYTES && !buf.includes('\n')) {
        socket.destroy();
        return;
      }
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let parsed: z.infer<typeof appliedSchema>;
        try {
          parsed = appliedSchema.parse(JSON.parse(line));
        } catch {
          socket.destroy();
          return;
        }
        const { type: _type, ...report } = parsed;
        sync.onExtensionReport(report);
      }
    });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => clients.delete(socket));
    send(socket, sync.current());
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    close: () =>
      new Promise<void>((resolve) => {
        unsubscribe();
        for (const socket of clients) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
