import { createPublicKey } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { Request } from 'express';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { DB, type Db } from '../../db/client.ts';
import { campusHubs } from '../../db/schema.ts';
import { deviceSigningInput, verifySignature } from '../devices/device-keys.ts';
import { SIGNATURE_WINDOW_MS } from '../devices/device-verifier.ts';

export interface AuthenticatedHub {
  id: string;
  organizationId: string;
}

function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return typeof value === 'string' ? value : undefined;
}

// Kampus hub so'rovi: qurilma imzosi qoidasi (ADR 0005) hub kaliti bilan — Ed25519, ±30 s oyna, monoton timestamp.
// Noma'lum, bekor qilingan hub yoki har qanday imzo xatosi — bir xil 'unauthenticated'.
@Injectable()
export class CampusVerifier {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async verify(
    method: string,
    pathWithQuery: string,
    headers: IncomingHttpHeaders,
    rawBody: Buffer,
  ): Promise<AuthenticatedHub> {
    const hubId = header(headers, 'x-ns-hub-id');
    const timestamp = header(headers, 'x-ns-timestamp');
    const signature = header(headers, 'x-ns-signature');
    if (!hubId || !isUuid(hubId) || !timestamp || !/^\d{1,16}$/.test(timestamp) || !signature) {
      throw new ApiError('unauthenticated');
    }
    const ts = Number(timestamp);
    if (Math.abs(this.now() - ts) > SIGNATURE_WINDOW_MS) throw new ApiError('unauthenticated');

    const [hub] = await this.db
      .select()
      .from(campusHubs)
      .where(and(eq(campusHubs.id, hubId), isNull(campusHubs.revokedAt)));
    if (!hub) throw new ApiError('unauthenticated');
    const key = createPublicKey({ key: hub.publicKey, format: 'der', type: 'spki' });
    if (!verifySignature(key, deviceSigningInput(method, pathWithQuery, timestamp, rawBody), signature)) {
      throw new ApiError('unauthenticated');
    }

    // Imzo to'g'ri bo'lgandan keyingina hisoblagich siljiydi; parallel replay'dan faqat bittasi o'tadi.
    const accepted = await this.db
      .update(campusHubs)
      .set({ lastSignedTs: ts })
      .where(
        and(
          eq(campusHubs.id, hub.id),
          isNull(campusHubs.revokedAt),
          or(isNull(campusHubs.lastSignedTs), lt(campusHubs.lastSignedTs, ts)),
        ),
      )
      .returning({ id: campusHubs.id });
    if (accepted.length !== 1) throw new ApiError('unauthenticated');
    return { id: hub.id, organizationId: hub.organizationId };
  }
}

const authenticated = new WeakMap<Request, AuthenticatedHub>();

export function authenticatedHub(req: Request): AuthenticatedHub {
  const hub = authenticated.get(req);
  if (!hub) throw new ApiError('unauthenticated');
  return hub;
}

@Injectable()
export class CampusAuthGuard implements CanActivate {
  constructor(@Inject(CampusVerifier) private readonly verifier: CampusVerifier) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    // JSON parser o'qimagan body imzoga kirmaydi — bunday so'rov qabul qilinmaydi.
    if (Number(req.headers['content-length'] ?? 0) > 0 && !req.rawBody) throw new ApiError('unauthenticated');
    const hub = await this.verifier.verify(req.method, req.originalUrl, req.headers, req.rawBody ?? Buffer.alloc(0));
    authenticated.set(req, hub);
    return true;
  }
}
