import { fakeFetch, json, pinboardRoute, type Route } from "./fakeFetch.js";
import { fixtureJson } from "./fixtures.js";

export interface PinboardState {
  updateTime: string;
  posts: unknown[];
  tags: Record<string, string | number>;
}

/** A fake Pinboard API backed by mutable fixture state, plus any extra routes (for page fetches). */
export function pinboardFake(extra: Route[] = [], overrides: Partial<PinboardState> = {}) {
  const state: PinboardState = {
    updateTime: fixtureJson<{ update_time: string }>("posts-update.json").update_time,
    posts: fixtureJson<unknown[]>("posts-all.json"),
    tags: fixtureJson<Record<string, string>>("tags-get.json"),
    ...overrides,
  };
  const done = () => json({ result_code: "done" });
  // Extra routes come first so a test can override a default Pinboard method.
  const fetch = fakeFetch([
    ...extra,
    pinboardRoute("posts/update", () => json({ update_time: state.updateTime })),
    pinboardRoute("posts/all", () => json(state.posts)),
    pinboardRoute("tags/get", () => json(state.tags)),
    pinboardRoute("posts/add", done),
    pinboardRoute("posts/delete", done),
    pinboardRoute("tags/rename", () => json({ result: "done" })),
  ]);
  const callsTo = (method: string) => fetch.calls.filter((u) => u.pathname === `/v1/${method}`);
  return { fetch, state, callsTo };
}
