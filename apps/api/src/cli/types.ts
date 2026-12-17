import type { CampusConfig } from '../config/config.ts';
import type { Db, DbDriver } from '../db/client.ts';
import type { MeshAgentSource } from '../modules/devices/mesh-agent-source.ts';

export interface CliEnv {
  db: Db;
  driver: DbDriver;
  stdout: { write(text: string): void };
  meshAgents?: MeshAgentSource | null;
  // P3c: kampus sozlamasi (CENTRAL_URL va boshqalar); null — standalone, campus-join ishlamaydi.
  campus?: CampusConfig | null;
}

// Exit kodlari: 0 muvaffaqiyat, 1 noto'g'ri foydalanish/topilmadi, 2 holat ruxsat bermaydi.
export type ExitCode = 0 | 1 | 2;
