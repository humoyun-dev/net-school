import { createPrivateKey, randomUUID } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { CampusSoftwarePayload } from '@netschool/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { ApiError } from '../../common/errors.ts';
import { receiveFile } from '../../common/receive-file.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { softwarePackages } from '../../db/schema.ts';
import { CatalogService } from '../software/catalog.service.ts';
import { CampusLinkService } from './campus-link.service.ts';
import { CentralClock, getCentral } from './central-client.ts';

export type Fetched = { packageId: string } | { status: 'failed' | 'rejected'; code: string };

// Kampus tomoni (P3c 3-bo'lak): software amali paketini kampus katalogiga keltiradi. Katalogda shu SHA-256 li
// eskirmagan paket bo'lsa — o'sha; aks holda markazdan imzoli GET bilan vaqtinchalik faylga (katalog papkasida),
// hajm va SHA-256 amaldagi qiymat bilan solishtiriladi, keyin faqat CatalogService.upload (kampusning o'z qoidalari:
// MSI sarlavhasi, reliz imzosi, hajm chegarasi). Bitta SHA-256 bir vaqtda bir marta yuklanadi. Tarmoq xatosi —
// istisno (chaqiruvchi keyingi tick'da qayta urinadi); yarim fayl katalogga tushmaydi, vaqtinchalik fayl o'chiriladi.
@Injectable()
export class CampusPackageFetcher {
  readonly #inflight = new Map<string, Promise<Fetched>>();

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(DB) private readonly db: Db,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(CampusLinkService) private readonly links: CampusLinkService,
    @Inject(CentralClock) private readonly clock: CentralClock,
  ) {}

  ensure(ctx: RequestContext, pkg: CampusSoftwarePayload['package']): Promise<Fetched> {
    let job = this.#inflight.get(pkg.sha256);
    if (!job) {
      job = this.#fetch(ctx, pkg).finally(() => this.#inflight.delete(pkg.sha256));
      this.#inflight.set(pkg.sha256, job);
    }
    return job;
  }

  async #fetch(ctx: RequestContext, pkg: CampusSoftwarePayload['package']): Promise<Fetched> {
    const organizationId = ctx.actor?.organizationId;
    if (!organizationId) throw new Error('campus service user is missing');
    const [existing] = await this.db
      .select({ id: softwarePackages.id })
      .from(softwarePackages)
      .where(
        and(
          eq(softwarePackages.organizationId, organizationId),
          eq(softwarePackages.sha256, pkg.sha256),
          isNull(softwarePackages.retiredAt),
        ),
      );
    if (existing) return { packageId: existing.id };
    const { campus, software } = this.config;
    if (!software) return { status: 'rejected', code: 'capability_unavailable' };
    // Kampus chegarasidan katta paket yuklanmaydi: CatalogService.upload baribir shu kod bilan rad etardi.
    if (pkg.size > software.maxBytes) return { status: 'rejected', code: 'package_invalid' };
    const link = await this.links.current();
    if (!campus || !link) throw new Error('campus is not joined');
    const key = createPrivateKey(readFileSync(campus.keyFile));
    const path = `/api/v1/campus/packages/${pkg.sha256}`;
    const res = await this.clock.signed((timestamp) => getCentral(campus, path, { hubId: link.hubId, key, timestamp }));
    if (res.statusCode !== 200) {
      res.resume();
      // 403 — markaz bu paketni shu hub'ga bermaydi (amal yakunlangan yoki 24 soat o'tgan): qayta urinish befoyda.
      if (res.statusCode === 403) return { status: 'failed', code: 'download_denied' };
      throw new Error(`central hub answered ${res.statusCode} to the package download`);
    }
    await mkdir(software.dir, { recursive: true });
    const temp = join(software.dir, `.central-${randomUUID()}`);
    try {
      const got = await receiveFile(res, temp, pkg.size);
      if (got.tooLarge || got.size !== pkg.size || got.sha256 !== pkg.sha256) {
        return { status: 'failed', code: 'hash_mismatch' };
      }
      const { name, version, fileName } = pkg;
      const added = await this.catalog.upload(ctx, { name, version, fileName }, createReadStream(temp));
      return { packageId: added.id };
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      // Kampus qoidasi rad etdi (fayl formati, imzo, hajm — validation_failed).
      return {
        status: 'rejected',
        code: err.code === 'validation_failed' ? 'package_invalid' : (err.reason ?? err.code),
      };
    } finally {
      await rm(temp, { force: true });
    }
  }
}
