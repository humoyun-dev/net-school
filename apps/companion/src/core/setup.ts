import { HubError } from './hub-client.ts';

// Chiqish kodlari: 0 hammasi tayyor; 1 bog'lash qo'lda kerak (qolgani tayyor); 2 noto'g'ri foydalanish yoki administrator
// emas; 3 hub/TLS/tarmoq; 4 token rad etildi yoki allaqachon ro'yxatdan o'tgan; 5 MeshAgent o'rnatilmadi;
// 6 NetSchool xizmati (helper) o'rnatilmadi.
export interface SetupArgs {
  hub: string;
  token?: string;
  ca?: string;
  noMeshAgent: boolean;
  quiet: boolean;
  // Mahalliy holat eskirgan (uninstall'dan keyin, panelda chiqarilgan): ro'yxatdan o'tish va helper qayta bajariladi.
  force: boolean;
}

// unreachable: hubga yetib bo'lmadi (tarmoq, TLS, 5xx) — qayta uriniladi.
export type BindResult = 'bound' | 'not_found' | 'ambiguous' | 'error' | 'unreachable';

export interface SetupPorts {
  arch: 'x64' | 'arm64';
  isAdmin(): Promise<boolean>;
  trustCa(caPath: string): Promise<void>;
  isEnrolled(): boolean;
  // Saqlangan enrollment'dagi hub origin (yo'q bo'lsa null).
  enrolledHub(): string | null;
  // Saqlangan kalit bilan imzolangan heartbeat: 'rejected' — hub 401 (qurilma panelda chiqarilgan yoki kalit mos emas);
  // 'unknown' — tekshirib bo'lmadi (tarmoq, TLS, buzilgan mahalliy holat).
  hubAccepts(): Promise<'ok' | 'rejected' | 'unknown'>;
  // Mavjud enroll oqimi: enroll CLI chiqish kodi (0 muvaffaqiyat) qaytadi, xabarni o'zi chiqaradi.
  enroll(input: { hub: string; token: string; ca?: string; force?: boolean }): Promise<number>;
  // Helper (SYSTEM xizmati): o'rnatilgan bo'lsa qayta o'rnatilmaydi (qayta o'rnatish xizmatni dars o'rtasida to'xtatadi).
  helperInstalled(): Promise<boolean>;
  // Saqlangan enrollment'dan helper hub sozlamalarini (origin, deviceId, CA) qayta yozadi.
  configureHelper(): Promise<void>;
  installHelper(): Promise<void>;
  meshAgentInstalled(): Promise<boolean>;
  // Imzolangan qurilma so'rovi bilan vaqtinchalik faylga yuklaydi; HubError tashlashi mumkin.
  downloadMeshAgent(arch: 'x64' | 'arm64'): Promise<string>;
  installMeshAgent(path: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
  autoBind(): Promise<BindResult>;
  sleep(ms: number): Promise<void>;
  log(line: string): void;
  err(line: string): void;
}

export const BIND_ATTEMPTS = 12;
export const BIND_INTERVAL_MS = 10_000;

export async function runSetup(args: SetupArgs, ports: SetupPorts): Promise<number> {
  const { log, err } = ports;
  if (!(await ports.isAdmin())) {
    err('administrator huquqi kerak: setup.cmd ni administrator sifatida ishga tushiring');
    return 2;
  }
  const stored = ports.isEnrolled();
  // --force: "allaqachon ro'yxatdan o'tgan" qisqa yo'li o'tkazib yuboriladi (enroll va helper o'rnatish qayta bajariladi).
  const enrolled = stored && !args.force;
  if (!enrolled && !args.token) {
    err(
      stored
        ? "--force bilan qayta ro'yxatdan o'tish uchun --token yoki NETSCHOOL_ENROLL_TOKEN kerak"
        : "--token yoki NETSCHOOL_ENROLL_TOKEN kerak (kompyuter hali ro'yxatdan o'tmagan)",
    );
    return 2;
  }
  const storedHub = enrolled ? ports.enrolledHub() : null;
  if (storedHub && storedHub !== args.hub.replace(/\/+$/, '')) {
    err(
      `ogohlantirish: kompyuter boshqa hubda (${storedHub}) ro'yxatdan o'tgan; setup shuni ishlatadi. Yangi hubga o'tish uchun --force bilan qayta ishga tushiring`,
    );
  }

  if (args.ca) {
    try {
      await ports.trustCa(args.ca);
      log(`[ok] hub sertifikati ishonchli ildizlarga qo'shildi`);
    } catch {
      err(`hub sertifikatini (--ca) qo'shib bo'lmadi: ${args.ca}`);
      return 3;
    }
  }

  if (enrolled) {
    // Mahalliy holat eskirgan bo'lishi mumkin (kompyuter panelda chiqarilgan): "tayyor" deb yolg'on 0 qaytarmaymiz.
    const accepted = await ports.hubAccepts();
    if (accepted === 'rejected') {
      err(
        "hub bu kompyuterni tanimaydi (panelda chiqarilgan yoki kaliti mos emas): panelda eski qurilmani chiqaring va setup.cmd'ni --token ... --force bilan qayta ishga tushiring",
      );
      return 4;
    }
    if (accepted === 'unknown') err("ogohlantirish: ro'yxatdan o'tishni hubda tekshirib bo'lmadi (tarmoq yoki TLS)");
    log("[o'tkazildi] kompyuter allaqachon ro'yxatdan o'tgan");
  } else {
    const code = await ports.enroll({
      hub: args.hub,
      token: args.token as string,
      ...(args.ca ? { ca: args.ca } : {}),
      ...(args.force ? { force: true } : {}),
    });
    if (code !== 0) {
      if (code === 4) {
        err(
          "ro'yxatdan o'tish rad etildi. Kompyuter avval ro'yxatdan o'tgan bo'lsa: panelda eski qurilmani chiqarib tashlang va setup.cmd'ni --force bilan qayta ishga tushiring",
        );
      }
      return code;
    }
    log("[ok] kompyuter ro'yxatdan o'tdi");
  }

  const helperFailed = await ensureHelper(ports, enrolled);
  if (helperFailed !== null) return helperFailed;

  if (args.noMeshAgent) {
    log("[o'tkazildi] MeshAgent va bog'lash (--no-meshagent)");
    return 0;
  }

  if (await ports.meshAgentInstalled()) log("[o'tkazildi] MeshAgent allaqachon o'rnatilgan");
  else {
    const failed = await installAgent(ports);
    if (failed !== null) return failed;
    log("[ok] MeshAgent o'rnatildi");
  }

  let result: BindResult = 'not_found';
  for (let attempt = 1; attempt <= BIND_ATTEMPTS; attempt++) {
    result = await ports.autoBind();
    if (result === 'bound') {
      log("[ok] MeshAgent qurilmaga bog'landi");
      return 0;
    }
    if (result !== 'not_found' && result !== 'unreachable') {
      err(
        result === 'ambiguous'
          ? "MeshAgent tugunini aniq topib bo'lmadi (bir nechta mos tugun): panelda qo'lda bog'lang"
          : "Avtomatik bog'lash xato berdi: panelda qo'lda bog'lang",
      );
      return 1;
    }
    if (attempt < BIND_ATTEMPTS) await ports.sleep(BIND_INTERVAL_MS);
  }
  if (result === 'unreachable') {
    err(
      "hubga ulanib bo'lmadi: avtomatik bog'lash bajarilmadi (tarmoq/TLS), qayta urinib ko'ring yoki panelda qo'lda bog'lang",
    );
    return 3;
  }
  err("MeshAgent hubda ko'rinmadi (taxminan 2 daqiqa): panelda qo'lda bog'lang");
  return 1;
}

// null — helper tayyor; aks holda chiqish kodi 6. Yangi enroll: o'rnatish; oldin ro'yxatdan o'tgan: o'rnatilgan bo'lsa
// tegilmaydi, yo'q bo'lsa avval sozlamalar qayta yoziladi.
async function ensureHelper(ports: SetupPorts, enrolled: boolean): Promise<number | null> {
  try {
    if (enrolled) {
      if (await ports.helperInstalled()) {
        ports.log("[o'tkazildi] NetSchool xizmati (helper) allaqachon o'rnatilgan");
        return null;
      }
      await ports.configureHelper();
    }
    await ports.installHelper();
    ports.log("[ok] NetSchool xizmati (helper) o'rnatildi");
    return null;
  } catch {
    ports.err(
      "NetSchool xizmati (helper) o'rnatilmadi. Mahalliy holat eskirgan bo'lishi mumkin (masalan uninstall.cmd'dan keyin): avval panelda eski qurilmani chiqarib tashlang, so'ng setup.cmd'ni --force bilan qayta ishga tushiring",
    );
    return 6;
  }
}

// Yuklashdagi 409 sabablari (HubError.reason, yo'q bo'lsa code).
const DOWNLOAD_409: Record<string, string> = {
  mesh_domain_required:
    'hub MeshAgent bera olmaydi: bu bino uchun MeshCentral domeni sozlanmagan (hub administratoriga murojaat qiling)',
  mesh_domain_unsupported:
    "hub bu binoning MeshCentral domeni uchun MeshAgent bermaydi: MeshAgent'ni shu domenning MeshCentral'idan qo'lda o'rnating va panelda bog'lang (hub administratoriga murojaat qiling); setup'ni --no-meshagent bilan ishga tushiring",
  capability_unavailable: 'hub MeshAgent bera olmaydi (MeshCentral sozlanmagan): hub administratoriga murojaat qiling',
};

// null — o'rnatildi; aks holda chiqish kodi. Vaqtinchalik fayl har doim o'chiriladi.
async function installAgent(ports: SetupPorts): Promise<number | null> {
  let path: string;
  try {
    path = await ports.downloadMeshAgent(ports.arch);
  } catch (e) {
    // 5xx, 429, tarmoq, TLS va timeout — hub xatosi (3); 409 va boshqa 4xx — hub MeshAgent bermaydi (5).
    if (e instanceof HubError && e.kind === 'http' && (e.status ?? 0) < 500 && e.status !== 429) {
      ports.err(
        e.status === 409
          ? (DOWNLOAD_409[e.reason ?? e.code ?? ''] ??
              "hub MeshAgent bera olmaydi (imkoniyat yo'q yoki sozlanmagan): hub administratoriga murojaat qiling")
          : `hub MeshAgent'ni bermadi (${e.status ?? 'xato'})`,
      );
      return 5;
    }
    ports.err(
      e instanceof HubError
        ? e.status === 429
          ? "hub band (juda ko'p yuklash), keyinroq qayta urinib ko'ring"
          : `hubga ulanib bo'lmadi (${e.kind})`
        : "MeshAgent'ni yuklab bo'lmadi",
    );
    return e instanceof HubError ? 3 : 5;
  }
  try {
    await ports.installMeshAgent(path);
    return null;
  } catch {
    ports.err("MeshAgent o'rnatilmadi");
    return 5;
  } finally {
    await ports.deleteFile(path).catch(() => {});
  }
}
