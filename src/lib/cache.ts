interface Entry<V> {
  value: V;
  expires: number;
}

/** Small in-memory TTL cache with LRU-style eviction (Map preserves insertion order). */
export class TTLCache<V> {
  readonly #map = new Map<string, Entry<V>>();
  readonly #max: number;
  readonly #ttl: number;

  constructor(opts: { max?: number; ttlMs: number }) {
    this.#max = opts.max ?? 500;
    this.#ttl = opts.ttlMs;
  }

  get(key: string): V | undefined {
    const hit = this.#map.get(key);
    if (!hit) return undefined;
    if (hit.expires <= Date.now()) {
      this.#map.delete(key);
      return undefined;
    }
    this.#map.delete(key);
    this.#map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V, ttlMs = this.#ttl): void {
    this.#map.delete(key);
    this.#map.set(key, { value, expires: Date.now() + ttlMs });
    while (this.#map.size > this.#max) {
      const oldest = this.#map.keys().next().value;
      if (oldest === undefined) break;
      this.#map.delete(oldest);
    }
  }

  /** Return the cached value or compute it once; concurrent callers share one promise. */
  readonly #inflight = new Map<string, Promise<V>>();
  async wrap(key: string, fn: () => Promise<V>, ttlMs?: number): Promise<V> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const running = this.#inflight.get(key);
    if (running) return running;
    const p = fn()
      .then((v) => {
        this.set(key, v, ttlMs);
        return v;
      })
      .finally(() => this.#inflight.delete(key));
    this.#inflight.set(key, p);
    return p;
  }

  get size(): number {
    return this.#map.size;
  }
}
