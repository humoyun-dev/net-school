import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  CapabilityReport,
  OpenDeviceRemoteSessionRequest,
  OpenRemoteSessionRequest,
  RemoteSession,
  RemoteTicket,
  RenewRemoteSessionRequest,
} from '@netschool/contracts';
import {
  type Action,
  type AuthorizedDesktopRequest,
  type CloseReason,
  CONTROL_LEASE_MS,
  LESSONLESS_SESSION_MAX_MS,
  type RemoteMode,
  type RemoteSessionStatus,
  remoteAction,
  type UpstreamDeviceRef,
} from '@netschool/domain';
import { and, asc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { Access, type AuditTarget } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { Idempotency } from '../../common/idempotency.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import {
  controlLeases,
  deviceCapabilities,
  devices,
  lessonDevices,
  lessons,
  meshBindings,
  remoteSessions,
  sites,
} from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { DEVICE_MANAGEMENT, type DeviceManagementFactory, requirePort, upstream } from '../devices/mesh.ts';
import { EventLog, Outbox } from '../events/event-log.ts';
import { closeRemoteSessions } from './closing.ts';
import { type GatewayEndReason, RemoteGateway } from './remote-gateway.ts';

type SessionRow = typeof remoteSessions.$inferSelect;
type LessonRow = typeof lessons.$inferSelect;
type LeaseRow = typeof controlLeases.$inferSelect;

// Egasi yo'q (darssiz sessiya) — ownerUserId berilmaydi: authorize faqat admin'ga ruxsat beradi.
const lessonTarget = (
  l: Pick<LessonRow, 'organizationId' | 'siteId'> & { roomId: string | null; teacherUserId: string | null },
) => ({
  organizationId: l.organizationId,
  siteId: l.siteId,
  // Xonasiz qurilma sessiyasida roomId yo'q: faqat school_admin o'tadi.
  ...(l.roomId ? { roomId: l.roomId } : {}),
  ...(l.teacherUserId ? { ownerUserId: l.teacherUserId } : {}),
});

function toRemoteSession(s: SessionRow, lease: LeaseRow | null): RemoteSession {
  return {
    id: s.id,
    lessonId: s.lessonId,
    deviceId: s.deviceId,
    actorUserId: s.actorUserId,
    mode: s.mode as RemoteMode,
    status: s.status as RemoteSessionStatus,
    openedAt: s.openedAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    closedAt: s.closedAt?.toISOString() ?? null,
    closeReason: (s.closeReason as CloseReason | null) ?? null,
    lease: lease ? { fencing: String(lease.fencing), expiresAt: lease.expiresAt.toISOString() } : null,
  };
}

// Qurilmaning control lease'i: bo'sh yoki muddati o'tgan bo'lsa shu sessiyaga o'tadi (har safar yangi fencing),
// aks holda null. Parallel olishda PK (device_id) to'qnashuvi commit'gacha kutadi va qayta tekshiriladi.
export async function takeControlLease(
  tx: Db,
  lease: { deviceId: string; organizationId: string; sessionId: string; at: Date },
): Promise<{ fencing: number; expiresAt: Date } | null> {
  const [row] = await tx
    .insert(controlLeases)
    .values({
      deviceId: lease.deviceId,
      organizationId: lease.organizationId,
      sessionId: lease.sessionId,
      fencing: sql`nextval('control_fencing_seq')`,
      acquiredAt: lease.at,
      expiresAt: new Date(lease.at.getTime() + CONTROL_LEASE_MS),
    })
    .onConflictDoUpdate({
      target: controlLeases.deviceId,
      set: {
        sessionId: sql`excluded.session_id`,
        fencing: sql`excluded.fencing`,
        acquiredAt: sql`excluded.acquired_at`,
        expiresAt: sql`excluded.expires_at`,
      },
      setWhere: lte(controlLeases.expiresAt, lease.at),
    })
    .returning({ fencing: controlLeases.fencing, expiresAt: controlLeases.expiresAt });
  return row ?? null;
}

