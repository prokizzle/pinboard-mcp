import { describe, expect, test } from "vitest";
import { fetchPageMeta, parsePageMeta } from "../../src/net/pageMeta.js";
import { fakeFetch } from "../helpers/fakeFetch.js";
import { fixtureText } from "../helpers/fixtures.js";
import { countingStream, fakeLookup } from "../helpers/net.js";

const lookup = fakeLookup({ "site.test": ["93.184.216.34"], "inside.test": ["10.0.0.7"] });
const html = (body: BodyInit) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });

describe("parsePageMeta", () => {
  test("OpenGraph beats title and meta description; whitespace collapsed; entities decoded", () => {
    expect(parsePageMeta(fixtureText("page-og.html"))).toEqual({
      title: "Machine Learning & Databases",
      description: "A guide to machine learning with Postgres databases.",
      siteName: "Example Site",
    });
  });

  test("falls back to title and meta description", () => {
    expect(parsePageMeta(fixtureText("page-plain.html"))).toEqual({
      title: "Café reviews",
      description: "Where to drink coffee — a list.",
    });
  });

  test("trims values to 500 characters", () => {
    const long = "x".repeat(800);
    expect(parsePageMeta(`<title>${long}</title>`).title).toHaveLength(500);
  });

  test("empty page gives empty metadata", () => {
    expect(parsePageMeta("")).toEqual({});
  });
});

describe("fetchPageMeta", () => {
  test("fetches and parses an HTML page", async () => {
    const f = fakeFetch([{ match: () => true, respond: () => html(fixtureText("page-og.html")) }]);
    const result = await fetchPageMeta("https://site.test/a", { fetch: f, lookup });
    expect(result.meta.title).toBe("Machine Learning & Databases");
    expect(result.error).toBeUndefined();
  });

  test("skips non-HTML", async () => {
    const { stream, state } = countingStream(2 * 1024 * 1024);
    const f = fakeFetch([
      { match: () => true, respond: () => new Response(stream, { headers: { "content-type": "video/mp4" } }) },
    ]);
    const result = await fetchPageMeta("https://site.test/movie.mp4", { fetch: f, lookup });
    expect(result).toEqual({ meta: {} });
    expect(state.sent).toBeLessThan(2 * 1024 * 1024);
  });

  test("stops at the size cap", async () => {
    const head = "<html><head><title>Capped page</title></head><body>";
    const { stream, state } = countingStream(3 * 1024 * 1024, 64 * 1024, head);
    const f = fakeFetch([{ match: () => true, respond: () => html(stream) }]);
    const result = await fetchPageMeta("https://site.test/huge", { fetch: f, lookup });
    expect(result.meta.title).toBe("Capped page");
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThanOrEqual(1024 * 1024 + 64 * 1024);
  });

  test("reports a blocked URL without throwing", async () => {
    const f = fakeFetch([]);
    const result = await fetchPageMeta("http://inside.test/", { fetch: f, lookup });
    expect(result.meta).toEqual({});
    expect(result.error).toMatch(/blocked/);
  });

  test("reports HTTP errors without throwing", async () => {
    const f = fakeFetch([{ match: () => true, respond: () => new Response("", { status: 404 }) }]);
    const result = await fetchPageMeta("https://site.test/missing", { fetch: f, lookup });
    expect(result).toEqual({ meta: {}, error: "HTTP 404" });
  });

  test("reports an invalid URL without throwing", async () => {
    const result = await fetchPageMeta("not a url", { fetch: fakeFetch([]), lookup });
    expect(result.error).toBeDefined();
  });
});
