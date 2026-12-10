import { z } from 'zod';
import { powerScopeSchema } from './power.ts';

// P2h (dizayn §5.3): lokal admin hisoblarni standartga o'tkazish (`demote`) va qaytarish (`restore`).

const timestamp = z.iso.datetime({ offset: true });

export const accountActionTypeSchema = z.enum(['demote', 'restore']);
export type AccountActionType = z.infer<typeof accountActionTypeSchema>;

// Faqat lokal hisob nomi: domen ajratgichlari yo'q. Boshqaruv belgilari va juftsiz surrogatlar jsonb'ga yozilmaydi.
export const localAccountNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(104)
  .regex(/^[^\\/@\p{Cc}\p{Cs}]+$/u);

// Windows hisob nomlari registrga sezgir emas.
const accountsSchema = z
  .array(localAccountNameSchema)
  .min(1)
  .max(10)
  .refine((list) => new Set(list.map((n) => n.toLowerCase())).size === list.length, 'Accounts must be unique');

export const createAccountActionRequestSchema = z.strictObject({
  type: accountActionTypeSchema,
  scope: powerScopeSchema,
  accounts: accountsSchema,
  confirmDeviceCount: z.int().min(0).optional(),
});
export type CreateAccountActionRequest = z.infer<typeof createAccountActionRequestSchema>;

export const previewAccountActionRequestSchema = z.strictObject({
  type: accountActionTypeSchema,
  scope: powerScopeSchema,
  accounts: accountsSchema,
});
export type PreviewAccountActionRequest = z.infer<typeof previewAccountActionRequestSchema>;

const count = z.int().min(0);

// Helper inventaridan hisoblanadi: faqat ma'lumot, qurilma bajarish paytida o'zi tekshiradi.
export const accountPreviewSchema = z.object({
  deviceCount: count,
  // Tanlangan hisoblardan biri lokal admin bo'lgan qurilmalar.
  adminDevices: count,
  // Shulardan o'tkazishdan keyin boshqa yoqilgan lokal admin qolmaydiganlari.
  noOtherAdmin: count,
  offline: count,
  noInventory: count,
  remainingAdmins: z.array(z.object({ name: z.string(), devices: count })),
});
export type AccountPreview = z.infer<typeof accountPreviewSchema>;

export const accountInventorySchema = z.object({
  accounts: z.array(z.object({ name: z.string(), adminOnDevices: count })),
  devicesTotal: count,
  devicesReporting: count,
  // `restore` uchun: o'tkazish natijasi `done` bo'lgan nomlar va qurilmalar soni (keyingi qaytarishlar ayirilmaydi).
  demoted: z.array(z.object({ name: z.string(), devices: count })),
});
export type AccountInventory = z.infer<typeof accountInventorySchema>;

export const accountResultCodeSchema = z.enum([
  'relogon_required',
  'already_standard',
  'not_local',
  'builtin_account',
  'no_other_admin',
  'account_not_found',
  'not_journaled',
  'system_error',
]);
export type AccountResultCode = z.infer<typeof accountResultCodeSchema>;

export const accountResultSchema = z.strictObject({
  account: localAccountNameSchema,
  outcome: z.enum(['done', 'failed']),
  code: accountResultCodeSchema.optional(),
});
export type AccountResult = z.infer<typeof accountResultSchema>;

export const accountTargetStatusSchema = z.enum(['pending', 'done', 'failed', 'expired']);
export type AccountTargetStatus = z.infer<typeof accountTargetStatusSchema>;

export const accountTargetSchema = z.object({
  deviceId: z.uuid(),
  hostname: z.string(),
  siteId: z.uuid(),
  status: accountTargetStatusSchema,
  reason: z.enum(['no_helper', 'unsupported_os']).nullable(),
  results: z.array(accountResultSchema),
  finishedAt: timestamp.nullable(),
});
export type AccountTarget = z.infer<typeof accountTargetSchema>;

export const accountActionSchema = z.object({
  id: z.uuid(),
  type: accountActionTypeSchema,
  accounts: z.array(z.string()),
  createdAt: timestamp,
  expiresAt: timestamp,
  summary: z.record(accountTargetStatusSchema, z.int().min(0)),
  // Faqat GET /account-actions/:id; yaratish va ro'yxat javobida yo'q.
  targets: z.array(accountTargetSchema).optional(),
});
export type AccountAction = z.infer<typeof accountActionSchema>;

// GET /api/v1/device/helper/account-action: qurilmaning eng eski kutilayotgan amali.
export const helperAccountActionSchema = z.object({
  action: z.object({ id: z.uuid(), type: accountActionTypeSchema, accounts: z.array(z.string()) }).nullable(),
});
export type HelperAccountAction = z.infer<typeof helperAccountActionSchema>;

// PUT /api/v1/device/helper/account-action/:id/result.
export const helperAccountResultSchema = z.strictObject({ results: z.array(accountResultSchema).max(10) });
export type HelperAccountResult = z.infer<typeof helperAccountResultSchema>;
