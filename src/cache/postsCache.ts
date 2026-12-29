import type { PinboardClient } from "../pinboard/client.js";
import { PinboardError } from "../pinboard/http.js";
import { MIN_INTERVAL_MS, POSTS_ALL, POSTS_ALL_INTERVAL_MS, type RateLimiter } from "../pinboard/rateLimiter.js";
import type { Bookmark } from "../pinboard/types.js";
import { CACHE_VERSION, type CacheFile, readCacheFile, writeCacheFile } from "./diskStore.js";

const CHECK_INTERVAL_MS = 60000;
/** A remote update this close to our own last write is taken to be that write. */
const LOCAL_WRITE_SLACK_MS = 5000;

export interface CacheView {
  posts: Bookmark[];
  fetchedAt: string;
  stale: boolean;
  retryAfterSeconds?: number;
}

export interface PostsCacheOptions {
  client: PinboardClient;
  limiter: RateLimiter;
  now: () => number;
  dir: string | null;
  username: string;
}

interface State {
  posts: Bookmark[];
  updateTime: string;
  fetchedAt: number;
}

export class PostsCache {
  private readonly opts: PostsCacheOptions;
  private state: State | null = null;
  private loadedFromDisk = false;
  private lastCheckAt: number | null = null;
  private remoteUpdateTime: string | null = null;
  private localWriteAt: number | null = null;
  private inflight: Promise<CacheView> | null = null;
  private writes: Promise<void> = Promise.resolve();

  constructor(opts: PostsCacheOptions) {
    this.opts = opts;
  }

  get(): Promise<CacheView> {
    if (!this.inflight) {
      this.inflight = this.refresh().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  /** Patches the cached posts after a write so later reads see it at once. */
  applyLocal(update: (posts: Bookmark[]) => Bookmark[]): void {
    if (!this.state) return;
    this.state = { ...this.state, posts: update(this.state.posts) };
    this.localWriteAt = this.opts.now();
    this.persist();
  }

  /** Resolves when pending disk writes finish. */
  flush(): Promise<void> {
    return this.writes;
  }

  private async refresh(): Promise<CacheView> {
    await this.loadDisk();
    const now = this.opts.now();
    if (this.state && this.lastCheckAt !== null && now - this.lastCheckAt < CHECK_INTERVAL_MS) {
      if (!this.hasRemoteChanges(this.state)) return this.view(this.state);
      const wait = this.windowWaitMs();
      // Known remote changes and an open window: download now rather than report old posts as fresh.
      if (wait > 0 || this.remoteUpdateTime === null) return this.view(this.state, wait);
      return this.view(await this.fetchAll(this.remoteUpdateTime));
    }
    this.remoteUpdateTime = await this.opts.client.updateTime();
    this.lastCheckAt = this.opts.now();
    if (this.state && !this.hasRemoteChanges(this.state)) {
      this.state = { ...this.state, updateTime: this.newestUpdateTime(this.state) };
      return this.view(this.state);
    }
    const wait = this.windowWaitMs();
    if (wait > 0) {
      if (this.state) return this.view(this.state, wait);
      throw new PinboardError(
        `Pinboard allows a full bookmark download once every 5 minutes; try again in ${Math.ceil(wait / 1000)} seconds.`,
      );
    }
    return this.view(await this.fetchAll(this.remoteUpdateTime));
  }

  private async loadDisk(): Promise<void> {
    if (this.loadedFromDisk || this.state || !this.opts.dir) return;
    this.loadedFromDisk = true;
    const file = await readCacheFile(this.opts.dir, this.opts.username);
    if (file) this.state = { posts: file.posts, updateTime: file.updateTime, fetchedAt: Date.parse(file.fetchedAt) };
  }

  private hasRemoteChanges(state: State): boolean {
    const remote = this.remoteUpdateTime;
    if (remote === null || remote <= state.updateTime) return false;
    const remoteMs = Date.parse(remote);
    const coveredByLocalWrite =
      this.localWriteAt !== null && remoteMs <= this.localWriteAt + LOCAL_WRITE_SLACK_MS && state.fetchedAt < remoteMs;
    return !coveredByLocalWrite;
  }

  private newestUpdateTime(state: State): string {
    const remote = this.remoteUpdateTime;
    return remote !== null && remote > state.updateTime ? remote : state.updateTime;
  }

  private windowWaitMs(): number {
    const now = this.opts.now();
    const sinceFetch = this.state ? this.state.fetchedAt + POSTS_ALL_INTERVAL_MS - now : 0;
    const limiterWait = this.opts.limiter.msUntilAllowed(POSTS_ALL);
    // A wait of up to one ordinary call interval is fine: the limiter just queues the call.
    return Math.max(0, sinceFetch, limiterWait > MIN_INTERVAL_MS ? limiterWait : 0);
  }

  private async fetchAll(updateTime: string): Promise<State> {
    const posts = await this.opts.client.allPosts();
    this.state = { posts, updateTime, fetchedAt: this.opts.now() };
    this.persist();
    return this.state;
  }

  private view(state: State, waitMs = 0): CacheView {
    const fetchedAt = new Date(state.fetchedAt).toISOString();
    if (waitMs > 0) return { posts: state.posts, fetchedAt, stale: true, retryAfterSeconds: Math.ceil(waitMs / 1000) };
    return { posts: state.posts, fetchedAt, stale: false };
  }

  private persist(): void {
    const { dir, username } = this.opts;
    const state = this.state;
    if (!dir || !state) return;
    const data: CacheFile = {
      version: CACHE_VERSION,
      updateTime: state.updateTime,
      fetchedAt: new Date(state.fetchedAt).toISOString(),
      posts: state.posts,
    };
    this.writes = this.writes
      .then(() => writeCacheFile(dir, username, data))
      .catch((error: unknown) => {
        console.error(`pinboard-mcp: could not write the bookmark cache: ${(error as Error).message}`);
      });
  }
}
