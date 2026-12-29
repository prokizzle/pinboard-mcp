import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { PostsCache } from "../../src/cache/postsCache.js";
import { PinboardClient } from "../../src/pinboard/client.js";
import { PinboardHttp } from "../../src/pinboard/http.js";
import { RateLimiter } from "../../src/pinboard/rateLimiter.js";
import { fakeClock } from "../helpers/fakeClock.js";
import { pinboardFake } from "../helpers/pinboardFake.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pinboard-mcp-test-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function setup(dir: string | null, clock = fakeClock()) {
  const fake = pinboardFake();
  const limiter = new RateLimiter({ now: clock.now, sleep: clock.sleep });
  const http = new PinboardHttp({ token: "alice:0123456789ABCDEF", fetch: fake.fetch, limiter, sleep: clock.sleep });
  const client = new PinboardClient(http);
  const cache = new PostsCache({ client, limiter, now: clock.now, dir, username: "alice" });
  return { ...fake, clock, cache, limiter, client };
}

describe("PostsCache", () => {
  test("first get checks for updates, fetches all and writes a private file", async () => {
    const dir = join(root, "cache");
    const s = setup(dir);
    const view = await s.cache.get();
    expect(view.posts).toHaveLength(6);
    expect(view.stale).toBe(false);
    expect(view.fetchedAt).toBe(new Date(s.clock.now()).toISOString());
    expect(s.fetch.calls.map((u) => u.pathname)).toEqual(["/v1/posts/update", "/v1/posts/all"]);
    await s.cache.flush();
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^posts-[0-9a-f]{12}\.json$/);
    expect((await stat(join(dir, files[0] as string))).mode & 0o777).toBe(0o600);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
  });

  test("a second get within 60 s makes no calls", async () => {
    const s = setup(null);
    await s.cache.get();
    s.clock.advance(30000);
    await s.cache.get();
    expect(s.fetch.calls).toHaveLength(2);
  });

  test("after 61 s with the same update time only posts/update is called", async () => {
    const s = setup(null);
    await s.cache.get();
    s.clock.advance(61000);
    const view = await s.cache.get();
    expect(view.stale).toBe(false);
    expect(s.callsTo("posts/update")).toHaveLength(2);
    expect(s.callsTo("posts/all")).toHaveLength(1);
  });

  test("a newer update time inside the five minute window returns stale data", async () => {
    const s = setup(null);
    await s.cache.get();
    s.clock.advance(61000);
    s.state.updateTime = "2026-12-28T13:00:00Z";
    const view = await s.cache.get();
    expect(view.stale).toBe(true);
    expect(view.retryAfterSeconds).toBeGreaterThan(0);
    expect(s.callsTo("posts/all")).toHaveLength(1);
    s.clock.advance(10000);
    expect((await s.cache.get()).stale).toBe(true);
  });

  test("a change seen inside the window refetches once the window opens, even within 60 s of the check", async () => {
    const s = setup(null);
    await s.cache.get();
    s.clock.advance(250000);
    s.state.updateTime = "2026-12-28T13:00:00Z";
    s.state.posts = s.state.posts.slice(0, 2);
    const early = await s.cache.get();
    expect(early.stale).toBe(true);
    expect(early.retryAfterSeconds).toBe(50);
    s.clock.advance(51000);
    const view = await s.cache.get();
    expect(view.stale).toBe(false);
    expect(view.posts).toHaveLength(2);
    expect(s.callsTo("posts/all")).toHaveLength(2);
    expect(s.callsTo("posts/update")).toHaveLength(2);
  });

  test("a newer update time after the window refetches", async () => {
    const s = setup(null);
    await s.cache.get();
    s.clock.advance(301000);
    s.state.updateTime = "2026-12-28T13:00:00Z";
    s.state.posts = s.state.posts.slice(0, 2);
    const view = await s.cache.get();
    expect(view.stale).toBe(false);
    expect(view.posts).toHaveLength(2);
  });

  test("a new cache on the same dir loads from disk", async () => {
    const dir = join(root, "cache");
    const clock = fakeClock();
    const first = setup(dir, clock);
    await first.cache.get();
    await first.cache.flush();
    clock.advance(10000);
    const second = setup(dir, clock);
    const view = await second.cache.get();
    expect(view.posts).toHaveLength(6);
    expect(second.callsTo("posts/update")).toHaveLength(1);
    expect(second.callsTo("posts/all")).toHaveLength(0);
  });

  test("a corrupt file is ignored and replaced", async () => {
    const dir = join(root, "cache");
    const s = setup(dir);
    await s.cache.get();
    await s.cache.flush();
    const [file] = await readdir(dir);
    await writeFile(join(dir, file as string), "{not json");
    const again = setup(dir);
    const view = await again.cache.get();
    expect(view.posts).toHaveLength(6);
    expect(again.callsTo("posts/all")).toHaveLength(1);
    await again.cache.flush();
    expect(JSON.parse(await readFile(join(dir, file as string), "utf8")).version).toBe(1);
  });

  test("a wrong-version file is ignored", async () => {
    const dir = join(root, "cache");
    const s = setup(dir);
    await s.cache.get();
    await s.cache.flush();
    const [file] = await readdir(dir);
    await writeFile(join(dir, file as string), JSON.stringify({ version: 99, posts: [] }));
    const again = setup(dir);
    await again.cache.get();
    expect(again.callsTo("posts/all")).toHaveLength(1);
  });

  test("dir null writes nothing", async () => {
    const s = setup(null);
    await s.cache.get();
    await s.cache.flush();
    expect(await readdir(root)).toEqual([]);
  });

  test("with no cache and a closed window it fails with the wait", async () => {
    const s = setup(null);
    await s.limiter.schedule("posts/all", async () => undefined);
    await expect(s.cache.get()).rejects.toThrow(/try again in \d+ seconds/);
  });

  test("applyLocal changes the next get without any call", async () => {
    const s = setup(null);
    await s.cache.get();
    s.cache.applyLocal((posts) => posts.filter((p) => p.url !== "https://example.com/ruby-guide"));
    const view = await s.cache.get();
    expect(view.posts).toHaveLength(5);
    expect(s.fetch.calls).toHaveLength(2);
  });

  test("after a local write, a remote update time from that write is not stale", async () => {
    const s = setup(null);
    await s.cache.get();
    s.clock.advance(10000);
    s.cache.applyLocal((posts) => posts.slice(1));
    s.state.updateTime = new Date(s.clock.now()).toISOString();
    s.clock.advance(61000);
    const view = await s.cache.get();
    expect(view.stale).toBe(false);
    expect(view.posts).toHaveLength(5);
  });

  test("concurrent gets share one fetch", async () => {
    const s = setup(null);
    await Promise.all([s.cache.get(), s.cache.get()]);
    expect(s.callsTo("posts/all")).toHaveLength(1);
  });
});
