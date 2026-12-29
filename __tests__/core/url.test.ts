import { describe, expect, test } from "vitest";
import { normalizeUrl } from "../../src/core/url.js";

describe("normalizeUrl", () => {
  test("drops scheme, www, default port, fragment, tracking params and trailing slash; sorts params", () => {
    const a = normalizeUrl("HTTP://www.Example.com:80/a/?utm_source=x&b=2&a=1#top");
    const b = normalizeUrl("https://example.com/a?a=1&b=2");
    expect(a).toBe("example.com/a?a=1&b=2");
    expect(b).toBe(a);
  });

  test("strips known tracking params and keeps others", () => {
    expect(normalizeUrl("https://example.com/p?fbclid=1&gclid=2&ref=3&utm_medium=4&id=9")).toBe("example.com/p?id=9");
  });

  test("keeps the root slash", () => {
    expect(normalizeUrl("https://example.com")).toBe("example.com/");
    expect(normalizeUrl("https://www.example.com/")).toBe("example.com/");
  });

  test("drops 443 and keeps unusual ports", () => {
    expect(normalizeUrl("https://example.com:443/x")).toBe("example.com/x");
    expect(normalizeUrl("https://example.com:8080/x")).toBe("example.com:8080/x");
  });

  test("returns trimmed lowercased input when it cannot parse", () => {
    expect(normalizeUrl("  Not A URL  ")).toBe("not a url");
  });
});
