import type { PostsCache } from "../cache/postsCache.js";
import type { Config } from "../config.js";
import type { LookupFn } from "../net/safeFetch.js";
import type { PinboardClient } from "../pinboard/client.js";
import type { FetchFn } from "../pinboard/http.js";
import type { ConfirmStore } from "../writes/confirm.js";

export interface Deps {
  config: Config;
  client: PinboardClient;
  cache: PostsCache;
  store: ConfirmStore;
  fetch: FetchFn;
  lookup: LookupFn;
  now?: () => number;
}
