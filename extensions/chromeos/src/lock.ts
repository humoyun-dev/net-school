import type { HeartbeatLesson } from '@netschool/contracts';
import { clearState, readState, type State, writeState } from './state.ts';

// Yumshoq dars bloki (spec §4.4). Holat qoidalari Companion `overlay.ts` bilan bir xil: faqat yangiroq `sequence`
// holatni o'zgartiradi, dars tugasa darhol ochiladi, lease tugasa (hub yo'qolsa) o'zi ochiladi.
type Lock = State['lock'];

export const LOCK_PAGE = '/lock.html';
export const LEASE_ALARM = 'netschool-lease';
// Buyruq bilan kelgan blok ham heartbeat lease'i qadar turadi (hub OVERLAY_LEASE_MS, Companion DEFAULT_LEASE_MS).
const COMMAND_LEASE_MS = 120_000;
// Session qoidasi: brauzer yopilsa o'zi yo'qoladi (eskirgan blok qolmaydi), SW qayta tug'ilsa qoladi. Id va ustuvorlik
// keyingi web siyosati qoidalaridan (P2c: 1 dan, ustuvorlik 1..3) ajralib turadi.
const RULE_ID = 1_000;
const RULE = {
  id: RULE_ID,
  priority: 100,
  action: { type: 'redirect', redirect: { extensionPath: LOCK_PAGE } },
  condition: { resourceTypes: ['main_frame'] },
};

const NO_SEQUENCE = -1n;

// Server qiymati: butun son qatori yoki null (hali holat yo'q). Boshqa narsa — noma'lum (undefined), e'tiborsiz.
function parseSequence(value: string | null): bigint | undefined {
  if (value === null) return NO_SEQUENCE;
  return /^\d{1,30}$/.test(value) ? BigInt(value) : undefined;
}

const sequenceOf = (lock: Lock | undefined) => (lock ? (parseSequence(lock.sequence) ?? NO_SEQUENCE) : NO_SEQUENCE);

// `undefined` — dars yo'q, holat unutiladi.
function fromHeartbeat(lock: Lock | undefined, lesson: HeartbeatLesson | null, now: number): Lock | undefined {
  if (lesson === null) return undefined;
  const next = parseSequence(lesson.overlay.sequence);
  if (next === undefined) return lock;
  const same = lock?.lessonId === lesson.id ? lock : undefined;
  // Eskiroq sequence holatni ham, lease'ni ham o'zgartirmaydi (yangi blok/ochish allaqachon qo'llangan).
  if (same && next < sequenceOf(same)) return same;
  const { locked, leaseSeconds } = lesson.overlay;
  return {
    lessonId: lesson.id,
    sequence: lesson.overlay.sequence,
    locked,
    // Matn buyruq bilan keladi: heartbeat shu blokni yangilasa saqlanadi, yangi blokda hali noma'lum.
    message: locked && same && next === sequenceOf(same) ? same.message : null,
    until: locked ? now + leaseSeconds * 1000 : 0,
    leaseMs: leaseSeconds * 1000,
  };
}

export interface OverlayCommand {
  type: 'overlay.lock' | 'overlay.unlock';
  sequence: string;
  lessonId: string;
  message?: string;
}

function fromCommand(lock: Lock | undefined, c: OverlayCommand, now: number): Lock | undefined {
  const next = parseSequence(c.sequence);
  // Eskirgan buyruq: qurilma allaqachon yangiroq holatda.
  if (next === undefined || next < sequenceOf(lock)) return lock;
  const locked = c.type === 'overlay.lock';
  return {
    lessonId: c.lessonId,
    sequence: c.sequence,
    locked,
    message: locked ? (c.message ?? null) : null,
    until: locked ? now + COMMAND_LEASE_MS : 0,
    leaseMs: COMMAND_LEASE_MS,
  };
}

