import { createHash, randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { declareRecordingResponseSchema } from '@netschool/contracts';
import type { HubClient } from '../core/hub-client.ts';
import type { RecordingSegment, RecordingUploader } from '../core/recording.ts';

// Bo'lakni hub'ga yuklaydi: avval imzolangan e'lon (seq bo'yicha idempotent), so'ng baytlar PUT. Hub tayyor bo'lakning
// takroriy PUT'ini e'tiborsiz qoldiradi, shuning uchun yo'qolgan javobdan keyingi qayta urinish xavfsiz.
export class HubRecordingUploader implements RecordingUploader {
  readonly #hub: Pick<HubClient, 'json' | 'upload'>;

  constructor(deps: { hub: Pick<HubClient, 'json' | 'upload'> }) {
    this.#hub = deps.hub;
  }

  async upload(seg: RecordingSegment): Promise<void> {
    const { id } = await this.#hub.json(
      'POST',
      '/api/v1/device/recordings',
      {
        seq: seg.seq,
        startedAt: new Date(seg.startedAt).toISOString(),
        durationMs: seg.durationMs,
        size: seg.bytes.length,
        sha256: createHash('sha256').update(seg.bytes).digest('hex'),
      },
      declareRecordingResponseSchema,
    );
    // HubClient.upload fayldan oqim qiladi; baytlar faqat shu qisqa muddatli faylda (0600) turadi.
    const temp = join(tmpdir(), `netschool-rec-${randomUUID()}.webm`);
    try {
      await writeFile(temp, seg.bytes, { mode: 0o600 });
      await this.#hub.upload(`/api/v1/device/recordings/${id}/content`, temp, seg.bytes.length);
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }
}
