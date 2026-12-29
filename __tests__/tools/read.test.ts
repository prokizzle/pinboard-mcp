import { afterEach, describe, expect, test } from "vitest";
import { makeDeps, TEST_TOKEN } from "../helpers/deps.js";
import { pinboardRoute } from "../helpers/fakeFetch.js";
import { fixtureText } from "../helpers/fixtures.js";
import { call, connect, resultJson, resultText } from "../helpers/mcpClient.js";

const READ_TOOLS = [
  "pinboard_check_links",
  "pinboard_find_duplicates",
  "pinboard_list_by_tag",
  "pinboard_recent",
  "pinboard_search",
  "pinboard_suggest_tags",
  "pinboard_tags",
];

const pageRoute = {
  match: (url: URL) => url.hostname === "site.test",
  respond: () => new Response(fixtureText("page-og.html"), { headers: { "content-type": "text/html" } }),
};
const goneRoute = {
  match: (url: URL) => url.hostname === "gone.example.net",
  respond: () => new Response(null, { status: 404 }),
};

let closer: (() => Promise<void>) | null = null;
afterEach(async () => {
  await closer?.();
  closer = null;
});

async function setup(opts: Parameters<typeof makeDeps>[0] = {}) {
  const env = makeDeps({ routes: [pageRoute, goneRoute, ...(opts.routes ?? [])], ...opts });
  const { client, close } = await connect(env.deps);
  closer = close;
  return { ...env, client };
}

describe("read tools", () => {
  test("lists exactly the read tools, read-only and marked untrusted", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(READ_TOOLS);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.description).toMatch(/untrusted/);
    }
  });

  test("pinboard_search returns total, results and cache info", async () => {
    const { client } = await setup();
    const data = resultJson<{ total: number; results: unknown[]; cache: { fetchedAt: string; stale: boolean } }>(
      await call(client, "pinboard_search", { query: "ruby" }),
    );
    expect(data.total).toBe(2);
    expect(data.results).toHaveLength(2);
    expect(data.cache.fetchedAt).toMatch(/^2026-12-28T/);
    expect(data.cache.stale).toBe(false);
  });

  test("pinboard_search rejects a limit over 100", async () => {
    const { client } = await setup();
    const result = await call(client, "pinboard_search", { limit: 101 });
    expect(result.isError).toBe(true);
  });

  test("pinboard_search rejects a malformed date", async () => {
    const { client } = await setup();
    expect((await call(client, "pinboard_search", { from: "28/12/2026" })).isError).toBe(true);
  });

  test("pinboard_list_by_tag and pinboard_recent", async () => {
    const { client } = await setup();
    const byTag = resultJson<{ results: unknown[] }>(await call(client, "pinboard_list_by_tag", { tag: "RUBY" }));
    expect(byTag.results).toHaveLength(2);
    const recent = resultJson<{ results: Array<{ url: string }> }>(
      await call(client, "pinboard_recent", { count: 1, unread: true }),
    );
    expect(recent.results.map((b) => b.url)).toEqual(["https://news.example.com/unread-story"]);
  });

  test("pinboard_tags sorts by name and filters by count", async () => {
    const { client } = await setup();
    const byName = resultJson<{ tags: Array<{ tag: string }> }>(await call(client, "pinboard_tags", { sort: "name" }));
    const names = byName.tags.map((t) => t.tag);
    expect(names).toEqual([...names].sort());
    const popular = resultJson<{ total: number; tags: Array<{ tag: string; count: number }> }>(
      await call(client, "pinboard_tags", { minCount: 3 }),
    );
    expect(popular.tags).toEqual([
      { tag: "writing", count: 5 },
      { tag: "machine-learning", count: 4 },
      { tag: "rubyonrails", count: 3 },
    ]);
    expect(popular.total).toBe(3);
  });

  test("pinboard_find_duplicates returns the fixture group", async () => {
    const { client } = await setup();
    const data = resultJson<{ groups: Array<{ bookmarks: unknown[] }> }>(
      await call(client, "pinboard_find_duplicates"),
    );
    expect(data.groups).toHaveLength(1);
    expect(data.groups[0]?.bookmarks).toHaveLength(2);
  });

  test("pinboard_suggest_tags suggests only existing tags", async () => {
    const { client } = await setup();
    const data = resultJson<{ suggestions: Array<{ tag: string }>; meta: { title?: string } }>(
      await call(client, "pinboard_suggest_tags", { url: "https://site.test/article" }),
    );
    expect(data.meta.title).toBe("Machine Learning & Databases");
    expect(data.suggestions.map((s) => s.tag)).toEqual(["machine-learning", "database"]);
  });

  test("pinboard_suggest_tags still works when the page cannot be fetched", async () => {
    const { client } = await setup();
    const data = resultJson<{ suggestions: Array<{ tag: string }>; meta: { error?: string } }>(
      await call(client, "pinboard_suggest_tags", { url: "https://unknown.test/ruby/", title: "Writing tips" }),
    );
    expect(data.meta.error).toBeDefined();
    expect(data.suggestions.map((s) => s.tag)).toEqual(["writing", "ruby"]);
  });

  test("pinboard_check_links by tag", async () => {
    const { client } = await setup();
    const data = resultJson<{ results: Array<{ url: string; status: string }> }>(
      await call(client, "pinboard_check_links", { tag: "dead" }),
    );
    expect(data.results).toEqual([
      expect.objectContaining({ url: "https://gone.example.net/old-post", status: "dead", httpStatus: 404 }),
    ]);
  });

  test("pinboard_check_links needs exactly one source", async () => {
    const { client } = await setup();
    expect((await call(client, "pinboard_check_links", {})).isError).toBe(true);
    expect((await call(client, "pinboard_check_links", { tag: "a", urls: ["https://site.test/"] })).isError).toBe(true);
  });

  test("a Pinboard 401 is a tool error without the token", async () => {
    const unauthorized = pinboardRoute("posts/update", () => new Response("", { status: 401 }));
    const { client } = await setup({ routes: [unauthorized] });
    const result = await call(client, "pinboard_search", { query: "x" });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatch(/rejected the token/);
    expect(resultText(result)).not.toContain(TEST_TOKEN.split(":")[1]);
  });
});
