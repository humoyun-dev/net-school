import { type DevicePolicy, devicePolicySchema, type PolicyHint, type PolicyReceipt } from '@netschool/contracts';
import { activeRules, type EffectiveWeb, effectiveWeb } from '@netschool/domain';
import { MAX_PATTERNS_PER_REGEX, toDnrRules } from '../../browser/src/rules.ts';
import type { Hub } from './hub.ts';
import { readState, type State, writeState } from './state.ts';

// Maktab web siyosati (P2c): hub'dan olinadi, P2c `toDnrRules` bilan DNR **dynamic** qoidalarga aylanadi (brauzer qayta
// ishga tushsa ham qoladi). Dars bloki (`lock.ts`) session qoidasi: alohida to'plam, id'si 1_000 va ustuvorligi 100 —
// bizning qoidalar ustuvorligi ≤ 3, shuning uchun blok doim ustun.
const POLICY_PATH = '/api/v1/device/policy';
// Bizning diapazon (BASE, BASE + SPAN]: `toDnrRules` id'lari 1 dan boshlanadi, faqat shu diapazon almashtiriladi.
const ID_BASE = 100_000;
const ID_SPAN = 10_000;
const inRange = (id: number) => id > ID_BASE && id <= ID_BASE + ID_SPAN;
// Receipt o'zgarmasa ham shu oraliqda yangilanadi (hub 15 daqiqadan eskisini tasdiq deb hisoblamaydi; Companion 60 s).
const LEASE_ALARM = 'netschool-policy-lease';
const RECEIPT_REFRESH_MS = 60_000;

type Cache = State['policy'];
type Result = State['policyApplied']['result'];
type Layer = 'baseline' | 'lesson';

const lessonKey = (l: { lessonId: string; version: number } | null | undefined) =>
  l ? `${l.lessonId}/${l.version}` : '';

// Har heartbeat'da (hub bilan) yoki hub yo'q paytda (hub = null, faqat lease muddati va qoidalar tekshiruvi).
// Hech qachon otmaydi: siyosat xatosi heartbeat siklini to'xtatmasligi kerak.
export async function syncPolicy(hub: Hub | null, hint: PolicyHint | undefined): Promise<void> {
  try {
    let cache = await readState('policy');
    if (hub && hint) cache = await refresh(hub, hint, cache);
    if (!cache) return;
    // Soat orqaga surilsa ham dars cheklovi lease'dan uzoq turmaydi (lock.ts bilan bir xil).
    const now = Date.now();
    const l = cache.lesson;
    if (l && (now >= l.until || l.until - now > l.leaseMs)) {
      cache = { ...cache, lesson: null };
      await writeState({ policy: cache });
    }
    // Hub yo'q va tick to'xtagan bo'lsa ham lease aniq tugashida uyg'otadi (lock.ts LEASE_ALARM naqshi).
    if (cache.lesson) chrome.alarms.create(LEASE_ALARM, { when: cache.lesson.until });
    const web = effectiveWeb(cache.baseline.document, cache.lesson?.document ?? null);
    const result = await enforce(web);
    if (hub) await sendReceipts(hub, cache, result);
  } catch {
    // Keyingi heartbeat qayta urinadi.
  }
}

// Revision (hint) o'zgargandagina to'liq siyosat olinadi; bir xil bo'lsa faqat dars lease'i yangilanadi.
async function refresh(hub: Hub, hint: PolicyHint, cache: Cache | undefined): Promise<Cache | undefined> {
  const baselineChanged =
    !cache || cache.baseline.revision.org !== hint.baseline.org || cache.baseline.revision.site !== hint.baseline.site;
  const lessonChanged = hint.lesson !== null && lessonKey(cache?.lesson) !== lessonKey(hint.lesson);
  const now = Date.now();
  if (baselineChanged || lessonChanged) {
    try {
      const policy: DevicePolicy = devicePolicySchema.parse(await hub.json('GET', POLICY_PATH));
      const next: Cache = {
        baseline: policy.baseline,
        lesson: policy.lesson
          ? {
              ...policy.lesson,
              until: now + policy.lesson.leaseSeconds * 1000,
              leaseMs: policy.lesson.leaseSeconds * 1000,
            }
          : null,
      };
      await writeState({ policy: next });
      return next;
    } catch {
      return cache;
    }
  }
  if (!cache) return cache;
  const lesson =
    hint.lesson && cache.lesson
      ? { ...cache.lesson, until: now + cache.lesson.leaseSeconds * 1000, leaseMs: cache.lesson.leaseSeconds * 1000 }
      : null;
  const next: Cache = { ...cache, lesson };
  if (lessonKey(cache.lesson) !== lessonKey(lesson) || lesson) await writeState({ policy: next });
  return next;
}

