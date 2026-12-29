import { describe, expect, test } from "vitest";
import { BlockedUrlError, isBlockedAddress, safeFetch } from "../../src/net/safeFetch.js";
import { USER_AGENT } from "../../src/version.js";
import { fakeFetch } from "../helpers/fakeFetch.js";
import { countingStream, fakeLookup } from "../helpers/net.js";

const publicLookup = fakeLookup({
  "good.test": ["93.184.216.34"],
  "other.test": ["93.184.216.35"],
  "internal.test": ["192.168.0.5"],
  "mixed.test": ["93.184.216.34", "10.0.0.1"],
});

const hostIs = (host: string) => (url: URL) => url.hostname === host;

describe("isBlockedAddress", () => {
  test.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "fc00::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  test.each(["93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700::1", "::ffff:93.184.216.34"])(
    "allows %s",
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );
});

describe("safeFetch", () => {
  test("fetches a public page with a user agent and manual redirects", async () => {
    const f = fakeFetch([{ match: hostIs("good.test"), respond: () => new Response("hello") }]);
    const res = await safeFetch("https://good.test/page", { fetch: f, lookup: publicLookup, maxBytes: 1024 });
    expect(res.status).toBe(200);
    expect(new TextDecoder().decode(res.body)).toBe("hello");
    expect(res.finalUrl).toBe("https://good.test/page");
    const init = f.requests[0]?.init;
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("user-agent")).toBe(USER_AGENT);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("rejects schemes other than http and https", async () => {
    const f = fakeFetch([]);
    for (const url of ["ftp://good.test/x", "file:///etc/passwd", "javascript:alert(1)"]) {
      await expect(safeFetch(url, { fetch: f, lookup: publicLookup, maxBytes: 10 })).rejects.toBeInstanceOf(
        BlockedUrlError,
      );
    }
    expect(f.calls).toHaveLength(0);
  });

  test("blocks localhost and private literals without fetching", async () => {
    const f = fakeFetch([]);
    const lookup = fakeLookup({ localhost: ["93.184.216.34"] });
    for (const url of ["http://localhost/", "http://app.localhost/", "http://127.0.0.1:8080/", "http://[::1]/"]) {
      await expect(safeFetch(url, { fetch: f, lookup, maxBytes: 10 })).rejects.toBeInstanceOf(BlockedUrlError);
    }
    expect(f.calls).toHaveLength(0);
  });

  test("blocks a host with any private address", async () => {
    const f = fakeFetch([]);
    await expect(
      safeFetch("https://mixed.test/", { fetch: f, lookup: publicLookup, maxBytes: 10 }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(f.calls).toHaveLength(0);
  });

  test("blocks a redirect into a private network before the second fetch", async () => {
    const f = fakeFetch([
      {
        match: hostIs("good.test"),
        respond: () => new Response(null, { status: 302, headers: { location: "http://internal.test/" } }),
      },
      { match: hostIs("internal.test"), respond: () => new Response("secret") },
    ]);
    await expect(
      safeFetch("https://good.test/", { fetch: f, lookup: publicLookup, maxBytes: 10 }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(f.calls.map((u) => u.hostname)).toEqual(["good.test"]);
  });

  test("follows relative redirects", async () => {
    const f = fakeFetch([
      {
        match: (u) => u.pathname === "/start",
        respond: () => new Response(null, { status: 301, headers: { location: "/end" } }),
      },
      { match: (u) => u.pathname === "/end", respond: () => new Response("done") },
    ]);
    const res = await safeFetch("https://good.test/start", { fetch: f, lookup: publicLookup, maxBytes: 100 });
    expect(res.finalUrl).toBe("https://good.test/end");
  });

  test("stops after five redirects", async () => {
    let n = 0;
    const f = fakeFetch([
      {
        match: hostIs("good.test"),
        respond: () => {
          n += 1;
          return new Response(null, { status: 302, headers: { location: `/hop${n}` } });
        },
      },
    ]);
    await expect(safeFetch("https://good.test/", { fetch: f, lookup: publicLookup, maxBytes: 10 })).rejects.toThrow(
      /too many redirects/,
    );
    expect(f.calls).toHaveLength(6);
  });

  test("caps the body and cancels the stream", async () => {
    const { stream, state } = countingStream(10 * 1024 * 1024);
    const f = fakeFetch([{ match: hostIs("good.test"), respond: () => new Response(stream) }]);
    const res = await safeFetch("https://good.test/", { fetch: f, lookup: publicLookup, maxBytes: 100000 });
    expect(res.body.byteLength).toBe(100000);
    expect(state.cancelled).toBe(true);
  });

  test("skips the body when shouldReadBody says no", async () => {
    const { stream, state } = countingStream(1024);
    const f = fakeFetch([{ match: hostIs("good.test"), respond: () => new Response(stream) }]);
    const res = await safeFetch("https://good.test/", {
      fetch: f,
      lookup: publicLookup,
      maxBytes: 100,
      shouldReadBody: () => false,
    });
    expect(res.body.byteLength).toBe(0);
    expect(state.cancelled).toBe(true);
  });

  test("passes DNS failures through", async () => {
    const f = fakeFetch([]);
    const error = await safeFetch("https://nowhere.test/", { fetch: f, lookup: publicLookup, maxBytes: 10 }).catch(
      (e: unknown) => e,
    );
    expect((error as { code?: string }).code).toBe("ENOTFOUND");
  });
});
