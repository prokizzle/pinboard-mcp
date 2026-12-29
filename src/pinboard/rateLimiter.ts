export const MIN_INTERVAL_MS = 3000;
export const POSTS_ALL_INTERVAL_MS = 300000;
export const POSTS_ALL = "posts/all";

export interface RateLimiterOptions {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  minIntervalMs?: number;
  postsAllIntervalMs?: number;
}

/**
 * Serializes Pinboard calls so they run in submission order, with at least
 * `minIntervalMs` between any two calls and `postsAllIntervalMs` between
 * `posts/all` calls.
 */
export class RateLimiter {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly minIntervalMs: number;
  private readonly postsAllIntervalMs: number;
  private tail: Promise<unknown> = Promise.resolve();
  private lastCallAt: number | null = null;
  private lastPostsAllAt: number | null = null;

  constructor(opts: RateLimiterOptions) {
    this.now = opts.now;
    this.sleep = opts.sleep;
    this.minIntervalMs = opts.minIntervalMs ?? MIN_INTERVAL_MS;
    this.postsAllIntervalMs = opts.postsAllIntervalMs ?? POSTS_ALL_INTERVAL_MS;
  }

  msUntilAllowed(method: string): number {
    const now = this.now();
    const sinceAny = this.lastCallAt === null ? 0 : this.lastCallAt + this.minIntervalMs - now;
    const sinceAll =
      method === POSTS_ALL && this.lastPostsAllAt !== null ? this.lastPostsAllAt + this.postsAllIntervalMs - now : 0;
    return Math.max(0, sinceAny, sinceAll);
  }

  schedule<T>(method: string, fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const wait = this.msUntilAllowed(method);
      if (wait > 0) await this.sleep(wait);
      const startedAt = this.now();
      this.lastCallAt = startedAt;
      if (method === POSTS_ALL) this.lastPostsAllAt = startedAt;
      return fn();
    };
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => undefined);
    return result;
  }
}
