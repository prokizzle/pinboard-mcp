import { describe, expect, test } from "vitest";
import { findDuplicates } from "../../src/core/duplicates.js";
import { bookmark, fixturePosts } from "../helpers/posts.js";

describe("findDuplicates", () => {
  test("finds the one fixture group, oldest first", () => {
    const groups = findDuplicates(fixturePosts());
    expect(groups).toHaveLength(1);
    expect(groups[0]?.map((b) => b.url)).toEqual([
      "https://www.example.com/ruby-guide/?utm_source=feed",
      "https://example.com/ruby-guide",
    ]);
  });

  test("orders groups by newest member", () => {
    const posts = [
      bookmark({ url: "https://a.test/1", time: "2026-01-01T00:00:00Z" }),
      bookmark({ url: "https://a.test/1/", time: "2026-02-01T00:00:00Z" }),
      bookmark({ url: "https://b.test/2", time: "2026-03-01T00:00:00Z" }),
      bookmark({ url: "http://b.test/2", time: "2026-01-15T00:00:00Z" }),
      bookmark({ url: "https://c.test/solo", time: "2026-05-01T00:00:00Z" }),
    ];
    const groups = findDuplicates(posts);
    expect(groups.map((g) => g[0]?.url)).toEqual(["http://b.test/2", "https://a.test/1"]);
  });

  test("does not change its input", () => {
    const posts = fixturePosts();
    const before = posts.map((p) => p.url);
    findDuplicates(posts);
    expect(posts.map((p) => p.url)).toEqual(before);
  });
});
