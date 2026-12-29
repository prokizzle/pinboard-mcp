import { afterEach, describe, expect, test } from "vitest";
import { makeDeps } from "../helpers/deps.js";
import { fixtureText } from "../helpers/fixtures.js";
import { call, connect, resultJson, resultText } from "../helpers/mcpClient.js";

const WRITE_TOOLS = [
  "pinboard_add",
  "pinboard_delete",
  "pinboard_merge_tags",
  "pinboard_rename_tag",
  "pinboard_retag",
  "pinboard_set_read",
];
const GUIDE = "https://www.example.com/ruby-guide/?utm_source=feed";
const GUIDE2 = "https://example.com/ruby-guide";

const pageRoute = {
  match: (url: URL) => url.hostname === "site.test",
  respond: () => new Response(fixtureText("page-og.html"), { headers: { "content-type": "text/html" } }),
};

let closer: (() => Promise<void>) | null = null;
afterEach(async () => {
  await closer?.();
  closer = null;
});

async function setup(allowWrites = true) {
  const env = makeDeps({ allowWrites, routes: [pageRoute] });
  const { client, close } = await connect(env.deps);
  closer = close;
  return { ...env, client };
}

interface Preview {
  status: string;
  affected: number;
  confirm: string;
}

describe("write tool gating", () => {
  test("write tools are hidden without PINBOARD_ALLOW_WRITES", async () => {
    const { client, callsTo } = await setup(false);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).filter((n) => WRITE_TOOLS.includes(n))).toEqual([]);
    const outcome = await call(client, "pinboard_delete", { urls: [GUIDE2] }).then(
      (r) => r.isError === true,
      () => true,
    );
    expect(outcome).toBe(true);
    expect(callsTo("posts/delete")).toHaveLength(0);
  });

  test("all 13 tools are listed with writes on, with the right hints", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(13);
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of WRITE_TOOLS) expect(byName[name]?.annotations?.readOnlyHint).toBe(false);
    for (const name of ["pinboard_delete", "pinboard_rename_tag", "pinboard_merge_tags"]) {
      expect(byName[name]?.annotations?.destructiveHint).toBe(true);
    }
    for (const name of ["pinboard_retag", "pinboard_set_read"]) {
      expect(byName[name]?.annotations?.idempotentHint).toBe(true);
    }
  });
});

