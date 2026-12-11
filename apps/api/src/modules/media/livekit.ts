import { createHmac } from 'node:crypto';

// LiveKit'ning kirish tokeni (HS256 JWT) va xona API'si. SDK kerak emas: format barqaror va kichik.
export interface MediaConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
}

const TOKEN_TTL_SECONDS = 600;
const API_TIMEOUT_MS = 5_000;

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function accessToken(
  config: MediaConfig,
  identity: string,
  video: Record<string, unknown>,
  nowMs: number,
): string {
  const now = Math.floor(nowMs / 1000);
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
    iss: config.apiKey,
    sub: identity,
    nbf: now - 10,
    exp: now + TOKEN_TTL_SECONDS,
    video,
  })}`;
  return `${body}.${createHmac('sha256', config.apiSecret).update(body).digest('base64url')}`;
}

// Twirp RoomService. Faqat xona yaratish va o'chirish (roomCreate huquqi).
export async function roomService(
  config: MediaConfig,
  method: 'CreateRoom' | 'DeleteRoom',
  body: Record<string, unknown>,
  nowMs: number,
): Promise<void> {
  const res = await fetch(`${config.url}/twirp/livekit.RoomService/${method}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${accessToken(config, 'netschool-hub', { roomCreate: true }, nowMs)}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  // Allaqachon yo'q xonani o'chirish — maqsadga yetilgan.
  if (!res.ok && !(method === 'DeleteRoom' && res.status === 404)) {
    throw new Error(`media server answered ${res.status}`);
  }
}

// O'qituvchi paneli har 10 s yangilaydi; shuncha vaqt jim bo'lsa ko'rsatuv tugagan hisoblanadi (tab yopilgan,
// aloqa uzilgan).
export const SHOW_LEASE_MS = 30_000;

export const liveShow = (lesson: { showId: string | null; showSeenAt: Date | null }, now: number): string | null =>
  lesson.showId && lesson.showSeenAt && now - lesson.showSeenAt.getTime() < SHOW_LEASE_MS ? lesson.showId : null;
