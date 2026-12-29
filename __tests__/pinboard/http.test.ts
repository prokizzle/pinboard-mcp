import { describe, expect, test } from "vitest";
import { PinboardError, PinboardHttp } from "../../src/pinboard/http.js";
import { RateLimiter } from "../../src/pinboard/rateLimiter.js";
import { USER_AGENT } from "../../src/version.js";
import { fakeClock } from "../helpers/fakeClock.js";
import { type FetchFn, fakeFetch, json, pinboardRoute, sequence } from "../helpers/fakeFetch.js";

const TOKEN = "alice:0123456789ABCDEF";

function makeHttp(fetchFn: FetchFn) {
  const clock = fakeClock();
  const limiter = new RateLimiter({ now: clock.now, sleep: clock.sleep });
  const http = new PinboardHttp({ token: TOKEN, fetch: fetchFn, limiter, sleep: clock.sleep });
  return { clock, http };
}

describe("PinboardHttp", () => {
  test("builds the URL with auth and format and sends a user agent", async () => {
    const f = fakeFetch([pinboardRoute("posts/update", () => json({ update_time: "2026-12-01T10:00:00Z" }))]);
    const { http } = makeHttp(f);
    const body = await http.get<{ update_time: string }>("posts/update", { tag: "x" });
    expect(body.update_time).toBe("2026-12-01T10:00:00Z");
    expect(f.calls[0]?.href).toBe(
      "https://api.pinboard.in/v1/posts/update?auth_token=alice%3A0123456789ABCDEF&format=json&tag=x",
    );
    const headers = new Headers(f.requests[0]?.init?.headers);
    expect(headers.get("user-agent")).toBe(USER_AGENT);
  });

  test("treats non-done result codes as errors", async () => {
    const cases: Array<[unknown, string]> = [
      [{ result_code: "something went wrong" }, "something went wrong"],
      [{ result: "item not found" }, "item not found"],
    ];
    for (const [body, message] of cases) {
      const { http } = makeHttp(fakeFetch([pinboardRoute("posts/add", () => json(body))]));
      const error = await http.get("posts/add").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PinboardError);
      expect((error as Error).message).toBe(message);
    }
    for (const body of [{ result_code: "done" }, { result: "done" }]) {
      const { http } = makeHttp(fakeFetch([pinboardRoute("posts/add", () => json(body))]));
      await expect(http.get("posts/add")).resolves.toEqual(body);
    }
  });

  test("does not treat a tag named result as a result code", async () => {
    const { http } = makeHttp(fakeFetch([pinboardRoute("tags/get", () => json({ result: "3", ruby: "2" }))]));
    await expect(http.get("tags/get")).resolves.toEqual({ result: "3", ruby: "2" });
  });

  test("does not treat a tag named result_code as a result code", async () => {
    const body = { result_code: "4", ruby: "2" };
    const { http } = makeHttp(fakeFetch([pinboardRoute("tags/get", () => json(body))]));
    await expect(http.get("tags/get")).resolves.toEqual(body);
  });

  test("retries 429 after 6000 ms", async () => {
    const respond = sequence(
      () => new Response("", { status: 429 }),
      () => json({ ok: 1 }),
    );
    const { clock, http } = makeHttp(fakeFetch([pinboardRoute("posts/get", respond)]));
    await expect(http.get("posts/get")).resolves.toEqual({ ok: 1 });
    expect(clock.sleeps).toEqual([6000]);
  });

  test("doubles the backoff and also retries 503", async () => {
    const respond = sequence(
      () => new Response("", { status: 429 }),
      () => new Response("", { status: 503 }),
      () => json({ ok: 1 }),
    );
    const { clock, http } = makeHttp(fakeFetch([pinboardRoute("posts/get", respond)]));
    await http.get("posts/get");
    expect(clock.sleeps).toEqual([6000, 12000]);
  });

  test("honors Retry-After", async () => {
    const respond = sequence(
      () => new Response("", { status: 429, headers: { "retry-after": "20" } }),
      () => json({ ok: 1 }),
    );
    const { clock, http } = makeHttp(fakeFetch([pinboardRoute("posts/get", respond)]));
    await http.get("posts/get");
    expect(clock.sleeps).toEqual([20000]);
  });

  test("gives up after four retries", async () => {
    const f = fakeFetch([pinboardRoute("posts/get", () => new Response("", { status: 429 }))]);
    const { http } = makeHttp(f);
    await expect(http.get("posts/get")).rejects.toThrow(/rate limiting this account/);
    expect(f.calls).toHaveLength(5);
  });

  test("a posts/all retry does not wait the five minute window", async () => {
    const respond = sequence(
      () => new Response("", { status: 429 }),
      () => json([]),
    );
    const { clock, http } = makeHttp(fakeFetch([pinboardRoute("posts/all", respond)]));
    await http.get("posts/all");
    expect(clock.sleeps).toEqual([6000]);
  });

  test("401 fails at once", async () => {
    const f = fakeFetch([pinboardRoute("posts/get", () => new Response("", { status: 401 }))]);
    const { http } = makeHttp(f);
    await expect(http.get("posts/get")).rejects.toThrow(/rejected the token/);
    expect(f.calls).toHaveLength(1);
  });

  test("other HTTP errors fail with the status", async () => {
    const { http } = makeHttp(fakeFetch([pinboardRoute("posts/get", () => new Response("", { status: 500 }))]));
    const error = (await http.get("posts/get").catch((e: unknown) => e)) as PinboardError;
    expect(error.status).toBe(500);
    expect(error.message).toMatch(/HTTP 500/);
  });

  test("redacts the token from network errors", async () => {
    const failing = (async (input: string | URL | Request) => {
      throw new Error(`connect failed for ${String(input)}`);
    }) as FetchFn;
    const { http } = makeHttp(failing);
    const error = (await http.get("posts/get").catch((e: unknown) => e)) as Error;
    expect(error.message).toContain("[redacted]");
    expect(error.message).not.toContain("0123456789ABCDEF");
  });

  test("passes an abort signal", async () => {
    const f = fakeFetch([pinboardRoute("posts/all", () => json([]))]);
    const { http } = makeHttp(f);
    await http.get("posts/all");
    expect(f.requests[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("rejects a body that is not JSON", async () => {
    const { http } = makeHttp(fakeFetch([pinboardRoute("posts/get", () => new Response("<html>"))]));
    await expect(http.get("posts/get")).rejects.toThrow(/not valid JSON/);
  });
});
