import { describe, expect, test } from 'vitest';
import { declareRecordingRequestSchema, recordingDirectiveSchema } from '../src/index.ts';

const directive = { segmentSeconds: 60, fps: 2, maxWidth: 1280, bitrateKbps: 250 };
const declare = {
  seq: 0,
  startedAt: '2026-12-17T10:00:00.000Z',
  durationMs: 60000,
  size: 1024,
  sha256: 'a'.repeat(64),
};

describe('recording contracts', () => {
  test('directive chegaralari', () => {
    expect(recordingDirectiveSchema.safeParse(directive).success).toBe(true);
    expect(recordingDirectiveSchema.safeParse({ ...directive, fps: 0 }).success).toBe(false);
    expect(recordingDirectiveSchema.safeParse({ ...directive, maxWidth: 100 }).success).toBe(false);
  });

  test('declare: sha256 va qo`shimcha maydon', () => {
    expect(declareRecordingRequestSchema.safeParse(declare).success).toBe(true);
    expect(declareRecordingRequestSchema.safeParse({ ...declare, sha256: 'a'.repeat(63) }).success).toBe(false);
    expect(declareRecordingRequestSchema.safeParse({ ...declare, extra: 1 }).success).toBe(false);
  });
});
