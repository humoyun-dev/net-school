import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import {
  type CampusActionResult,
  type CampusSnapshot,
  campusSyncResultSchema,
  campusSyncSchema,
} from '@netschool/contracts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { WORKERS_ENABLED } from '../workers/outbox.worker.ts';
import { CampusExecutor } from './campus-executor.service.ts';
import { type AuditItem, CampusLinkService } from './campus-link.service.ts';
import { CentralClock, centralError, postCentral } from './central-client.ts';

const INTERVAL_MS = 60_000;
const SYNC_PATH = '/api/v1/campus/sync';
// Markazdagi `sync` tana chegarasi (app.ts'da '8mb').
const MAX_BODY_BYTES = 8 * 1024 * 1024;

const payload = (snapshot: CampusSnapshot, batch: AuditItem[], actionResults: CampusActionResult[]) => ({
  snapshot,
  audit: batch.flatMap((item) => (item.event ? [item.event] : [])),
  actionResults,
});
const body = (snapshot: CampusSnapshot, batch: AuditItem[], results: CampusActionResult[]) =>
  JSON.stringify(payload(snapshot, batch, results));

// Kampus → markaz: ishga tushganda va har 60 s snapshot + audit partiyasi + amal natijalari; javobdagi amallar
// shu tick'da bajariladi, natijasi keyingisida ketadi. Xato faqat central_link.last_error va
// log'ga yoziladi (maxfiy kalitsiz), keyingi tick qayta urinadi; boshqa workerlar bundan bexabar.
@Injectable()
export class CampusSyncWorker implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #log = new Logger('CampusSyncWorker');
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(WORKERS_ENABLED) private readonly enabled: boolean,
    @Inject(CampusLinkService) private readonly links: CampusLinkService,
    @Inject(CampusExecutor) private readonly executor: CampusExecutor,
    @Inject(CentralClock) private readonly clock: CentralClock,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.enabled || !this.config.campus) return;
    void this.#safeTick();
    this.#timer = setInterval(() => void this.#safeTick(), INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.#timer);
  }

  // Bog' va kalit har tick'da o'qiladi: campus-join API ishlab turganda bajarilishi mumkin.
  async tick(now: number): Promise<'ok' | 'failed' | 'disabled'> {
    const campus = this.config.campus;
    const link = campus ? await this.links.current() : null;
    if (!campus || !link) return 'disabled';
    try {
      const key = createPrivateKey(readFileSync(campus.keyFile));
      await this.links.ensureServiceUser(link);
      await this.executor.refresh();
      const results = await this.executor.unreported();
      const { snapshot, notes } = await this.links.buildSnapshot(now);
      let batch = await this.links.auditBatch(link, now);
      // Markazning sababsiz 400'i o'rniga: shartnomaga mos kelmagan joy last_error'da ko'rinadi.
      const checked = campusSyncSchema.safeParse(payload(snapshot, batch, results));
      if (!checked.success) {
        const issue = checked.error.issues[0];
        throw new Error(`sync body does not match the contract at ${issue?.path.join('.')}: ${issue?.message}`);
      }
      let json = body(snapshot, batch, results);
      // Tana chegaraga sig'guncha audit partiyasi kichrayadi; kursor faqat yuborilgan qismdan olinadi.
      while (Buffer.byteLength(json) > MAX_BODY_BYTES && batch.length > 0) {
        batch = batch.slice(0, batch.length >> 1);
        json = body(snapshot, batch, results);
      }
      if (Buffer.byteLength(json) > MAX_BODY_BYTES) throw new Error('snapshot is larger than 8 MiB');
      // Vaqt yuborish oldidan olinadi (snapshot yig'ish tick boshidagi `now`ni ±30 s oynadan chiqarib yubormasin);
      // paket yuklash bilan bitta hisoblagich va navbat.
      const res = await this.clock.signed((timestamp) =>
        postCentral(campus, SYNC_PATH, json, { hubId: link.hubId, key, timestamp }),
      );
      const answer = campusSyncResultSchema.safeParse(res.json);
      if (res.status !== 200 || !answer.success) throw centralError(res);
      await this.links.synced(now, batch.at(-1)?.cursor ?? null, notes.length > 0 ? notes.join('; ') : null);
      await this.executor.reported(
        results.map((r) => r.id),
        now,
      );
      // Har amal alohida: bittasining xatosi (masalan DB) boshqasini to'smaydi; receipt'siz amalni markaz qayta yuboradi.
      for (const action of answer.data.actions) {
        await this.executor.run(action, this.now()).catch((err: unknown) => {
          this.#log.warn(`Campus action ${action.id} failed: ${err instanceof Error ? err.message : String(err)}`);
        });
      }
      return 'ok';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.links.failed(message);
      this.#log.warn(`Campus sync failed: ${message}`);
      return 'failed';
    }
  }

  async #safeTick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await this.tick(this.now());
    } catch (err) {
      this.#log.warn(`Campus sync tick failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.#running = false;
    }
  }
}
