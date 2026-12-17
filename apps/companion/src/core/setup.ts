import { HubError } from './hub-client.ts';

// Chiqish kodlari: 0 hammasi tayyor; 1 bog'lash qo'lda kerak (qolgani tayyor); 2 noto'g'ri foydalanish yoki administrator
// emas; 3 hub/TLS/tarmoq; 4 token rad etildi yoki allaqachon ro'yxatdan o'tgan; 5 MeshAgent o'rnatilmadi.
export interface SetupArgs {
  hub: string;
  token?: string;
  ca?: string;
  noMeshAgent: boolean;
  quiet: boolean;
}

export type BindResult = 'bound' | 'not_found' | 'ambiguous' | 'error';

export interface SetupPorts {
  arch: 'x64' | 'arm64';
  isAdmin(): Promise<boolean>;
  trustCa(caPath: string): Promise<void>;
  isEnrolled(): boolean;
  // Mavjud enroll oqimi: enroll CLI chiqish kodi (0 muvaffaqiyat) qaytadi, xabarni o'zi chiqaradi.
  enroll(input: { hub: string; token: string; ca?: string }): Promise<number>;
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
  const enrolled = ports.isEnrolled();
  if (!enrolled && !args.token) {
    err("--token yoki NETSCHOOL_ENROLL_TOKEN kerak (kompyuter hali ro'yxatdan o'tmagan)");
    return 2;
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

  if (enrolled) log("[o'tkazildi] kompyuter allaqachon ro'yxatdan o'tgan");
  else {
    const code = await ports.enroll({
      hub: args.hub,
      token: args.token as string,
      ...(args.ca ? { ca: args.ca } : {}),
    });
    if (code !== 0) return code;
    log("[ok] kompyuter ro'yxatdan o'tdi");
  }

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

  for (let attempt = 1; attempt <= BIND_ATTEMPTS; attempt++) {
    const result = await ports.autoBind();
    if (result === 'bound') {
      log("[ok] MeshAgent qurilmaga bog'landi");
      return 0;
    }
    if (result !== 'not_found') {
      err(
        result === 'ambiguous'
          ? "MeshAgent tugunini aniq topib bo'lmadi (bir nechta mos tugun): panelda qo'lda bog'lang"
          : "Avtomatik bog'lash xato berdi: panelda qo'lda bog'lang",
      );
      return 1;
    }
    if (attempt < BIND_ATTEMPTS) await ports.sleep(BIND_INTERVAL_MS);
  }
  err("MeshAgent hubda ko'rinmadi (taxminan 2 daqiqa): panelda qo'lda bog'lang");
  return 1;
}

// null — o'rnatildi; aks holda chiqish kodi. Vaqtinchalik fayl har doim o'chiriladi.
async function installAgent(ports: SetupPorts): Promise<number | null> {
  let path: string;
  try {
    path = await ports.downloadMeshAgent(ports.arch);
  } catch (e) {
    if (e instanceof HubError && e.kind === 'http') {
      ports.err(
        e.status === 409
          ? "hub MeshAgent bera olmaydi (MeshCentral domeni sozlanmagan yoki imkoniyat yo'q): hub administratoriga murojaat qiling"
          : `hub MeshAgent'ni bermadi (${e.status ?? 'xato'})`,
      );
      return 5;
    }
    ports.err(e instanceof HubError ? `hubga ulanib bo'lmadi (${e.kind})` : "MeshAgent'ni yuklab bo'lmadi");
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
