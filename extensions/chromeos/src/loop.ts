import {
  deviceCommandSchema,
  type HeartbeatLesson,
  type HeartbeatResponse,
  heartbeatResponseSchema,
  helpRequestSchema,
  type PolicyHint,
} from '@netschool/contracts';
import { REPORT } from './capabilities.ts';
import { ensureEnrolled } from './enroll.ts';
import { Hub, HubError } from './hub.ts';
import { DeviceIdentity } from './identity.ts';
import { applyCommand, applyHeartbeat, reconcile } from './lock.ts';
import { showMessage } from './message.ts';
import { syncPolicy } from './policy.ts';
import { clearState, readState, type State, writeState } from './state.ts';
import { stopThumbnails, syncThumbnails } from './thumbnails.ts';

// Presence (spec §4.3): heartbeat har 10 s (Companion bilan bir xil, presence 30 s oynasi). Har heartbeat imzosi
// `chrome.storage`ga yozadi — kengaytma API chaqiruvi SW'ni tirik ushlaydi; SW baribir o'lsa 30 s alarm qayta boshlaydi.
const HEARTBEAT_MS = 10_000;
const COMMANDS_PATH = '/api/v1/device/commands';
// Qayta claim oldidan kutish (kalitimizni boshqa profil almashtirgan yoki claim rad etilgan): 30 s, har safar ikki
// baravar, 10 daqiqagacha; token muddati o'tgan yoki bekor qilingan (401) bo'lsa — 1 soatgacha (admin yangi token qo'yadi).
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 600_000;
const BACKOFF_MAX_401_MS = 3_600_000;
// Hub'ga so'rov ketmagan xatolar: kutish kerak emas (alarm har 30 s tekshiradi, tarmoq yuki yo'q).
const LOCAL_ERRORS = new Set(['not_configured', 'no_machine_id']);

let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;

// Idempotent: uyg'onish, onStartup, onInstalled va alarm bir vaqtda chaqirsa ham bitta sikl.
export function start(): void {
  if (running || timer !== undefined) return;
  running = true;
  void tick().finally(() => {
    running = false;
  });
}

async function tick(): Promise<void> {
  const again = await beat().catch(() => true);
  await reconcile();
  // Har yo'lda (ro'yxatdan o'tish xatosi, 401/rekey, hub yo'q): dars cheklovi lease'i tugagan bo'lsa qoidalar
  // bazaviyga qaytadi. Hub'ga so'rov yo'q — faqat muddat va qoidalar tekshiruvi.
  await syncPolicy(null, undefined);
  if (again) {
    timer = setTimeout(() => {
      timer = undefined;
      start();
    }, HEARTBEAT_MS);
  }
}

async function deviceHub(): Promise<{ hub: Hub; deviceId: string } | null> {
  const [enrollment, identity] = await Promise.all([readState('enrollment'), DeviceIdentity.load()]);
  if (!enrollment || !identity) return null;
  return { hub: new Hub(enrollment.hubOrigin, { id: enrollment.deviceId, identity }), deviceId: enrollment.deviceId };
}

// `false` — sikl to'xtaydi (ro'yxatdan o'tmagan yoki qayta claim kutilmoqda), keyingisini 30 s alarm boshlaydi.
async function beat(): Promise<boolean> {
  if (!(await readState('enrollment'))) {
    // Hub bu kalitning qurilmasini hisobdan chiqargan: shu profil boshqa claim qilmaydi (yangi profil — yangi kalit).
    if ((await readState('enrollError')) === 'device_retired') return false;
    if (backoffWaiting(await readState('rekey'))) return false;
  }
  const enrolled = await ensureEnrolled(REPORT);
  if ('error' in enrolled) {
    // Har rad audit yozuvi va IP throttle'idan joy oladi: rad etilgan claim 30 s da takrorlanmaydi.
    if (!LOCAL_ERRORS.has(enrolled.error)) {
      await backoff(enrolled.error === 'unauthenticated' ? BACKOFF_MAX_401_MS : BACKOFF_MAX_MS);
    }
    return false;
  }
  const device = await deviceHub();
  if (!device) return false;
  let lesson: HeartbeatLesson | null;
  let thumbnails: HeartbeatResponse['thumbnails'];
  let policy: PolicyHint | undefined;
  try {
    ({ lesson, policy, thumbnails } = heartbeatResponseSchema.parse(
      await device.hub.json('POST', '/api/v1/device/heartbeat', {}),
    ));
  } catch (err) {
    // Hub bir marta soatni moslab qayta imzolagan; yana 401 — kalitimiz endi qurilmaniki emas.
    if (err instanceof HubError && err.status === 401) {
      await rekey();
      return false;
    }
    // Hub yetib bo'lmayapti: dars direktivasi noma'lum, kadrlar oqimi to'xtaydi (keyingi yaxshi heartbeat qayta boshlaydi).
    stopThumbnails();
    await writeState({ status: { online: false, help: false } });
    return true;
  }
  await applyHeartbeat(lesson);
  // Dars yo'riqnomasi birinchi; darssiz admin kuzatuvi yuqori darajada keladi.
  syncThumbnails(device.hub, lesson?.thumbnails ?? thumbnails ?? null);
  await syncPolicy(device.hub, policy);
  // Blok matni va natijasi buyruq orqali: tarmoq xatosida buyruq keyingi heartbeat'da qayta yetkaziladi.
  // Faqat dars paytida tortiladi: aks holda hub'ning dars tugagani haqidagi "kompyuter N daqiqadan keyin qayta
  // yuklanadi" ogohlantirishi (lessons/lesson-restart.ts) qayta yuklanmaydigan Chromebook'ga ham yetib boradi.
  // Keyingi vazifa: restart nishonlarini `power.reboot` capability bo'yicha filtrlash — shundan keyin bu shart olinadi.
  if (lesson) await pullCommands(device.hub).catch(() => undefined);
  await sendCapabilities(device.hub, device.deviceId).catch(() => undefined);
  await writeState({ status: { online: true, help: lesson?.helpRequest != null } });
  return true;
}

