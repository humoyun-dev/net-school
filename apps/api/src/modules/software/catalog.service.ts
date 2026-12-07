import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Inject, Injectable } from '@nestjs/common';
import type { SoftwarePackage } from '@netschool/contracts';
import { authorize } from '@netschool/domain';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUniqueViolation, isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { softwarePackages } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';

// MSI — OLE compound fayl; boshqa narsa katalogga kirmaydi (imzoni helper tekshiradi).
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

type PackageRow = typeof softwarePackages.$inferSelect;

export const presentPackage = (p: PackageRow): SoftwarePackage => ({
  id: p.id,
  name: p.name,
  version: p.version,
  fileName: p.fileName,
  size: p.size,
  sha256: p.sha256,
  createdAt: p.createdAt.toISOString(),
});

export const packageFile = (dir: string, sha256: string) => join(dir, `${sha256}.msi`);

@Injectable()
export class CatalogService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  // Katalogni o'rnatish huquqi bor har kim (istalgan binoda) ko'radi.
  async list(ctx: RequestContext): Promise<SoftwarePackage[]> {
    const actor = this.access.actor(ctx);
    const sites = [null, ...new Set(actor.assignments.map((a) => a.siteId).filter((s) => s !== null))];
    const allowed = sites.some(
      (siteId) => authorize(actor, 'software.deploy', { organizationId: actor.organizationId, siteId }).allowed,
    );
    if (!allowed) return this.access.deny(ctx, 'software.deploy', { targetType: 'software_catalog', targetId: '*' });
    const rows = await this.db
      .select()
      .from(softwarePackages)
      .where(and(eq(softwarePackages.organizationId, actor.organizationId), isNull(softwarePackages.retiredAt)))
      .orderBy(desc(softwarePackages.createdAt));
    return rows.map(presentPackage);
  }

  async upload(
    ctx: RequestContext,
    meta: { name: string; version: string; fileName: string },
    body: Readable,
  ): Promise<SoftwarePackage> {
    const actor = await this.#publisher(ctx, meta.fileName);
    const { dir, maxBytes } = this.#store();
    await mkdir(dir, { recursive: true });
    const temp = join(dir, `.upload-${randomUUID()}`);
    try {
      const { size, sha256 } = await this.#receive(body, temp, maxBytes);
      return await this.db.transaction(async (tx) => {
        // Takror (parallel yuklash ham) qisman unique indeks bilan rad etiladi.
        const [row] = await tx
          .insert(softwarePackages)
          .values({
            organizationId: actor.organizationId,
            ...meta,
            size,
            sha256,
            createdBy: actor.userId,
            createdAt: new Date(this.now()),
          })
          .returning();
        if (!row) throw new Error('package insert failed');
        await this.#ok(tx, ctx, 'software.package_upload', row.id, { ...meta, size, sha256 });
        // Fayl yozuvdan keyin joyiga qo'yiladi: rename yiqilsa yozuv ham bekor bo'ladi.
        await rename(temp, packageFile(dir, sha256));
        return presentPackage(row);
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ApiError('conflict', 'This file is already in the catalog', 'package_exists');
      throw err;
    } finally {
      await rm(temp, { force: true });
    }
  }

  // Fayl o'chirilmaydi: boshlangan amallar uni hali yuklayotgan bo'lishi mumkin.
  async retire(ctx: RequestContext, id: string): Promise<void> {
    const actor = await this.#publisher(ctx, id);
    await this.db.transaction(async (tx) => {
      const [row] = isUuid(id)
        ? await tx
            .update(softwarePackages)
            .set({ retiredAt: new Date(this.now()) })
            .where(
              and(
                eq(softwarePackages.id, id),
                eq(softwarePackages.organizationId, actor.organizationId),
                isNull(softwarePackages.retiredAt),
              ),
            )
            .returning()
        : [];
      if (!row) throw new ApiError('not_found');
      await this.#ok(tx, ctx, 'software.package_retire', row.id, { name: row.name, version: row.version });
    });
  }

  #publisher(ctx: RequestContext, target: string) {
    const actor = this.access.actor(ctx);
    return this.access.require(
      ctx,
      'software.publish',
      { organizationId: actor.organizationId, siteId: null },
      { targetType: 'software_package', targetId: target },
    );
  }

  #store() {
    if (!this.config.software) throw new ApiError('capability_unavailable', 'Package storage is not configured');
    return this.config.software;
  }

  // Oqim diskka yoziladi va shu paytda hash'lanadi. pipeline: yozish xatosi (disk to'la, huquq yo'q) so'rovning
  // xatosi bo'ladi, butun jarayonni yiqitmaydi.
  async #receive(body: Readable, path: string, maxBytes: number) {
    const hash = createHash('sha256');
    let size = 0;
    let head = Buffer.alloc(0);
    let tooLarge = false;
    const inspect = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (head.length < OLE_MAGIC.length) head = Buffer.concat([head, chunk]).subarray(0, OLE_MAGIC.length);
        // Chegaradan keyin ham tana oxirigacha o'qiladi (mijoz javobni olsin), lekin diskka yozilmaydi.
        tooLarge ||= size > maxBytes;
        if (tooLarge) return done();
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(body, inspect, createWriteStream(path, { flags: 'wx' }));
    if (tooLarge) throw new ApiError('validation_failed', 'File is too large');
    if (!head.equals(OLE_MAGIC)) throw new ApiError('validation_failed', 'File is not a Windows Installer package');
    return { size, sha256: hash.digest('hex') };
  }

  #ok(tx: Db, ctx: RequestContext, action: string, id: string, details: Record<string, unknown>) {
    const actor = this.access.actor(ctx);
    return this.audit.write(
      tx,
      {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action,
        targetType: 'software_package',
        targetId: id,
        result: 'succeeded',
        details,
      },
      ctx.correlationId,
    );
  }
}
