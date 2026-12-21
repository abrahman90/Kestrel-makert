import crypto from 'node:crypto';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Lightweight bounded LRU + TTL cache (replaces Redis for single-instance $0-$5 deploys).
 */
export class MemoryLruCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  constructor(maxEntries = 200, defaultTtlMs = 30_000) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Promote to MRU
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs = this.defaultTtlMs): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  deletePrefix(prefix: string): void {
    for (const k of this.store.keys()) {
      if (k.startsWith(prefix)) this.store.delete(k);
    }
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }
}

interface WsTicketRecord {
  userId: string;
  email: string;
  role: string;
  expiresAt: number;
}

/**
 * Single-use WebSocket handshake ticket store (TTL = 60s).
 */
export class WsTicketStore {
  private readonly tickets = new Map<string, WsTicketRecord>();
  private readonly ttlMs: number;

  constructor(ttlSeconds = 60) {
    this.ttlMs = ttlSeconds * 1000;
  }

  issue(user: { userId: string; email: string; role: string }): {
    ticket: string;
    expiresInSeconds: number;
  } {
    this.prune();
    const ticket = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(ticket, {
      ...user,
      expiresAt: Date.now() + this.ttlMs,
    });
    return { ticket, expiresInSeconds: Math.round(this.ttlMs / 1000) };
  }

  consume(ticket: string): { userId: string; email: string; role: string } | null {
    const rec = this.tickets.get(ticket);
    if (!rec) return null;
    this.tickets.delete(ticket);
    if (Date.now() > rec.expiresAt) return null;
    return { userId: rec.userId, email: rec.email, role: rec.role };
  }

  private prune(): void {
    const now = Date.now();
    for (const [k, v] of this.tickets.entries()) {
      if (now > v.expiresAt) this.tickets.delete(k);
    }
  }
}

/**
 * Sliding-window in-memory rate limiter (zero Redis dependency).
 */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  check(key: string, maxRequests: number, windowMs: number): { allowed: boolean; remaining: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = this.hits.get(key) ?? [];
    const recent = prev.filter((t) => t > cutoff);
    if (recent.length >= maxRequests) {
      this.hits.set(key, recent);
      return { allowed: false, remaining: 0 };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, remaining: Math.max(0, maxRequests - recent.length) };
  }
}

export const wsTicketStore = new WsTicketStore(60);
export const globalRateLimiter = new SlidingWindowLimiter();
