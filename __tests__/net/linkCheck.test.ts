import { describe, expect, test } from "vitest";
import { checkLinks } from "../../src/net/linkCheck.js";
import { type FetchFn, fakeFetch } from "../helpers/fakeFetch.js";
import { fakeLookup } from "../helpers/net.js";

const lookup = fakeLookup({
  "ok.test": ["93.184.216.34"],
  "inside.test": ["192.168.1.20"],
});

const status = (code: number) => () => new Response(null, { status: code });
const path = (p: string) => (url: URL) => url.pathname === p;

describe("checkLinks", () => {
  test("classifies responses", async () => {
    const f = fakeFetch([
      { match: path("/ok"), respond: status(200) },
      { match: path("/missing"), respond: status(404) },
      { match: path("/gone"), respond: status(410) },
      { match: path("/broken"), respond: status(500) },
    ]);
    const results = await checkLinks(
      ["https://ok.test/ok", "https://ok.test/missing", "https://ok.test/gone", "https://ok.test/broken"],
      { fetch: f, lookup },
    );
    expect(results).toEqual([
      { url: "https://ok.test/ok", status: "ok", httpStatus: 200, finalUrl: "https://ok.test/ok" },
      { url: "https://ok.test/missing", status: "dead", httpStatus: 404, finalUrl: "https://ok.test/missing" },
      { url: "https://ok.test/gone", status: "dead", httpStatus: 410, finalUrl: "https://ok.test/gone" },
      { url: "https://ok.test/broken", status: "error", httpStatus: 500, finalUrl: "https://ok.test/broken" },
    ]);
  });

  test("retries with GET after HEAD 405", async () => {
    const f = fakeFetch([
      {
        match: () => true,
        respond: (_url, init) => (init?.method === "HEAD" ? status(405)() : status(200)()),
      },
    ]);
    const [result] = await checkLinks(["https://ok.test/page"], { fetch: f, lookup });
    expect(result?.status).toBe("ok");
    expect(f.requests.map((r) => r.init?.method)).toEqual(["HEAD", "GET"]);
  });

  test("DNS not found is dead", async () => {
    const [result] = await checkLinks(["https://nowhere.test/"], { fetch: fakeFetch([]), lookup });
    expect(result?.status).toBe("dead");
    expect(result?.reason).toMatch(/ENOTFOUND|not found/i);
  });

  test("a timeout is an error with a reason", async () => {
    const timingOut = (async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }) as unknown as FetchFn;
    const [result] = await checkLinks(["https://ok.test/slow"], { fetch: timingOut, lookup });
    expect(result?.status).toBe("error");
    expect(result?.reason).toMatch(/timed out/);
  });

  test("an abort is an error with a reason", async () => {
    const aborting = (async () => {
      throw new DOMException("This operation was aborted", "AbortError");
    }) as unknown as FetchFn;
    const [result] = await checkLinks(["https://ok.test/slow"], { fetch: aborting, lookup });
    expect(result?.status).toBe("error");
    expect(result?.reason).toBeDefined();
  });

  test("a private host is blocked", async () => {
    const f = fakeFetch([]);
    const [result] = await checkLinks(["http://inside.test/admin"], { fetch: f, lookup });
    expect(result?.status).toBe("blocked");
    expect(f.calls).toHaveLength(0);
  });

  test("an invalid URL is an error", async () => {
    const [result] = await checkLinks(["not a url"], { fetch: fakeFetch([]), lookup });
    expect(result?.status).toBe("error");
  });

  test("runs at most four checks at once and keeps input order", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const slow = (async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return new Response(null, { status: 200 });
    }) as unknown as FetchFn;
    const urls = Array.from({ length: 10 }, (_, i) => `https://ok.test/${i}`);
    const results = await checkLinks(urls, { fetch: slow, lookup });
    expect(maxInFlight).toBe(4);
    expect(results.map((r) => r.url)).toEqual(urls);
  });
});
