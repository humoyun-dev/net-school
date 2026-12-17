import { Controller, Get, Inject, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { correlationIdOf } from '../../common/correlation.ts';
import { ApiError } from '../../common/errors.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { parseBody } from '../../common/validation.ts';
import { DB, type Db } from '../../db/client.ts';
import { sites } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { authenticatedDevice, DeviceAuthGuard } from './device-auth.guard.ts';
import { MESH_AGENT_SOURCE, type MeshAgentSource } from './mesh-agent-source.ts';

const CACHE_TTL_MS = 10 * 60_000;
const query = z.object({ arch: z.enum(['x64', 'arm64']) });

type Installer = { meshid: string; bytes: Buffer };

// Setup PC enrollment'dan keyin o'z binosining MeshAgent o'rnatuvchisini shu yerdan oladi (CLI'dagi
// `mesh-agent-installer` bilan bir xil guruh va audit). Bino+arch bo'yicha 10 daqiqa xotirada saqlanadi.
@Controller('api/v1/device/mesh-agent')
@DeviceRoute()
@UseGuards(DeviceAuthGuard)
export class MeshAgentController {
  // Va'da saqlanadi: bir vaqtda kelgan so'rovlar bitta yuklab olishni bo'lishadi. Xato keshlanmaydi.
  readonly #cache = new Map<string, { at: number; value: Promise<Installer> }>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(MESH_AGENT_SOURCE) private readonly source: MeshAgentSource | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  @Get()
  async download(@Req() req: Request, @Query() raw: unknown): Promise<StreamableFile> {
    const device = authenticatedDevice(req);
    const { arch } = parseBody(query, raw);
    if (!this.source) throw new ApiError('capability_unavailable');
    const [site] = await this.db.select().from(sites).where(eq(sites.id, device.siteId));
    if (!site) throw new ApiError('not_found');

    const key = `${site.id}:${arch}`;
    let entry = this.#cache.get(key);
    if (!entry || this.now() - entry.at >= CACHE_TTL_MS) {
      const value = this.source.installer(`NetSchool — ${site.name}`, arch);
      entry = { at: this.now(), value };
      this.#cache.set(key, entry);
      value.catch(() => this.#cache.get(key)?.value === value && this.#cache.delete(key));
    }
    let installer: Installer;
    try {
      installer = await entry.value;
    } catch {
      throw new ApiError('upstream_unavailable');
    }

    await this.db.transaction(async (tx) => {
      // Agent default domain'dagi guruhga o'rnatiladi: site hali bog'lanmagan bo'lsa shu domain'ga bog'lanadi.
      if (site.meshDomainId === null) await tx.update(sites).set({ meshDomainId: '' }).where(eq(sites.id, site.id));
      await this.audit.write(
        tx,
        {
          organizationId: site.organizationId,
          siteId: site.id,
          actorUserId: null,
          action: 'mesh.agent_installer',
          targetType: 'site',
          targetId: site.id,
          result: 'succeeded',
          details: { via: 'device', arch, meshid: installer.meshid, deviceId: device.id },
        },
        correlationIdOf(req),
      );
    });
    return new StreamableFile(installer.bytes, {
      type: 'application/octet-stream',
      disposition: 'attachment; filename="meshagent.exe"',
      length: installer.bytes.length,
    });
  }
}
