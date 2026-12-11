import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { WALLPAPER_MAX_BYTES, type WallpaperImage } from '@netschool/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.ts';
import { receiveFile } from '../../common/receive-file.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { policyVersions } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { PolicyService } from './policy.service.ts';
import type { PolicyDevice } from './policy-delivery.service.ts';

// Sarlavha bo'yicha tur: JPEG `FF D8 FF`, PNG 8 baytli imzo. Boshqa narsa (SVG, GIF...) rasm hisoblanmaydi.
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG_HEAD = Buffer.from([0xff, 0xd8, 0xff]);
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png' } as const;
const SHA256 = /^[0-9a-f]{64}$/;

const kindOf = (head: Buffer): WallpaperImage['contentType'] | null =>
  head.subarray(0, PNG_HEAD.length).equals(PNG_HEAD)
    ? 'image/png'
    : head.subarray(0, JPG_HEAD.length).equals(JPG_HEAD)
      ? 'image/jpeg'
      : null;

// Hamma kompyuterga bitta oboi rasmi (spec §3): baytlar `FILES_DIR/wallpapers/<sha256>.<jpg|png>`da (kontent bo'yicha
// manzil), siyosatda faqat izi. Baytlar hech qachon DB, outbox yoki auditga tushmaydi.
@Injectable()
export class WallpaperService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  async upload(ctx: RequestContext, siteId: string | null, body: Readable): Promise<WallpaperImage> {
    const scope = await this.policies.baselineScope(ctx, siteId, 'policy.manage');
    const dir = join(this.#root(), 'wallpapers');
    await mkdir(dir, { recursive: true });
    const temp = join(dir, `.upload-${randomUUID()}`);
    try {
      const { size, sha256, head, tooLarge } = await receiveFile(body, temp, WALLPAPER_MAX_BYTES, PNG_HEAD.length);
      const contentType = kindOf(head);
      if (tooLarge || size === 0 || !contentType) {
        throw new ApiError('validation_failed', 'File is not a JPEG or PNG image up to 10 MB');
      }
      // Bir xil baytlar bir xil nomga tushadi: takror yuklash zararsiz.
      await rename(temp, join(dir, `${sha256}.${EXT[contentType]}`));
      const image = { sha256, contentType, size };
      await this.audit.write(
        this.db,
        {
          organizationId: scope.organizationId,
          siteId: scope.siteId,
          actorUserId: ctx.actor?.userId ?? null,
          action: 'policy.wallpaper_upload',
          targetType: 'policy_scope',
          targetId: siteId ?? 'organization',
          result: 'succeeded',
          details: { ...image, ...(ctx.centralActor ? { centralActor: ctx.centralActor } : {}) },
        },
        ctx.correlationId,
      );
      return image;
    } finally {
      await rm(temp, { force: true });
    }
  }

  // Bazaviy hujjat faqat yuklangan rasmga ishora qilsin: qurilma 404 oladigan siyosat saqlanmaydi.
  async assertStored(image: WallpaperImage | null | undefined): Promise<void> {
    if (!image) return;
    const file = await stat(this.#file(image.sha256, image.contentType)).catch(() => null);
    if (!file || file.size !== image.size) throw new ApiError('validation_failed', 'Wallpaper image is not uploaded');
  }

  // Panel: shu tashkilotning biror bazaviy versiyasi ishora qilgan rasm (yuklangan, saqlanmagan rasm ko'rinmaydi).
  async forPanel(ctx: RequestContext, siteId: string | null, sha256: string) {
    const scope = await this.policies.baselineScope(ctx, siteId, 'policy.read');
    if (!SHA256.test(sha256)) throw new ApiError('not_found');
    const [row] = await this.db
      .select({ image: sql<WallpaperImage>`${policyVersions.document} #> '{os,wallpaperImage}'` })
      .from(policyVersions)
      .where(
        and(
          eq(policyVersions.organizationId, scope.organizationId),
          eq(policyVersions.layer, 'baseline'),
          sql`${policyVersions.document} #>> '{os,wallpaperImage,sha256}' = ${sha256}`,
        ),
      )
      .limit(1);
    return this.#open(row?.image);
  }

  // Qurilma: faqat o'zining samarali bazaviy siyosatidagi rasm.
  async forDevice(device: PolicyDevice, sha256: string) {
    const { document } = await this.policies.effectiveBaseline(device.organizationId, device.siteId);
    const image = document.os.wallpaperImage;
    return this.#open(image?.sha256 === sha256 ? image : undefined);
  }

  async #open(image: WallpaperImage | undefined) {
    const path = image && SHA256.test(image.sha256) ? this.#file(image.sha256, image.contentType) : null;
    const file = path ? await stat(path).catch(() => null) : null;
    if (!image || !path || !file) throw new ApiError('not_found');
    return { contentType: image.contentType, size: file.size, stream: createReadStream(path) };
  }

  #file(sha256: string, contentType: WallpaperImage['contentType']) {
    return join(this.#root(), 'wallpapers', `${sha256}.${EXT[contentType]}`);
  }

  #root() {
    if (!this.config.files) throw new ApiError('capability_unavailable', 'File storage is not configured');
    return this.config.files.dir;
  }
}