@Injectable()
export class RemoteSessionsService {
  readonly #log = new Logger('RemoteSessions');
  // Jarayon ichida sessiya bir marta aktivlashadi; takroriy so'rov (shu kalit) o'sha va'dani kutadi.
  readonly #activating = new Map<string, Promise<void>>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(DEVICE_MANAGEMENT) private readonly factory: DeviceManagementFactory | null,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Idempotency) private readonly idempotency: Idempotency,
    @Inject(EventLog) private readonly events: EventLog,
    @Inject(Outbox) private readonly outbox: Outbox,
    @Inject(RemoteGateway) private readonly gateway: RemoteGateway,
  ) {
    gateway.onSessionEnded((sessionId, reason) => void this.#closeEnded(sessionId, reason));
    outbox.onSessionsClosed((sessionIds) => void this.#dropClosed(sessionIds));
  }

  // Darvoza tartibi: ruxsat → a'zolik (403) → MeshCentral sozlanganligi → capability → agent online → lease.
  // MeshCentral chaqiruvlari tranzaksiyadan tashqarida: tranzaksiya faqat qatorlarni yozadi.
  async open(ctx: RequestContext, lessonId: string, input: OpenRemoteSessionRequest, key: string) {
    const actor = this.access.actor(ctx);
    const action = remoteAction(input.mode);
    const [lesson] = isUuid(lessonId)
      ? await this.db
          .select()
          .from(lessons)
          .where(and(eq(lessons.id, lessonId), eq(lessons.organizationId, actor.organizationId)))
      : [];
    if (!lesson) return this.access.deny(ctx, action, { targetType: 'lesson', targetId: lessonId });
    await this.access.require(ctx, action, lessonTarget(lesson), { targetType: 'lesson', targetId: lesson.id });
    return this.#launch(ctx, {
      scope: `POST /lessons/${lesson.id}/remote-sessions`,
      key,
      input,
      target: { organizationId: lesson.organizationId, siteId: lesson.siteId, roomId: lesson.roomId },
      lessonId: lesson.id,
      deviceId: input.deviceId,
      precheck: async () => {
        if (lesson.status !== 'active') throw new ApiError('conflict', 'Lesson has ended');
        if (!(await this.#isMember(this.db, lesson.id, input.deviceId))) {
          return this.access.deny(ctx, action, { targetType: 'device', targetId: input.deviceId }, lesson.siteId);
        }
      },
      recheck: async (tx) => {
        const [live] = await tx
          .select({ status: lessons.status })
          .from(lessons)
          .where(eq(lessons.id, lesson.id))
          .for('share');
        if (live?.status !== 'active') throw new ApiError('conflict', 'Lesson has ended');
        // A'zolik qatori commit'gacha qulflangan: qurilma chiqishi shu sessiyani ko'rib yopadi.
        if (!(await this.#isMember(tx, lesson.id, input.deviceId, true))) {
          throw new ApiError('conflict', 'Device has left the lesson');
        }
      },
    });
  }

  // Darssiz sessiya (admin): qurilma xonaga biriktirilgan bo'lishi shart emas; darvozalar `open` bilan bir xil (#launch).
  async openForDevice(ctx: RequestContext, deviceId: string, input: OpenDeviceRemoteSessionRequest, key: string) {
    const actor = this.access.actor(ctx);
    const action = remoteAction(input.mode);
    const on: AuditTarget = { targetType: 'device', targetId: deviceId };
    const [device] = isUuid(deviceId)
      ? await this.db
          .select()
          .from(devices)
          .where(
            and(eq(devices.id, deviceId), eq(devices.organizationId, actor.organizationId), isNull(devices.retiredAt)),
          )
      : [];
    if (!device) return this.access.deny(ctx, action, on);
    // ownerUserId yo'q: teacher o'z darsi xonasida ham rad etiladi.
    const target = { organizationId: device.organizationId, siteId: device.siteId };
    await this.access.require(ctx, action, device.roomId ? { ...target, roomId: device.roomId } : target, on);
    return this.#launch(ctx, {
      scope: `POST /devices/${device.id}/remote-sessions`,
      key,
      input,
      target: { ...target, roomId: device.roomId },
      lessonId: null,
      deviceId: device.id,
      // Xona o'qilgandan keyin ko'chirilgan/retire bo'lgan qurilmada sessiya noto'g'ri xonaga yozilmaydi.
      recheck: async (tx) => {
        const [live] = await tx
          .select({ roomId: devices.roomId, retiredAt: devices.retiredAt })
          .from(devices)
          .where(eq(devices.id, device.id))
          .for('share');
        if (!live || live.retiredAt || live.roomId !== device.roomId) {
          throw new ApiError('conflict', 'Device has left the room');
        }
      },
    });
  }

  // Umumiy darvozalar: takroriy so'rov → MeshCentral/capability/agent online → bitta tranzaksiyada qayta tekshiruv,
  // sessiya va lease → aktivlashtirish. MeshCentral chaqiruvlari tranzaksiyadan tashqarida.
  async #launch(
    ctx: RequestContext,
    p: {
      scope: string;
      key: string;
      input: { mode: RemoteMode };
      target: { organizationId: string; siteId: string; roomId: string | null };
      lessonId: string | null;
      deviceId: string;
      precheck?: () => Promise<void>;
      recheck?: (tx: Db) => Promise<void>;
    },
  ) {
    const { input, target, deviceId } = p;
    const actor = this.access.actor(ctx);
    // Takroriy so'rov darvozadan oldin: sessiyaning joriy holati (ticket saqlanmaydi, javobda ham yo'q).
    const stored = await this.idempotency.replay<RemoteSession>(ctx, p.scope, p.key, input);
    if (stored) return { status: stored.status, body: await this.#settled(stored.body.id) };

    await p.precheck?.();
    const device = await this.#reachableDevice(target.siteId, deviceId);

    // Faqat shu so'rov yaratgan sessiyani aktivlashtiradi (parallel bir xil kalit saqlangan javobni oladi).
    const fresh: { session?: SessionRow } = {};
    const result = await this.idempotency.run(ctx, p.scope, p.key, input, 201, async (tx) => {
      await p.recheck?.(tx);
      // Bog'lanish tranzaksiyadan oldin o'qilgan: commit'gacha qulflab qayta tekshiriladi. Oraliqda unbind bo'lsa
      // sessiya bog'lanmagan node'da ochilmaydi; keyin kelgan unbind esa shu sessiyani ko'rib yopadi.
      if (!(await this.#stillBound(tx, deviceId, device))) {
        throw new ApiError('capability_unavailable', 'Device is not bound to MeshCentral');
      }
      const at = new Date(this.now());
      const [session] = await tx
        .insert(remoteSessions)
        .values({
          ...target,
          lessonId: p.lessonId,
          deviceId,
          actorUserId: actor.userId,
          mode: input.mode,
          status: 'opening',
          openedAt: at,
          expiresAt: new Date(at.getTime() + CONTROL_LEASE_MS),
        })
        .returning();
      if (!session) throw new Error('remote session insert failed');
      if (input.mode === 'control') {
        const lease = await takeControlLease(tx, {
          deviceId: session.deviceId,
          organizationId: target.organizationId,
          sessionId: session.id,
          at,
        });
        // Rollback: sessiya ham, idempotency kaliti ham yozilmaydi; MeshCentral'ga murojaat yo'q.
        if (!lease) throw new ApiError('control_busy');
      }
      fresh.session = session;
      return this.view(tx, session.id);
    });
    if (!fresh.session) return { status: result.status, body: await this.#settled(result.body.id) };
    await this.#activation(fresh.session, device, ctx.correlationId);
    return { status: result.status, body: await this.view(this.db, fresh.session.id) };
  }

  async issueTicket(ctx: RequestContext, sessionId: string): Promise<RemoteTicket> {
    const { session, teacherUserId } = await this.#find(ctx, sessionId, 'remote.view');
    const action = remoteAction(session.mode as RemoteMode);
    const on: AuditTarget = { targetType: 'remote_session', targetId: session.id };
    // Ticket faqat sessiya egasiga: admin ham boshqaning sessiyasiga kira olmaydi.
    if (session.actorUserId !== this.access.actor(ctx).userId) return this.access.deny(ctx, action, on, session.siteId);
    await this.access.require(ctx, action, lessonTarget({ ...session, teacherUserId }), on);
    if (session.status !== 'active' || session.expiresAt.getTime() <= this.now() || !this.gateway.isOpen(session.id)) {
      throw new ApiError('conflict', 'Remote session is not open');
    }
    const { url, expiresAt } = this.gateway.issueTicket(session.id);
    return { url, expiresAt: new Date(expiresAt).toISOString() };
  }

  // Faqat egasi; sessiya va (control) lease birga uzayadi yoki hech biri. Eskirgan fencing, muddati o'tgan yoki
  // yopilgan sessiya — 409: eski controller hech narsani uzaytira olmaydi.
  async renew(ctx: RequestContext, sessionId: string, input: RenewRemoteSessionRequest): Promise<RemoteSession> {
    const { session, teacherUserId } = await this.#find(ctx, sessionId, 'remote.view');
    const action = remoteAction(session.mode as RemoteMode);
    const on: AuditTarget = { targetType: 'remote_session', targetId: session.id };
    if (session.actorUserId !== this.access.actor(ctx).userId) return this.access.deny(ctx, action, on, session.siteId);
    await this.access.require(ctx, action, lessonTarget({ ...session, teacherUserId }), on);
    const fencing = input.fencing;
    if (session.mode === 'control' && fencing === undefined) throw new ApiError('validation_failed');
    // Gateway'da yo'q sessiya uzaymaydi: DB'da yopilmay qolgan bo'lsa ham muddati tugab sweep yopadi.
    if (!this.gateway.isOpen(session.id)) throw new ApiError('conflict', 'Remote session is not open');
    // Yangilanmasa sweep `lease_expired` bilan yopadi: yangi close sababi (va migratsiya) kerak emas.
    if (session.lessonId === null && this.now() - session.openedAt.getTime() >= LESSONLESS_SESSION_MAX_MS) {
      throw new ApiError('conflict', 'Remote session reached its time limit');
    }
    return this.db.transaction(async (tx) => {
      const at = new Date(this.now());
      const until = new Date(at.getTime() + CONTROL_LEASE_MS);
      const renewed = await tx
        .update(remoteSessions)
        .set({ expiresAt: until })
        .where(
          and(eq(remoteSessions.id, session.id), eq(remoteSessions.status, 'active'), gt(remoteSessions.expiresAt, at)),
        )
        .returning({ id: remoteSessions.id });
      if (renewed.length !== 1) throw new ApiError('conflict', 'Remote session is not open');
      if (session.mode === 'control') {
        // numeric bilan solishtiriladi: 19 xonali, bigint'dan katta qiymat ham xatosiz mos kelmaydi.
        const lease = await tx
          .update(controlLeases)
          .set({ expiresAt: until })
          .where(
            and(
              eq(controlLeases.deviceId, session.deviceId),
              eq(controlLeases.sessionId, session.id),
              sql`${controlLeases.fencing} = ${fencing}::numeric`,
              gt(controlLeases.expiresAt, at),
            ),
          )
          .returning({ deviceId: controlLeases.deviceId });
        // Throw tranzaksiyani qaytaradi: sessiya muddati ham uzaymaydi.
        if (lease.length !== 1) throw new ApiError('conflict', 'Control lease is not held');
      }
      return this.view(tx, session.id);
    });
  }

  // Egasi (`teacher`) yoki remote.manage (`admin`). Allaqachon yopilgan sessiya o'zgarmaydi.
  async close(ctx: RequestContext, sessionId: string): Promise<void> {
    const { session, teacherUserId } = await this.#find(ctx, sessionId, 'remote.manage');
    const actor = this.access.actor(ctx);
    const own = session.actorUserId === actor.userId;
    const action: Action = own ? remoteAction(session.mode as RemoteMode) : 'remote.manage';
    await this.access.require(ctx, action, lessonTarget({ ...session, teacherUserId }), {
      targetType: 'remote_session',
      targetId: session.id,
    });
    const closed = await this.db.transaction((tx) =>
      closeRemoteSessions(
        tx,
        { sessionId: session.id },
        own ? 'teacher' : 'admin',
        new Date(this.now()),
        actor.userId,
        ctx.correlationId,
        this.#closeDeps(),
      ),
    );
    if (closed.length > 0) this.outbox.kick();
  }

  async get(ctx: RequestContext, sessionId: string): Promise<RemoteSession> {
    const { session, teacherUserId } = await this.#find(ctx, sessionId, 'remote.manage');
    const own = session.actorUserId === this.access.actor(ctx).userId;
    const action: Action = own ? remoteAction(session.mode as RemoteMode) : 'remote.manage';
    await this.access.require(ctx, action, lessonTarget({ ...session, teacherUserId }), {
      targetType: 'remote_session',
      targetId: session.id,
    });
    return this.view(this.db, session.id);
  }

  async view(db: Db, sessionId: string): Promise<RemoteSession> {
    const [row] = await db
      .select({ session: remoteSessions, lease: controlLeases })
      .from(remoteSessions)
      .leftJoin(controlLeases, eq(controlLeases.sessionId, remoteSessions.id))
      .where(eq(remoteSessions.id, sessionId));
    if (!row) throw new Error('remote session missing');
    return toRemoteSession(row.session, row.lease);
  }

  // Dars ochiq (yopilmagan) sessiyalari, ochilgan vaqt bo'yicha: events snapshot'i uchun, bitta so'rovda.
  async openOfLesson(db: Db, lessonId: string): Promise<RemoteSession[]> {
    const rows = await db
      .select({ session: remoteSessions, lease: controlLeases })
      .from(remoteSessions)
      .leftJoin(controlLeases, eq(controlLeases.sessionId, remoteSessions.id))
      .where(and(eq(remoteSessions.lessonId, lessonId), ne(remoteSessions.status, 'closed')))
      .orderBy(asc(remoteSessions.openedAt), asc(remoteSessions.id));
    return rows.map((r) => toRemoteSession(r.session, r.lease));
  }

  // Topilmagan yoki begona sessiya — bir xil audit qilingan 403.
  async #find(ctx: RequestContext, sessionId: string, action: Action) {
    const actor = this.access.actor(ctx);
    const [row] = isUuid(sessionId)
      ? await this.db
          .select({ session: remoteSessions, teacherUserId: lessons.teacherUserId })
          .from(remoteSessions)
          .leftJoin(lessons, eq(lessons.id, remoteSessions.lessonId))
          .where(and(eq(remoteSessions.id, sessionId), eq(remoteSessions.organizationId, actor.organizationId)))
      : [];
    return row ?? this.access.deny(ctx, action, { targetType: 'remote_session', targetId: sessionId });
  }

  // Darsning faol a'zosi va retire qilinmagan qurilma.
  async #isMember(db: Db, lessonId: string, deviceId: string, lock = false): Promise<boolean> {
    const query = db
      .select({ deviceId: lessonDevices.deviceId })
      .from(lessonDevices)
      .innerJoin(devices, eq(devices.id, lessonDevices.deviceId))
      .where(
        and(
          eq(lessonDevices.lessonId, lessonId),
          eq(lessonDevices.deviceId, deviceId),
          isNull(lessonDevices.releasedAt),
          isNull(devices.retiredAt),
        ),
      );
    const rows = lock ? await query.for('share', { of: lessonDevices }) : await query;
    return rows.length > 0;
  }

  async #stillBound(tx: Db, deviceId: string, ref: UpstreamDeviceRef): Promise<boolean> {
    const rows = await tx
      .select({ deviceId: meshBindings.deviceId })
      .from(meshBindings)
      .where(
        and(
          eq(meshBindings.deviceId, deviceId),
          eq(meshBindings.meshInstanceId, ref.meshInstanceId),
          eq(meshBindings.meshDomainId, ref.meshDomainId),
          eq(meshBindings.meshNodeId, ref.meshNodeId),
        ),
      )
      .for('share');
    return rows.length > 0;
  }

  // MeshCentral sozlangan, qurilma bog'langan, Companion rad etmagan va agent online — aks holda xato.
  async #reachableDevice(siteId: string, deviceId: string): Promise<UpstreamDeviceRef> {
    if (!this.gateway.enabled) throw new ApiError('capability_unavailable', 'Remote desktop is not configured');
    const [site] = await this.db.select().from(sites).where(eq(sites.id, siteId));
    if (!site) throw new Error('device site missing');
    const { port, scope } = requirePort(this.factory, this.config.meshInstanceId, site);
    const [binding] = await this.db
      .select()
      .from(meshBindings)
      .where(
        and(
          eq(meshBindings.deviceId, deviceId),
          eq(meshBindings.meshInstanceId, scope.meshInstanceId),
          eq(meshBindings.meshDomainId, scope.meshDomainId),
        ),
      );
    if (!binding) throw new ApiError('capability_unavailable', 'Device is not bound to MeshCentral');
    const [caps] = await this.db
      .select({ report: deviceCapabilities.report })
      .from(deviceCapabilities)
      .where(eq(deviceCapabilities.deviceId, deviceId));
    // Kalit yo'q — manba MeshAgent, ruxsat; Companion holatni bildirgan bo'lsa u available bo'lishi shart.
    const remoteDesktop = (caps?.report as CapabilityReport | undefined)?.capabilities['remote.desktop'];
    if (remoteDesktop && remoteDesktop.state !== 'available') {
      throw new ApiError('capability_unavailable', 'Remote desktop is unavailable on this device');
    }
    const ref = {
      meshInstanceId: binding.meshInstanceId,
      meshDomainId: binding.meshDomainId,
      meshNodeId: binding.meshNodeId,
    };
    const snapshots = await upstream(() => port.listDevices(site.id));
    const online = snapshots.some(
      (s) => s.agentOnline && s.upstream.meshNodeId === ref.meshNodeId && s.upstream.meshDomainId === ref.meshDomainId,
    );
    if (!online) throw new ApiError('device_offline');
    return ref;
  }

  // Boshqa so'rov aktivlashtirayotgan bo'lsa shuni kutadi; natija — sessiyaning joriy holati.
  async #settled(sessionId: string): Promise<RemoteSession> {
    await this.#activating.get(sessionId)?.catch(() => {});
    return this.view(this.db, sessionId);
  }

  #activation(session: SessionRow, device: UpstreamDeviceRef, correlationId: string): Promise<void> {
    const activating = this.#activate(session, device, correlationId).finally(() =>
      this.#activating.delete(session.id),
    );
    this.#activating.set(session.id, activating);
    return activating;
  }

  // Commit'dan keyin: upstream principal → opening→active. Oraliqda yopilgan bo'lsa principal darhol yopiladi.
  async #activate(session: SessionRow, device: UpstreamDeviceRef, correlationId: string): Promise<void> {
    const request: AuthorizedDesktopRequest = {
      sessionId: session.id,
      actorId: session.actorUserId,
      device,
      mode: session.mode as RemoteMode,
    };
    try {
      await upstream(() => this.gateway.open(request));
    } catch (err) {
      // Lease bo'shaydi va sessiya yopiladi; yarim yaratilgan principal'ni broker o'zi qaytaradi.
      await this.db.transaction((tx) =>
        closeRemoteSessions(
          tx,
          { sessionId: session.id },
          'upstream_failed',
          new Date(this.now()),
          null,
          correlationId,
          this.#closeDeps(),
        ),
      );
      this.outbox.kick();
      throw err;
    }
    let activated: boolean;
    try {
      activated = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .update(remoteSessions)
          .set({ status: 'active' })
          .where(and(eq(remoteSessions.id, session.id), eq(remoteSessions.status, 'opening')))
          .returning();
        if (!row) return false;
        // Xonasiz sessiya xona voqeasini yozmaydi (events.room_id NOT NULL).
        if (row.roomId) {
          await this.events.append(tx, {
            organizationId: row.organizationId,
            siteId: row.siteId,
            roomId: row.roomId,
            lessonId: row.lessonId,
            type: 'remote_session.opened',
            data: { sessionId: row.id, deviceId: row.deviceId, mode: row.mode },
          });
          await this.outbox.enqueue(tx, row.organizationId, 'notify.rooms', { roomIds: [row.roomId] });
        }
        await this.audit.write(
          tx,
          {
            organizationId: row.organizationId,
            siteId: row.siteId,
            actorUserId: row.actorUserId,
            action: 'remote_session.open',
            targetType: 'remote_session',
            targetId: row.id,
            result: 'succeeded',
            details: { mode: row.mode, deviceId: row.deviceId },
          },
          correlationId,
        );
        return true;
      });
    } catch (err) {
      // DB'da faol bo'lmagan sessiyaning principal'i tirik qolmaydi (qatorni muddat sweep'i yopadi).
      await this.#revoke(session.id);
      throw err;
    }
    if (!activated) await this.#revoke(session.id);
  }

  // Xato faqat logga: sessiya yopilishi (`remote.revoke` outbox) revoke'ni qayta uriniladi.
  async #revoke(sessionId: string): Promise<void> {
    try {
      await this.gateway.close(sessionId);
    } catch {
      this.#log.warn(`Revoking remote session ${sessionId} failed; it will be retried`);
    }
  }

  // Gateway o'zi yopgan sessiya (`superseded`, attach xatosi — `upstream_failed`): lease bo'shaydi, ticket va renew 409.
  // Xato faqat logga: renew gateway'ni tekshiradi, sessiya muddati tugab yopiladi.
  async #closeEnded(sessionId: string, reason: GatewayEndReason): Promise<void> {
    try {
      const closed = await this.db.transaction((tx) =>
        closeRemoteSessions(tx, { sessionId }, reason, new Date(this.now()), null, null, this.#closeDeps()),
      );
      if (closed.length > 0) this.outbox.kick();
    } catch (err) {
      this.#log.error(
        `Closing remote session ${sessionId} (${reason}) failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Commit bo'lgan yopilishlar: gateway soketlari outbox tick'ini kutmaydi (osilgan revoke ularni ushlamaydi).
  // DB'da hali yopilmagan id (boshqa so'rovning tranzaksiyasi commit bo'lmagan) navbatga qaytadi.
  async #dropClosed(sessionIds: string[]): Promise<void> {
    try {
      const rows = await this.db
        .select({ id: remoteSessions.id })
        .from(remoteSessions)
        .where(and(inArray(remoteSessions.id, sessionIds), eq(remoteSessions.status, 'closed')));
      const closed = new Set(rows.map((r) => r.id));
      for (const id of closed) this.gateway.drop(id);
      const pending = sessionIds.filter((id) => !closed.has(id));
      if (pending.length > 0) this.outbox.sessionsClosed(pending);
    } catch (err) {
      // Soketlar baribir outbox `remote.revoke`da yopiladi.
      this.#log.warn(`Dropping closed remote sessions failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  #closeDeps() {
    return { events: this.events, outbox: this.outbox, audit: this.audit };
  }
}