// Soat orqaga surilsa ham blok lease'dan uzoq turmaydi (SW'da monoton soat qayta tug'ilishdan keyin yo'q).
const expired = (lock: Lock, now: number) => now >= lock.until || lock.until - now > lock.leaseMs;

// Holat va tablar bilan ishlash ketma-ket: heartbeat, alarm va tab hodisalari bir-birining ustiga yozmaydi.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(op: () => Promise<T>): Promise<T> {
  const next = chain.then(op, op);
  chain = next.catch(() => undefined);
  return next;
}

const save = (lock: Lock | undefined) => (lock ? writeState({ lock }) : clearState('lock'));

// Faqat holat; ekran `reconcile`da.
export const applyHeartbeat = (lesson: HeartbeatLesson | null) =>
  serial(async () => save(fromHeartbeat(await readState('lock'), lesson, Date.now())));

export const applyCommand = (command: OverlayCommand) =>
  serial(async () => save(fromCommand(await readState('lock'), command, Date.now())));

// Brauzerni saqlangan holatga keltiradi (idempotent): SW uyg'onganda, har heartbeat, alarm va tab hodisasida.
export const reconcile = () => serial(sync).catch(() => undefined);

async function sync(): Promise<void> {
  let lock = await readState('lock');
  if (lock?.locked && expired(lock, Date.now())) {
    // Sequence saqlanadi: hub blokni tasdiqlasa heartbeat uni qaytaradi.
    lock = { ...lock, locked: false, message: null, until: 0 };
    await writeState({ lock });
  }
  const page = chrome.runtime.getURL(LOCK_PAGE);
  if (lock?.locked) await lockDown(page, lock.until);
  else await release(page);
}

const isLockPage = (tab: chrome.tabs.Tab, page: string) =>
  [tab.url, tab.pendingUrl].some((url) => url?.startsWith(page));

// Har oddiy oynada blok sahifasi oldinda; o'quvchining tablari yopilmaydi (ochiq ish yo'qolmaydi).
async function lockDown(page: string, until: number): Promise<void> {
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID], addRules: [RULE] });
  // SW o'lik bo'lsa ham lease tugaganda uyg'otadi.
  chrome.alarms.create(LEASE_ALARM, { when: until });
  const saved = (await readState('lockTabs')) ?? { created: [], previous: {} };
  const tabs = await chrome.tabs.query({});
  for (const win of await chrome.windows.getAll({ windowTypes: ['normal'] })) {
    const inWindow = tabs.filter((t) => t.windowId === win.id);
    const lockTab = inWindow.find((t) => isLockPage(t, page));
    if (lockTab) {
      if (!lockTab.active) await chrome.tabs.update(lockTab.id, { active: true });
      continue;
    }
    const active = inWindow.find((t) => t.active);
    if (active && saved.previous[win.id] === undefined) saved.previous[win.id] = active.id;
    saved.created.push((await chrome.tabs.create({ windowId: win.id, url: page, active: true })).id);
  }
  await writeState({ lockTabs: saved });
}

async function release(page: string): Promise<void> {
  // Qoida avval olinadi: orqaga qaytgan tab yana blok sahifasiga yo'naltirilmasin.
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID] });
  await chrome.alarms.clear(LEASE_ALARM);
  const saved = await readState('lockTabs');
  for (const tab of (await chrome.tabs.query({})).filter((t) => isLockPage(t, page))) {
    // O'zimiz ochgan tab yopiladi; blok sahifasiga yo'naltirilgan tab oldingi sahifasiga qaytadi (iloji bo'lmasa yopiladi).
    const close = () => chrome.tabs.remove(tab.id).catch(() => undefined);
    if (saved?.created.includes(tab.id)) await close();
    else await chrome.tabs.goBack(tab.id).catch(close);
  }
  if (!saved) return;
  for (const id of Object.values(saved.previous)) await chrome.tabs.update(id, { active: true }).catch(() => undefined);
  await clearState('lockTabs');
}
