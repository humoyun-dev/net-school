import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { meshBindings, sites } from '../../db/schema.ts';
import { DEVICE_MANAGEMENT, type DeviceManagementFactory, requirePort } from './mesh.ts';

const REFRESH_MS = 30_000;
// Shuncha vaqt yangilanmagan ro'yxatga ishonilmaydi (MeshCentral javob bermayapti).
const STALE_MS = 90_000;

interface Site {
  nodes: Map<string, boolean>;
  loadedAt: number;
  askedAt: number;
}

// Helper'lar har necha soniyada so'raydi: MeshAgent holati site bo'yicha keshlanadi va fonda yangilanadi, shuning
// uchun lock-state MeshCentral'ni hech qachon kutmaydi.
@Injectable()
export class AgentStatus {
  readonly #sites = new Map<string, Site>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(DEVICE_MANAGEMENT) private readonly factory: DeviceManagementFactory | null,
  ) {}

  // null — hub aniq bilmaydi (bog'lanmagan, MeshCentral yo'q yoki javob bermayapti).
  async online(deviceId: string): Promise<boolean | null> {
    if (!this.factory) return null;
    const [binding] = await this.db.select().from(meshBindings).where(eq(meshBindings.deviceId, deviceId));
    if (!binding) return null;
    let site = this.#sites.get(binding.siteId);
    if (!site) {
      site = { nodes: new Map(), loadedAt: Number.NEGATIVE_INFINITY, askedAt: Number.NEGATIVE_INFINITY };
      this.#sites.set(binding.siteId, site);
    }
    const now = this.now();
    if (now - site.askedAt >= REFRESH_MS) {
      site.askedAt = now;
      void this.#refresh(binding.siteId, site);
    }
    return now - site.loadedAt < STALE_MS ? (site.nodes.get(binding.meshNodeId) ?? null) : null;
  }

  async #refresh(siteId: string, entry: Site): Promise<void> {
    try {
      const [site] = await this.db.select().from(sites).where(eq(sites.id, siteId));
      if (!site) return;
      const { port } = requirePort(this.factory, this.config.meshInstanceId, site);
      const snapshots = await port.listDevices(site.id);
      entry.nodes = new Map(snapshots.map((s) => [s.upstream.meshNodeId, s.agentOnline]));
      entry.loadedAt = this.now();
    } catch {
      // Eski ro'yxat STALE_MS'dan keyin "noma'lum" bo'ladi.
    }
  }
}
