import { z } from 'zod';

const timestamp = z.iso.datetime({ offset: true });

export const createCampusPairingSchema = z.strictObject({ name: z.string().trim().min(1).max(100) });
export type CreateCampusPairing = z.infer<typeof createCampusPairingSchema>;

// Token faqat yaratish javobida, bir marta qaytadi.
export const campusPairingSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  token: z.string(),
  expiresAt: timestamp,
});
export type CampusPairing = z.infer<typeof campusPairingSchema>;

export const campusClaimSchema = z.strictObject({
  token: z.string().min(20).max(200),
  // Ed25519 SPKI DER, base64url.
  publicKey: z.string(),
});
export type CampusClaim = z.infer<typeof campusClaimSchema>;

export const campusClaimResultSchema = z.object({ hubId: z.uuid(), organizationName: z.string() });
export type CampusClaimResult = z.infer<typeof campusClaimResultSchema>;

export const campusHubSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  claimedAt: timestamp.nullable(),
  revokedAt: timestamp.nullable(),
  lastSyncAt: timestamp.nullable(),
  stale: z.boolean(),
  devices: z.object({ total: z.int(), online: z.int() }),
  policyFailed: z.int(),
});
export type CampusHub = z.infer<typeof campusHubSchema>;