describe("pinboard_retag", () => {
  test("bulk retag previews, then applies with the token and keeps dates", async () => {
    const { client, callsTo } = await setup();
    const args = { urls: [GUIDE, GUIDE2], add: ["guide"] };
    const preview = resultJson<Preview>(await call(client, "pinboard_retag", args));
    expect(preview.status).toBe("preview");
    expect(preview.affected).toBe(2);
    expect(preview.confirm).toMatch(/^cfm_/);
    expect(callsTo("posts/add")).toHaveLength(0);
    const applied = resultJson<{ status: string; applied: number }>(
      await call(client, "pinboard_retag", { ...args, confirm: preview.confirm }),
    );
    expect(applied).toMatchObject({ status: "applied", applied: 2 });
    const adds = callsTo("posts/add");
    expect(adds).toHaveLength(2);
    expect(adds.map((u) => u.searchParams.get("replace"))).toEqual(["yes", "yes"]);
    expect(adds.map((u) => u.searchParams.get("dt"))).toEqual(["2026-01-10T09:00:00Z", "2026-03-05T09:00:00Z"]);
  });

  test("a token for other arguments is refused", async () => {
    const { client, callsTo } = await setup();
    const preview = resultJson<Preview>(await call(client, "pinboard_retag", { urls: [GUIDE, GUIDE2], add: ["a"] }));
    const result = await call(client, "pinboard_retag", {
      urls: [GUIDE, GUIDE2],
      add: ["b"],
      confirm: preview.confirm,
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatch(/no longer matches/);
    expect(callsTo("posts/add")).toHaveLength(0);
  });

  test("set with add is an error", async () => {
    const { client } = await setup();
    const result = await call(client, "pinboard_retag", { urls: [GUIDE], set: ["a"], add: ["b"] });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatch(/either set or add\/remove/);
  });
});

describe("pinboard_set_read", () => {
  test("a single bookmark applies at once", async () => {
    const { client, callsTo } = await setup();
    const result = resultJson<{ status: string }>(
      await call(client, "pinboard_set_read", { urls: ["https://news.example.com/unread-story"], read: true }),
    );
    expect(result.status).toBe("applied");
    expect(callsTo("posts/add")[0]?.searchParams.get("toread")).toBe("no");
  });
});

describe("pinboard_delete", () => {
  test("a near-miss URL is refused and nothing is deleted", async () => {
    const { client, callsTo } = await setup();
    const result = await call(client, "pinboard_delete", { urls: ["https://example.com/ruby-guide/"] });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain("https://");
    expect(resultText(result)).toMatch(/exact URL/);
    expect(callsTo("posts/delete")).toHaveLength(0);
  });

  test("an exact URL is deleted and later reads no longer show it", async () => {
    const { client, callsTo } = await setup();
    await call(client, "pinboard_delete", { urls: [GUIDE2] });
    expect(callsTo("posts/delete")).toHaveLength(1);
    const search = resultJson<{ total: number }>(await call(client, "pinboard_search", { query: "ruby" }));
    expect(search.total).toBe(1);
  });
});

describe("pinboard_add", () => {
  test("without a title it uses the page og:title", async () => {
    const { client, callsTo } = await setup();
    const result = resultJson<{ status: string }>(
      await call(client, "pinboard_add", { url: "https://site.test/new", tags: ["database"] }),
    );
    expect(result.status).toBe("applied");
    const add = callsTo("posts/add")[0];
    expect(add?.searchParams.get("description")).toBe("Machine Learning & Databases");
    expect(add?.searchParams.get("replace")).toBe("no");
  });

  test("an existing URL is refused unless replace is true", async () => {
    const { client, callsTo } = await setup();
    const result = await call(client, "pinboard_add", { url: GUIDE2, title: "Again" });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatch(/already bookmarked/);
    expect(callsTo("posts/add")).toHaveLength(0);
  });
});

describe("tag renames", () => {
  test("a rename touching several bookmarks previews first", async () => {
    const { client, callsTo } = await setup();
    const preview = resultJson<Preview>(await call(client, "pinboard_rename_tag", { from: "ruby", to: "ruby-lang" }));
    expect(preview).toMatchObject({ status: "preview", affected: 2 });
    expect(callsTo("tags/rename")).toHaveLength(0);
    await call(client, "pinboard_rename_tag", { from: "ruby", to: "ruby-lang", confirm: preview.confirm });
    expect(callsTo("tags/rename")).toHaveLength(1);
  });

  test("a rename touching one bookmark applies at once", async () => {
    const { client, callsTo } = await setup();
    const result = resultJson<{ status: string }>(
      await call(client, "pinboard_rename_tag", { from: "news", to: "headlines" }),
    );
    expect(result.status).toBe("applied");
    const rename = callsTo("tags/rename")[0];
    expect(rename?.searchParams.get("old")).toBe("news");
    expect(rename?.searchParams.get("new")).toBe("headlines");
  });

  test("merge sends one rename per source tag", async () => {
    const { client, callsTo } = await setup();
    const preview = resultJson<Preview>(
      await call(client, "pinboard_merge_tags", { from: ["news", "database"], into: "data" }),
    );
    expect(preview.status).toBe("applied");
    expect(callsTo("tags/rename")).toHaveLength(2);
  });
});

describe("stale cache", () => {
  test("rewrites are refused while the cache may miss newer remote edits", async () => {
    const { client, clock, state, callsTo } = await setup();
    await call(client, "pinboard_search", {});
    clock.advance(61000);
    state.updateTime = "2026-12-28T12:30:00Z";
    const result = await call(client, "pinboard_retag", { urls: [GUIDE2], add: ["x"] });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toMatch(/changed on Pinboard/);
    expect(callsTo("posts/add")).toHaveLength(0);
  });
});
