import { MeshControlClient } from '@netschool/meshcentral-adapter';
import { vi } from 'vitest';

export interface MeshRequest {
  action: string;
  payload: Record<string, unknown>;
}

export interface MeshSpy {
  requests: MeshRequest[];
  restore(): void;
}

// Hub va harness'ning MeshCentral'ga yuborgan so'rovlari (asl metod o'zgarishsiz chaqiriladi).
export function spyOnMesh(): MeshSpy {
  const requests: MeshRequest[] = [];
  const original = MeshControlClient.prototype.request;
  const spy = vi.spyOn(MeshControlClient.prototype, 'request').mockImplementation(function (
    this: MeshControlClient,
    ...args: Parameters<typeof original>
  ) {
    requests.push({ action: args[0], payload: (args[1] ?? {}) as Record<string, unknown> });
    return original.apply(this, args) as Promise<never>;
  });
  return { requests, restore: () => spy.mockRestore() };
}
