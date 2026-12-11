import { Controller, Get, Inject, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { Public } from '../../common/route-flags.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { centralLink } from '../../db/schema.ts';
import { STALE_MS } from '../campus/campus.service.ts';

// MeshCentral control ulanishi (main.ts'da MeshControlClient); null — MeshCentral sozlanmagan.
export interface MeshLink {
  readonly connected: boolean;
}

export const MESH_LINK = Symbol('MESH_LINK');

@Public()
@Controller('api/v1/healthz')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(MESH_LINK) private readonly mesh: MeshLink | null,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  // Status faqat DB'ga bog'liq: API MeshCentral'siz ham ishlaydi, shuning uchun mesh `down` bo'lsa ham 200.
  @Get()
  async check(@Res({ passthrough: true }) res: Response) {
    const mesh = this.mesh === null ? 'disabled' : this.mesh.connected ? 'ok' : 'down';
    try {
      await this.db.execute(sql`select 1`);
      return { status: 'ok', db: 'ok', mesh, central: await this.#central() };
    } catch {
      res.status(503);
      return { status: 'degraded', db: 'down', mesh, central: this.config.campus ? 'stale' : 'disabled' };
    }
  }

  // Kampus sozlamasiz (standalone) — disabled; sozlangan (bog'langan yoki yo'q) — oxirgi muvaffaqiyatli sinxronlash
  // STALE_MS ichida bo'lsa ok, aks holda (hech sinxronlanmagan ham) stale: noto'g'ri sozlangan kampus ko'rinsin.
  async #central(): Promise<'ok' | 'stale' | 'disabled'> {
    if (!this.config.campus) return 'disabled';
    const [link] = await this.db.select({ lastSyncAt: centralLink.lastSyncAt }).from(centralLink);
    const last = link?.lastSyncAt?.getTime();
    return last !== undefined && this.now() - last <= STALE_MS ? 'ok' : 'stale';
  }
}
