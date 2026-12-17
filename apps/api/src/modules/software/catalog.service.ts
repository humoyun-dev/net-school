import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import type { SoftwarePackage } from '@netschool/contracts';
import { authorize } from '@netschool/domain';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUniqueViolation, isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { receiveFile } from '../../common/receive-file.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { softwarePackages } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { readBundle } from './bundle.ts';

export type PackageFormat = 'msi' | 'nsu' | 'deb' | 'rpm' | 'pkg';

// Sarlavha tekshiruvi (imzoni helper tekshiradi; bu yerda noto'g'ri fayl katalogga kirmaydi) va mo'ljallangan OS.
// MSI — OLE compound fayl; deb — ar arxivi; rpm — lead magic; pkg — xar. `nsu` OS'i imzolangan manifestdan.
const MAGIC: Record<Exclude<PackageFormat, 'nsu'>, { head: Buffer; os: string; label: string }> = {
  msi: {
    head: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    os: 'windows',
    label: 'Windows Installer',
  },
  deb: { head: Buffer.from('!<arch>\n'), os: 'linux', label: 'Debian' },
  rpm: { head: Buffer.from([0xed, 0xab, 0xee, 0xdb]), os: 'linux', label: 'RPM' },
  pkg: { head: Buffer.from('xar!'), os: 'darwin', label: 'macOS installer' },
};
const MAGIC_MAX = 8;

type PackageRow = typeof softwarePackages.$inferSelect;

// Format fayl nomi kengaytmasidan (yuklash so'rovi kengaytmani regex bilan cheklaydi).
export const packageFormat = (fileName: string): PackageFormat =>
  (fileName.toLowerCase().match(/\.(msi|nsu|deb|rpm|pkg)$/)?.[1] as PackageFormat | undefined) ?? 'msi';

const KIND: Record<PackageFormat, SoftwarePackage['kind']> = {
  msi: 'msi',
  nsu: 'netschool',
  deb: 'deb',
  rpm: 'rpm',
  pkg: 'pkg',
};
export const packageKind = (format: PackageFormat): SoftwarePackage['kind'] => KIND[format];

export const presentPackage = (p: PackageRow): SoftwarePackage => ({
  id: p.id,
  kind: packageKind(p.format),
  name: p.name,
  version: p.version,
  fileName: p.fileName,
  size: p.size,
  sha256: p.sha256,
  createdAt: p.createdAt.toISOString(),
});

// shortcut: msi va nsu avvalgidek `.msi` bilan saqlanadi (mavjud fayllarni ko'chirmaslik uchun); Unix paketlari o'z kengaytmasi bilan.
export const packageFile = (dir: string, sha256: string, format: string) =>
  join(dir, `${sha256}.${format === 'deb' || format === 'rpm' || format === 'pkg' ? format : 'msi'}`);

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
      const { size, sha256, head, tooLarge } = await receiveFile(body, temp, maxBytes, MAGIC_MAX);
      if (tooLarge) throw new ApiError('validation_failed', 'File is too large');
      const format = packageFormat(meta.fileName);
      const stored = { ...meta, format, os: 'windows', arch: null as string | null };
      if (format === 'nsu') {
        const key = this.#store().updateKey;
        const manifest = key ? await readBundle(temp, key) : null;
        if (!manifest) throw new ApiError('validation_failed', 'File is not an update signed with the release key');
        // Nom va versiya imzolangan manifestdan: admin qo'lda yozgani bilan adashtirilmaydi.
        stored.name = 'NetSchool';
        stored.version = manifest.version;
        stored.os = manifest.os;
        stored.arch = manifest.arch;
      } else {
        const expected = MAGIC[format];
        if (!head.subarray(0, expected.head.length).equals(expected.head)) {
          throw new ApiError('validation_failed', `File is not a ${expected.label} package`);
        }
        stored.os = expected.os;
      }
      return await this.db.transaction(async (tx) => {
        // Takror (parallel yuklash ham) qisman unique indeks bilan rad etiladi.
        const [row] = await tx
          .insert(softwarePackages)
          .values({
            organizationId: actor.organizationId,
            ...stored,
            size,
            sha256,
            createdBy: actor.userId,
            createdAt: new Date(this.now()),
          })
          .returning();
        if (!row) throw new Error('package insert failed');
        await this.#ok(tx, ctx, 'software.package_upload', row.id, {
          ...stored,
          size,
          sha256,
          ...(ctx.centralActor ? { centralActor: ctx.centralActor } : {}),
        });
        // Fayl yozuvdan keyin joyiga qo'yiladi: rename yiqilsa yozuv ham bekor bo'ladi.
        await rename(temp, packageFile(dir, sha256, format));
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
