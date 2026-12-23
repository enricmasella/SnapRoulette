const WINDOW_MS = 60_000;
const IPV4_MAPPED_PREFIX = "::ffff:";

const RATE_LIMITS = {
  create_room: 10,
  join_room: 30,
  upload_item: 120,
  finish_pool: 60,
  connect: 50,
  // Por conexión, no por IP: un grupo entero suele jugar desde la misma wifi.
  action: 400,
} as const;

export type RateLimitAction = keyof typeof RATE_LIMITS;

export function normalizeIp(address: string): string {
  return address.startsWith(IPV4_MAPPED_PREFIX)
    ? address.slice(IPV4_MAPPED_PREFIX.length)
    : address;
}

export class SlidingWindowRateLimiter {
  private readonly requestsByKey = new Map<string, number[]>();
  private lastPrune = 0;

  allow(action: RateLimitAction, address: string): boolean {
    const key = `${action}:${normalizeIp(address)}`;
    const now = Date.now();
    const cutoff = now - WINDOW_MS;
    this.prune(now, cutoff);
    const recentRequests = (this.requestsByKey.get(key) ?? []).filter(
      (timestamp) => timestamp > cutoff,
    );

    if (recentRequests.length >= RATE_LIMITS[action]) {
      this.requestsByKey.set(key, recentRequests);
      return false;
    }

    recentRequests.push(now);
    this.requestsByKey.set(key, recentRequests);
    return true;
  }

  /** Una vez por ventana, olvida las IP inactivas: si no, el mapa crece sin fin. */
  private prune(now: number, cutoff: number): void {
    if (now - this.lastPrune < WINDOW_MS) return;
    this.lastPrune = now;
    for (const [key, timestamps] of this.requestsByKey) {
      if ((timestamps.at(-1) ?? 0) <= cutoff) this.requestsByKey.delete(key);
    }
  }
}

export const rateLimiter = new SlidingWindowRateLimiter();
