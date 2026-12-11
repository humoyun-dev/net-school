import type { CapabilityReport } from '@netschool/contracts';

// Kengaytma ChromeOS'da buni umuman qila olmaydi (markaziy boshqaruv — Google Admin).
const CHROMEOS = { state: 'unsupported', reason: 'chromeos' } as const;
// Kengaytmada hali yo'q (fayl — 2-bo'lak).
const NOT_IMPLEMENTED = { state: 'unsupported', reason: 'not_implemented' } as const;

// Halol hisobot (spec §7, P3b §4.3): yumshoq blok, yordam so'rash, xabar va faol tab miniaturasi ishlaydi. Qolganlari aniq `unsupported`:
// kalit bo'lmasa hub ba'zisini ruxsat deb hisoblaydi (`remote.desktop`), fayl buyrug'i esa navbatga tushardi.
export const REPORT: CapabilityReport = {
  protocolVersion: 1,
  os: 'chromeos',
  architecture: 'unknown',
  desktopSession: null,
  capabilities: {
    // Hub faqat `available`ni blok buyrug'iga o'tkazadi; daraja yumshoq (locked-fullscreen bizga berilmaydi).
    'classroom.overlay': { state: 'available', enforcement: 'soft' },
    'classroom.help': { state: 'available' },
    'classroom.message': { state: 'available' },
    // Faqat faol tab (captureVisibleTab): butun ekran emas.
    'classroom.thumbnails': { state: 'degraded', reason: 'active_tab_only' },
    'classroom.files': NOT_IMPLEMENTED,
    'remote.desktop': CHROMEOS,
    'power.shutdown': CHROMEOS,
    'power.reboot': CHROMEOS,
    'software.install': CHROMEOS,
    'os.restrictions': CHROMEOS,
  },
};