// Shu Chromebook'dagi boshqa profil (yoki qayta o'rnatish) shu machineId bilan claim qilgan yoki qurilma hisobdan
// chiqarilgan: o'z kalitimiz bilan qayta claim qilinadi; ikki profil bir-birini to'xtovsiz almashtirmasligi uchun kutish o'sadi.
async function rekey(): Promise<void> {
  stopThumbnails();
  await backoff(BACKOFF_MAX_MS);
  await clearState('enrollment');
}

// Ketma-ketlik oynasi chegaraga qarab: 1 soatlik kutishdan keyingi rad hisoblagichni nolga tushirmasin.
async function backoff(maxMs: number): Promise<void> {
  const last = await readState('rekey');
  const now = Date.now();
  const recent = last !== undefined && now - last.at >= 0 && now - last.at < 2 * maxMs;
  await writeState({ rekey: { count: recent ? last.count + 1 : 1, at: now, maxMs } });
}

function backoffWaiting(rekey: State['rekey'] | undefined): boolean {
  if (!rekey) return false;
  const since = Date.now() - rekey.at;
  return since >= 0 && since < Math.min(BACKOFF_BASE_MS * 2 ** (rekey.count - 1), rekey.maxMs ?? BACKOFF_MAX_MS);
}

// 4xx — hub bu receipt'ni qabul qilmaydi (bekor qilingan/terminal): `false`. Tarmoq/5xx — xato, buyruq qayta keladi.
async function receipt(hub: Hub, commandId: string, body: unknown): Promise<boolean> {
  try {
    await hub.json('POST', `${COMMANDS_PATH}/${commandId}/receipt`, body);
    return true;
  } catch (err) {
    if (err instanceof HubError && err.status !== null && err.status < 500) return false;
    throw err;
  }
}

// Long-poll emas (SW'da uzun so'rov o'ldirilishi mumkin): heartbeat ortidan `wait=0`. Blok va xabar buyruqlari bajariladi;
// boshqasi `unsupported` (capability hisoboti ularni navbatga qo'ymaydi, bu faqat himoya).
async function pullCommands(hub: Hub): Promise<void> {
  const raw = (await hub.json('GET', `${COMMANDS_PATH}?wait=0`)) as { commands?: unknown };
  for (const item of Array.isArray(raw?.commands) ? raw.commands : []) {
    const parsed = deviceCommandSchema.safeParse(item);
    if (!parsed.success) continue;
    const c = parsed.data;
    // Ack avval: hub qabul qilmasa (bekor qilingan) buyruq bajarilmaydi.
    if (!(await receipt(hub, c.commandId, { status: 'acknowledged' }))) continue;
    if (c.type === 'message.show') {
      await receipt(hub, c.commandId, await showMessage(c.payload));
      continue;
    }
    if (c.type !== 'overlay.lock' && c.type !== 'overlay.unlock') {
      await receipt(hub, c.commandId, { status: 'failed', reason: 'unsupported' });
      continue;
    }
    const message = c.payload.message;
    if (message !== undefined && (typeof message !== 'string' || message.length > 200)) {
      await receipt(hub, c.commandId, { status: 'failed', reason: 'error' });
      continue;
    }
    // Eskirgan buyruq ham `succeeded`: qurilma allaqachon yangiroq holatda.
    await applyCommand({ type: c.type, sequence: c.sequence, lessonId: c.lessonId, message });
    await receipt(hub, c.commandId, { status: 'succeeded' });
  }
}

async function sendCapabilities(hub: Hub, deviceId: string): Promise<void> {
  const sent = `${deviceId} ${JSON.stringify(REPORT)}`;
  if ((await readState('capabilitiesSent')) === sent) return;
  await hub.json('PUT', '/api/v1/device/capabilities', REPORT);
  await writeState({ capabilitiesSent: sent });
}

export type HelpResult = { ok: true } | { error: string };

// Popup'dan `chrome.runtime` xabari bilan: imzo va timestamp tartibi faqat worker'da.
export async function raiseHelp(): Promise<HelpResult> {
  const device = await deviceHub();
  if (!device) return { error: 'not_enrolled' };
  try {
    helpRequestSchema.parse(await device.hub.json('POST', '/api/v1/device/help-request', {}));
  } catch (err) {
    return { error: err instanceof HubError ? err.code : 'invalid_response' };
  }
  await writeState({ status: { online: true, help: true } });
  return { ok: true };
}
