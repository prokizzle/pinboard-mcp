import { describe, expect, test } from "vitest";
import { PinboardClient } from "../../src/pinboard/client.js";
import { PinboardHttp } from "../../src/pinboard/http.js";
import { RateLimiter } from "../../src/pinboard/rateLimiter.js";
import { parseBookmark, type RawPost, toAddParams } from "../../src/pinboard/types.js";
import { fakeClock } from "../helpers/fakeClock.js";
import { type FetchFn, fakeFetch, json, pinboardRoute } from "../helpers/fakeFetch.js";
import { fixtureJson } from "../helpers/fixtures.js";

const raw = fixtureJson<RawPost[]>("posts-all.json");

function makeClient(fetchFn: FetchFn) {
  const clock = fakeClock();
  const limiter = new RateLimiter({ now: clock.now, sleep: clock.sleep });
  const http = new PinboardHttp({ token: "alice:0123456789ABCDEF", fetch: fetchFn, limiter, sleep: clock.sleep });
  return new PinboardClient(http);
}

describe("parseBookmark", () => {
  test("maps Pinboard fields", () => {
    const first = raw[0];
    if (!first) throw new Error("fixture empty");
    expect(parseBookmark(first)).toEqual({
      url: "https://private.example.org/notes",
      title: "Private planning notes",
      description: "Only for me.",
      tags: ["notes", ".private"],
      time: "2026-07-01T09:00:00Z",
      unread: false,
      shared: false,
    });
  });

  test("empty tags become an empty list and toread yes is unread", () => {
    const posts = raw.map(parseBookmark);
    expect(posts.find((p) => p.url === "https://blog.example.com/untagged")?.tags).toEqual([]);
    expect(posts.find((p) => p.url === "https://news.example.com/unread-story")?.unread).toBe(true);
  });
});

describe("toAddParams", () => {
  test("keeps date, privacy and notes so posts/add does not reset them", () => {
    const bookmark = parseBookmark(raw[0] as RawPost);
    expect(toAddParams(bookmark, true)).toEqual({
      url: "https://private.example.org/notes",
      description: "Private planning notes",
      extended: "Only for me.",
      tags: "notes .private",
      dt: "2026-07-01T09:00:00Z",
      shared: "no",
      toread: "no",
      replace: "yes",
    });
    expect(toAddParams(bookmark, false).replace).toBe("no");
  });
});

describe("PinboardClient", () => {
  test("reads update time, posts and tags", async () => {
    const f = fakeFetch([
      pinboardRoute("posts/update", () => json(fixtureJson("posts-update.json"))),
      pinboardRoute("posts/all", () => json(raw)),
      pinboardRoute("tags/get", () => json(fixtureJson("tags-get.json"))),
    ]);
    const client = makeClient(f);
    expect(await client.updateTime()).toBe("2026-07-01T09:00:00Z");
    expect(await client.allPosts()).toHaveLength(6);
    const tags = await client.tags();
    expect(tags.ruby).toBe(2);
    expect(tags["machine-learning"]).toBe(4);
  });

  test("an empty tag list may come back as an array", async () => {
    const client = makeClient(fakeFetch([pinboardRoute("tags/get", () => json([]))]));
    expect(await client.tags()).toEqual({});
  });

  test("rejects a posts/all body that is not a list", async () => {
    const client = makeClient(fakeFetch([pinboardRoute("posts/all", () => json({ nope: 1 }))]));
    await expect(client.allPosts()).rejects.toThrow(/unexpected/);
  });

  test("sends write parameters", async () => {
    const done = () => json({ result_code: "done" });
    const f = fakeFetch([
      pinboardRoute("posts/add", done),
      pinboardRoute("posts/delete", done),
      pinboardRoute("tags/rename", () => json({ result: "done" })),
    ]);
    const client = makeClient(f);
    await client.add({ url: "https://a.test/", description: "A" });
    await client.delete("https://a.test/");
    await client.renameTag("old-tag", "new-tag");
    const [add, del, rename] = f.calls;
    expect(add?.searchParams.get("url")).toBe("https://a.test/");
    expect(add?.searchParams.get("description")).toBe("A");
    expect(del?.pathname).toBe("/v1/posts/delete");
    expect(del?.searchParams.get("url")).toBe("https://a.test/");
    expect(rename?.searchParams.get("old")).toBe("old-tag");
    expect(rename?.searchParams.get("new")).toBe("new-tag");
  });
});
