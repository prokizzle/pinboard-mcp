import { describe, expect, test } from "vitest";
import { listByTag, recent, type SearchQuery, searchBookmarks } from "../../src/core/search.js";
import { fixturePosts } from "../helpers/posts.js";

const posts = fixturePosts();
const base: SearchQuery = { limit: 20, offset: 0 };
const urls = (list: { url: string }[]) => list.map((b) => b.url);

describe("searchBookmarks", () => {
  test("every term must match title, description, url or tags, case-insensitively", () => {
    expect(urls(searchBookmarks(posts, { ...base, query: "RUBY guide" }).results)).toEqual([
      "https://example.com/ruby-guide",
      "https://www.example.com/ruby-guide/?utm_source=feed",
    ]);
    expect(urls(searchBookmarks(posts, { ...base, query: "ruby beginners" }).results)).toEqual([
      "https://www.example.com/ruby-guide/?utm_source=feed",
    ]);
    expect(urls(searchBookmarks(posts, { ...base, query: "postgres" }).results)).toEqual([
      "https://news.example.com/unread-story",
    ]);
    expect(urls(searchBookmarks(posts, { ...base, query: "javascript" }).results)).toEqual([
      "https://gone.example.net/old-post",
    ]);
    expect(searchBookmarks(posts, { ...base, query: "gone.example" }).total).toBe(1);
  });

  test("tags must all match, case-insensitively", () => {
    expect(urls(searchBookmarks(posts, { ...base, tags: ["Ruby", "programming"] }).results)).toEqual([
      "https://www.example.com/ruby-guide/?utm_source=feed",
    ]);
    expect(searchBookmarks(posts, { ...base, tags: ["ruby"] }).total).toBe(2);
  });

  test("untagged", () => {
    expect(urls(searchBookmarks(posts, { ...base, untagged: true }).results)).toEqual([
      "https://blog.example.com/untagged",
    ]);
  });

  test("unread true and false", () => {
    expect(searchBookmarks(posts, { ...base, unread: true }).total).toBe(1);
    expect(searchBookmarks(posts, { ...base, unread: false }).total).toBe(5);
  });

  test("from and to are inclusive UTC dates", () => {
    const result = searchBookmarks(posts, { ...base, from: "2026-03-05", to: "2026-05-01" });
    expect(urls(result.results)).toEqual([
      "https://news.example.com/unread-story",
      "https://blog.example.com/untagged",
      "https://example.com/ruby-guide",
    ]);
  });

  test("newest first, total counted before limit and offset", () => {
    const result = searchBookmarks(posts, { limit: 2, offset: 1 });
    expect(result.total).toBe(6);
    expect(urls(result.results)).toEqual([
      "https://gone.example.net/old-post",
      "https://news.example.com/unread-story",
    ]);
  });
});

describe("listByTag", () => {
  test("exact tag, case-insensitive, limited", () => {
    expect(listByTag(posts, "RUBY", 50)).toHaveLength(2);
    expect(listByTag(posts, "rub", 50)).toHaveLength(0);
    expect(listByTag(posts, "ruby", 1)).toHaveLength(1);
  });
});

describe("recent", () => {
  test("newest first, optional unread filter", () => {
    expect(urls(recent(posts, 2))).toEqual(["https://private.example.org/notes", "https://gone.example.net/old-post"]);
    expect(urls(recent(posts, 5, true))).toEqual(["https://news.example.com/unread-story"]);
  });
});