// DNR'da faqat o'z diapazonimiz: yozish va read-back. Qoida yozildi deb faqat qayta o'qilgach hisoblanadi.
async function write(web: EffectiveWeb, groupSize: number): Promise<number> {
  const rules = toDnrRules(web, groupSize).map((r) => ({ ...r, id: ID_BASE + r.id }));
  if (rules.length > ID_SPAN) throw new Error('too many rules');
  const own = (await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.id).filter(inRange);
  if (rules.length > 0 || own.length > 0) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: own, addRules: rules });
  }
  const back = new Set((await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.id).filter(inRange));
  if (back.size !== rules.length || !rules.every((r) => back.has(r.id))) throw new NotApplied();
  return rules.length;
}

class NotApplied extends Error {}

async function clearOwn(): Promise<void> {
  const own = (await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.id).filter(inRange);
  if (own.length > 0) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: own });
}

async function enforce(web: EffectiveWeb): Promise<Result> {
  const key = JSON.stringify(web);
  const applied = await readState('policyApplied');
  if (applied?.key === key) {
    // Yozilgan qoidalar joyida (SW qayta tug'ilgan, brauzer ham qoldirgan): qayta yozilmaydi. `failed` natija ham
    // shu revision uchun qayta urinilmaydi (har 10 s bir xil rad).
    const present = (await chrome.declarativeNetRequest.getDynamicRules()).filter((r) => inRange(r.id)).length;
    if (applied.result.state === 'failed' || present === applied.count) return applied.result;
  }
  let result: Result = { state: 'applied' };
  let count = 0;
  try {
    // Regex guruhi RE2 chegarasidan oshishi mumkin: bo'lmasa har pattern alohida qoida (P2c sync.ts bilan bir xil).
    try {
      count = await write(web, MAX_PATTERNS_PER_REGEX);
    } catch (err) {
      if (err instanceof NotApplied) throw err;
      count = await write(web, 1);
    }
  } catch (err) {
    result = { state: 'failed', code: err instanceof NotApplied ? 'not_applied' : 'dnr_rejected' };
    // Rad etilgan yangilash atomik: eski qoidalar qolgan bo'lardi (masalan oldingi dars allowlist'i). Yangi siyosat
    // qo'llanmadi — o'z diapazonimiz tozalanadi (cheklovsiz, receipt `failed`): eskirgan allowlist darsdan uzoq turmaydi.
    count = 0;
    await clearOwn().catch(() => undefined);
  }
  await writeState({ policyApplied: { key, count, result } });
  return result;
}

// Companion receipt'i: web qoidalari faqat DNR read-back'dan keyin `applied`; brauzer/OS bandlari kengaytmada
// bajarilmaydi (Google Admin boshqaradi) — halol `unsupported`.
async function sendReceipts(hub: Hub, cache: Cache, web: Result): Promise<void> {
  const base = cache.baseline;
  const baseRules: Extract<PolicyReceipt, { layer: 'baseline' }>['rules'] = {};
  if (base.document.web.blocked.length > 0) baseRules['web.blocked'] = web;
  for (const key of activeRules('baseline', base.document, 'helper')) {
    baseRules[key] = { state: 'unsupported', code: 'chromeos' };
  }
  await send(hub, 'baseline', { layer: 'baseline', revision: base.revision, hash: base.hash, rules: baseRules });
  const l = cache.lesson;
  if (!l) return;
  const rules: Extract<PolicyReceipt, { layer: 'lesson' }>['rules'] = {};
  if (l.document.web.mode !== 'off') rules['web.lesson'] = web;
  await send(hub, 'lesson', { layer: 'lesson', lessonId: l.lessonId, version: l.version, hash: l.hash, rules });
}

async function send(hub: Hub, layer: Layer, receipt: PolicyReceipt): Promise<void> {
  const sent = (await readState('policySent')) ?? {};
  const key = JSON.stringify(receipt);
  const last = sent[layer];
  const now = Date.now();
  if (last && last.key === key && now >= last.at && now - last.at < RECEIPT_REFRESH_MS) return;
  await hub.json('PUT', `${POLICY_PATH}/receipt`, receipt);
  await writeState({ policySent: { ...sent, [layer]: { key, at: now } } });
}
