import { PostsCache } from "../../src/cache/postsCache.js";
import type { Config } from "../../src/config.js";
import type { LookupFn } from "../../src/net/safeFetch.js";
import { PinboardClient } from "../../src/pinboard/client.js";
import { PinboardHttp } from "../../src/pinboard/http.js";
import { RateLimiter } from "../../src/pinboard/rateLimiter.js";
import { ConfirmStore } from "../../src/writes/confirm.js";
import { fakeClock } from "./fakeClock.js";
import type { Route } from "./fakeFetch.js";
import { fakeLookup } from "./net.js";
import { type PinboardState, pinboardFake } from "./pinboardFake.js";
import { counterBytes } from "./random.js";

export const TEST_TOKEN = "alice:0123456789ABCDEF";

export interface MakeDepsOptions {
  allowWrites?: boolean;
  routes?: Route[];
  lookup?: LookupFn;
  state?: Partial<PinboardState>;
}

/** Real classes wired to a fake Pinboard, a fake clock and a fake DNS. */
export function makeDeps(opts: MakeDepsOptions = {}) {
  const clock = fakeClock();
  const fake = pinboardFake(opts.routes ?? [], opts.state);
  const config: Config = {
    token: TEST_TOKEN,
    username: "alice",
    allowWrites: opts.allowWrites ?? false,
    cacheDir: null,
  };
  const limiter = new RateLimiter({ now: clock.now, sleep: clock.sleep });
  const http = new PinboardHttp({ token: TEST_TOKEN, fetch: fake.fetch, limiter, sleep: clock.sleep });
  const client = new PinboardClient(http);
  const cache = new PostsCache({ client, limiter, now: clock.now, dir: null, username: "alice" });
  const store = new ConfirmStore({ now: clock.now, randomBytes: counterBytes() });
  const lookup = opts.lookup ?? fakeLookup({ "site.test": ["93.184.216.34"], "gone.example.net": ["93.184.216.40"] });
  const deps = { config, client, cache, store, fetch: fake.fetch, lookup, now: clock.now };
  return { deps, clock, ...fake };
}
