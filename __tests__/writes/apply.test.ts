import { describe, expect, test } from "vitest";
import { gateAndApply } from "../../src/writes/apply.js";
import { planDelete, planRetag } from "../../src/writes/plan.js";
import { makeDeps } from "../helpers/deps.js";
import { json, pinboardRoute, type Route } from "../helpers/fakeFetch.js";

const GUIDE = "https://www.example.com/ruby-guide/?utm_source=feed";
const GUIDE2 = "https://example.com/ruby-guide";
const NEWS = "https://news.example.com/unread-story";

async function setup(routes: Route[] = []) {
  const env = makeDeps({ allowWrites: true, routes });
  const view = await env.deps.cache.get();
  return { ...env, posts: view.posts };
}

describe("gateAndApply", () => {
  test("a single-bookmark change applies at once", async () => {
    const env = await setup();
    const plan = planRetag(env.posts, { urls: [NEWS], add: ["weekly"] });
    const result = await gateAndApply(plan, undefined, env.deps);
    expect(result.kind).toBe("apply");
    expect(env.callsTo("posts/add")).toHaveLength(1);
  });

  test("a bulk change returns a preview and writes nothing", async () => {
    const env = await setup();
    const plan = planRetag(env.posts, { urls: [GUIDE, GUIDE2], add: ["guide"] });
    const result = await gateAndApply(plan, undefined, env.deps);
    if (result.kind !== "preview") throw new Error(`expected preview, got ${result.kind}`);
    expect(result.confirm).toMatch(/^cfm_/);
    expect(result.affected).toBe(2);
    expect(result.preview).toHaveLength(2);
    expect(env.callsTo("posts/add")).toHaveLength(0);
  });

  test("the same plan with the token applies all ops in order and patches the cache", async () => {
    const env = await setup();
    const plan = planRetag(env.posts, { urls: [GUIDE, GUIDE2], add: ["guide"] });
    const preview = await gateAndApply(plan, undefined, env.deps);
    if (preview.kind !== "preview") throw new Error("expected preview");
    const rebuilt = planRetag((await env.deps.cache.get()).posts, { urls: [GUIDE, GUIDE2], add: ["guide"] });
    const result = await gateAndApply(rebuilt, preview.confirm, env.deps);
    if (result.kind !== "apply") throw new Error("expected apply");
    expect(result.result.applied).toBe(2);
    expect(env.callsTo("posts/add").map((u) => u.searchParams.get("url"))).toEqual([GUIDE, GUIDE2]);
    const after = (await env.deps.cache.get()).posts;
    expect(after.find((p) => p.url === GUIDE2)?.tags).toEqual(["ruby", "guide"]);
    expect(after.find((p) => p.url === GUIDE2)?.time).toBe("2026-03-05T09:00:00Z");
  });

  test("refuses a token when the rebuilt plan differs", async () => {
    const env = await setup();
    const planA = planRetag(env.posts, { urls: [GUIDE, GUIDE2], add: ["guide"] });
    const preview = await gateAndApply(planA, undefined, env.deps);
    if (preview.kind !== "preview") throw new Error("expected preview");
    const planB = planRetag(env.posts, { urls: [GUIDE, GUIDE2], add: ["other"] });
    const result = await gateAndApply(planB, preview.confirm, env.deps);
    expect(result).toEqual({ kind: "rejected", reason: expect.stringMatching(/no longer matches/) });
    expect(env.callsTo("posts/add")).toHaveLength(0);
  });

  test("expired and unknown tokens are rejected", async () => {
    const env = await setup();
    const plan = planRetag(env.posts, { urls: [GUIDE, GUIDE2], add: ["guide"] });
    const preview = await gateAndApply(plan, undefined, env.deps);
    if (preview.kind !== "preview") throw new Error("expected preview");
    env.clock.advance(600001);
    const expired = await gateAndApply(plan, preview.confirm, env.deps);
    expect(expired).toEqual({ kind: "rejected", reason: expect.stringMatching(/expired/) });
    const unknown = await gateAndApply(plan, "cfm_00000000000000000000000000000000", env.deps);
    expect(unknown).toEqual({ kind: "rejected", reason: expect.stringMatching(/unknown or already used/) });
    expect(env.callsTo("posts/add")).toHaveLength(0);
  });

  test("stops at the first failure and patches only what was applied", async () => {
    let n = 0;
    const flaky = pinboardRoute("posts/delete", () => {
      n += 1;
      return json({ result_code: n === 2 ? "something went wrong" : "done" });
    });
    const env = await setup([flaky]);
    const plan = planDelete(env.posts, { urls: [GUIDE, GUIDE2, NEWS] });
    const preview = await gateAndApply(plan, undefined, env.deps);
    if (preview.kind !== "preview") throw new Error("expected preview");
    const result = await gateAndApply(plan, preview.confirm, env.deps);
    if (result.kind !== "apply") throw new Error("expected apply");
    expect(result.result.applied).toBe(1);
    expect(result.result.failed).toEqual({ op: { kind: "delete", url: GUIDE2 }, error: "something went wrong" });
    expect(result.result.remaining).toBe(1);
    const urls = (await env.deps.cache.get()).posts.map((p) => p.url);
    expect(urls).not.toContain(GUIDE);
    expect(urls).toContain(GUIDE2);
    expect(urls).toContain(NEWS);
  });

  test("a plan with no ops applies nothing", async () => {
    const env = await setup();
    const plan = planRetag(env.posts, { urls: ["https://nope.test/"], add: ["x"] });
    const result = await gateAndApply(plan, undefined, env.deps);
    expect(result).toEqual({
      kind: "apply",
      result: { applied: 0, remaining: 0, notFound: ["https://nope.test/"], refused: [] },
    });
    expect(env.fetch.calls.filter((u) => u.pathname.startsWith("/v1/posts/add"))).toHaveLength(0);
  });

  test("rename ops rewrite tags in the cache", async () => {
    const env = await setup();
    const { planRenameTag } = await import("../../src/writes/plan.js");
    const plan = planRenameTag(env.posts, { from: "news", to: "headlines" });
    const result = await gateAndApply(plan, undefined, env.deps);
    expect(result.kind).toBe("apply");
    const after = (await env.deps.cache.get()).posts;
    expect(after.find((p) => p.url === NEWS)?.tags).toEqual(["headlines", "database"]);
  });
});
