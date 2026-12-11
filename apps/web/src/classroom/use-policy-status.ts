import { policyStatusSchema } from '@netschool/contracts';
import { useEffect, useState } from 'react';
import { useApi } from '../api/api-context.tsx';

export interface TilePolicy {
  status: 'pending' | 'partial' | 'failed' | 'suspended';
  reasons: string[];
  // Dastur taqiqi vaqtincha olib turilgan bo'lsa — tugash vaqti (ISO).
  until?: string;
}

const POLL_MS = 10_000;
const ORDER = ['failed', 'partial', 'pending', 'applied'] as const;

type Rules = Record<string, { state: string; code?: string }>;
// Helper'li qurilmada veb qoidalariga faqat helper (brauzer siyosati) javob beradi: Companion'ning eski/begona
// `web.*` yozuvi (masalan `extension_missing`) tilni chalkashtirmasin.
const WEB_RULES = ['web.blocked', 'web.lesson'];
const reasonsOf = (rules: Rules | undefined, helperReported = false) =>
  Object.entries(rules ?? {})
    .filter(([k, r]) => r.state !== 'applied' && !(helperReported && WEB_RULES.includes(k)))
    // Kodsiz `unsupported` qoida xom kalit ("os.blockAppInstall") o'rniga "OS qo'llab-quvvatlamaydi" matnini oladi.
    .map(([k, r]) => r.code ?? (r.state === 'unsupported' ? 'unsupported_os' : k));

// Xona qurilmalarining siyosat holati (har 10 s). Xato (ruxsat yo'q, hub eski) — belgisiz.
export function usePolicyStatus(roomId: string): Map<string, TilePolicy> {
  const api = useApi();
  const [byDevice, setByDevice] = useState<Map<string, TilePolicy>>(new Map());
  useEffect(() => {
    const abort = new AbortController();
    const load = () =>
      api
        .get(`/api/v1/policies/status?roomId=${roomId}`, policyStatusSchema, abort.signal)
        .then((r) => {
          const next = new Map<string, TilePolicy>();
          for (const d of r.devices) {
            const statuses = [d.baseline.status, ...(d.lesson ? [d.lesson.status] : [])];
            let status = ORDER.find((s) => statuses.includes(s)) ?? 'applied';
            const helperRules = d.baseline.helper?.rules as Rules | undefined;
            const block = helperRules?.['os.blockAppInstall'];
            // Spec 5.5: "vaqtincha olib turilgan" faqat qurilmaning o'z receipt'i `failed/suspended` bo'lsa. Hub olib
            // turgan, qurilma esa qoidani hali qo'llab turibdi — kutilmoqda. Xato (`apply_failed`, `user_is_admin`,
            // `unsupported`) yashirilmaydi; qoida o'chiq bo'lsa (receipt'da yo'q) olib turish ahamiyatsiz.
            const lifted = block?.code === 'suspended' ? d.suspendedUntil : null;
            if (d.suspendedUntil && block?.state === 'applied' && status === 'applied') status = 'pending';
            if (status === 'applied') continue;
            const reasons = [
              ...reasonsOf(helperRules),
              ...reasonsOf(d.baseline.companion?.rules as Rules | undefined, d.baseline.helper !== null),
              ...reasonsOf(d.lesson?.companion?.rules as Rules | undefined, d.lesson?.helper != null),
              ...reasonsOf(d.lesson?.helper?.rules as Rules | undefined),
            ];
            next.set(
              d.deviceId,
              lifted
                ? { status: 'suspended', reasons: [...new Set(reasons)], until: lifted }
                : { status, reasons: [...new Set(reasons)] },
            );
          }
          setByDevice(next);
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [api, roomId]);
  return byDevice;
}
