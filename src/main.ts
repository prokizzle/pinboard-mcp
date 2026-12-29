import { randomBytes } from "node:crypto";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { PostsCache } from "./cache/postsCache.js";
import { type Config, ConfigError, loadConfig, redact } from "./config.js";
import { defaultLookup } from "./net/safeFetch.js";
import { PinboardClient } from "./pinboard/client.js";
import { PinboardHttp } from "./pinboard/http.js";
import { RateLimiter } from "./pinboard/rateLimiter.js";
import { createServer, type Deps } from "./server.js";
import { ConfirmStore } from "./writes/confirm.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function buildDeps(config: Config): Deps {
  const now = Date.now;
  const limiter = new RateLimiter({ now, sleep });
  const http = new PinboardHttp({ token: config.token, fetch: globalThis.fetch, limiter, sleep });
  const client = new PinboardClient(http);
  const cache = new PostsCache({ client, limiter, now, dir: config.cacheDir, username: config.username });
  const store = new ConfirmStore({ now, randomBytes });
  return { config, client, cache, store, fetch: globalThis.fetch, lookup: defaultLookup, now };
}

/** Starts the stdio server. Exits with status 1 on a configuration error. */
export function main(env: Record<string, string | undefined>, home: string): void {
  let config: Config;
  try {
    config = loadConfig(env, home);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`pinboard-mcp: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
  const deps = buildDeps(config);
  serveStdio(() => createServer(deps), {
    onerror: (error) => console.error(`pinboard-mcp: ${redact(error.message, config.token)}`),
  });
  console.error(`pinboard-mcp ready (writes ${config.allowWrites ? "enabled" : "disabled"})`);
}
