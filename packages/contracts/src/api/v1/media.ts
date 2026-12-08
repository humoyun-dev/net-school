import { z } from 'zod';

// P2a: o'qituvchi ekranini sinfga uzatish. `url` — hub'ning o'zi (signalizatsiya /rtc orqali), token qisqa umrli.
export const mediaInfoSchema = z.object({ enabled: z.boolean() });
export const showAccessSchema = z.object({ url: z.string().regex(/^wss:\/\//), token: z.string() });
export type ShowAccess = z.infer<typeof showAccessSchema>;
